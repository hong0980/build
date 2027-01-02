'use strict';
'require fs';
'require ui';
'require uci';
'require view';
'require form';
'require tools.widgets as widgets';

var callIfaceDump = L.rpc.declare({
	object: 'network.interface',
	method: 'dump',
	expect: { interface: [] }
});

var callNetdevs = L.rpc.declare({
	object: 'luci-rpc',
	method: 'getNetworkDevices',
	expect: { '': {} }
});

var callLuciWirelessDevices = L.rpc.declare({
	object: 'luci-rpc',
	method: 'getWirelessDevices',
	expect: { '': {} }
});

var COMBO_MODES = {
	bridge_dhcp: {
		wan_proto: 'bridge', lan_proto: 'dhcp', label: 'Bridge + DHCP',
		desc: 'AP/Mesh node: WAN bridged to LAN, IP assigned by upstream router'
	},
	bridge_static: {
		wan_proto: 'bridge', lan_proto: 'static', label: 'Bridge + Static IP',
		desc: 'AP/Mesh node: WAN bridged to LAN, fixed node IP'
	},
	pppoe_none: {
		wan_proto: 'pppoe', lan_proto: 'none', label: 'PPPoE + Default',
		desc: 'Gateway: dial-up on this device, LAN managed by system'
	},
	dhcp_none: {
		wan_proto: 'dhcp', lan_proto: 'none', label: 'DHCP WAN + Default',
		desc: 'Gateway: WAN via DHCP, LAN managed by system'
	},
	custom: {
		wan_proto: 'dhcp', lan_proto: 'none', label: 'Custom',
		desc: 'configure WAN and LAN manually'
	}
};

