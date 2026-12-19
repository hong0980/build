'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require network';
'require tools.firewall as fwtool';
'require tools.widgets as widgets';

const callInitAction = rpc.declare({
	object: 'luci',
	method: 'setInitAction',
	params: ['name', 'action'],
	expect: { result: false }
});

const callHostHints = rpc.declare({
	object: 'luci-rpc',
	method: 'getHostHints',
	expect: { '': {} }
});

function validateMacUnique(section_id, value) {
	var taken = false;
	uci.sections('myshaper', 'rule', function(s) {
		if (s['.name'] !== section_id &&
			(s.target_mac || '').toUpperCase() === (value || '').toUpperCase())
			taken = true;
	});
	return taken ? _('This MAC is already bound by another rule; nft matching would conflict') : true;
}

function validateIpInLan(lan, value) {
	if (!lan) return true;
	var addrs = lan.getIPAddrs();
	if (!addrs || !addrs.length) return true;
	var netOctets = addrs[0].split('/')[0].split('.');
	var v = (value || '').split('/')[0].split('.');
	if (value.indexOf('/') === -1) {
		if (v.slice(0, 3).join('.') !== netOctets.slice(0, 3).join('.'))
			return _('IP is not inside the LAN subnet (%s.x)').format(netOctets.slice(0, 3).join('.'));
	} else {
		if (v.slice(0, 2).join('.') !== netOctets.slice(0, 2).join('.'))
			return _('Subnet is outside the LAN range');
	}
	return true;
}

function warnUnknownMac(hosts, value) {
	var mac = (value || '').toUpperCase();
	var known = Object.keys(hosts || {}).some(function(k) {
		return k.toUpperCase() === mac;
	});
	return known ? true : _('This MAC is not in the device records; please verify the input (you can still save)');
}

return view.extend({
	load: function() {
		return Promise.all([
			callHostHints(),
			network.getNetworks(['lan']),
			uci.load('myshaper'),
		]);
	},

	render: function([hosts, lanNet]) {
		var lan = (lanNet || []).find(function(n) { return n.sid === 'lan'; });
		var m, s, o;

		m = new form.Map('myshaper', _('Device Bandwidth Manager'),
			_('Per-device bandwidth shaping based on nftables + tc. Note: Turbo ACC flow offloading must be disabled, otherwise shaping will not work.'));

		s = m.section(form.NamedSection, 'global', 'global', _('General Settings'));
		s.addremove = false;
		s.tab('general', _('General'));
		s.tab('bandwidth', _('Total Bandwidth'));

		o = s.taboption('general', form.Flag, 'enabled', _('Enable shaping'));
		o.rmempty = false;

		o = s.taboption('general', widgets.DeviceSelect, 'wan_dev', _('WAN device'),
			_('Select the bridge or physical interface for upstream traffic (for PPPoE pick the actual WAN interface)'));
		o.noaliases = true;
		o.nocreate = true;
		o.rmempty = false;

		o = s.taboption('general', widgets.DeviceSelect, 'lan_dev', _('LAN device'),
			_('Select the bridge or physical interface for LAN-side traffic'));
		o.noaliases = true;
		o.nobridges = false;
		o.nocreate = true;
		o.rmempty = false;

		o = s.taboption('bandwidth', form.Value, 'total_down', _('Total download bandwidth'),
			_('e.g. 90mbit. Recommended: 90%% of the measured rate; leave empty to shape per-device only'));
		o.placeholder = '90mbit';

		o = s.taboption('bandwidth', form.Value, 'total_up', _('Total upload bandwidth'),
			_('e.g. 27mbit; leave empty as above'));
		o.placeholder = '27mbit';

		s = m.section(form.GridSection, 'rule', _('Shaping Rules'),
			_('Each rule gets an independent bandwidth pipe. Choose either IP or MAC; when a MAC is set, upload is matched by MAC.'));
		s.addremove = true;
		s.anonymous = true;
		s.sortable = true;
		s.nodescriptions = true;

		o = s.option(form.Flag, 'enabled', _('Enabled'));
		o.default = o.enabled;
		o.rmempty = false;
		o.editable = true;

		o = s.option(form.Value, 'name', _('Device name'));
		o.rmempty = false;

		let ti = s.option(form.Value, 'target_ip', _('Target IP / CIDR'),
			_('A single IP (192.168.1.100) or a CIDR subnet (192.168.1.160/27)'));
		ti.datatype = 'or(ip4addr,cidr4)';
		ti.rmempty = false;
		ti.optional = true;
		ti.depends('target_mac', '');
		ti.depends('target_mac', null);
		ti.validate = function(section_id, value) {
			if (!value) return true;
			return validateIpInLan(lan, value);
		};

		const [ipv4Addrs, ipv4Labels] = fwtool.transformHostHints('ipv4', hosts);
		ipv4Addrs.forEach(ip => ti.value(ip, ipv4Labels[ip]));

		let tm = s.option(form.Value, 'target_mac', _('Target MAC (optional)'),
			_('Match upload traffic by MAC; pick a known device from the dropdown'));
		tm.datatype = 'macaddr';
		tm.rmempty = false;
		tm.optional = true;
		tm.depends('target_ip', '');
		tm.depends('target_ip', null);

		L.sortedKeys(hosts || {}).forEach(function(mac) {
			var hint = hosts[mac];
			var label = (hint && (hint.name ||
				L.toArray(hint.ipaddrs || hint.ipv4)[0] ||
				L.toArray(hint.ip6addrs || hint.ipv6)[0])) || '?';
			tm.value(mac, E([], [ mac, ' (', E('strong', {}, [ label ]), ')' ]));
		});

		tm.validate = function(section_id, value) {
			if (!value) return true;
			var r = validateMacUnique(section_id, value);
			if (r !== true) return r;
			return warnUnknownMac(hosts, value);
		};

		o = s.option(form.Value, 'down_rate', _('Download rate'),
			_('tc syntax, e.g. 10mbit / 512kbit'));
		o.rmempty = false;

		o = s.option(form.Value, 'up_rate', _('Upload rate'));
		o.rmempty = false;

		return m.render();
	},

	handleSaveApply: function(ev) {
		return this.super('handleSaveApply', [ev]).then(function() {
			return callInitAction('myshaper', 'reload');
		});
	}
});
