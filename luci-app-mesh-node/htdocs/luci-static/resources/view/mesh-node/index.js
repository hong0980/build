'use strict';
'require fs';
'require ui';
'require uci';
'require rpc';
'require view';
'require form';
'require tools.widgets as widgets';

var callIfaceDump = rpc.declare({
	object: 'network.interface',
	method: 'dump',
	expect: { interface: [] }
});

var callNetdevs = rpc.declare({
	object: 'luci-rpc',
	method: 'getNetworkDevices',
	expect: { '': {} }
});

var callLuciWirelessDevices = rpc.declare({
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

function showMeshModal(title, text) {
	var PRE_STYLE = 'background:#1a1a1a;color:#dbe1e5;border-radius:4px;font-size:12px;' +
		'line-height:1.5;white-space:pre;overflow-x:auto;overflow-y:auto;max-height:70vh;' +
		'box-sizing:border-box;padding:10px;min-height:calc(1.5em * 10 + 20px);';

	var dlg = ui.showModal(_(title), [
		E('pre', { style: PRE_STYLE }, text),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Close'))
		])
	]);

	dlg.style.minWidth = getComputedStyle(dlg).width;
	dlg.style.maxWidth = '90vw';
	dlg.style.width = 'max-content';

	return dlg;
}

function m11opt(s, widget, name, section, conditions = '', title, desc) {
	var o = s.taboption('mesh11sd', widget, name, title, desc);
	o.uciconfig = 'mesh11sd'; o.ucisection = section || 'setup';
	o.ucioption = name;

	var base = { 'mesh_node.main.band_mode': '2' };
	(Array.isArray(conditions) ? conditions : [conditions]).forEach(function (cond) {
		o.depends(Object.assign({}, base, cond || {}));
	});

	return o;
}