function showMeshModal(title, text, isstyle = true) {
	var PRE_STYLE = 'background:#1a1a1a;color:#dbe1e5;border-radius:4px;font-size:12px;' +
		'line-height:1.5;white-space:pre;overflow-x:auto;overflow-y:auto;max-height:70vh;' +
		'box-sizing:border-box;padding:10px;margin:0 0 10px;';

	var dlg = ui.showModal(title, [
		E('pre', { 'style': isstyle ? PRE_STYLE : '' }, text),
		E('div', { 'class': 'right' },
			E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Close')))
	]);

	dlg.style.minWidth = getComputedStyle(dlg).width;
	dlg.style.maxWidth = '90vw';
	dlg.style.width = 'max-content';
	return dlg;
}

function depAuto() {
	return [{ 'auto_config': '1' }, { 'auto_config': '2' }];
}

function depMode(modes) {
	return modes.map(function (mode) {
		return { 'portal_detect': mode };
	});
}

function depAutoMode(modes) {
	var conds = [];
	['1', '2'].forEach(function (a) {
		modes.forEach(function (mode) {
			conds.push({ 'auto_config': a, 'portal_detect': mode });
		});
	});
	return conds;
}

function depGate() {
	return [{ 'mesh_gate_enable': '1' }, { 'mesh_gate_enable': '2' }];
}

function depGateKey(prefix) {
	var conds = [];
	['1', '2'].forEach(function (gate) {
		['1', '2', '3'].forEach(function (enc) {
			var cond = { 'mesh_gate_enable': gate };
			cond[prefix] = enc;
			conds.push(cond);
		});
	});
	return conds;
}

function depVtun(modes) {
	if (!modes)
		return [{ 'vtun_enable': '1' }];
	return modes.map(function (mode) {
		return { 'vtun_enable': '1', 'portal_detect': mode };
	});
}

var m11tab = 'advanced';
function m11opt(ss, widget, name, conditions = '', title, desc) {
	var o = ss.isParams ? ss.option(widget, name, title, desc)
		: ss.taboption(m11tab, widget, name, title, desc);
	o.retain = true;
	(Array.isArray(conditions) ? conditions : [conditions]).forEach(function (cond) {
		if (cond) o.depends(cond);
	});
	return o;
}

function batadvopt(s, widget, name, conditions = '', title, desc) {
	var o = s.taboption('batadv', widget, name, title, desc);
	o.retain = true;
	var uciKey = name === 'batadv_log_level' ? 'log_level' : name;
	o.load = function (section_id) {
		var proto = uci.get('mesh_node', section_id, 'batadv_proto');
		return uci.get('network', proto, uciKey);
	};
	o.write = function (section_id, value) {
		var proto = s.formvalue(section_id, 'batadv_proto');
		return uci.set('network', proto, uciKey, value);
	};
	o.remove = function (section_id) {
		var proto = s.formvalue(section_id, 'batadv_proto');
		return uci.unset('network', proto, uciKey);
	};
	o.depends({
		'mesh_node.main.use_batadv': '1',
		...Object.assign({}, ...[conditions])
	});
	return o;
}

return view.extend({
	load: function () {
		return Promise.all([
			Promise.all([callLuciWirelessDevices(), callIfaceDump(), callNetdevs()])
				.then(function ([wifiDevs, ifaces, devs]) {
					var info = {
						ssid_2g: '', ssid_5g: '', key_2g: '', key_5g: '',
						ssid_6g: '', key_6g: '', mesh_id: '', mesh_pass: '',
						wifi_ssid: '', wifi_pass: '', lanIp: '', lanMac: '',
						lanProto: '', wanIfname: '', wanMac: '', wanProto: '',
						bands: []
					};
					Object.keys(wifiDevs).forEach(function (rn) {
						var dev = wifiDevs[rn] || {};
						var band = dev.config?.band || '';
						var interfaces = dev.interfaces || {};

						if (band && info.bands.indexOf(band) < 0)
							info.bands.push(band);

						Object.keys(interfaces).forEach(function (ifname) {
							var net = interfaces[ifname] || {}, cfg = net.config || {};
							var mode = cfg.mode || '', ssid = cfg.ssid || '';
							var key = cfg.key || '', meshId = cfg.mesh_id || '';

							if (mode === 'Master' || mode === 'ap') {
								if (band === '2g') {
									info.ssid_2g = ssid; info.key_2g = key;
								} else if (band === '5g') {
									info.ssid_5g = ssid; info.key_5g = key;
								} else if (band === '6g') {
									info.ssid_6g = ssid; info.key_6g = key;
								}
							} else if (mode === 'Mesh Point' || mode === 'mesh') {
								info.mesh_id = meshId; info.mesh_pass = key;
							}
						});
					});
					ifaces.forEach(function (iface) {
						var name = iface.interface;
						if (name !== 'lan' && name !== 'wan') return;
						info[name + 'Proto'] = iface.proto;
						var addrs = iface['ipv4-address'];
						info[name + 'Ip'] = (addrs && addrs[0]) ? addrs[0].address : '';
					});
					if (devs['br-lan']) info.lanMac = devs['br-lan'].mac;
					if (devs.wan) { info.wanMac = devs.wan.mac; info.wanIfname = devs.wan.name; }
					return info;
				}),
			fs.exec('/etc/init.d/mesh11sd', ['running'])
				.then(function (r) { return r.code === 0; })
				.catch(function () { return false; }),
			fs.exec('/etc/init.d/usteer', ['running'])
				.then(function (r) { return r.code === 0; })
				.catch(function () { return false; }),
			fs.trimmed('/tmp/ap_temp_lan/suggested.json').then(function(data) {
				try { return JSON.parse(data); } catch(e) { return {}; }
			}),
			uci.load('mesh_node'),
			uci.load('mesh11sd'),
			uci.load('wireless'),
			uci.load('network')
		]);
	},

	render: function ([info, m_running, u_running, suggested]) {
		var m, s, o;
		m = new form.Map('mesh_node', _('AP + Mesh Deployment'),
			_('Configure AP and Mesh backhaul. Child nodes can be deployed automatically from the controller. <span style=\'color: red;\'><b>Child nodes must run the same firmware and be in first-use state.</b></span>'));
		m.chain('mesh11sd');
		m.chain('network');
		m.chain('usteer');

		s = m.section(form.NamedSection, 'main');
		s.addremove = false;
		s.anonymous = true;

		s.tab('network', _('Network'));
		s.tab('wireless', _('Wireless'));
		s.tab('mesh', _('Mesh Backhaul'));
		s.tab('mesh11sd', _('mesh11sd Settings'));
		s.tab('batadv', _('batadv Settings'));
		s.tab('deploy', _('Deploy Nodes'));
		s.tab('other', _('Other'));

		o = s.taboption('network', form.Flag, 'enabled', _('Enable'));
		o.default = '0';
		o.rmempty = false;

		o = s.taboption('network', form.ListValue, 'role', _('Node Role'));
		o.value('standalone', _('Standalone'));
		o.value('controller', _('Controller (main node)'));
		o.value('node', _('Child node'));
		o.default = 'standalone';
		o.rmempty = false;

		o = s.taboption('network', form.RichListValue, 'combo_mode', _('Network Mode'));
		Object.keys(COMBO_MODES).forEach(function (k) {
			o.value(k, _(COMBO_MODES[k].label), _(COMBO_MODES[k].desc));
		});
		o.default = 'custom';
		o.onchange = function (ev, section_id, value) {
			var combo = COMBO_MODES[value];
			var lEl = s.getUIElement(section_id, 'lan_proto');
			if (lEl) lEl.setValue(combo.lan_proto);
			var wEl = s.getUIElement(section_id, 'wan_proto');
			if (wEl) wEl.setValue(combo.wan_proto);
			var iEl = s.getUIElement(section_id, 'init');
			if (iEl) {
				var cur = iEl.getValue() || [];
				var apSvcs = ['firewall', 'odhcpd', 'miniupnpd', 'dnsmasq'];
				if (value.indexOf('bridge_') === 0)
					apSvcs.forEach(function (name) {
						if (cur.indexOf(name) < 0) cur.push(name);
					});
				else
					cur = cur.filter(function (name) { return apSvcs.indexOf(name) < 0; });
				iEl.setValue(cur);
			}
		};

		o = s.taboption('network', form.ListValue, 'wan_proto', _('WAN Protocol'));
		o.value('bridge', _('Bridge to LAN'));
		o.value('pppoe', _('PPPoE'));
		o.value('dhcp', _('Default'));
		o.defaults = {
			'pppoe':  [{ combo_mode: 'pppoe_none' }],
			'dhcp':   [{ combo_mode: /(custom|dhcp_none)/ }],
			'bridge': [{ combo_mode: /(bridge_dhcp|bridge_static)/ }]
		};
		o.rmempty = false;

		o = s.taboption('network', form.Value, 'pppoe_user', _('PPPoE Username'));
		o.datatype = 'minlength(1)';
		o.rmempty = false;
		o.depends('wan_proto', 'pppoe');

		o = s.taboption('network', form.Value, 'pppoe_pass', _('PPPoE Password'));
		o.datatype = 'minlength(1)';
		o.rmempty = false;
		o.password = true;
		o.depends('wan_proto', 'pppoe');

		o = s.taboption('network', form.ListValue, 'lan_proto', _('LAN Mode'));
		o.value('dhcp', _('DHCP client'));
		o.value('static', _('Static address'));
		o.value('none', _('Default'));
		o.defaults = {
			'dhcp':   [{ combo_mode: 'bridge_dhcp' }],
			'static': [{ combo_mode: 'bridge_static' }],
			'none':   [{ combo_mode: /(custom|dhcp_none|pppoe_none)/ }],
		};

		o = s.taboption('network', form.Value, 'lan_ip', _('Node Static IP'),
			_('Static IPv4 address for this node\'s LAN bridge. Must be unique per node, e.g. 192.168.2.2 / .3 / .4'));
		o.datatype = 'ip4addr';
		suggested.SUGGEST_IP && o.value(suggested.SUGGEST_IP,
			suggested.SUGGEST_IP + ' (' + _('detected free address') + ')');
		o.rmempty = false;
		o.retain = true;
		o.depends('combo_mode', 'custom');
		o.depends('lan_proto', 'static');

		o = s.taboption('network', form.Value, 'gateway', _('Gateway / DNS'),
			_('Upstream router IP, used as the default gateway and DNS server for this node'));
		o.datatype = 'ip4addr';
		suggested.GW && o.value(suggested.GW,
			suggested.GW + ' (' + _('detected upstream gateway') + ')');
		o.rmempty = false;
		o.depends('combo_mode', 'custom');
		o.depends('lan_proto', 'static');

		o = s.taboption('network', form.Value, 'netmask', _('Subnet Mask'),
			_('LAN subnet mask for this node, should match the upstream network. e.g. 255.255.255.0'));
		o.datatype = 'ipmask4';
		suggested.MASK && o.value(suggested.MASK,
			suggested.MASK + ' (' + _('detected subnet mask') + ')');
		o.rmempty = false;
		o.depends('combo_mode', 'custom');
		o.depends('lan_proto', 'static');

		o = s.taboption('network', form.ListValue, 'band_mode', _('Backhaul Mode'));
		o.value('1', _('Wired Only'));
		o.value('0', _('Wireless + Wired'));
		o.value('2', _('mesh11sd'));
		o.default = '0';
		o.onchange = function (ev, section_id, value) {
			var li = document.querySelector('[data-tab="mesh11sd"]');
			if (li && li.style.display !== 'none') li.querySelector('a').click();
		};

		o = s.taboption('network', form.Flag, 'enable_usteer', _('Enable usteer Smart Steering'),
			_('Uses usteer to steer clients to the best radio for optimal performance.'));
		o.default = '0';
		o.rmempty = false;
		o.retain = true;
		o.depends('band_mode', /(0|1)/);

		o = s.taboption('network', form.DummyValue, '_usteer_badge', _('Usteer Status'));
		o.depends('enable_usteer', '1');
		o.cfgvalue = function () {
			return E('span', { style: 'display:inline-flex;align-items:center;gap:8px;' }, [
				E('strong', { style: `color:${u_running ? '#02a546ff' : '#FF3B30'};` }, u_running ? _('Running') : _('Stopped'))
			]);
		};
		o.titleref = u_running ? L.url('admin/network/usteer') : '';

		o = s.taboption('wireless', form.Flag, 'band_merge', _('Dual-band Merge'),
			_('Enabled: one SSID/password applied to both 2.4 GHz and 5 GHz %s radios.').format(info.ssid_6g ? ' 6 GHz' : ''));
		o.default = '0';
		o.retain = true;
		o.depends('band_mode', /(0|1)/);

		o = s.taboption('wireless', form.ListValue, 'log_level', _('Hostapd Log Level'),
			_('Global setting for all Wi-Fi radios'));
		o.value('0', _('Verbose Debugging'));
		o.value('1', _('Debugging'));
		o.value('2', _('Informational Messages'));
		o.value('3', _('Notification'));
		o.value('4', _('Warning'));
		o.default = '4';
		o.retain = true;
		o.depends('band_mode', /(0|1)/);

		var BAND_DEFS = [
			{ key: '2g', label: '2.4 GHz', ssid: info.ssid_2g, pass: info.key_2g },
			{ key: '5g', label: '5 GHz',   ssid: info.ssid_5g, pass: info.key_5g },
		];
		if (info.ssid_6g || info.key_6g)
			BAND_DEFS.push({ key: '6g', label: '6 GHz', ssid: info.ssid_6g, pass: info.key_6g });

		BAND_DEFS.forEach(function (band) {
			o = s.taboption('wireless', form.Value, 'ssid_' + band.key, _('%s SSID').format(band.label),
				_('Must exactly match the main router SSID to enable seamless roaming'));
			o.default = band.ssid || 'HomeWiFi';
			o.rmempty = false;
			o.retain = true;
			o.depends('band_merge', '0');

			o = s.taboption('wireless', form.Value, 'key_' + band.key, _('%s WiFi Password').format(band.label),
				_('Encryption: psk2+ccmp (WPA2). Minimum 8 characters.'));
			o.datatype = 'wpakey';
			o.password = true;
			o.rmempty = false;
			o.retain = true;
			o.default = band.pass || '';
			o.depends('band_merge', '0');
		});

		o = s.taboption('wireless', form.Value, 'wifi_ssid', _('WiFi SSID'));
		o.default = info.wifi_ssid;
		o.retain = true;
		o.rmempty = false;
		o.depends('band_merge', '1');

		o = s.taboption('wireless', form.Value, 'wifi_pass', _('WiFi Password'));
		o.datatype = 'wpakey';
		o.password = true;
		o.rmempty = false;
		o.retain = true;
		o.default = info.wifi_pass;
		o.depends('band_merge', '1');

		o = s.taboption('wireless', form.Flag, 'auto_channel', _('Auto Channel'),
			_('Wired-only mode: assign non-overlapping channels automatically by node IP. Disable to keep manually configured channels.'));
		o.default = '1';
		o.retain = true;
		o.depends('band_mode', '1');

		o = s.taboption('mesh', form.RichListValue, 'mesh_radio', _('Mesh Backhaul Band'),
			_('Select the radio band used for the 802.11s mesh backhaul link.'));
		o.value('5g', _('5 GHz'), _('recommended, best throughput'));
		o.value('2g', _('2.4 GHz'), _('longer range, lower throughput'));
		if (info.ssid_6g) o.value('6g', _('6 GHz'));
		o.value('none', _('All bands'), _('all radios participate in the mesh'));
		o.default = '5g';
		o.retain = true;
		o.depends('band_mode', '0');

		o = s.taboption('mesh', widgets.NetworkSelect, 'mesh_network', _('Mesh Network'),
			_('Choose the network(s) you want to attach to this wireless interface or fill out the <em>custom</em> field to define a new network.'));
		o.default = 'lan';
		o.retain = true;
		o.depends('band_mode', '0');

		o = s.taboption('mesh', form.Value, 'mesh_id', _('Mesh ID'));
		o.depends('band_mode', '0');
		o.retain = true;
		o.rmempty = false;
		o.default = info.mesh_id || 'HomeMesh';

		o = s.taboption('mesh', form.Value, 'mesh_pass', _('Mesh Password'));
		o.datatype = 'wpakey';
		o.password = true;
		o.retain = true;
		o.rmempty = false;
		o.default = info.mesh_pass || '';
		o.depends('band_mode', '0');

		o = s.taboption('mesh', form.RichListValue, 'use_batadv', _('Mesh Protocol'));
		o.value('1', _('batman-adv'), _('802.11s backhaul + batadv L2 routing'));
		o.value('0', _('802.11s'), _('native — kernel mesh forwarding'));
		o.default = '0';
		o.depends('band_mode', '0');
		o.retain = true;
		o.onchange = function (ev, section_id, value) {
			var li = document.querySelector('[data-tab="batadv"]');
			if (li && li.style.display !== 'none') li.querySelector('a').click();
		};

		var MeshStatus = uci.get_bool('mesh_node', 'main', 'use_batadv');
		o = s.taboption('mesh', form.Button, '_mesh_status_btn', _('Mesh Status'));
		o.inputtitle = MeshStatus ? _('Mesh Status (batman-adv)') : _('Mesh Status (802.11s)');
		o.depends('band_mode', '0'); o.inputstyle = 'positive';
		o.retain = true;
		o.onclick = function (ev, section_id) {
			var sep = '='.repeat(72), text = '';
			var proto = s.formvalue(section_id, 'batadv_proto') || 'bat0';
			if (MeshStatus) {
				var run = function (args) {
					return fs.exec_direct('/usr/sbin/batctl', args)
						.then(function (r) { return (r || '').trim(); })
						.catch(function (e) { return '(error: ' + (e.message || e) + ')'; });
				};

				return Promise.all([
					run(['meshif', proto, 'mj']),
					run(['meshif', proto, 'hj']),
					run(['meshif', proto, 'nj']),
					run(['meshif', proto, 'oj']),
					run(['meshif', proto, 'statistics'])
				]).then(function (r) {
					var titles = [_('MESH INFO'), _('INTERFACES'), _('NEIGHBORS'), _('ORIGINATORS'), _('STATISTICS')];
					r.forEach(function (out, i) {
						var content = (out || '').trim() || _('No output. please retry in a moment.');
						if (content && i === 4) {
							content = content.split('\n').map(function (l) {
								return l.replace(/^\s*/, '  ');
							}).join('\n');
						} else { try { content = JSON.stringify(JSON.parse(content), null, 2); } catch {} }
						text += `▶ ${titles[i]}\n${sep}\n${content}\n\n`;
					});
					showMeshModal(_('Mesh Status (batman-adv)'), text);
				}).catch(function (e) {
					showMeshModal(_('Mesh Status (batman-adv)'), _('Execution failed: %s').format(e.message || e));
				});
			} else {
				var ifaces = [], cmds = [], sep = '='.repeat(130);
				uci.sections('wireless', 'wifi-iface', function (s) {
					if (s.mode === 'mesh' && s.ifname) {
						ifaces.push(s.ifname);
						cmds.push(
							fs.exec_direct('/usr/sbin/iw', ['dev', s.ifname, 'station', 'dump']),
							fs.exec_direct('/usr/sbin/iw', ['dev', s.ifname, 'mpath', 'dump'])
						);
					}
				});

				if (!ifaces.length)
					return showMeshModal(_('Mesh Status'), _('No active mesh interface found.'));

				return Promise.all(cmds).then(function (r) {
					ifaces.forEach(function (iface, i) {
						var sta = (r[i * 2] || '').trim() || _('(No neighbor nodes connected)');
						var mp = (r[i * 2 + 1] || '').trim();
						if (!mp || mp.split('\n').length <= 1) mp = _('(No mesh paths established)');

						text += `[ ${_('Mesh Interface')}: ${iface} ]\n${sep}\n`;
						text += `▶ ${_('NEIGHBOR STATION DUMP')}:\n${sta}\n${sep}\n`;
						text += `▶ ${_('FORWARDING PATH DUMP (mpath)')}:\n${mp}\n${sep}\n`;
					});
					showMeshModal(_('Mesh Status (802.11s)'), text);
				}).catch(function (e) {
					showMeshModal(_('Mesh Status (802.11s)'), _('Execution failed: %s').format(e.message || e));
				});
			}
		};

		o = s.taboption('batadv', form.Value, 'batadv_proto', _('Batman Device'));
		o.default = 'bat0';
		o.rmempty = false;
		o.titleref = L.url('admin/network/network');
		o.depends('use_batadv', '1');

		o = s.taboption('batadv', form.Value, 'batadv_hardif', _('Batman Interface'));
		o.default = 'batmesh';
		o.rmempty = false;
		o.depends('use_batadv', '1');

		o = batadvopt(s, form.RichListValue, 'routing_algo', '', _('Routing Algorithm'),
			_('All nodes in the same mesh must use the same algorithm.'));
		o.value('BATMAN_IV', _('BATMAN_IV'), _('link quality (recommended)'));
		o.value('BATMAN_V', _('BATMAN_V'), _('throughput based'));
		o.default = 'BATMAN_IV';

		o = batadvopt(s, form.ListValue, 'gw_mode', '', _('Gateway Mode'),
			_('A batman-adv node can either run in server mode (sharing its internet connection with the mesh) or in client mode (searching for the most suitable internet connection in the mesh) or having the gateway support turned off entirely (which is the default setting).'));
		o.value('off', _('Off'));
		o.value('client', _('Client'));
		o.value('server', _('Server'));
		o.default = 'off';

		o = batadvopt(s, form.RichListValue, 'gw_sel_class', { 'gw_mode': 'client' }, _('Gateway Selection Class'));
		o.value('1', _('Fast'),
			_('Prioritize by advertised throughput and link quality. Sticks with the gateway until it disappears.'));
		o.value('2', _('Stable'),
			_('Prioritize by link quality only. Sticks with the gateway until it disappears.'));
		o.value('3', _('Fast Switch'),
			_('Prioritize by link quality only. Switches immediately if a better gateway is found.'));
		o.value('20', _('Late Switch'),
			_('Prioritize by link quality only. Switches only if a better gateway is at least 20 TQ points better.'));
		o.datatype = 'min(1)'; o.default = '20';

		o = batadvopt(s, form.Value, 'gw_bandwidth', { 'gw_mode': 'server' }, _('Gateway Bandwidth'),
			_('Advertised bandwidth for gateway server mode (e.g. 100mbit/20mbit). Download/upload, defaults upload to download/5 if omitted.'));
		o.placeholder = '100mbit/20mbit';

		o = batadvopt(s, form.Flag, 'aggregated_ogms', '', _('Aggregate Originator Messages'),
			_('reduces overhead by collecting and aggregating originator messages in a single packet rather than many small ones'));
		o.default = '0';

		o = batadvopt(s, form.Value, 'orig_interval', '', _('Originator Interval'),
			_('The value specifies the interval (milliseconds) in which batman-adv floods the network with its protocol information.'));
		o.default = '1000';
		o.datatype = 'min(1)';

		o = batadvopt(s, form.Flag, 'ap_isolation', '', _('Access Point Isolation'),
			_('Prevents one wireless client to talk to another. This setting only affects packets without any VLAN tag (untagged packets).'));
		o.default = '0';

		o = batadvopt(s, form.RichListValue, 'batadv_log_level', '', _('Log Level'),
			_('Standard warning/error messages are sent to the kernel log. Additional debug output can be enabled here.'));
		o.value('0', _('Off (none)'));
		o.value('1', _('batman (routing/flooding)'));
		o.value('2', _('routes'));
		o.value('4', _('tt (translation table)'));
		o.value('8', _('bla (bridge loop avoidance)'));
		o.value('16', _('dat (ARP/DAT)'));
		o.value('32', _('mcast (multicast)'));
		o.value('64', _('tp (throughput meter)'));
		o.value('128', _('nc (network coding)'));
		o.value('255', _('all'));
		o.default = '0';

		o = batadvopt(s, form.Flag, 'bonding', '', _('Bonding Mode'),
			_('When running the mesh over multiple WiFi interfaces per node batman-adv is capable of optimizing the traffic flow to gain maximum performance.'));
		o.default = '0';

		o = batadvopt(s, form.Value, 'elp_interval', { 'routing_algo': 'BATMAN_V' }, _('ELP Interval'),
			_('Interval in ms for neighbor probing'));
		o.datatype = 'min(1)';
		o.default = '500';

		o = batadvopt(s, form.Flag, 'bridge_loop_avoidance', '', _('Avoid Bridge Loops'),
			_('In bridged LAN setups it is advisable to enable the bridge loop avoidance in order to avoid broadcast loops that can bring the entire LAN to a standstill.'));
		o.default = '1';

		o = batadvopt(s, form.Flag, 'distributed_arp_table', '', _('Distributed ARP Table'),
			_('When enabled the distributed ARP table forms a mesh-wide ARP cache that helps non-mesh clients to get ARP responses much more reliably and without much delay.'));
		o.default = '1';

		o = batadvopt(s, form.Flag, 'fragmentation', '', _('Fragmentation'),
			_('The hop penalty setting allows to modify batman-adv\'s preference for multihop routes vs. short routes. The value is applied to the TQ of each forwarded OGM, thereby propagating the cost of an extra hop (the packet has to be received and retransmitted which costs airtime)'));
		o.default = '1';

		o = batadvopt(s, form.Value, 'hop_penalty', '', _('Hop Penalty'),
			_('The hop penalty setting allows to modify batman-adv\'s preference for multihop routes vs. short routes. The value is applied to the TQ of each forwarded OGM, thereby propagating the cost of an extra hop (the packet has to be received and retransmitted which costs airtime)'));
		o.datatype = 'range(0,255)';
		o.default = '30';

		o = batadvopt(s, form.Flag, 'multicast_mode', '', _('Multicast Mode'),
			_('Enables more efficient, group aware multicast forwarding infrastructure in batman-adv.'));
		o.default = '1';

		o = batadvopt(s, form.Value, 'multicast_fanout', { 'multicast_mode': '1' }, _('Multicast Fanout'),
			_('Max number of multicast listeners before switching to classic flooding.'));
		o.datatype = 'min(1)';
		o.default = '16';

		o = batadvopt(s, form.Flag, 'network_coding', '', _('Network Coding'),
			_('When enabled network coding increases the WiFi throughput by combining multiple frames into a single frame, thus reducing the needed air time.'));
		o.default = '1';

		o = s.taboption('mesh11sd', form.DummyValue, '_m11_badge', _('mesh11sd Status'));
		o.depends('band_mode', '2');
		o.retain = true;
		o.rawhtml = true;
		o.cfgvalue = function () {
			return E('div', { style: 'display:flex; gap:10px;' }, [
				E('span', { style: 'display:inline-flex;align-items:center;gap:8px;' }, [
					E('strong', { style: `color:${m_running ? '#02a546ff' : '#FF3B30'};` }, m_running ? _('Running') : _('Stopped'))
				]),
				E('div', {
					class: 'btn cbi-button-apply', style: m_running ? '' : 'display:none',
					click: ui.createHandlerFn(this, function () {
						return fs.exec_direct('/usr/sbin/mesh11sd', ['status']).then(function (out) {
							var text = (out || '').trim() || _('No output. please retry in a moment.');
							try { text = JSON.stringify(JSON.parse(out), null, 2) } catch {}
							showMeshModal(_('mesh11sd Status'), text);
						}).catch(function (e) {
							showMeshModal(_('mesh11sd Status'), _('Execution failed: %s').format(e.message));
						});
					})
				}, _('Live Status'))
			]);
		};

		o = s.taboption('mesh11sd', form.SectionValue, '_m11setup', form.NamedSection, 'setup', null);
		o.depends('band_mode', '2');
		o.parse = function (section_id) {
			if (s.formvalue(section_id, 'band_mode') !== '2')
				return true;
			return this.subsection.parse(section_id);
		};
		o.retain = true;
		var ss = o.subsection;
		ss.uciconfig = 'mesh11sd';
		ss.anonymous = true;
		ss.addremove = false;
		ss.tab('basic', _('Basic'));
		ss.tab('advanced', _('Advanced'));

		o = s.taboption('mesh11sd', form.SectionValue, '_m11params', form.NamedSection, 'mesh_params', null, _('Mesh Parameters'));
		o.depends('band_mode', '2');
		o.retain = true;
		o.parse = function (section_id) {
			if (s.formvalue(section_id, 'band_mode') !== '2')
				return true;
			return this.subsection.parse(section_id);
		};
		var ss2 = o.subsection;
		ss2.uciconfig = 'mesh11sd';
		ss2.anonymous = true;
		ss2.addremove = false;
		ss2.isParams = true;

		m11tab = 'basic';
		o = m11opt(ss, form.Flag, 'enabled', '', _('Enable Daemon'));
		o.default = '0';
		o.rmempty = false;
		o.cfgvalue = function (section_id) {
			return uci.get('mesh_node', 'main', 'm11_enable') || '0';
		};
		o.write = function (section_id, value) {
			uci.set('mesh_node', 'main', 'm11_enable', value);
			return this.super('write', [section_id, value]);
		};
		o.remove = function (section_id) {};

		m11tab = 'advanced';
		o = m11opt(ss, form.ListValue, 'debuglevel', '', _('Debug Level'));
		o.value('0', _('Silent'));
		o.value('1', _('Notice'));
		o.value('2', _('Info'));
		o.value('3', _('Debug'));
		o.default = '3';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'checkinterval', '', _('Check Interval (s)'),
			_('How often the daemon dynamically checks and updates the mesh configuration. Minimum 10, smaller values are forced back to 10 by the daemon. Default: 10.'));
		o.datatype = 'min(10)';
		o.placeholder = '10';
		o.optional = true;

		o = m11opt(ss, form.Value, 'loop_interval_delta', '', _('Loop Interval Delta (s)'),
			_('Added to the check interval while a portal is answering, and on a portal node. ' +
			  'Load of at least 0.5 per core adds one delta, at least 1.0 adds two. ' +
			  'Set to 0 to keep every pass at the check interval. Default: 20.'));
		o.datatype = 'uinteger';
		o.placeholder = '20';
		o.optional = true;

		o = m11opt(ss, form.Value, 'interface_timeout', '', _('Interface Timeout (s)'),
			_('Seconds to wait for a wireless interface to become ready. ' +
			  'Minimum 10, smaller values are forced back to 10 by the daemon. Default: 10.'));
		o.datatype = 'min(10)';
		o.placeholder = '10';
		o.optional = true;

		m11tab = 'basic';
		o = m11opt(ss, form.ListValue, 'auto_config', '', _('Auto Config'),
			_('Automatically configure wireless interfaces for the mesh, no manual wireless config needed. ' +
			  'When disabled, the daemon only monitors an existing mesh configuration.<br>' +
			  '<b>Warning:</b> Incorrect manual mesh configuration can soft-brick the router.<br>' +
			  'Mode 2 additionally commits the auto configuration and locks the node into its initial mode; ' +
			  'make sure the upstream connection is active before first boot if it should become a portal. ' +
			  'Revert with: <code>mesh11sd revert_all revert</code>'));
		o.value('0', _('Disabled'));
		o.value('1', _('Enabled'));
		o.value('2', _('Enabled and locked (commit_all)'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'auto_mesh_id', depAuto(), _('Mesh ID Seed'),
			_('Hashed to generate the actual mesh network ID. No spaces. <b>Must match on all nodes.</b> Default: --__'));
		o.placeholder = '--__';
		o.optional = true;
		o.validate = function (section_id, value) {
			if (value && /\s/.test(value))
				return _('Spaces are not allowed.');
			return true;
		};

		o = m11opt(ss, form.Value, 'auto_mesh_key', depAuto(), _('Mesh Encryption Key Seed'),
			_('SHA256-hashed to produce the mesh encryption key. No spaces. <b>Must match on all nodes.</b>'));
		o.password = true;
		o.optional = true;
		o.validate = function (section_id, value) {
			if (value && /\s/.test(value))
				return _('Spaces are not allowed.');
			return true;
		};

		o = m11opt(ss, form.ListValue, 'auto_mesh_band', depAuto(), _('Mesh Band'),
			_('Wireless band used for the mesh backhaul. <b>Must match on all nodes.</b> ' +
			  'Peer and gate nodes track the portal channel regardless of this setting.'));
		if (info.bands.indexOf('2g') >= 0) {
			o.value('2g', _('2.4 GHz (20 MHz)'));
			o.value('2g40', _('2.4 GHz (40 MHz, default)'));
		}
		if (info.bands.indexOf('5g') >= 0)  o.value('5g', _('5 GHz'));
		if (info.bands.indexOf('6g') >= 0)  o.value('6g', _('6 GHz'));
		if (info.bands.indexOf('60g') >= 0) o.value('60g', _('60 GHz'));
		var curBand = uci.get('mesh11sd', 'setup', 'auto_mesh_band');
		if (curBand && !o.keylist.includes(curBand))
			o.value(curBand, curBand);
		o.default = info.bands.indexOf('2g') >= 0 ? '2g40' : info.bands[0];
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'mesh_phy_index', depAuto(), _('Force Radio Index'),
			_('Leave empty for auto-selection. Only needed on devices with multiple radios on the same band (e.g. enter 2 to force phy2).'));
		o.datatype = 'uinteger';
		o.optional = true;

		o = m11opt(ss, form.ListValue, 'mesh_multi_interfaces', depAuto(), _('Multiple Mesh Interfaces'),
			_('Allow more than one mesh interface to be brought up, e.g. on more than one radio. Default: disabled.'));
		o.value('disabled', _('Disabled'));
		o.value('enabled', _('Enabled'));
		o.default = 'disabled';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'auto_mesh_network', '', _('Mesh Firewall Zone'),
			_('Firewall zone used for the mesh, e.g. lan or guest. The zone must exist in the firewall config, otherwise lan is used. ' +
			  'In CPE mode the mesh is forced to the wan zone. May differ per node. Default: lan.'));
		o.placeholder = 'lan';
		o.optional = true;
		o.validate = function (section_id, value) {
			var portal = ss.formvalue('setup', 'portal_detect');
			if (portal !== '3' && (value === 'wan' || value === 'wan6'))
				return _('The wan and wan6 zones are not valid for the mesh network except in CPE mode.');
			return true;
		};

		o = m11opt(ss, form.Value, 'country', depAuto(), _('Country Code'),
			_('Overrides the country code in the wireless config (e.g. CN, US, DE). Defaults to DFS-ETSI if not set.'));
		o.datatype = 'maxlength(2)';
		o.optional = true;
		o.validate = function (section_id, value) {
			if (value && !/^[A-Za-z]{2}$/.test(value))
				return _('Enter a two letter country code.');
			return true;
		};

		o = m11opt(ss, form.Value, 'mesh_basename', depAuto(), _('Mesh Interface Base Name'),
			_('The first 4 alphanumeric characters are used to build the interface name m-&lt;name&gt;-0. ' +
			  'Default: 11s, giving m-11s-0.'));
		o.placeholder = '11s';
		o.datatype = 'maxlength(4)';
		o.optional = true;
		o.validate = function (section_id, value) {
			if (value && !/^[A-Za-z0-9]+$/.test(value))
				return _('Use alphanumeric characters only, maximum 4.');
			return true;
		};

		o = m11opt(ss, form.RichListValue, 'portal_detect', '', _('Node Mode'),
			_('Select the operating mode for this node in the mesh network'));
		o.value('1', _('Auto Detect (Recommended)'),
			_('Automatically detects WAN status:<br/>• WAN available = MRP (Routed Portal)<br/>• No WAN = MPE (Mesh Peer)'));
		o.value('0', _('Forced Routed Portal (MRP)'),
			_('Forces routed portal mode:<br/>• Always provides DHCP/NAT<br/>• Must have WAN connection'));
		o.value('3', _('Client Equipment (CPE)'),
			_('Peer mode, mesh as WAN:<br/>• Creates independent NAT subnet<br/>• Supports multiple IPv6 modes'));
		o.value('4', _('Bridged Portal (MBP)'),
			_('Bridge mode, WAN joins VXLAN:<br/>• No NAT translation<br/>• WAN port added to the vxlan bridge'));
		o.value('5', _('Trunk Peer Node (TPN)'),
			_('Special peer node:<br/>• WAN port is VXLAN endpoint<br/>• Compatible with mode 0/1/4 portals'));
		o.default = '1';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'portal_detect_threshold', depMode(['1', '3', '5']),
			_('Portal Detect Watchdog'),
			_('Number of check intervals a peer node can fail to detect the portal before the watchdog ' +
			  'takes recovery action and eventually reboots the node. 0 = disabled. Default: 5.'));
		o.datatype = 'uinteger';
		o.default = '5';
		o.placeholder = '5';
		o.optional = true;

		o = m11opt(ss, form.ListValue, 'portal_channel', depAuto(), _('Portal Channel (2.4 GHz only)'),
			_('Peer nodes automatically track the portal channel regardless of the mesh band.'));
		o.value('default', _('Use channel from wireless config'));
		o.value('auto', _('Auto select'));
		for (var ch = 1; ch <= 13; ch++)
			o.value(String(ch), _('Channel ') + ch);
		o.default = 'default';

		o = m11opt(ss, form.Value, 'channel_tracking_checkinterval', depMode(['1', '3', '5']),
			_('Channel Tracking Start Interval (s)'),
			_('Minimum interval after which channel tracking begins on peer nodes. ' +
			  'Leave empty for the automatic value: check interval × 8 / 3 (26 s at the default check interval).'));
		o.datatype = 'uinteger';
		o.placeholder = _('auto');
		o.optional = true;

		o = m11opt(ss, form.Flag, 'portal_use_default_ipv4', depMode(['0', '1', '3']),
			_('Use Default IPv4 Address'),
			_('When enabled, the portal node uses the IPv4 address from /etc/config/network. ' +
			  'When disabled, the subnet is auto-calculated from the label MAC address.'));
		o.default = '1';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'mesh_metric_threshold', depMode(['1', '3', '5']),
			_('Portal Selection Hysteresis'),
			_('A candidate portal must beat the current portal by at least this airtime metric delta. Default: 50.'));
		o.datatype = 'uinteger';
		o.placeholder = '50';
		o.optional = true;

		o = m11opt(ss, form.ListValue, 'cpe_mode', depAutoMode(['3']), _('CPE IPv6 Mode'),
			_('Applies only when Node Mode is CPE (3).'));
		o.value('nat66', _('NAT66 (default, compatible with Android)'));
		o.value('prefix_delegation', _('Prefix Delegation'));
		o.value('relay', _('Relay'));
		o.default = 'nat66';
		o.rmempty = false;

		o = m11opt(ss, form.ListValue, 'mesh_gate_enable', '', _('AP Gate'),
			_('Controls whether this node creates a Wi-Fi access point (SSID).'));
		o.value('0', _('Disabled'));
		o.value('1', _('Enabled on all radios'));
		o.value('2', _('Enabled only on radios not shared with mesh'));
		o.default = '1';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'mesh_gate_base_ssid', depGate(), _('AP SSID'),
			_('Base SSID for the access point. Spaces are removed, truncated to 22 chars with suffix enabled, 30 without. ' +
			  'Leave empty to use MeshGate if the wireless config still has the default OpenWrt SSID.'));
		o.datatype = 'maxlength(30)';
		o.optional = true;

		o = m11opt(ss, form.Flag, 'ssid_suffix_enable', depGate().concat([{ 'vtun_enable': '1' }]), _('SSID Suffix'),
			_('Append the last 4 digits of the mesh interface MAC to the SSID to distinguish nodes.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.RichListValue, 'mesh_gate_encryption', depGate(), _('AP Encryption'));
		o.value('0', _('None / OWE transition'));
		o.value('1', _('SAE (WPA3)'));
		o.value('2', _('SAE-Mixed (WPA2+WPA3)'));
		o.value('3', _('WPA2 PSK'));
		o.value('4', _('OWE — Opportunistic Wireless Encryption'));
		o.default = '4';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'mesh_gate_key', depGateKey('mesh_gate_encryption'), _('AP Password'),
			_('Minimum 8 characters. Ignored for None and OWE encryption.'));
		o.password = true;
		o.datatype = 'minlength(8)';
		o.optional = true;

		m11tab = 'advanced';
		o = m11opt(ss, form.Value, 'mesh_path_cost', '', _('Mesh Interface Cost'),
			_('Interface cost of the mesh network. Range 0–65534, 0 disables path cost setting. Default: 65525.'));
		o.datatype = 'range(0,65534)';
		o.placeholder = '65525';
		o.optional = true;

		o = m11opt(ss, form.ListValue, 'mesh_node_mobility_level', '', _('Node Mobility Level'),
			_('Higher levels support faster relative movement between nodes at the cost of more backhaul overhead. Default: 2.'));
		o.value('0', _('Stationary (not recommended)'));
		o.value('1', _('HWMP RTS, AQL, rapid path convergence'));
		o.value('2', _('Up to 1.5 m/s relative velocity (default)'));
		o.value('3', _('Higher mobility (medium)'));
		o.value('4', _('Higher mobility (high)'));
		o.value('5', _('Higher mobility (very high)'));
		o.value('6', _('PA / voice optimised (push-to-talk)'));
		o.default = '2';
		o.rmempty = false;

		o = m11opt(ss, form.Flag, 'mesh_path_stabilisation', '', _('Path Stabilisation'),
			_('Prevents path flapping caused by multipath signal-strength jitter. ' +
			  'Usually not needed when the mobility level is above 0. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'reactive_path_stabilisation_threshold', '',
			_('Reactive Path Stabilisation Threshold'),
			_('Number of check intervals an unstable neighbour path must persist before path stabilisation activates. ' +
			  'Default: 5.'));
		o.datatype = 'min(1)';
		o.placeholder = '5';
		o.optional = true;

		o = m11opt(ss, form.Flag, 'mesh_mac_forced_forwarding', '', _('MAC Forced Forwarding'),
			_('Enable MAC forced forwarding on the mesh interface. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = m11opt(ss, form.Flag, 'gateway_proxy_arp', '', _('Gateway Proxy ARP'),
			_('Enable proxy ARP on the gateway bridge interface. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		var leechConds = [];
		['1', '2'].forEach(function (gate) {
			leechConds.push({ 'mesh_node_mobility_level': '0', 'mesh_gate_enable': gate, 'auto_config': '0' });
			['1', '3', '5'].forEach(function (mode) {
				leechConds.push({ 'mesh_node_mobility_level': '0', 'mesh_gate_enable': gate, 'portal_detect': mode });
			});
		});
		o = m11opt(ss, form.Flag, 'mesh_leechmode_enable', leechConds, _('Leech Mode'),
			_('Node acts as AP only: uses mesh backhaul but does not contribute to routing or forwarding. ' +
			  'Useful when the node is within range of 2+ peer nodes to avoid unstable multi-hop paths. ' +
			  'Valid only with mobility level 0, AP gate enabled and not on a portal node; in Auto Detect mode it has no effect ' +
			  'while the node is acting as portal.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'txpower', '', _('TX Power (dBm)'),
			_('Transmit power for the mesh radio. Values outside the regulatory domain are ignored. ' +
			  'Leave empty for driver/wireless default.'));
		o.datatype = 'uinteger';
		o.optional = true;

		o = m11opt(ss, form.Flag, 'use_default_beacon_interval', '', _('Force Beacon Interval 100'),
			_('Force beacon interval 100 on the mesh radio instead of deriving it from the mobility level. ' +
			  'Some drivers fail if the beacon interval is changed. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'mesh_dtim_period', '', _('Mesh DTIM Period'),
			_('DTIM period in beacon intervals for the mesh interface. ' +
			  'Normally derived dynamically from the mobility level; ' +
			  'some drivers ignore this. Default: 2.'));
		o.datatype = 'uinteger';
		o.placeholder = '2';
		o.optional = true;

		o = m11opt(ss, form.Flag, 'swconfig_mac_skip', '', _('Skip swconfig MAC Walk'),
			_('On swconfig targets, leave bridge and port MAC addresses unchanged. ' +
			  'DSA and switchless boards do not use this option. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.Flag, 'vtun_enable', '', _('Enable VXLAN Tunnel'),
			_('Point-to-multipoint VXLAN tunnel between the portal and all compatible peers. ' +
			  'Requires <b>ip-full</b> and <b>vxlan</b> packages; ignored otherwise. ' +
			  'Enabled by default, except in CPE mode where it is disabled by default.'));
		o.defaults = {
			'0': [{ portal_detect: '3' }],
			'1': [{ portal_detect: /(0|1|4|5)/ }]
		};
		o.default = '0';

		o = m11opt(ss, form.Value, 'tun_id', depVtun(), _('Tunnel ID'),
			_('VXLAN tunnel identifier. Decimal, range 1–16777216 (24-bit). Default: 69.'));
		o.datatype = 'range(1,16777216)';
		o.placeholder = '69';
		o.optional = true;

		o = m11opt(ss, form.Value, 'vtun_ip', depVtun(['0', '1']),
			_('VXLAN Tunnel IPv4 Gateway'),
			_('IPv4 gateway address for the vxlan tunnel bridge. ' +
			  'Active only when this node becomes a portal (mode 0 or 1). Default: auto-generated.'));
		o.datatype = 'ip4addr';
		o.optional = true;

		o = m11opt(ss, form.Value, 'vtun_mask', depVtun(['0', '1']),
			_('VXLAN Tunnel Subnet Mask'),
			_('IPv4 subnet mask for the vxlan tunnel bridge. ' +
			  'Active only when this node becomes a portal (mode 0 or 1). Default: 255.255.255.0.'));
		o.datatype = 'ip4addr';
		o.placeholder = '255.255.255.0';
		o.optional = true;

		o = m11opt(ss, form.Value, 'vtun_path_cost', depVtun(), _('VXLAN Interface Cost'),
			_('Interface cost of the vxlan tunnel network. Range 0–65534, 0 disables path cost setting. Default: 65525.'));
		o.datatype = 'range(0,65534)';
		o.placeholder = '65525';
		o.optional = true;

		o = m11opt(ss, form.Value, 'vtun_base_ssid', depVtun(), _('VXLAN AP SSID'),
			_('Base SSID for the AP attached to the vxlan tunnel. Spaces are removed, truncated to 22 chars with suffix, 30 without. Default: VTunnel.'));
		o.datatype = 'maxlength(30)';
		o.placeholder = 'VTunnel';
		o.optional = true;

		o = m11opt(ss, form.RichListValue, 'vtun_gate_encryption', depVtun(), _('VXLAN AP Encryption'),
			_('Encryption for the AP attached to the vxlan tunnel.'));
		o.value('0', _('None / OWE transition'));
		o.value('1', _('SAE (WPA3)'));
		o.value('2', _('SAE-Mixed (WPA2+WPA3)'));
		o.value('3', _('WPA2 PSK'));
		o.value('4', _('OWE — Opportunistic Wireless Encryption'));
		o.default = '4';
		o.rmempty = false;

		var vtunKeyConds = [];
		['1', '2', '3'].forEach(function (enc) {
			vtunKeyConds.push({ 'vtun_enable': '1', 'vtun_gate_encryption': enc });
		});
		o = m11opt(ss, form.Value, 'vtun_gate_key', vtunKeyConds, _('VXLAN AP Password'),
			_('Encryption key for the vxlan-attached AP. Minimum 8 characters.'));
		o.datatype = 'minlength(8)';
		o.password = true;
		o.optional = true;

		o = m11opt(ss, form.Flag, 'vtun_isolate', depVtun(), _('Isolate VXLAN Clients'),
			_('Block forwarding between the mesh/lan zone and the vxlan zone. ' +
			  'VXLAN clients can then only reach the portal uplink, not the mesh LAN. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.Flag, 'move_ethernet_to_vxlan_bridge', depVtun(['0', '1', '4', '5']),
			_('Move LAN Ethernet Ports to VXLAN Bridge'),
			_('Move physical LAN ethernet ports onto the vxlan trunk bridge. ' +
			  'Not used in CPE mode. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.Flag, 'reboot_on_error', '', _('Reboot on Error'),
			_('Reboot the node when the watchdog detects IPv4 communication failure with the portal. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = m11opt(ss, form.Flag, 'stop_on_error', '', _('Stop on Error (overrides Reboot on Error)'),
			_('When the watchdog detects a portal communication failure, the daemon goes idle instead of rebooting. ' +
			  'Useful for nodes without a reset button. Takes priority over Reboot on Error.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.Flag, 'watchdog_nonvolatile_log', '', _('Watchdog Non-volatile Log (debug only)'),
			_('<b>Warning:</b> Writes watchdog actions to non-volatile storage (/mesh11sd_log/mesh11sd.log). ' +
			  'Leaving this enabled long-term may cause irreparable flash wear and consume storage. ' +
			  '<b>Disable immediately after debugging.</b>'));
		o.default = '0';
		o.rmempty = false;

		m11tab = 'basic';
		o = m11opt(ss, form.Flag, 'apmond_enable', '', _('Enable AP Monitor (apmond)'),
			_('Collects AP interface data from this node and sends it to the portal. ' +
			  'Requires uhttpd and px5g-mbedtls (or luci-ssl) packages. Default: enabled.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.Flag, 'luci_hijack', depAuto(), _('LuCI Hijack'),
			_('Allow mesh11sd to replace the LuCI CGI with its own portal page. ' +
			  'Disable to keep the original LuCI interface. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;
		o.cfgvalue = function () {
			return uci.get('mesh_node', 'main', 'luci_hijack') || '0';
		};
		o.write = function (section_id, value) {
			uci.set('mesh_node', 'main', 'luci_hijack', value);
		};
		o.remove = function () {
			uci.unset('mesh_node', 'main', 'luci_hijack');
		};

		m11tab = 'advanced';
		o = m11opt(ss, form.Value, 'apmond_cgi_dir', depMode(['0', '1', '4']),
			_('apmond CGI Directory'),
			_('Path for apmond CGI scripts when this node becomes a portal. Default: /www/cgi-bin.'));
		o.placeholder = '/www/cgi-bin';
		o.optional = true;

		o = m11opt(ss, form.Flag, 'apmon_verbose_debug_enable',
			[{ 'apmond_enable': '1' }], _('apmon Verbose Debug Log'),
			_('Enable verbose apmon debug logging, readable with the mesh11sd read_log command. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'log_mountpoint', '', _('Log Mountpoint'),
			_('Storage mountpoint for the mesh11sd logging system; a mesh11sd subdirectory is created there. ' +
			  'Do not use system flash, it will cause premature flash failure. Default: /tmp.'));
		o.placeholder = '/tmp';
		o.optional = true;

		o = m11opt(ss, form.Value, 'max_log_entries', '', _('Max Log Entries'),
			_('Number of rolling log entries kept, shown by the read_log command. Default: 500.'));
		o.datatype = 'uinteger';
		o.placeholder = '500';
		o.optional = true;

		o = m11opt(ss, form.ListValue, 'odhcpd_log_level', '', _('odhcpd Log Level'),
			_('Log level for monitoring IPv6 DHCP/RA. Default: Error.'));
		o.value('0', _('Emergency'));
		o.value('1', _('Alert'));
		o.value('2', _('Critical'));
		o.value('3', _('Error'));
		o.value('4', _('Warning'));
		o.value('5', _('Notice'));
		o.value('6', _('Info'));
		o.value('7', _('Debug'));
		o.default = '3';
		o.rmempty = false;

		o = m11opt(ss, form.ListValue, 'wpad_debuglevel', '', _('wpad Debug Level'),
			_('wpa_supplicant verbosity via the wpad init script. Default: Warning.'));
		o.value('0', _('Quiet'));
		o.value('1', _('Error'));
		o.value('2', _('Warning'));
		o.value('3', _('Info'));
		o.value('4', _('Debug'));
		o.value('5', _('Excessive'));
		o.default = '2';
		o.rmempty = false;

		o = m11opt(ss, form.Value, 'mesh_backhaul_led', '', _('Mesh Backhaul LED'),
			_('LED is solid when the mesh interface is up; switches to Linux heartbeat when peers are connected. ' +
			  'Set to <b>none</b> to disable, or enter an LED name from /sys/class/leds/ (e.g. blue:run). ' +
			  'Default: auto (uses power/system LED).'));
		o.placeholder = 'auto';
		o.optional = true;

		o = m11opt(ss, form.Flag, 'manage_opennds_startup', '', _('Manage openNDS Startup'),
			_('If openNDS is installed, mesh11sd manages its startup and synchronises nft rulesets. ' +
			  'Disabling may cause crash loops because the openNDS gateway interface may not be ready in time. ' +
			  'Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = m11opt(ss, form.Flag, 'connect_show_all', '', _('Connect: Show All Nodes'),
			_('When listing nodes with mesh11sd connect, also include reachable island meshes. ' +
			  'When disabled, only nodes in this contiguous mesh are listed. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = m11opt(ss2, form.Flag, 'mesh_fwding', '', _('Mesh Forwarding'),
			_('Forward traffic for other mesh nodes. Forced off in Leech Mode. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = m11opt(ss2, form.Flag, 'mesh_gate_announcements', '', _('Gate Announcements'),
			_('Announce this node as a mesh gate. Forced off when AP gate is disabled or in Leech Mode. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = m11opt(ss2, form.Value, 'mesh_rssi_threshold', '', _('RSSI Threshold (dBm)'),
			_('Minimum signal strength required to establish a peer link. Range: -100 to 0. Default: -63.'));
		o.datatype = 'range(-100,0)';
		o.optional = true;
		o.placeholder = '-63';

		o = m11opt(ss2, form.Value, 'mesh_max_peer_links', '', _('Max Peer Links'),
			_('Maximum number of peer links allowed per node. Default: 16.'));
		o.datatype = 'uinteger';
		o.optional = true;
		o.placeholder = '16';

		o = m11opt(ss2, form.Value, 'mesh_retry_timeout', '', _('Retry Timeout (ms)'),
			_('HWMP path request retry timeout. Default: 255.'));
		o.datatype = 'uinteger';
		o.optional = true;
		o.placeholder = '255';

		o = m11opt(ss2, form.Value, 'mesh_confirm_timeout', '', _('Confirm Timeout (ms)'),
			_('HWMP path confirmation timeout. Default: 255.'));
		o.datatype = 'uinteger';
		o.optional = true;
		o.placeholder = '255';

		o = m11opt(ss2, form.Value, 'mesh_holding_timeout', '', _('Holding Timeout (ms)'),
			_('HWMP path holding timeout. Default: 255.'));
		o.datatype = 'uinteger';
		o.optional = true;
		o.placeholder = '255';

		o = m11opt(ss2, form.Value, 'mesh_plink_timeout', '', _('Peer Link Timeout (ms)'),
			_('Peer link inactivity timeout. Default: 500.'));
		o.datatype = 'uinteger';
		o.optional = true;
		o.placeholder = '500';

		o = m11opt(ss2, form.ListValue, 'mesh_hwmp_rootmode', '', _('HWMP Root Mode'),
			_('Proactive path announcement mode. Default: disabled.'));
		o.value('0', _('Disabled'));
		o.value('1', _('Proactive RANN, no reply'));
		o.value('2', _('Proactive RANN, reply'));
		o.value('3', _('Proactive PREQ, no reply'));
		o.value('4', _('Proactive PREQ, reply'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(ss2, form.Value, 'mesh_hwmp_root_interval', '', _('HWMP Root Interval (ms)'),
			_('Interval between proactive path announcements. Default: 5000.'));
		o.datatype = 'uinteger';
		o.optional = true;
		o.placeholder = '5000';

		o = m11opt(ss2, form.Value, 'mesh_hwmp_active_path_to_root_timeout', '', _('HWMP Path to Root Timeout (ms)'),
			_('Active path to root timeout. Default: 6000.'));
		o.datatype = 'uinteger';
		o.optional = true;
		o.placeholder = '6000';

		o = s.taboption('deploy', form.Value, 'sub_pass', _('Child Node Password'),
			_('Root password (SSH) of the child node to deploy. Leave empty if none. Saved on this node.'));
		o.password = true;
		o.retain = true;
		o.depends({ role: 'controller' });
		o.renderWidget = function (section_id, option_index, cfgvalue) {
			let node = form.Value.prototype.renderWidget.apply(this, arguments);
			(node.querySelector('.control-group') || node).appendChild(
				E('button', {
					'class': 'btn cbi-button-apply', 'title': _('Save'),
					'click': ui.createHandlerFn(this, function () {
						var pass = s.formvalue('main', 'sub_pass') || '';
						return fs.write('/tmp/mesh_deploy_pass', pass).then(() =>
							fs.exec('/bin/sh', [ '-c',
								`uci set mesh_node.main.sub_pass="$(cat /tmp/mesh_deploy_pass)";
								uci commit mesh_node` ]));
					}, this.option)
				}, _('Save')));
			return node;
		};

		o = s.taboption('deploy', form.Button, '_scan_btn', _('Child Routers'),
			_('Add new routers one at a time. Deployed routers can sync the current settings individually or all at once.'));
		o.inputtitle = _('Add/Sync Router');
		o.inputstyle = 'positive';
		o.retain = true;
		o.depends({ role: 'controller' });
		o.onclick = function (ev, section_id) {
			var self = this;
			var pass = s.formvalue(section_id, 'sub_pass') || '';
			var footer = E('div', { 'class': 'button-row' });
			var nodes = [], busyAll = false;
			var table = E('table', { 'class': 'table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th', 'style': 'width:27%' }, _('Node')),
					E('th', { 'class': 'th', 'style': 'width:17%' }, _('Temp IP')),
					E('th', { 'class': 'th', 'style': 'width:20%' }, _('Suggested IP')),
					E('th', { 'class': 'th', 'style': 'width:11%' }, _('Status')),
					E('th', { 'class': 'th cbi-section-actions', 'style': 'width:25%' }, _('Actions'))
				])
			]);

			function pendingNodes() {
				return nodes.filter(function (n) {
					return n.SOURCE !== 'current' && !/^✓/.test(n.state || '');
				});
			}

			function badPendingIP() {
				return pendingNodes().some(function (n) {
					var p = n.SUGGEST_IP.split('.');
					return p.length !== 4 || p.some(function (o) {
						return !/^\d+$/.test(o) || +o > 255;
					}) || p[3] === '0' || p[3] === '255' ||
					nodes.some(function (o) {
						return o !== n && (o.SUGGEST_IP === n.SUGGEST_IP ||
							o.TEMP_IP === n.SUGGEST_IP);
					});
				});
			}

			function render(placeholder) {
				busyAll = nodes.some(function (n) {
					return !!n.state && !/^[✓✗]/.test(n.state);
				});
				var rows = nodes.map(function (n) {
					var cur = n.SOURCE === 'current';
					var busy = !!n.state && !/^[✓✗]/.test(n.state);
					var dup = !cur && nodes.some(function (o) {
						return o !== n && o.SUGGEST_IP === n.SUGGEST_IP;
					});
					return [
						E('div', {}, [
							E('span', { 'style': 'font-size:15px;font-weight:600;color:#333;white-space:nowrap' },
								[ document.createTextNode(n.HOST) ]),
							E('br'),
							E('small', { 'style': 'white-space:nowrap' }, [ document.createTextNode(n.MAC || '') ])
						]),
						E('div', { 'style': 'white-space:nowrap' }, [
							document.createTextNode(n.TEMP_IP),
							E('br'),
							E('small', {}, [ document.createTextNode(
								cur ? '' : _('Port') + ': ' + n.SOURCE.toUpperCase()) ])
						]),
						cur ? document.createTextNode(n.SUGGEST_IP) : E('input', {
							'value': n.SUGGEST_IP,
							'style': 'width:100%;max-width:130px;box-sizing:border-box;font-size:13px;padding:4px 6px' + (dup ? ';border-color:#d32f2f' : ''),
							'title': _('Available IP detected, custom IP must be unused'),
							'input': function (ev) {
								n.SUGGEST_IP = ev.target.value.trim();
								table.querySelectorAll('input').forEach(function (inp) {
									var d = nodes.filter(function (o) {
										return o.SUGGEST_IP === inp.value.trim();
									}).length > 1;
									inp.style.borderColor = d ? '#d32f2f' : '';
									var btn = inp.closest('tr').querySelector('button');
									if (btn && !btn.classList.contains('spinning')) btn.disabled = busyAll || d;
								});
								var all = footer.querySelector('.deploy-all');
								if (all) {
									var bad = badPendingIP() || busyAll;
									all.disabled = bad;
									all.style.opacity = bad ? '.45' : '';
								}
							}
						}),
						E('span', { 'style': 'font-size:12px;padding:2px 6px;border-radius:10px;white-space:nowrap;' +
							(/^✗/.test(n.state || '') ? 'color:#d32f2f;background:#ffebee' : 'color:#4caf50;background:#e8f5e9') },
							/^[✓✗]/.test(n.state || '') ? n.state.slice(2) : cur ? _('Deployed') : _('Ready')),
						E('div', { 'class': 'cbi-section-actions', 'style': 'display:flex;gap:6px;flex-wrap:nowrap' }, [
							/^✓/.test(n.state || '') ? '' : E('button', {
								'class': 'btn cbi-button-apply' + (busy ? ' spinning' : ''),
								'style': 'flex:1 1 0;min-width:0;padding-left:2px;padding-right:2px;white-space:nowrap;font-size:13px' +
									(dup ? ';opacity:.45' : ''),
								'disabled': (busyAll || dup) ? true : null,
								'click': ui.createHandlerFn(self, deploy, n)
							}, n.state || (cur ? _('Sync') : _('Deploy'))),
							busy ? '' : E('a', {
								'class': 'btn', target: '_blank', href: 'http://' + n.TEMP_IP + '/',
								'style': 'flex:' + (/^✓/.test(n.state || '') ? '1 1 0' : '0 0 52px') +
									';padding-left:4px;padding-right:4px;display:flex;align-items:center;justify-content:center;box-sizing:border-box;white-space:nowrap;font-size:13px'
							}, _('Open'))
						])
					];
				});

				cbi_update_table(table, rows,
					E('em', { 'class': 'spinning' }, placeholder || _('No child node found.')));

				var curNodes = nodes.filter(function (n) {
					return n.SOURCE === 'current' && !/^✓/.test(n.state || '');
				});
				var pending = pendingNodes();
				var badIP = badPendingIP();
				footer.innerHTML = '';
				if (curNodes.length > 1)
					footer.appendChild(E('button', {
						'class': 'btn cbi-button-apply',
						'style': busyAll ? 'opacity:.45' : '',
						'disabled': busyAll ? true : null,
						'click': ui.createHandlerFn(self, batch, curNodes, true)
					}, _('Sync All (%d)').format(curNodes.length)));
				if (pending.length > 1)
					footer.appendChild(E('button', {
						'class': 'btn cbi-button-apply deploy-all',
						'style': 'margin-right:auto' + ((badIP || busyAll) ? ';opacity:.45' : ''),
						'disabled': (badIP || busyAll) ? true : null,
						'click': ui.createHandlerFn(self, batch, pending, true)
					}, _('Deploy All (%d)').format(pending.length)));
				footer.appendChild(E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')));
			}

			function scan(retry) {
				var old = nodes;
				function again() {
					if (!(retry > 0)) return false;
					nodes = old;
					render();
					setTimeout(function () { scan(retry - 1); }, 3000);
					return true;
				}
				return fs.write('/tmp/mesh_deploy_pass', pass).then(function () {
					return fs.exec('/usr/sbin/mesh-deploy', [ 'list' ]);
				}).then(function (r) {
					var data = null;
					try { data = JSON.parse(r.stdout || ''); } catch (e) {}
					if (!data || !Array.isArray(data.nodes)) {
						if (again()) return;
						nodes = [];
						render(((r.stdout || '') + (r.stderr || '')).trim() || _('No child node found.'));
						return;
					}
					var done = {};
					old.forEach(function (o) {
						if (/^✓/.test(o.state || '')) done[o.MAC] = o;
					});
					nodes = data.nodes;
					nodes.forEach(function (o) {
						o.SUGGEST_IP = o.SUGGEST_IP || o.TEMP_IP;
						if (done[o.MAC]) o.state = done[o.MAC].state;
					});
					var missing = Object.keys(done).filter(function (mac) {
						return !nodes.some(function (o) { return o.MAC === mac; });
					});
					if (missing.length && retry > 0) {
						missing.forEach(function (mac) { nodes.push(done[mac]); });
						render();
						setTimeout(function () { scan(retry - 1); }, 3000);
						return;
					}
					render((r.stderr || '').trim() || null);
				}).catch(function (e) {
					if (again()) return;
					nodes = [];
					render(_('Execution failed: %s').format(e.message || e));
				});
			}

			function deploy(n, skipScan, quiet) {
				var cur = n.SOURCE === 'current';
				n.state = cur ? _('Syncing') : _('Deploying');
				render();
				return fs.exec('/usr/sbin/mesh-deploy',
					[ 'deploy', n.TEMP_IP, n.SUGGEST_IP ]).then(function (r) {
					if (r.code !== 0) {
						n.state = quiet ? '✗ ' + (cur ? _('Sync failed') : _('Deploy failed')) : '';
						render();
						if (!quiet)
							showMeshModal(cur ? _('Sync') : _('Deploy'),
								((r.stdout || '') + (r.stderr || '')).trim() || _('Deploy failed.'), null);
						return false;
					}
					var m = (r.stdout || '').match(/lan_ip=([0-9.]+)/);
					if (m) n.SUGGEST_IP = m[1];
					n.state = '✓ ' + (cur ? _('Sync successful') : _('Deploy successful'));
					n.TEMP_IP = n.SUGGEST_IP;
					n.SOURCE = 'current';
					render();
					if (!skipScan) setTimeout(function () { scan(10); }, 3000);
					return true;
				}).catch(function (e) {
					n.state = quiet ? '✗ ' + (cur ? _('Sync failed') : _('Deploy failed')) : '';
					render();
					if (!quiet)
						showMeshModal(cur ? _('Sync') : _('Deploy'), _('Execution failed: %s').format(e.message || e), null);
					return false;
				});
			}

			function batch(list, quiet) {
				return list.reduce(function (p, n) {
					return p.then(function () { return deploy(n, true, quiet); });
				}, Promise.resolve()).then(function () {
					setTimeout(function () { scan(10); }, 3000);
				});
			}

			var modal = ui.showModal(_('Child Nodes'), [ table, footer ]);
			if (modal) {
				modal.style.width = '92vw';
				modal.style.maxWidth = '780px';
			}
			render(_('Scanning for child nodes...'));
			return scan();
		};

		o = s.taboption('other', form.Value, 'hostname', _('Hostname'));
		o.datatype = 'hostname';
		if (info.lanMac) o.default = 'OpenWrt-' + info.lanMac.replace(/:/g, '').slice(-6).toUpperCase();

		o = s.taboption('other', form.MultiValue, 'init', _('Disabled Services'),
			_('Services selected here will be stopped and disabled on save'));
		var initOpt = o;
		var PROTECTED = new Set([
			'boot', 'bootcount', 'bridger', 'cron', 'done', 'dropbear', 'fstab',
			'gpio_switch', 'led', 'log', 'mesh11sd', 'mesh_node', 'network',
			'openssl', 'packet_steering', 'radius', 'rpcd', 'sysctl', 'sysfixtime',
			'sysntpd', 'system', 'ttyd', 'ubihealthd', 'ucitrack', 'uhttpd',
			'umount', 'urandom_seed', 'urngd', 'usteer', 'wpad'
		]);
		fs.list('/etc/init.d').then(function (entries) {
			entries
				.filter(function (e) { return e.name[0] !== '.' && !PROTECTED.has(e.name); })
				.map(function (e) { return e.name; })
				.sort()
				.forEach(function (name) { initOpt.value(name, name); });
		});

		o = s.taboption('other', form.Button, '_restore_btn', _('Restore First-use Config'),
			_('Restore the backup configs from first use, clear all mesh_node settings and reboot.'));
		o.inputtitle = _('Restore and Reboot');
		o.inputstyle = 'negative';
		o.onclick = function (ev, section_id) {
			var oldIp = uci.get('mesh_node', 'main', 'old_lan_ip');
			var oldAddr = oldIp ? oldIp.split('/')[0] : null;
			ui.showModal(_('Restore First-use Config'), [
				E('p', { 'class': 'alert-message error' },
					_('All mesh_node settings will be cleared and the first-use backup configs restored. The device will reboot.')),
				oldAddr ? E('p', _('After reboot, the LAN IP will return to %s. Please reconnect and open LuCI at that address.').format(oldAddr)) : '',
				E('div', { 'class': 'button-row' }, [
					E('button', {
						'class': 'btn cbi-button-negative',
						'click': ui.createHandlerFn(this, function () {
							ui.showModal(_('Restoring'), [
								E('p', { 'class': 'spinning' }, _('Restoring backup configs and rebooting...'))
							]);
							return fs.exec('/etc/init.d/mesh_node', ['restore']).catch(function () {});
						})
					}, _('Restore and Reboot')),
					E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel'))
				])
			]);
		};

		var origParse = m.parse.bind(m);
		m.parse = function () {
			var enabled = s.formvalue('main', 'enabled');
			var proto = s.formvalue('main', 'batadv_proto');
			var hardif = s.formvalue('main', 'batadv_hardif');
			var use_batadv = s.formvalue('main', 'use_batadv');
			var band_mode = s.formvalue('main', 'band_mode');

			function migrate(oldName, newName, defaults) {
				if (!newName) return;
				var renamed = oldName && oldName !== newName;
				var oldSection = oldName ? uci.get('network', oldName) : null;
				if (!uci.get('network', newName)) {
					uci.add('network', 'interface', newName);
					if (renamed && oldSection) {
						for (var key in oldSection) {
							if (key.charAt(0) === '.') continue;
							uci.set('network', newName, key, oldSection[key]);
						}
					} else {
						for (var k in defaults) uci.set('network', newName, k, defaults[k]);
					}
				}
				if (renamed && oldSection) uci.remove('network', oldName);
			}

			var oldProto = uci.get('mesh_node', 'main', 'batadv_proto');
			var oldHardif = uci.get('mesh_node', 'main', 'batadv_hardif');

			if (enabled === '1' && use_batadv === '1' && band_mode !== '1' && band_mode !== '2') {
				migrate(oldProto, proto, { proto: 'batadv', multipath: 'off' });
				migrate(oldHardif, hardif, { proto: 'batadv_hardif', mtu: '2304', multipath: 'off' });
				if (proto && hardif) uci.set('network', hardif, 'master', proto);
			}
			return origParse();
		};
		this.opt = s;
		return m.render();
	},

	handleSaveApply: function(ev, mode) {
		var opt = this.opt;
		var val = function(name) { return opt.formvalue(name); };
		var is_band_mode = val('band_mode') === '0';
		var newIp = val('lan_proto') === 'static' ? val('lan_ip') : '';
		var ipChanged = !!(newIp && newIp !== window.location.hostname);

		return this.handleSave(ev).then(function() {
			ui.changes.apply(ipChanged ? false : (mode == '0'));

			if (ipChanged)
				window.setTimeout(function() { ui.awaitReconnect(newIp); }, is_band_mode ? 5000 : 1500);
		});
	}
});
