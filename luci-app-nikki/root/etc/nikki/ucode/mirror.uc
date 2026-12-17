import { access } from 'fs';
import { cursor } from 'uci';
import { qs, uci_bool, uci_int, uci_array, load_profile, mirrorGithubUrl, yqReadFile } from '/etc/nikki/ucode/include.uc';

const uci = cursor();
const gc = o => uci.get('nikki', 'config', o);
const gm = o => uci.get('nikki', 'mixin', o);
const bc = o => uci_bool(gc(o));
const im = o => uci_int(gm(o));

const file = getenv('profile_path');
if (!access(file)) exit(1);

const exprs  = [];
const config = load_profile(file);
const target = gm('github_mirror');

function addMirror(path, val) {
	if (val && type(val) == 'string') push(exprs, `${path} = "${mirrorGithubUrl(val, target)}"`);
};

function pgs(k) {
	return `(.type | test("^(fallback|load-balance|url-test|smart)$")) as ${k} |
			(.type == "url-test") as ${k}t |
			((select($u != "" and ${k})  | .url = $u | .["expected-status"] = 204) // .) |
			((select($l != "" and ${k})  | .lazy =    ($l | (. == "1"))) // .) |
			((select($o != "" and ${k})  | .timeout   = ($o | tonumber)) // .) |
			((select($i != "" and ${k})  | .interval  = ($i | tonumber)) // .) |
			((select($t != "" and ${k}t) | .tolerance = ($t | tonumber)) // .) |
			((select($m != "" and ${k})  | .["max-failed-times"] = ($m | tonumber)) // .)`;
};

