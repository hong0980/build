'use strict';
'require view';
'require rpc';
'require poll';
'require ui';
'require network';

var callStatus = rpc.declare({ object: 'myshaper', method: 'status' });
var callRates = rpc.declare({ object: 'myshaper', method: 'rates' });
var callClients = rpc.declare({ object: 'myshaper', method: 'clients' });

var lastRates = null;
var lastTime = null;

function fmtBytes(n) {
	if (!n || n <= 0) return '0 B';
	var u = [ 'B', 'KB', 'MB', 'GB', 'TB' ], i = 0;
	while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
	return n.toFixed(2) + ' ' + u[i];
}

function fmtSpeed(n) {
	if (!n || n <= 0) return '0 bit/s';
	var bits = n * 8;
	var u = [ 'bit/s', 'Kbit/s', 'Mbit/s', 'Gbit/s' ], i = 0;
	while (bits >= 1000 && i < u.length - 1) { bits /= 1000; i++; }
	return bits.toFixed(1) + ' ' + u[i];
}

function fmtAge(ts) {
	if (!ts || ts <= 0) return '-';
	var sec = Math.max(0, Date.now() / 1000 - ts);
	if (sec < 60) return _('%d seconds ago').format(Math.floor(sec));
	if (sec < 3600) return _('%d minutes ago').format(Math.floor(sec / 60));
	if (sec < 86400) return _('%d hours ago').format(Math.floor(sec / 3600));
	return _('%d days ago').format(Math.floor(sec / 86400));
}

function onlineBadge(on) {
	return on
		? E('span', { 'class': 'label label-success' }, _('Online'))
		: E('span', { 'class': 'label label-default' }, _('Offline'));
}

return view.extend({
	render: function() {
		var statusEl = E('div'), clientsEl = E('div'), ratesEl = E('div');

		var root = E([], [
			E('h2', {}, _('Online Device Monitor')),
			E('div', { 'class': 'cbi-map' }, [
				E('h3', {}, _('Status')),
				statusEl,
				E('h3', {}, _('Live Rates (per rule, refresh every 5s)')),
				ratesEl,
				E('h3', {}, _('Clients')),
				clientsEl
			])
		]);

		poll.add(L.bind(function() {
			var now = Date.now() / 1000;
			var elapsed = lastTime ? (now - lastTime) : 0;

			return Promise.all([ callStatus(), callRates(), callClients() ])
				.then(L.bind(function(data) {
					var st = data[0] || {};
					var rates = data[1] || {};
					var cl = (data[2] && data[2].clients) || [];

					statusEl.innerHTML = '';
					statusEl.appendChild(E('table', { 'class': 'table' }, [
						E('tr', {}, [
							E('td', {}, _('Status')),
							E('td', {},
								(st.enabled && st.active)
									? E('span', { 'class': 'label label-success' }, _('Running'))
									: st.enabled
										? E('span', { 'class': 'label label-warning' }, _('Enabled · Not active'))
										: E('span', { 'class': 'label label-default' }, _('Disabled')))
						]),
						E('tr', {}, [
							E('td', {}, _('WAN / LAN')),
							E('td', {}, '%s / %s'.format(st.wan || '-', st.lan || '-'))
						]),
						E('tr', {}, [
							E('td', {}, _('Active rules')),
							E('td', {}, String(st.rules || 0))
						])
					]));

					ratesEl.innerHTML = '';
					var names = Object.keys(rates);
					if (!names.length) {
						ratesEl.appendChild(E('em', {},
							_('No rule data yet (add and enable rules on the Shaping Rules page first)')));
					} else if (!lastRates || elapsed < 1) {
						var t0 = E('table', { 'class': 'table' }, [
							E('tr', { 'class': 'tr table-titles' }, [
								E('th', {}, _('Rule')),
								E('th', {}, _('Total down')),
								E('th', {}, _('Total up'))
							])
						]);
						names.forEach(function(n) {
							var r = rates[n] || {};
							t0.appendChild(E('tr', {}, [
								E('td', {}, n),
								E('td', {}, fmtBytes(r.down_bytes)),
								E('td', {}, fmtBytes(r.up_bytes))
							]));
						});
						ratesEl.appendChild(t0);
					} else {
						var t1 = E('table', { 'class': 'table' }, [
							E('tr', { 'class': 'tr table-titles' }, [
								E('th', {}, _('Rule')),
								E('th', {}, _('Live down')),
								E('th', {}, _('Live up')),
								E('th', {}, _('Total down')),
								E('th', {}, _('Total up'))
							])
						]);
						names.forEach(function(n) {
							var cur = rates[n] || { down_bytes: 0, up_bytes: 0 };
							var prev = lastRates[n] || cur;
							var ds = Math.max(0, (cur.down_bytes - prev.down_bytes) / elapsed);
							var us = Math.max(0, (cur.up_bytes - prev.up_bytes) / elapsed);
							t1.appendChild(E('tr', {}, [
								E('td', {}, n),
								E('td', {}, fmtSpeed(ds)),
								E('td', {}, fmtSpeed(us)),
								E('td', {}, fmtBytes(cur.down_bytes)),
								E('td', {}, fmtBytes(cur.up_bytes))
							]));
						});
						ratesEl.appendChild(t1);
					}
					lastRates = rates;
					lastTime = now;

					clientsEl.innerHTML = '';
					if (!cl.length) {
						clientsEl.appendChild(E('em', {},
							_('No client records yet (the dnsmasq hook has not fired yet; reconnect a device via DHCP)')));
						return;
					}

					var hintPromise = network.getHostHints();
					return hintPromise.then(function(hints) {
						clientsEl.innerHTML = '';
						var sorted = cl.slice().sort(function(a, b) {
							return (b.online - a.online) || String(a.host).localeCompare(String(b.host));
						});
						var tbl = E('table', { 'class': 'table' }, [
							E('tr', { 'class': 'tr table-titles' }, [
								E('th', {}, _('Hostname')),
								E('th', {}, _('IP')),
								E('th', {}, _('MAC')),
								E('th', {}, _('Status')),
								E('th', {}, _('Last seen'))
							])
						]);
						sorted.forEach(function(c) {
							var host = c.host || '-';
							if (host == '-') {
								var m = hints.lookupMAC(c.mac);
								if (m && m.name) host = m.name;
							}
							tbl.appendChild(E('tr', {}, [
								E('td', {}, host),
								E('td', {}, c.ip || '-'),
								E('td', {}, (c.mac || '').toUpperCase()),
								E('td', {}, onlineBadge(c.online)),
								E('td', {}, fmtAge(c.last_seen))
							]));
						});
						clientsEl.appendChild(tbl);
					});
				}, this))
				.catch(function(e) {
					clientsEl.innerHTML = '';
					clientsEl.appendChild(E('em', { 'class': 'label label-warning' },
						_('Failed to read: ') + (e && e.message || e)));
				});
		}, this), 5);

		return root;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
