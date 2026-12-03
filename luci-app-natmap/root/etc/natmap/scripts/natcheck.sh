#!/bin/sh
#
# Depends: coreutils-timeout
#
# Author: muink
# Github: https://github.com/muink/luci-app-natmap
#

PROG="$(command -v stunclient)"
[ -x "$PROG" ] || exit 1
[ "$#" -ge 2 ] || exit 1

udpstun="$1"
tcpstun="$2"
output="$3"

FW_MARK="natmap_natcheck_$$"

# 参数白名单校验（防注入）
[ "$(echo "$udpstun" | sed 's|[A-Za-z0-9:.-]||g')" = "" ] || exit 1
[ "$(echo "$tcpstun" | sed 's|[A-Za-z0-9:.-]||g')" = "" ] || exit 1

# 防火墙后端探测：fw4 (nftables) 优先，回退 fw3 (iptables)
FW=''
if [ -x "$(command -v nft)" ] && nft list chain inet fw4 input_wan >/dev/null 2>&1; then
	FW='fw4'
fi

# 从 65535 往下找空闲端口，$* 为要排除的端口
get_free_port() {
	local p=65535
	while [ "$p" -ge 1024 ]; do
		case " $* " in
			*" $p "*) p=$((p - 1)); continue ;;
		esac
		if ! netstat -tuln 2>/dev/null | grep -q ":$p[[:space:]]"; then
			echo "$p"
			return 0
		fi
		p=$((p - 1))
	done
	return 1
}

port_ub="$(get_free_port)"                        || exit 1   # UDP behavior
port_uf="$(get_free_port "$port_ub")"             || exit 1   # UDP filtering
port_tb="$(get_free_port "$port_ub" "$port_uf")"  || exit 1   # TCP behavior

fw_setup() {
	if [ -n "$FW" ]; then
		nft add rule inet fw4 input_wan udp dport "$port_ub" counter accept comment "$FW_MARK" 2>/dev/null
		nft add rule inet fw4 input_wan udp dport "$port_uf" counter accept comment "$FW_MARK" 2>/dev/null
		nft add rule inet fw4 input_wan tcp dport "$port_tb" counter accept comment "$FW_MARK" 2>/dev/null
	else
		iptables -I zone_wan_input 1 -p udp --dport "$port_ub" -j ACCEPT -m comment --comment "$FW_MARK" 2>/dev/null
		iptables -I zone_wan_input 1 -p udp --dport "$port_uf" -j ACCEPT -m comment --comment "$FW_MARK" 2>/dev/null
		iptables -I zone_wan_input 1 -p tcp --dport "$port_tb" -j ACCEPT -m comment --comment "$FW_MARK" 2>/dev/null
	fi
}

fw_cleanup() {
	if [ -n "$FW" ]; then
		for h in $(nft -a list chain inet fw4 input_wan 2>/dev/null | grep "$FW_MARK" | awk '{print $NF}'); do
			nft delete rule inet fw4 input_wan handle "$h" 2>/dev/null
		done
	else
		iptables -D zone_wan_input -p udp --dport "$port_ub" -j ACCEPT -m comment --comment "$FW_MARK" 2>/dev/null
		iptables -D zone_wan_input -p udp --dport "$port_uf" -j ACCEPT -m comment --comment "$FW_MARK" 2>/dev/null
		iptables -D zone_wan_input -p tcp --dport "$port_tb" -j ACCEPT -m comment --comment "$FW_MARK" 2>/dev/null
	fi
}

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir" 2>/dev/null; fw_cleanup' EXIT INT TERM

fw_setup

# 并发执行三个测试（不同端口，互不干扰）
(timeout 30 $PROG --protocol udp --mode behavior  --localport "$port_ub" "${udpstun%:*}" "${udpstun#*:}" 2>/dev/null > "$tmpdir/ub") & p1=$!
(timeout 30 $PROG --protocol udp --mode filtering --localport "$port_uf" "${udpstun%:*}" "${udpstun#*:}" 2>/dev/null > "$tmpdir/uf") & p2=$!
(timeout 15 $PROG --protocol tcp --mode behavior  --localport "$port_tb" "${tcpstun%:*}" "${tcpstun#*:}" 2>/dev/null > "$tmpdir/tb") & p3=$!
wait $p1 $p2 $p3