const core = gc('core');
const ugbm = bc('uselightgbm');
if (match(core, /smart/) && ugbm) {
	const prefer_asn      = bc('prefer_asn');
	const collectdata     = bc('collectdata');
	const policy_priority = gc('policy_priority') || '';
	const sample_rate     = gc('sample_rate') || 1.0;
	const lgbm            = gc('lgbm') || 'Model-large.bin';
	const collector_size  = gc('smart_collector_size') || 50;
	const smart_strategy  = gc('smart_strategy') || 'sticky-sessions';

	push(exprs, `
		.lgbm-auto-update = true    |
		.lgbm-update-interval = 120 |
		.lgbm-url = ${qs(`https://github.com/vernesong/mihomo/releases/download/LightGBM-Model/${lgbm}`)} |
		.profile  = (.profile // {}) | .profile.smart-collector-size = (${collector_size} | tonumber) |
		(.proxy-groups // []) |= map(
			select(.type == "url-test" or .type == "load-balance") |= (
				.type        = "smart"               |
				.uselightgbm = ${ugbm}               |
				.strategy    = ${qs(smart_strategy)} |
				.collectdata = ${collectdata}  |
				.prefer-asn  = ${prefer_asn}   |
				.sample-rate = (${sample_rate} | tonumber) |
				((select(${qs(policy_priority)} != "") | .policy-priority = ${qs(policy_priority)}) // .)
			)
		)
	`);
};

if (target) {
	addMirror('.external-ui-url', config['external-ui-url']);
	const geox = config['geox-url'];
	for (let k in keys(geox)) addMirror(`.geox-url["${k}"]`, geox[k]);

	const groups = config['proxy-groups'];
	for (let i = 0; i < length(groups); i++) {
		let g = groups[i];
		if (g) addMirror(`.proxy-groups[${i}].icon`, g.icon);
	};

	const providers = config['rule-providers'];
	for (let k in keys(providers)) {
		let p = providers[k];
		if (p) addMirror(`.rule-providers["${k}"].url`, p.url);
	};
};

const natmapOn = uci_bool(uci.get('nikki', 'proxy', 'natmap'));
const fakeIp = config.dns && config.dns['enhanced-mode'] == 'fake-ip';
const raw_mode = lc((config.dns && config.dns['fake-ip-filter-mode']) || 'blacklist');
const curFilter = (config.dns && config.dns['fake-ip-filter']) || [];
const mode = (raw_mode == 'rule' && !length(curFilter)) ? 'blacklist' : raw_mode;
let baseFilter = curFilter;
if (mode == 'rule') {
	const toRule = (g) => {
		if (match(g, /^MATCH$/i)) return 'MATCH';
		if (match(g, /^(DOMAIN|DOMAIN-SUFFIX|DOMAIN-KEYWORD|GEOSITE|RULE-SET|MATCH),/i)) return g;
		const m1 = match(g, /^(geosite|rule-set|ruleset):(.+)$/i);
		if (m1) return `${uc(m1[1]) == 'GEOSITE' ? 'GEOSITE' : 'RULE-SET'},${m1[2]}`;
		const m2 = match(g, /^\+\.(.+)$/);
		if (m2) return `DOMAIN-SUFFIX,${m2[1]}`;
		const m3 = match(g, /^\*\.(.+)$/);
		if (m3) return `DOMAIN-KEYWORD,${m3[1]}`;
		return match(g, /\./) ? `DOMAIN,${g}` : `DOMAIN-KEYWORD,${g}`;
	};

	baseFilter = map(curFilter, (f) => {
		const m = match(f, /^(.*),(fake-ip|real-ip)$/i);
		return `${toRule(m ? m[1] : f)},${m ? lc(m[2]) : 'real-ip'}`;
	});
	let hasMatch = false;
	for (let x in baseFilter) {
		if (match(x, /^MATCH,/i)) hasMatch = true;
	}
	if (!hasMatch) push(baseFilter, 'MATCH,fake-ip');
}

if (natmapOn && fakeIp) {
	let stunDoms = [];
	const addDom = (raw) => {
		let h = replace(trim(`${raw ?? ''}`), /^https?:\/\//i, '');
		h = split(h, '/')[0] ?? '';
		if (!h || match(h, /^\[/)) return;
		h = trim(split(h, ':')[0] ?? '');
		if (h && !match(h, /^[0-9.]+$/)) push(stunDoms, h);
	};
	uci.foreach('natmap', 'global', (g) => {
		if (!uci_bool(g.enable)) return;
		addDom(g.def_tcp_stun);
		addDom(g.def_udp_stun);
		addDom(g.def_http_server);
	});
	uci.foreach('natmap', 'natmap', (n) => {
		if (!uci_bool(n.enable)) return;
		addDom(n.stun_server);
		addDom(n.http_server);
	});
	stunDoms = uniq(sort(stunDoms));

	if (mode == 'rule') {
		const stunRules = [
			'DOMAIN-REGEX,(^|\\.)stun,real-ip',
			...map(filter(stunDoms, (d) => !match(d, /^stun\./i)), (d) => `DOMAIN-SUFFIX,${d},real-ip`)
		];
		baseFilter = [...stunRules, ...baseFilter];
	} else if (mode == 'blacklist') {
		baseFilter = [
			'stun.*', 'stun.*.*', 'stun.*.*.*',
			...map(stunDoms, (d) => `+.${d}`),
			...baseFilter
		];
	} else if (mode == 'whitelist') {
		const del = ['stun.*', 'stun.*.*', 'stun.*.*.*'];
		baseFilter = filter(baseFilter, (x) => index(del, x) == -1);
	}
	push(exprs, `.dns["fake-ip-filter"] = ${sprintf('%J', baseFilter)}`);
} else if (mode == 'rule') {
	push(exprs, `.dns["fake-ip-filter"] = ${sprintf('%J', baseFilter)}`);
}

if (natmapOn) {
	const mk = v => (v = trim(`${v ?? ''}`)) ? (match(v, /^0x/i) ? hex(v) : uci_int(v)) : null;
	const fw_list = uci_array(uci.get('nikki', 'proxy', 'bypass_fwmark'));
	const seen = {}, marks = [];
	for (let x in fw_list) {
		const n = mk(x);
		if (n) seen[n] = true;
	}

	let def_fw = null;
	uci.foreach('natmap', 'global', g => {
		if (uci_bool(g.enable) && g.def_fwmark_value && def_fw == null)
			def_fw = g.def_fwmark_value;
	});
	uci.foreach('natmap', 'natmap', n => {
		if (uci_bool(n.enable)) push(marks, n.fwmark_value || def_fw);
	});

	let changed = false;
	for (let v in marks) {
		const n = mk(v);
		if (n && !seen[n]) {
			seen[n] = true;
			push(fw_list, sprintf('0x%x', n));
			changed = true;
		}
	}

	if (changed) {
		uci.set('nikki', 'proxy', 'bypass_fwmark', fw_list);
		uci.save('nikki');
		uci.commit('nikki');
	}
	push(exprs, `
		(.tun | select(. != null)) |= (
			.["auto-route"] = false | .["auto-redirect"] = false |
			del(.["route-address"], .["route-address-set"], .["route-exclude-address-set"])
		) |
		(.rules // []) as $cur | .rules = [
			"DOMAIN-REGEX,(^|\\.)stun,DIRECT",
			"AND,((NETWORK,UDP),(DST-PORT,3478-3479/5349-5350/19302)),DIRECT"
		] + $cur
	`);
};

if (bc('url_enabled')) {
	const hc_int = im('interval') || 300;
	const hc_url = gm('urltest_url') || 'https://cp.cloudflare.com/generate_204';
	const filter = '^(?!.*(群|邀请|返利|循环|官网|客服|网站|网址|获取|订阅|流量|到期|机场|下次|版本|官址|备用|过期|已用|联系|邮箱|工单|贩卖|通知|倒卖|防止|国内|地址|频道|无法|说明|使用|提示|特别|访问|支持|教程|关注|更新|作者|加入|剩余|套餐|重置|域名|USE|USED|TOTAL|EXPIRE|EMAIL|Panel|Channel|Author))';

	const pp = config['proxy-providers'] || {};
	const ppq = n => `.proxy-providers[${qs(n)}]`;
	let idx = 0, sp = 0;
	const subs = [], in_subs = {}, spare = [];

	uci.foreach('nikki', 'subscription', s => {
		if (!uci_bool(s.enabled)) return;
		const name = s.name || split(split(s.url, '/')[2] ?? '', '.')[0] || `provider${++idx}`;
		push(subs, [name, s.url]);
	});

	for (let i = 0; i < length(subs); i++) in_subs[subs[i][0]] = true;
	for (let k in keys(pp)) if (!in_subs[k]) push(spare, k);
	for (let i = 0; i < length(subs); i++) {
		const name = subs[i][0];
		const url_q = qs(subs[i][1]);
		const path_q = qs(`./proxies/${name}.yaml`);
		const prefix_q = qs(`[${name}] `);

		let init = null, old = null;
		if (!pp[name]) {
			if (sp < length(spare)) {
				old = spare[sp++];
				init = ppq(old);
			} else {
				init = `{"type":"http","proxy":"DIRECT","interval":28800,"url":${url_q},"filter":${qs(filter)},"health-check":{"enable":true,"interval":${hc_int},"expected-status": 204,"url":${qs(hc_url)}},"path":${path_q},"override":{"additional-prefix":${prefix_q}}}`;
			}
		}

		if (init) push(exprs, `${ppq(name)} = ${init}`);
		push(exprs, `${ppq(name)} |= (
			.url = ${url_q} | .interval = 28800 | .path = ${path_q} |
			.override.additional-prefix = ${prefix_q} |
			.["health-check"] |= (. // {} |
				.enable = (.enable // true) |
				.url = (.url // ${qs(hc_url)}) |
				.interval = (.interval // ${hc_int}) |
				.["expected-status"] = 204
			)
		)`);
		if (old) push(exprs, `del(${ppq(old)})`);
	}

	for (let j = sp; j < length(spare); j++) push(exprs, `del(${ppq(spare[j])})`);
};

const toRule = (d, target) => {
	d = trim(d);
	if (match(d, /^\d+\.\d+\.\d+\.\d+(\/\d+)?$/))
		return `IP-CIDR,${d},${target},no-resolve`;
	return `DOMAIN-SUFFIX,${d},${target}`;
};

// const proxyDoms = uci_array(uci.get('nikki', 'proxy', 'proxy_domain'));
// if (length(proxyDoms)) {
// 	const proxyRules = map(proxyDoms, (d) => toRule(d, 'PROXY'));
// 	push(exprs, `(.rules // []) as $cur | .rules = ${sprintf('%J', proxyRules)} + $cur`);
// }

const directDoms = uci_array(uci.get('nikki', 'proxy', 'direct_domain'));
if (length(directDoms)) {
	const directRules = map(directDoms, (d) => toRule(d, 'DIRECT'));
	push(exprs, `(.rules // []) as $cur | .rules = ${sprintf('%J', directRules)} + $cur`);
}

push(exprs, `
	(${qs(gm('lazy'))}     // "") as $l | (${qs(gm('tolerance'))}        // "") as $t |
	(${qs(gm('timeout'))}  // "") as $o | (${qs(gm('urltest_url'))}      // "") as $u |
	(${qs(gm('interval'))} // "") as $i | (${qs(gm('max_failed_times'))} // "") as $m |
	.rule-providers |= (. // {} | sort_keys(.) | map_values(
		(.url | capture("(?P<ext>\\.[^.]+)$").ext // "") as $q |
		(.path // "./rule_provider/" + key + $q) as $p |
		((select($p != "") | .path = $p) // .)
	) // .) |
	.dns |= ((select(.respect-rules == true and (has("proxy-server-nameserver") | not)) |
		.proxy-server-nameserver = ["https://doh.pub/dns-query", "https://dns.alidns.com/dns-query"]
	) // .) |
	(.. | select(tag == "!!map" and has("health-check"))) |= (
		.["health-check"] |= (
			((select($u != "" and .enable == true) | .url = $u | .["expected-status"] = 204) // .) |
			((select($l != "" and .enable == true) | .lazy = ($l | (. == "1"))) // .) |
			((select($o != "" and .enable == true) | .timeout = ($o | tonumber)) // .) |
			((select($i != "" and .enable == true) | .interval = ($i | tonumber)) // .)
		)
	) |
	(.. | select(tag == "!!map")) |= (${pgs('$x')}) |
	(.. | select(tag == "!!str")) style="double" |
	 .. |= map_values(key |= (select(tag == "!!str" and test("[.,:]")) | . style="double") // .)
`);

const yqExpr = join(' | ', exprs);
yqReadFile('-i', yqExpr, file);
