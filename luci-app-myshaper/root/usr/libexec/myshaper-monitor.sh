#!/bin/sh
# dnsmasq dhcp-script 钩子：记录设备上下线事件
# 传参: $1=add|del|old, $2=MAC, $3=IP, $4=hostname

CLIENTS_FILE="/tmp/myshaper-clients"
ACTION="$1"; MAC="$2"; IP="$3"; HOST="$4"

[ -z "$MAC" ] && exit 0
MAC=$(echo "$MAC" | tr 'a-f' 'A-F')
touch "$CLIENTS_FILE" 2>/dev/null || exit 0

case "$ACTION" in
	add)
		sed -i "/^$MAC|/d" "$CLIENTS_FILE" 2>/dev/null
		echo "$MAC|$IP|${HOST:-unknown}|online|$(date +%s)" >> "$CLIENTS_FILE"
		logger -t myshaper "设备上线: ${HOST:-unknown} ($MAC / $IP)"
		;;
	del)
		sed -i "s/^$MAC|\(.*\)|online|\(.*\)/$MAC|\1|offline|\2/" "$CLIENTS_FILE" 2>/dev/null
		logger -t myshaper "设备离线: ${HOST:-unknown} ($MAC)"
		;;
	old)
		sed -i "s/^\($MAC|[0-9.]*|[^|]*|\)[a-z]*|[0-9]*$/\1online|$(date +%s)/" "$CLIENTS_FILE" 2>/dev/null
		;;
esac

awk -F'|' -v now=$(date +%s) '$4 == "online" || (now - $5) < 86400' \
	"$CLIENTS_FILE" > "${CLIENTS_FILE}.tmp" 2>/dev/null \
	&& mv "${CLIENTS_FILE}.tmp" "$CLIENTS_FILE"

exit 0