udp_b="$(cat "$tmpdir/ub")"
udp_f="$(cat "$tmpdir/uf")"
tcp_result="$(cat "$tmpdir/tb")"
rm -rf "$tmpdir"

# 合并 UDP 两次输出并按 key 去重（binding/local/mapped 取 behavior，filtering 取 filtering）
udp_result="$(printf '%s\n%s\n' "$udp_b" "$udp_f" | awk '{ k=$0; sub(/: .*/, "", k) } !seen[k]++')"

cat <<- EOF
UDP TEST:
${udp_result:=Test timeout}

TCP TEST:
${tcp_result:=Test timeout}
EOF

render() {
	if [ -z "$1" ]; then
		echo '<div class="nat-tmo">Test timeout</div>'
		return
	fi
	echo "$1" | awk '
	function badgeFor(key, val) {
		if (tolower(val) == "success")
			return "<span class=\"bdg ok\">" val "</span>"
		if (val ~ /fail/i)
			return "<span class=\"bdg bad\">" val "</span>"
		if (key == "Nat behavior" || key == "Nat filtering") {
			if (val ~ /Endpoint Independent/) return "<span class=\"bdg eim\">" val "</span>"
			if (val ~ /Address and Port/)     return "<span class=\"bdg apdm\">" val "</span>"
			if (val ~ /Address Dependent/)    return "<span class=\"bdg adm\">" val "</span>"
			if (val ~ /Direct/)               return "<span class=\"bdg dm\">" val "</span>"
			return "<span class=\"bdg unk\">" val "</span>"
		}
		return "<span class=\"vv\">" val "</span>"
	}
	{
		line = $0
		p = index(line, ": ")
		if (p == 0) {
			printf "<div class=\"kv\">%s</div>\n", line
			next
		}
		key = substr(line, 1, p - 1)
		val = substr(line, p + 2)
		printf "<div class=\"kv\">%s%s</div>\n", key, badgeFor(key, val)
	}'
}

if [ -n "$output" ]; then
	{
		cat <<-'EOF'
			<style>
			.natres {
			    display: flex; gap: 12px; flex-wrap: wrap; margin: 6px 0;
			    font-family: "Consolas, monospace";
			    font-variant-numeric: tabular-nums;
			}
			.natres .col { flex: 1; min-width: 260px; background: #fff; border: 1px solid #e4e4e7;
			    border-radius: 10px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,.07); }
			.natres .col h4 { margin: 0; padding: 8px 14px; font-size: 13px; letter-spacing: .5px;
			    background: #f4f4f5; color: #52525b; border-bottom: 1px solid #e4e4e7; }
			.natres .col.udp h4 { border-top: 3px solid #3b82f6; }
			.natres .col.tcp h4 { border-top: 3px solid #a855f7; }
			.natres .body { padding: 8px 14px 10px; }
			.natres .kv { display: flex; justify-content: space-between; align-items: center; gap: 10px;
			    padding: 5px 0; border-bottom: 1px dashed #e4e4e7; font-size: 13px; line-height: 1.7; }
			.natres .kv:last-child { border-bottom: 0; }
			.natres .bdg { padding: 3px 12px; border-radius: 999px; font-size: 12px;
			    font-weight: 600; white-space: nowrap; }
			.natres .ok   { color: #008000; }
			.natres .bad  { color: #dc2626; }
			.natres .eim  { color: #7cfc00; }
			.natres .dm   { color: #1d4ed8; }
			.natres .adm  { color: #b45309; }
			.natres .apdm { color: #c2410c; }
			.natres .unk  { color: #71717a; }
			.natres .vv   { color: #27272a; font-weight: 600;
			    font-family: ui-monospace, "SF Mono", "Cascadia Code", Consolas, "Liberation Mono", monospace; }
			.natres .nat-tmo { color: #a1a1aa; text-align: center; padding: 18px 0; }
			</style>
			<div class="natres">
			<div class="col udp"><h4>UDP TEST</h4><div class="body">
		EOF
		render "$udp_result"
		cat <<-'EOF'
			</div></div>
			<div class="col tcp"><h4>TCP TEST</h4><div class="body">
		EOF
		render "$tcp_result"
		cat <<-'EOF'
			</div></div>
			</div>
		EOF
	} > "$output"
fi

exit 0
