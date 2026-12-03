#!/bin/sh
#
# Depends: coreutils-timeout
#
# Author: muink
# Github: https://github.com/muink/luci-app-natmap
#
# Args: <udp stun server:port> <tcp stun server:port> <localport> [output]
FW=''
PROG="$(command -v stunclient)"
[ -x "$(command -v nft)" ] && FW='fw4'
[ -x "$PROG" ] || exit 1
udpstun="$1"
tcpstun="$2"
output="$3"

get_free_port() {
	local start=$(( (RANDOM % 60000) + 1024 ))
	local p=$start i=0
	while [ $i -lt 1000 ]; do
		p=$(( (start + i) > 65535 ? 65535 : start + i ))
		if ! netstat -tuln 2>/dev/null | grep -q ":$p[[:space:]]"; then
			echo "$p"
			return 0
		fi
		i=$((i + 1))
	done
	return 1
}

fw_cleanup() {
	if [ -n "$FW" ]; then
		for h in $(nft -a list chain inet fw4 input_wan 2>/dev/null | grep "$FW_MARK" | awk '{print $NF}'); do
			nft delete rule inet fw4 input_wan handle "$h" 2>/dev/null
		done
	else
		iptables -D zone_wan_input -p tcp --dport "$port" -j ACCEPT -m comment --comment "$FW_MARK" 2>/dev/null
		iptables -D zone_wan_input -p udp --dport "$port" -j ACCEPT -m comment --comment "$FW_MARK" 2>/dev/null
	fi
}

fw_setup() {
	if [ -n "$FW" ]; then
		nft add rule inet fw4 input_wan tcp dport "$port" counter accept comment "$FW_MARK" 2>/dev/null
		nft add rule inet fw4 input_wan udp dport "$port" counter accept comment "$FW_MARK" 2>/dev/null
	else
		iptables -I zone_wan_input 1 -p tcp --dport "$port" -j ACCEPT -m comment --comment "$FW_MARK" 2>/dev/null
		iptables -I zone_wan_input 1 -p udp --dport "$port" -j ACCEPT -m comment --comment "$FW_MARK" 2>/dev/null
	fi
}

[ "$(echo "$udpstun" | sed 's|[A-Za-z0-9:.-]||g')" = "" ] || exit 1
[ "$(echo "$tcpstun" | sed 's|[A-Za-z0-9:.-]||g')" = "" ] || exit 1

port="$(get_free_port)"
[ -n "$port" ] || exit 1

FW_MARK="natmap_natcheck_$$"
trap fw_cleanup EXIT INT TERM
fw_setup

udp_result="$(timeout 30 $PROG --protocol udp --mode full --localport "$port" "${udpstun%:*}" "${udpstun#*:}" 2>/dev/null)"
tcp_result="$(timeout 10 $PROG --protocol tcp --mode full --localport "$port" "${tcpstun%:*}" "${tcpstun#*:}" 2>/dev/null)"

cat <<- EOF
UDP TEST:
${udp_result:=Test timeout}

TCP TEST:
${tcp_result:=Test timeout}
EOF

render() {
echo "$1" | sed -E "\
	s,\b((S|s)uccess)\b,<font color=\"green\">\1</font>,g;\
	s,\b((F|f)ail)\b,<font color=\"#ff331f\">\1</font>,g;\
	s|(Nat behavior:\s*)\b(Unknown Behavior)\b|\1<font color=\"#808080\">\2</font>|g;\
	s|(Nat behavior:\s*)\b(Direct Mapping)\b|\1<font color=\"#1e96fc\">\2</font>|g;\
	s|(Nat behavior:\s*)\b(Endpoint Independent Mapping)\b|\1<font color=\"#7cfc00\">\2</font>|g;\
	s|(Nat behavior:\s*)\b(Address Dependent Mapping)\b|\1<font color=\"#ffc100\">\2</font>|g;\
	s|(Nat behavior:\s*)\b(Address and Port Dependent Mapping)\b|\1<font color=\"#ff8200\">\2</font>|g;\
	s|(Nat behavior:\s*)\b(Unknown NAT Behavior)\b|\1<font color=\"#808080\">\2</font>|g;\
	s|(Nat filtering:\s*)\b(Unknown Filtering)\b|\1<font color=\"#808080\">\2</font>|g;\
	s|(Nat filtering:\s*)\b(Direct Mapping (Filtering))\b|\1<font color=\"#1e96fc\">\2</font>|g;\
	s|(Nat filtering:\s*)\b(Endpoint Independent Filtering)\b|\1<font color=\"#7cfc00\">\2</font>|g;\
	s|(Nat filtering:\s*)\b(Address Dependent Filtering)\b|\1<font color=\"#ffc100\">\2</font>|g;\
	s|(Nat filtering:\s*)\b(Address and Port Dependent Filtering)\b|\1<font color=\"#ff8200\">\2</font>|g;\
	s|(Nat filtering:\s*)\b(Unknown NAT Filtering)\b|\1<font color=\"#808080\">\2</font>|g;\
	s|(:\s*)(.*)$|\1<b>\2</b><br>|g"
}

if [ -n "$output" ]; then
	cat <<- EOF > "$output"
	<table><tbody>
	<tr><td>UDP TEST</td><td>TCP TEST</td></tr>
	<tr>
	<td>
	$(render "$udp_result")
	</td>
	<td>
	$(render "$tcp_result")
	</td>
	</tr>
	</tbody></table>
	EOF
fi
exit