function batadvopt(s, widget, name, conditions = '', title, desc) {
	var o = s.taboption('batadv', widget, name, title, desc);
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

function usteeropt(s, widget, name, title, desc) {
	var o = s.taboption('usteer', widget, name, title, desc);
	o.depends('mesh_node.main.enable_usteer', '1');
	o.uciconfig = 'usteer'; o.ucisection = '@usteer[0]';
	o.ucioption = name;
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
						lanProto: '', wanIfname: '', wanMac: '', wanProto: ''
					};
					Object.keys(wifiDevs).forEach(function (rn) {
						var dev = wifiDevs[rn] || {};
						var band = dev.config?.band || '';
						var interfaces = dev.interfaces || {};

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
				.then(function (r) { return r.code === 0; }),
			fs.exec('/etc/init.d/usteer', ['running'])
				.then(function (r) { return r.code === 0; }),
			uci.load('mesh_node'),
			uci.load('wireless'),
			uci.load('network')
		]);
	},

	render: function ([info, m_running, u_running]) {
		var m, s, o;
		m = new form.Map('mesh_node', _('AP + Mesh Deployment'),
			_("Quickly create a Mesh. <span style='color: red;'><b>All mesh child nodes must be exactly identical.</b></span>"));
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
		s.tab('usteer', _('Usteer Settings'));
		s.tab('other', _('Other'));

		o = s.taboption('network', form.Flag, 'enabled', _('Enable'));
		o.default = '0';
		o.rmempty = false;

		o = s.taboption('network', form.RichListValue, 'combo_mode', _('Network Mode'));
		Object.keys(COMBO_MODES).forEach(function (k) {
			o.value(k, _(COMBO_MODES[k].label), _(COMBO_MODES[k].desc));
		});
		o.default = 'bridge_static';
		o.onchange = function (ev, section_id, value) {
			var combo = COMBO_MODES[value];
			var lEl = s.getUIElement(section_id, 'lan_proto');
			if (lEl) lEl.setValue(combo.lan_proto);
			var wEl = s.getUIElement(section_id, 'wan_proto');
			if (wEl) wEl.setValue(combo.wan_proto);
		};

		o = s.taboption('network', form.ListValue, 'wan_proto', _('WAN Protocol'));
		o.value('bridge', _('Bridge to LAN'));
		o.value('pppoe', _('PPPoE'));
		o.value('dhcp', _('Default'));
		o.defaults = {
			'pppoe': [{ combo_mode: 'pppoe_none' }],
			'dhcp': [{ combo_mode: /(custom|dhcp_none)/ }],
			'bridge': [{ combo_mode: /(bridge_dhcp|bridge_static)/ }]
		};
		o.rmempty = false;

		o = s.taboption('network', form.Value, 'pppoe_user', _('PPPoE Username'));
		o.datatype = 'minlength(1)'; o.rmempty = false;
		o.depends('wan_proto', 'pppoe');

		o = s.taboption('network', form.Value, 'pppoe_pass', _('PPPoE Password'));
		o.datatype = 'minlength(1)'; o.rmempty = false; o.password = true;
		o.depends('wan_proto', 'pppoe');

		o = s.taboption('network', form.ListValue, 'lan_proto', _('LAN Mode'));
		o.value('dhcp', _('DHCP client'));
		o.value('static', _('Static address'));
		o.value('none', _('Default'));
		o.defaults = {
			'dhcp': [{ combo_mode: 'bridge_dhcp' }],
			'static': [{ combo_mode: 'bridge_static' }],
			'none': [{ combo_mode: /(custom|dhcp_none|pppoe_none)/ }],
		};

		o = s.taboption('network', form.Value, 'lan_ip', _('Node Static IP'),
			_('Static IPv4 address for this node\'s LAN bridge. Must be unique per node, e.g. 192.168.2.2 / .3 / .4'));
		o.datatype = 'ip4addr'; o.rmempty = false;
		o.depends('combo_mode', 'custom');
		o.depends('lan_proto', 'static');

		o = s.taboption('network', form.Value, 'gateway', _('Gateway / DNS'),
			_('Upstream router IP, used as the default gateway and DNS server for this node'));
		o.datatype = 'ip4addr'; o.rmempty = false;
		o.depends('combo_mode', 'custom');
		o.depends('lan_proto', 'static');

		o = s.taboption('network', form.RichListValue, 'band_mode', _('Backhaul Mode'));
		o.value('0', _('Wireless + Wired'), _(''));
		o.value('1', _('Wired Only'), _(''));
		o.value('2', _('mesh11sd'), _(''));
		o.default = '0';

		o = s.taboption('wireless', form.Flag, 'band_merge', _('Dual-band Merge'),
			_('Enabled: one SSID/password applied to both 2.4 GHz and 5 GHz %s radios.').format(info.ssid_6g ? ' 6 GHz' : ''));
		o.default = '0';
		o.depends('band_mode', /(0|1)/);

		o = s.taboption('wireless', form.ListValue, 'log_level', _('Hostapd Log Level'),
			_('Global setting for all Wi-Fi radios'));
		o.value('0', _('Verbose Debugging'));
		o.value('1', _('Debugging'));
		o.value('2', _('Informational Messages'));
		o.value('3', _('Notification'));
		o.value('4', _('Warning'));
		o.default = '4';
		o.depends('band_mode', /(0|1)/);

		var BAND_DEFS = [
			{ key: '2g', label: '2.4 GHz', ssid: info.ssid_2g, pass: info.key_2g },
			{ key: '5g', label: '5 GHz', ssid: info.ssid_5g, pass: info.key_5g },
		];
		if (info.ssid_6g || info.key_6g)
			BAND_DEFS.push({ key: '6g', label: '6 GHz', ssid: info.ssid_6g, pass: info.key_6g });

		BAND_DEFS.forEach(function (band) {
			o = s.taboption('wireless', form.Value, 'ssid_' + band.key, _('%s SSID').format(band.label),
				_('Must exactly match the main router SSID to enable seamless roaming'));
			o.default = band.ssid || 'HomeWiFi';
			o.rmempty = false;
			o.depends('band_merge', '0');

			o = s.taboption('wireless', form.Value, 'key_' + band.key, _('%s WiFi Password').format(band.label),
				_('Encryption: psk2+ccmp (WPA2). Minimum 8 characters.'));
			o.datatype = 'wpakey';
			o.password = true;
			o.rmempty = false;
			o.default = band.pass || '';
			o.depends('band_merge', '0');
		});

		o = s.taboption('wireless', form.Value, 'wifi_ssid', _('WiFi SSID'));
		o.default = info.wifi_ssid;
		o.rmempty = false; o.depends('band_merge', '1');

		o = s.taboption('wireless', form.Value, 'wifi_pass', _('WiFi Password'));
		o.datatype = 'wpakey'; o.password = true;
		o.rmempty = false; o.default = info.wifi_pass;
		o.depends('band_merge', '1');

		o = s.taboption('mesh', form.RichListValue, 'mesh_radio', _('Mesh Backhaul Band'),
			_('Select the radio band used for the 802.11s mesh backhaul link.'));
		o.value('5g', _('5 GHz'), _('recommended, best throughput'));
		o.value('2g', _('2.4 GHz'), _('longer range, lower throughput'));
		if (info.ssid_6g) o.value('6g', _('6 GHz'));
		o.value('none', _('All bands'), _('all radios participate in the mesh'));
		o.default = '5g';
		o.depends('band_mode', '0');

		o = s.taboption('mesh', widgets.NetworkSelect, 'mesh_network', _('Mesh Network'),
			_('Choose the network(s) you want to attach to this wireless interface or fill out the <em>custom</em> field to define a new network.'));
		o.default = 'lan';
		o.depends('band_mode', '0');

		o = s.taboption('mesh', form.Value, 'mesh_id', _('Mesh ID'));
		o.depends('band_mode', '0');
		o.default = info.mesh_id || 'HomeMesh'; o.rmempty = false;

		o = s.taboption('mesh', form.Value, 'mesh_pass', _('Mesh Password'));
		o.datatype = 'wpakey'; o.password = true;
		o.depends('band_mode', '0');
		o.rmempty = false; o.default = info.mesh_pass || '';

		o = s.taboption('mesh', form.RichListValue, 'use_batadv', _('Mesh Protocol'));
		o.value('0', _('802.11s'), _('native — kernel mesh forwarding'));
		o.value('1', _('batman-adv'), _('802.11s backhaul + batadv L2 routing'));
		o.default = '0';
		o.depends('band_mode', '0');
		o.onchange = function (ev, section_id, value) {
			["usteer", "batadv"].forEach(function (t) {
				var li = document.querySelector(`[data-tab="${t}"]`);
				if (li && li.style.display !== 'none') li.querySelector('a').click();
			});
		};

		var MeshStatus = uci.get_bool('mesh_node', 'main', 'use_batadv');
		o = s.taboption('mesh', form.Button, '_mesh_status_btn', _('Mesh Status'));
		o.inputtitle = MeshStatus ? _('Mesh Status (batman-adv)') : _('Mesh Status (802.11s)');
		o.depends('band_mode', '0'); o.inputstyle = 'positive';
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
		o.default = 'bat0'; o.rmempty = false;
		o.titleref = L.url('admin/network/network');
		o.depends('use_batadv', '1');

		o = s.taboption('batadv', form.Value, 'batadv_hardif', _('Batman Interface'));
		o.default = 'batmesh'; o.rmempty = false;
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
		o.default = o.disabled;

		o = batadvopt(s, form.Value, 'orig_interval', '', _('Originator Interval'),
			_('The value specifies the interval (milliseconds) in which batman-adv floods the network with its protocol information.'));
		o.default = '1000';
		o.datatype = 'min(1)';

		o = batadvopt(s, form.Flag, 'ap_isolation', '', _('Access Point Isolation'),
			_('Prevents one wireless client to talk to another. This setting only affects packets without any VLAN tag (untagged packets).'));
		o.default = o.disabled;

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
		o.default = o.disabled;

		o = batadvopt(s, form.Value, 'elp_interval', { 'routing_algo': 'BATMAN_V' }, _('ELP Interval'),
			_('Interval in ms for neighbor probing'));
		o.datatype = 'min(1)';
		o.default = '500';

		o = batadvopt(s, form.Flag, 'bridge_loop_avoidance', '', _('Avoid Bridge Loops'),
			_('In bridged LAN setups it is advisable to enable the bridge loop avoidance in order to avoid broadcast loops that can bring the entire LAN to a standstill.'));
		o.default = o.disabled;

		o = batadvopt(s, form.Flag, 'distributed_arp_table', '', _('Distributed ARP Table'),
			_('When enabled the distributed ARP table forms a mesh-wide ARP cache that helps non-mesh clients to get ARP responses much more reliably and without much delay.'));
		o.default = o.enabled;

		o = batadvopt(s, form.Flag, 'fragmentation', '', _('Fragmentation'),
			_('The hop penalty setting allows to modify batman-adv\'s preference for multihop routes vs. short routes. The value is applied to the TQ of each forwarded OGM, thereby propagating the cost of an extra hop (the packet has to be received and retransmitted which costs airtime)'));
		o.default = o.enabled;

		o = batadvopt(s, form.Value, 'hop_penalty', '', _('Hop Penalty'),
			_('The hop penalty setting allows to modify batman-adv\'s preference for multihop routes vs. short routes. The value is applied to the TQ of each forwarded OGM, thereby propagating the cost of an extra hop (the packet has to be received and retransmitted which costs airtime)'));
		o.datatype = 'range(0,255)';
		o.default = '30';

		o = batadvopt(s, form.Flag, 'multicast_mode', '', _('Multicast Mode'),
			_('Enables more efficient, group aware multicast forwarding infrastructure in batman-adv.'));
		o.default = o.enabled;

		o = batadvopt(s, form.Value, 'multicast_fanout', { 'multicast_mode': '1' }, _('Multicast Fanout'),
			_('Max number of multicast listeners before switching to classic flooding.'));
		o.datatype = 'min(1)';
		o.default = '16';

		o = batadvopt(s, form.Flag, 'network_coding', '', _('Network Coding'),
			_('When enabled network coding increases the WiFi throughput by combining multiple frames into a single frame, thus reducing the needed air time.'));
		o.default = o.enabled;

		o = m11opt(s, form.DummyValue, '_m11_badge', '', '', _('mesh11sd Status'));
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

		o = m11opt(s, form.Flag, 'enabled', '', '', _('Enable Daemon'));
		o.default = '0';
		o.rmempty = false;
		o.write = function (section_id, value) {
			uci.set('mesh_node', 'main', 'm11_enable', value);
			return this.super('write', [section_id, value]);
		};

		o = m11opt(s, form.ListValue, 'debuglevel', '', '', _('Debug Level'));
		o.value('0', _('Silent'));
		o.value('1', _('Notice'));
		o.value('2', _('Info'));
		o.value('3', _('Debug'));
		o.default = '1';

		o = m11opt(s, form.Value, 'checkinterval', '', '', _('Check Interval (s)'),
			_('How often the daemon dynamically checks and updates the mesh configuration.'));
		o.datatype = 'uinteger';
		o.default = '15';

		o = m11opt(s, form.Value, 'interface_timeout', '', '', _('Interface Timeout (s)'),
			_('Seconds to wait for a wireless interface to become ready.'));
		o.datatype = 'uinteger';
		o.default = '10';

		o = m11opt(s, form.Flag, 'auto_config', '', '', _('Auto Config'),
			_('When enabled, the daemon automatically configures wireless interfaces for the mesh — no manual wireless config needed. '
				+ 'When disabled, the daemon only monitors an existing mesh configuration.<br>'
				+ '<b>Warning:</b> Incorrect manual mesh configuration can soft-brick the router.'));
		o.default = '0';
		o.rmempty = false;

		o = m11opt(s, form.ListValue, 'auto_mesh_band', '', { 'auto_config': '1' }, _('Mesh Backhaul Band'),
			_('Select the radio band used for the 802.11s mesh backhaul link. <b>Must match on all nodes.</b>'));
		var bands = [];
		if (info.ssid_2g) bands.push(['2g', '2.4 GHz']);
		if (info.ssid_5g) bands.push(['5g', '5 GHz']);
		if (info.ssid_6g) bands.push(['6g', '6 GHz']);
		bands.forEach(function (b) { o.value(b[0], _(b[1])); });
		o.rmempty = false;

		o = m11opt(s, form.Value, 'auto_mesh_id', '', { 'auto_config': '1' }, _('Mesh ID'),
			_('Hashed to generate the actual mesh network ID. <b>Must match on all nodes.</b>'));
		o.default = '--__';

		o = m11opt(s, form.Value, 'auto_mesh_key', '', { 'auto_config': '1' }, _('Mesh Password'),
			_('SHA256-hashed to produce the mesh encryption key. <b>Must match on all nodes.</b>'));
		o.password = true;
		o.optional = true;

		o = m11opt(s, widgets.NetworkSelect, 'auto_mesh_network', '', { 'auto_config': '1' }, _('Network'),
			_('This can be set differently on each meshnode as required.'));
		o.default = 'lan';

		o = m11opt(s, form.Value, 'country', '', '', _('Country Code'),
			_('Overrides the country code in the wireless config (e.g. CN, US, DE). Defaults to DFS-ETSI if not set.'));
		o.placeholder = 'CN';

		o = m11opt(s, form.Value, 'mesh_phy_index', '', { 'auto_config': '1' }, _('Force Radio Index'),
			_('Leave empty for auto-selection. Only needed on devices with multiple radios on the same band (e.g. enter 2 to force phy2).'));
		o.datatype = 'uinteger';
		o.optional = true;

		o = m11opt(s, form.Value, 'mesh_basename', '', '', _('Mesh Interface Base Name'),
			_('Used to build the interface name m-<name>-0. Max 8 characters. Default: 11s → interface m-11s-0.'));
		o.default = '11s';
		o.datatype = 'maxlength(8)';

		o = m11opt(s, form.RichListValue, 'portal_detect', '', { 'auto_config': '1' }, _('Node Mode'),
			_('Select the operating mode for this node in the mesh network'));
		o.value('0', _('Forced Routed Portal (MRP)'),
			_('Forces routed portal mode:<br/>• Always provides DHCP/NAT<br/>• Must have WAN connection'));
		o.value('1', _('Auto Detect (Recommended)'),
			_('Automatically detects WAN status:<br/>• WAN available = MRP (Routed Portal)<br/>• No WAN = MPE (Mesh Peer)'));
		o.value('3', _('Client Equipment (CPE)'),
			_('Peer mode, mesh as WAN:<br/>• Creates independent NAT subnet<br/>• Supports multiple IPv6 modes'));
		o.value('4', _('Bridged Portal (MBP)'),
			_('Bridge mode, WAN joins VXLAN:<br/>• No NAT translation<br/>• WAN port added to br-tun69'));
		o.value('5', _('Trunk Peer Node (TPN)'),
			_('Special peer node:<br/>• WAN port is VXLAN endpoint<br/>• Compatible with mode 0/1/4 portals'));
		o.default = '1';

		o = m11opt(s, form.Value, 'portal_detect_threshold', '', { 'auto_config': '1' }, _('Portal Detect Watchdog'),
			_('Number of check intervals a peer node can fail to detect the portal before the watchdog triggers a reboot. 0 = disabled.'));
		o.datatype = 'uinteger';
		o.default = '10';

		o = m11opt(s, form.ListValue, 'portal_channel', '', { 'portal_detect': '0' }, _('Portal Channel (2.4 GHz only)'),
			_('Peer nodes automatically track the portal channel regardless of auto_mesh_band.'));
		o.value('default', _('Use channel from wireless config'));
		o.value('auto', _('Auto select'));
		for (var ch = 1; ch <= 13; ch++) {
			o.value(String(ch), _('Channel ') + ch);
		}
		o.default = 'default';

		o = m11opt(s, form.Value, 'channel_tracking_checkinterval', '', '', _('Channel Tracking Start Interval (s)'),
			_('Minimum interval after which channel tracking begins on peer nodes. Values less than checkinterval are ignored.'));
		o.datatype = 'uinteger';
		o.default = '30';
		o.optional = true;

		o = m11opt(s, form.Flag, 'portal_use_default_ipv4', '', { 'portal_detect': /(0|1|4)/ }, _('Use Default IPv4 Address'),
			_('When enabled, the portal node uses the IPv4 address from /etc/config/network. '
				+ 'When disabled, the subnet is auto-calculated from the label MAC address.'));
		o.default = '0';

		o = m11opt(s, form.ListValue, 'cpe_mode', '', { 'portal_detect': '3' }, _('CPE IPv6 Mode'),
			_('Applies only when Node Role is CPE (3).'));
		o.value('nat66', _('NAT66 (default, compatible with Android)'));
		o.value('prefix_delegation', _('Prefix Delegation'));
		o.value('relay', _('Relay'));
		o.default = 'nat66';

		o = m11opt(s, form.ListValue, 'mesh_gate_enable', '', '', _('AP Gate'),
			_('Controls whether this node creates a Wi-Fi access point (SSID).'));
		o.value('0', _('Disabled'));
		o.value('1', _('Enabled on all radios'));
		o.value('2', _('Enabled only on radios not shared with mesh'));
		o.default = '1';

		o = m11opt(s, form.Value, 'mesh_gate_base_ssid', '', { 'mesh_gate_enable': /(1|2)/ }, _('AP SSID'),
			_('Base SSID for the access point. Max 22 chars with suffix enabled, 30 without. '
				+ 'Leave empty to use the SSID from wireless config.'));
		o.rmempty = false; o.default = 'HomeWiFi';

		o = m11opt(s, form.Flag, 'ssid_suffix_enable', '', { 'mesh_gate_enable': /(1|2)/ }, _('SSID Suffix'),
			_('Append the last 4 digits of the mesh interface MAC to the SSID to distinguish nodes.'));
		o.default = '1';

		o = m11opt(s, form.RichListValue, 'mesh_gate_encryption', '', { 'mesh_gate_enable': /(1|2)/ }, _('AP Encryption'));
		o.value('0', _('None / OWE transition'));
		o.value('1', _('SAE (WPA3)'));
		o.value('2', _('SAE-Mixed (WPA2+WPA3)'));
		o.value('3', _('WPA2 PSK'));
		o.value('4', _('OWE — Opportunistic Wireless Encryption'));
		o.default = '4';

		o = m11opt(s, form.Value, 'mesh_gate_key', '', { 'mesh_gate_encryption': /(1|2|3)/ }, _('AP Password'));
		o.password = true;
		o.optional = true;

		o = m11opt(s, form.Value, 'mesh_path_cost', '', '', _('Mesh Path Cost (STP)'),
			_('STP link cost for the mesh network. Range 0–65534. 0 disables STP.'));
		o.datatype = 'range(0,65534)';
		o.default = '65525';

		o = m11opt(s, form.ListValue, 'mesh_node_mobility_level', '', '', _('Node Mobility Level'),
			_('Tunes path-selection aggressiveness. Use 1 for fixed deployments; increase for mobile nodes.'));
		o.value('0', _('Stationary (not recommended)'));
		o.value('1', _('Low (default, up to 1.5 m/s)'));
		o.value('2', _('Medium'));
		o.value('3', _('High'));
		o.value('4', _('Very High'));
		o.default = '1';

		o = m11opt(s, form.Flag, 'mesh_path_stabilisation', '', '', _('Path Stabilisation'),
			_('Prevents path flapping caused by multipath signal-strength jitter. Usually not needed above mobility level 1.'));
		o.default = '0';

		o = m11opt(s, form.Value, 'reactive_path_stabilisation_threshold', '', '', _('Reactive Path Stabilisation Threshold'),
			_('Number of check intervals an unstable neighbour path must persist before path stabilisation activates.'));
		o.datatype = 'uinteger';
		o.default = '10';
		o.optional = true;

		o = m11opt(s, form.Flag, 'mesh_mac_forced_forwarding', '', '', _('MAC Forced Forwarding'),
			_('Enable MAC forced forwarding on the mesh interface to improve Layer 2 forwarding reliability.'));
		o.default = '1';

		o = m11opt(s, form.Flag, 'gateway_proxy_arp', '', '', _('Gateway Proxy ARP'),
			_('Enable proxy ARP on the gateway bridge interface to improve ARP resolution.'));
		o.default = '1';

		o = m11opt(s, form.Flag, 'mesh_leechmode_enable', '', [{ 'mesh_node_mobility_level': '0', 'auto_config': '0' }, { 'mesh_node_mobility_level': '0', 'portal_detect': /(1|3|5)/ }], _('Leech Mode'),
			_('Node acts as AP only: uses mesh backhaul but does not contribute to routing or forwarding. '
				+ 'Useful when the node is within range of 2+ peer nodes to avoid unstable multi-hop paths. '
				+ 'Requires mobility level 0 and non-portal role.'));
		o.default = '0';

		o = m11opt(s, form.Value, 'txpower', '', '', _('TX Power (dBm)'),
			_('Transmit power for the mesh radio. Values outside the regulatory domain are ignored. Leave empty for driver/wireless default.'));
		o.datatype = 'uinteger';
		o.optional = true;

		o = m11opt(s, form.Flag, 'vtun_enable', '', [{ 'auto_config': '0' }, { 'portal_detect': /(0|1|4|5)/ }], _('Enable VXLAN Tunnel'),
			_('Point-to-multipoint VXLAN tunnel between the portal and all compatible peers. '
				+ 'Requires <b>ip-full</b> and <b>vxlan</b> packages; ignored otherwise. '
				+ 'Disabled by default when Node Role is CPE (3).'));
		o.default = '0';

		o = m11opt(s, form.Value, 'tun_id', '', { 'vtun_enable': '1' }, _('Tunnel ID'),
			_('VXLAN tunnel identifier. Decimal, range 1–16777216 (24-bit).'));
		o.datatype = 'range(1,16777216)';
		o.default = '69';

		o = m11opt(s, form.Value, 'vtun_ip', '', { 'vtun_enable': '1' }, _('VXLAN Tunnel IPv4 Gateway'),
			_('IPv4 gateway address for the vxlan tunnel bridge. Active only when this node becomes a portal.'));
		o.datatype = 'ip4addr';
		o.optional = true;

		o = m11opt(s, form.Value, 'vtun_mask', '', { 'vtun_enable': '1' }, _('VXLAN Tunnel Subnet Mask'),
			_('IPv4 subnet mask for the vxlan tunnel bridge. Active only when this node becomes a portal. Default: 255.255.255.0.'));
		o.datatype = 'ip4addr';
		o.default = '255.255.255.0';
		o.optional = true;

		o = m11opt(s, form.Value, 'vtun_path_cost', '', { 'vtun_enable': '1' }, _('VXLAN Path Cost (STP)'),
			_('STP link cost for the vxlan tunnel network. Range 0–65534. 0 disables STP.'));
		o.datatype = 'range(0,65534)';
		o.default = '10';
		o.optional = true;

		o = m11opt(s, form.Value, 'vtun_base_ssid', '', { 'vtun_enable': '1' }, _('VXLAN AP SSID'),
			_('Base SSID for the AP attached to the vxlan tunnel. Max 22 chars with suffix, 30 without.'));
		o.optional = true;

		o = m11opt(s, form.RichListValue, 'vtun_gate_encryption', '', { 'vtun_enable': '1' }, _('VXLAN AP Encryption'),
			_('Encryption for the AP attached to the vxlan tunnel.'));
		o.value('0', _('None / OWE transition'));
		o.value('1', _('SAE (WPA3)'));
		o.value('2', _('SAE-Mixed (WPA2+WPA3)'));
		o.value('3', _('WPA2 PSK'));
		o.value('4', _('OWE — Opportunistic Wireless Encryption'));
		o.default = '4';

		o = m11opt(s, form.Value, 'vtun_gate_key', '', { 'vtun_gate_encryption': /(1|2|3)/ }, _('VXLAN AP Password'),
			_('Encryption key for the vxlan-attached AP. Minimum 8 characters.'));
		o.password = true;
		o.optional = true;

		o = m11opt(s, form.Flag, 'reboot_on_error', '', '', _('Reboot on Error'),
			_('Reboot the node when the watchdog detects IPv4 communication failure with the portal.'));
		o.default = '1';

		o = m11opt(s, form.Flag, 'stop_on_error', '', '', _('Stop on Error (overrides Reboot on Error)'),
			_('When the watchdog detects a portal communication failure, the daemon goes idle instead of rebooting. '
				+ 'Useful for nodes without a reset button. Takes priority over Reboot on Error.'));
		o.default = '0';

		o = m11opt(s, form.Flag, 'apmond_enable', '', '', _('Enable AP Monitor (apmond)'),
			_('Collects AP interface data from this node and sends it to the portal. Requires uhttpd and px5g-mbedtls packages.'));
		o.default = '1';

		o = m11opt(s, form.Value, 'apmond_cgi_dir', '', { 'apmond_enable': '1' }, _('apmond CGI Directory'),
			_('Path for apmond CGI scripts when this node becomes a portal. Default: /www/cgi-bin.'));
		o.default = '/www/cgi-bin';
		o.optional = true;

		o = m11opt(s, form.Value, 'mesh_backhaul_led', '', '', _('Mesh Backhaul LED'),
			_('LED is solid when the mesh interface is up; switches to Linux heartbeat when peers are connected. '
				+ 'Set to <b>none</b> to disable, or enter an LED name from /sys/class/leds/ (e.g. blue:run). '
				+ 'Default: auto (uses power/system LED).'));
		o.default = 'auto';
		o.optional = true;

		o = m11opt(s, form.Flag, 'manage_opennds_startup', '', '', _('Manage openNDS Startup'),
			_('If openNDS is installed, mesh11sd manages its startup and synchronises nft rulesets. '
				+ 'Disabling may cause crash loops because the openNDS gateway interface may not be ready in time.'));
		o.default = '0';

		o = m11opt(s, form.Flag, 'watchdog_nonvolatile_log', '', '', _('Watchdog Non-volatile Log (debug only)'),
			_('<b>Warning:</b> Writes watchdog actions to non-volatile storage (/mesh11sd_log/mesh11sd.log). '
				+ 'Leaving this enabled long-term may cause irreparable flash wear and consume storage. '
				+ '<b>Disable immediately after debugging.</b>'));
		o.default = '0';

		o = m11opt(s, form.Value, 'mesh_rssi_threshold', 'mesh_params', '', _('RSSI Threshold (dBm)'),
			_('Minimum signal strength required to establish a peer link (e.g. -70). Range: -100 to 0.'));
		o.datatype = 'range(-100,0)';
		o.optional = true;
		o.placeholder = '-70';

		o = m11opt(s, form.Value, 'mesh_max_peer_links', 'mesh_params', '', _('Max Peer Links'),
			_('Maximum number of peer links allowed per node.'));
		o.datatype = 'uinteger';
		o.optional = true;
		o.placeholder = '20';

		o = s.taboption('usteer', form.Flag, 'enable_usteer', _('Enable usteer Smart Steering'),
			_('Uses usteer to steer clients to the best radio for optimal performance.'));
		o.default = '0'; o.rmempty = false;
		o.depends('use_batadv', '0');
		o.write = function (section_id, value) {
			uci.set('usteer', '@usteer[0]', 'enabled', value);
			return this.super('write', [section_id, value]);
		};

		o = usteeropt(s, form.DummyValue, '_usteer_badge', _('Usteer Status'));
		o.rawhtml = true;
		o.cfgvalue = function () {
			return E('span', { style: 'display:inline-flex;align-items:center;gap:8px;' }, [
				E('strong', { style: `color:${u_running ? '#02a546ff' : '#FF3B30'};` }, u_running ? _('Running') : _('Stopped'))
			]);
		};

		o = usteeropt(s, form.Flag, 'syslog', _('Log messages to syslog'), _('default true'));
		o.default = '1'; o.rmempty = false;

		o = usteeropt(s, form.Flag, 'local_mode', _('Local mode'),
			_('Disable network communication') + ' (' + _('default false') + ')');
		o.default = '0'; o.rmempty = false;

		o = usteeropt(s, form.Flag, 'ipv6', _('IPv6 mode'),
			_('Use IPv6 for remote exchange') + ' (' + _('default false') + ')');
		o.default = '0'; o.rmempty = false;

		o = usteeropt(s, form.ListValue, 'debug_level', _('Debug level'));
		o.value('0', _('Fatal'));
		o.value('1', _('Info'));
		o.value('2', _('Verbose'));
		o.value('3', _('Some debug'));
		o.value('4', _('Network packet info'));
		o.value('5', _('All debug messages'));
		o.default = '0'; o.rmempty = false;

		o = usteeropt(s, form.Value, 'max_neighbor_reports', _('Max neighbor reports'),
			_('Maximum number of neighbor reports set for a node'));
		o.placeholder = 8;

		o = usteeropt(s, form.Value, 'sta_block_timeout', _('Sta block timeout'),
			_('Maximum amount of time (ms) a station may be blocked due to policy decisions'));
		o.placeholder = 30000;

		o = usteeropt(s, form.Value, 'local_sta_timeout', _('Local sta timeout'),
			_('Maximum amount of time (ms) a local unconnected station is tracked'));
		o.placeholder = 120000;

		o = usteeropt(s, form.Value, 'measurement_report_timeout', _('Measurement report timeout'),
			_('Maximum amount of time (ms) a measurement report is stored'));
		o.placeholder = 120000;

		o = usteeropt(s, form.Value, 'local_sta_update', _('Local sta update'),
			_('Local station information update interval (ms)'));
		o.placeholder = 1000;

		o = usteeropt(s, form.Value, 'max_retry_band', _('Max retry band'),
			_('Maximum number of consecutive times a station may be blocked by policy'));
		o.placeholder = 5;

		o = usteeropt(s, form.Value, 'seen_policy_timeout', _('Seen policy timeout'),
			_('Maximum idle time of a station entry (ms) to be considered for policy decisions'));
		o.placeholder = 30000;

		o = usteeropt(s, form.Value, 'load_balancing_threshold', _('Load balancing threshold'),
			_('Minimum number of stations delta between APs before load balancing policy is active'));
		o.placeholder = 0;

		o = usteeropt(s, form.Value, 'band_steering_threshold', _('Band steering threshold'),
			_('Minimum number of stations delta between bands before band steering policy is active'));
		o.placeholder = 5;

		o = usteeropt(s, form.Value, 'remote_update_interval', _('Remote update interval'),
			_('Interval (ms) between sending state updates to other APs'));
		o.placeholder = 1000;

		o = usteeropt(s, form.Value, 'remote_node_timeout', _('Remote node timeout'),
			_('Number of remote update intervals after which a remote-node is deleted'));
		o.placeholder = 10;

		o = usteeropt(s, form.Flag, 'assoc_steering', _('Assoc steering'),
			_('Allow rejecting assoc requests for steering purposes') + ' (' + _('default false') + ')');
		o.default = '0';

		o = usteeropt(s, form.Flag, 'probe_steering', _('Probe steering'),
			_('Allow ignoring probe requests for steering purposes') + ' (' + _('default false') + ')');
		o.default = '0';

		o = usteeropt(s, form.Value, 'min_connect_snr', _('Min connect SNR'),
			_('Minimum signal-to-noise ratio or signal level (dBm) to allow connections'));
		o.placeholder = 0; o.datatype = 'integer';

		o = usteeropt(s, form.Value, 'min_snr', _('Min SNR'),
			_('Minimum signal-to-noise ratio or signal level (dBm) to remain connected'));
		o.placeholder = 0; o.datatype = 'integer';

		o = usteeropt(s, form.Value, 'min_snr_kick_delay', _('Min SNR kick delay'),
			_('Timeout after which a station with SNR < min_SNR will be kicked'));
		o.placeholder = 5000; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'steer_reject_timeout', _('Steer reject timeout'),
			_('Timeout (ms) for which a client will not be steered after rejecting a BSS-transition-request'));
		o.placeholder = 60000; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'roam_process_timeout', _('Roam process timeout'),
			_('Timeout (in ms) after which a association following a disassociation is not seen as a roam'));
		o.placeholder = 5000; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'roam_scan_snr', _('Roam scan SNR'),
			_('Minimum signal-to-noise ratio or signal level (dBm) before attempting to trigger client scans for roam'));
		o.placeholder = 0; o.datatype = 'integer';

		o = usteeropt(s, form.Value, 'roam_scan_tries', _('Roam scan tries'),
			_('Maximum number of client roaming scan trigger attempts'));
		o.placeholder = 3; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'roam_scan_timeout', _('Roam scan timeout'),
			_('Retry scanning when roam_scan_tries is exceeded after this timeout (in ms).') +
			_(' In case this option is disabled, the client is kicked instead'));
		o.placeholder = 0; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'roam_scan_interval', _('Roam scan interval'),
			_('Minimum time (ms) between client roaming scan trigger attempts'));
		o.placeholder = 10000; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'roam_trigger_snr', _('Roam trigger SNR'),
			_('Minimum signal-to-noise ratio or signal level (dBm) before attempting to trigger forced client roaming'));
		o.placeholder = 0; o.datatype = 'integer';

		o = usteeropt(s, form.Value, 'roam_trigger_interval', _('Roam trigger interval'),
			_('Minimum time (ms) between client roaming trigger attempts'));
		o.placeholder = 60000; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'roam_kick_delay', _('Roam kick delay'),
			_('Timeout (ms) for client roam requests. usteer will kick the client after this times out.'));
		o.placeholder = 10000; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'signal_diff_threshold', _('Signal diff threshold'),
			_('Minimum signal strength difference until AP steering policy is active'));
		o.placeholder = 0; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'initial_connect_delay', _('Initial connect delay'),
			_('Initial delay (ms) before responding to probe requests (to allow other APs to see packets as well)'));
		o.placeholder = 0; o.datatype = 'uinteger';

		o = usteeropt(s, form.Flag, 'load_kick_enabled', _('Load kick enabled'),
			_('Enable kicking client on excessive channel load') + ' (' + _('default false') + ')');
		o.default = '0';

		o = usteeropt(s, form.Value, 'load_kick_threshold', _('Load kick threshold'),
			_('Minimum channel load (%) before kicking clients'));
		o.placeholder = 75; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'load_kick_delay', _('Load kick delay'),
			_('Minimum amount of time (ms) that channel load is above threshold before starting to kick clients'));
		o.placeholder = 10000; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'load_kick_min_clients', _('Load kick min clients'),
			_('Minimum number of connected clients before kicking based on channel load'));
		o.placeholder = 10; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'load_kick_reason_code', _('Load kick reason code'),
			_('Reason code on client kick based on channel load.'));
		o.placeholder = 5; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'band_steering_interval', _('Band steering interval'),
			_('Attempting to steer clients to a higher frequency-band every n ms. A value of 0 disables band-steering.'));
		o.placeholder = 120000; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'band_steering_min_snr', _('Band steering min SNR'),
			_('Minimal SNR or absolute signal a device has to maintain over band_steering_interval to be steered to a higher frequency band.'));
		o.placeholder = -60; o.datatype = 'integer';

		o = usteeropt(s, form.Value, 'link_measurement_interval', _('Link measurement interval'),
			_('Interval (ms) the device is sent a link-measurement request to help assess the bi-directional link quality.') +
			_('Setting the interval to 0 disables link-measurements.'));
		o.placeholder = 30000; o.datatype = 'uinteger';

		o = usteeropt(s, form.Value, 'node_up_script', _('Node up script'),
			_('Script to run after bringing up a node'));
		o.datatype = 'string';

		o = usteeropt(s, form.MultiValue, 'event_log_types', _('Event log types'),
			_('Message types to include in log.'));
		o.value('probe_req_accept');
		o.value('probe_req_deny');
		o.value('auth_req_accept');
		o.value('auth_req_deny');
		o.value('assoc_req_accept');
		o.value('assoc_req_deny');
		o.value('load_kick_trigger');
		o.value('load_kick_reset');
		o.value('load_kick_min_clients');
		o.value('load_kick_no_client');
		o.value('load_kick_client');
		o.value('signal_kick');
		o.datatype = 'list(string)';

		o = s.taboption('other', form.Value, 'hostname', _('Hostname'));
		o.datatype = 'hostname';
		if (info.lanMac) o.default = 'OpenWrt-' + info.lanMac.replace(/:/g, '').slice(-6).toUpperCase();

		o = s.taboption('other', form.MultiValue, 'init', _('Disabled Services'),
			_('Services selected here will be stopped and disabled on save'));
		var PROTECTED = new Set([
			'boot', 'bootcount', 'bridger', 'cron', 'done', 'dropbear', 'fstab', 'gpio_switch',
			'led', 'log', 'mesh_node', 'network', 'openssl', 'packet_steering',
			'radius', 'rpcd', 'sysctl', 'sysfixtime', 'sysntpd', 'system', 'ttyd',
			'ubihealthd', 'ucitrack', 'uhttpd', 'umount', 'urandom_seed', 'urngd', 'usteer', 'wpad'
		]);
		fs.list('/etc/init.d').then(function (entries) {
			entries.filter(function (e) { return e.name[0] !== '.' && !PROTECTED.has(e.name); })
				.map(function (e) { return e.name; }).sort()
				.forEach(function (name) { o.value(name, name); });
		});
		// o.default = 'arpbind dnsmasq firewall miniupnpd odhcpd';

		var origParse = m.parse.bind(m);
		m.parse = function () {
			var enabled = s.formvalue('main', 'enabled');
			var proto = s.formvalue('main', 'batadv_proto');
			var hardif = s.formvalue('main', 'batadv_hardif');
			var use_batadv = s.formvalue('main', 'use_batadv');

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

			if (enabled === '1' && use_batadv === '1') {
				migrate(oldProto, proto, { proto: 'batadv', multipath: 'off' });
				migrate(oldHardif, hardif, { proto: 'batadv_hardif', mtu: '2304', multipath: 'off' });
				if (proto && hardif) uci.set('network', hardif, 'master', proto);
			}

			return origParse();
		};
		return m.render();
	}
});
