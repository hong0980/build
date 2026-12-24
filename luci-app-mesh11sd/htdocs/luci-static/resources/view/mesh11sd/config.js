'use strict';
'require ui';
'require fs';
'require uci';
'require view';
'require form';

function showMeshModal(title, text) {
	var PRE_STYLE = 'background:#1a1a1a;color:#dbe1e5;border-radius:4px;font-size:12px;' +
		'line-height:1.5;white-space:pre;overflow-x:auto;overflow-y:auto;max-height:70vh;' +
		'box-sizing:border-box;padding:10px;min-height:calc(1.5em * 10 + 20px);';

	var dlg = ui.showModal(title, [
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

return view.extend({
	load: function() {
		return Promise.all([
			fs.exec('/etc/init.d/mesh11sd', ['running'])
				.then(function(r) { return r.code === 0; })
				.catch(function() { return false; }),
			uci.load('mesh11sd')
		]);
	},

	render: function([running]) {
		var m, s, o;

		function dep(opt, conds) {
			conds.forEach(function(c) { opt.depends(c); });
			opt.retain = true;
			return opt;
		}

		function depAuto(opt) {
			return dep(opt, [{ 'auto_config': '1' }, { 'auto_config': '2' }]);
		}

		function depAutoMode(opt, modes) {
			var conds = [];
			['1', '2'].forEach(function(auto) {
				modes.forEach(function(mode) {
					conds.push({ 'auto_config': auto, 'portal_detect': mode });
				});
			});
			return dep(opt, conds);
		}

		function depGate(opt) {
			var conds = [];
			['1', '2'].forEach(function(auto) {
				['1', '2'].forEach(function(gate) {
					conds.push({ 'auto_config': auto, 'mesh_gate_enable': gate });
				});
			});
			return dep(opt, conds);
		}

		function depGateKey(opt, prefix) {
			var conds = [];
			['1', '2'].forEach(function(auto) {
				['1', '2'].forEach(function(gate) {
					['1', '2', '3'].forEach(function(enc) {
						var cond = { 'auto_config': auto, 'mesh_gate_enable': gate };
						cond[prefix] = enc;
						conds.push(cond);
					});
				});
			});
			return dep(opt, conds);
		}

		function depVtun(opt, modes) {
			var conds = [];
			['1', '2'].forEach(function(auto) {
				if (!modes) {
					conds.push({ 'auto_config': auto, 'vtun_enable': '1' });
				} else {
					modes.forEach(function(mode) {
						conds.push({ 'auto_config': auto, 'vtun_enable': '1', 'portal_detect': mode });
					});
				}
			});
			return dep(opt, conds);
		}

		m = new form.Map('mesh11sd', _('Mesh11sd'),
			_('Configure the IEEE 802.11s mesh network daemon.') + '<br>' +
			_('<b>Note:</b> While auto_config is enabled and commit_all has not run, ' +
			  'mesh11sd redirects and disables LuCI, so this page may be unreachable ' +
			  'on such nodes. It becomes available again with auto_config disabled, ' +
			  'or after auto_config mode 2 has completed commit_all.'));

		s = m.section(form.TypedSection);
		s.render = function() {
			return E('p', { style: 'display: flex; align-items: center; gap: 10px;' }, [
				E('b', [
					'Mesh11sd ',
					E('span', { style: 'color:' + (running ? 'green' : 'red') },
						running ? _('RUNNING') : _('NOT RUNNING'))
				]),
				E('div', { class: 'btn cbi-button-apply', style: running ? '' : 'display:none',
					click: ui.createHandlerFn(this, function() {
						return fs.exec_direct('/usr/sbin/mesh11sd', ['status'])
							.then(function(out) {
								var text = (out || '').trim() ||
									_('No output. The daemon may still be starting; please retry in a moment.');
								showMeshModal(_('mesh11sd Status'), text);
							}).catch(function(e) {
								showMeshModal(_('mesh11sd Status'), _('Execution failed: %s').format(e.message || e));
							});
					})
				}, _('Live Status')),
				E('div', { class: 'btn cbi-button-apply', style: running ? '' : 'display:none',
					click: ui.createHandlerFn(this, function() {
						return fs.exec_direct('/usr/sbin/iw', ['dev'])
							.then(function(res) {
								var ifaces = [];
								var cur = null;
								(res || '').split('\n').forEach(function(line) {
									var mi = line.match(/^\s*Interface\s+(\S+)/);
									if (mi) { cur = mi[1]; return; }
									if (cur && /^\s*type\s+mesh point/.test(line)) {
										ifaces.push(cur);
										cur = null;
									}
								});
								if (!ifaces.length)
									return showMeshModal(_('Mesh Status'), _('No active mesh interface found.'));
								var ps = [];
								ifaces.forEach(function(iface) {
									ps.push(fs.exec_direct('/usr/sbin/iw', ['dev', iface, 'station', 'dump']));
									ps.push(fs.exec_direct('/usr/sbin/iw', ['dev', iface, 'mpath', 'dump']));
								});
								return Promise.all(ps).then(function(r) {
									var sep = '='.repeat(80);
									var text = '';
									ifaces.forEach(function(iface, i) {
										var sta = (r[i * 2] || '').trim() || _('(No neighbor nodes connected)');
										var mp = (r[i * 2 + 1] || '').trim();
										if (!mp || mp.split('\n').length <= 1)
											mp = _('(No mesh paths established)');
										text += '[ ' + _('Mesh Interface') + ': ' + iface + ' ]\n' + sep + '\n';
										text += '▶ ' + _('NEIGHBOR STATION DUMP') + ':\n' + sta + '\n\n';
										text += '▶ ' + _('FORWARDING PATH DUMP (mpath)') + ':\n' + mp + '\n' + sep + '\n\n';
									});
									showMeshModal(_('Mesh Status (802.11s)'), text);
								});
							}).catch(function(e) {
								showMeshModal(_('Mesh Status'), _('Execution failed: %s').format(e.message || e));
							});
					})
				}, _('Mesh Status'))
			]);
		};

		s = m.section(form.NamedSection, 'setup');
		s.anonymous = true;
		s.addremove = false;

		o = s.option(form.Flag, 'enabled', _('Enable Daemon'));
		o.default = '0';
		o.rmempty = false;

		o = s.option(form.ListValue, 'debuglevel', _('Debug Level'));
		o.value('0', _('Silent'));
		o.value('1', _('Notice'));
		o.value('2', _('Info'));
		o.value('3', _('Debug'));
		o.default = '3';
		o.rmempty = false;

		o = s.option(form.Value, 'checkinterval', _('Check Interval (s)'),
			_('How often the daemon dynamically checks and updates the mesh configuration. Default: 10.'));
		o.datatype = 'uinteger';
		o.placeholder = '10';
		o.optional = true;

		o = s.option(form.Value, 'loop_interval_delta', _('Loop Interval Delta (s)'),
			_('Added to the check interval while a portal is answering, and on a portal node. ' +
			  'Load of at least 0.5 per core adds one delta, at least 1.0 adds two. ' +
			  'Set to 0 to keep every pass at the check interval. Default: 20.'));
		o.datatype = 'uinteger';
		o.placeholder = '20';
		o.optional = true;

		o = s.option(form.Value, 'interface_timeout', _('Interface Timeout (s)'),
			_('Seconds to wait for a wireless interface to become ready. ' +
			  'Minimum 10, smaller values are forced back to 10 by the daemon. Default: 10.'));
		o.datatype = 'min(10)';
		o.placeholder = '10';
		o.optional = true;

		o = s.option(form.ListValue, 'auto_config', _('Auto Config'),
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

		o = s.option(form.Value, 'auto_mesh_id', _('Mesh ID Seed'),
			_('Hashed to generate the actual mesh network ID. <b>Must match on all nodes.</b> Default: --__'));
		o.placeholder = '--__';
		o.optional = true;
		depAuto(o);

		o = s.option(form.Value, 'auto_mesh_key', _('Mesh Encryption Key Seed'),
			_('SHA256-hashed to produce the mesh encryption key. <b>Must match on all nodes.</b>'));
		o.password = true;
		o.optional = true;
		depAuto(o);

		o = s.option(form.ListValue, 'auto_mesh_band', _('Mesh Band'),
			_('Wireless band used for the mesh backhaul. <b>Must match on all nodes.</b> ' +
			  'Peer and gate nodes track the portal channel regardless of this setting.'));
		o.value('2g', _('2.4 GHz (20 MHz)'));
		o.value('2g40', _('2.4 GHz (40 MHz, default)'));
		o.value('5g', _('5 GHz'));
		o.value('6g', _('6 GHz'));
		o.value('60g', _('60 GHz'));
		o.default = '2g40';
		o.rmempty = false;
		depAuto(o);

		o = s.option(form.Value, 'mesh_phy_index', _('Force Radio Index'),
			_('Leave empty for auto-selection. Only needed on devices with multiple radios on the same band (e.g. enter 2 to force phy2).'));
		o.datatype = 'uinteger';
		o.optional = true;
		depAuto(o);

		o = s.option(form.ListValue, 'mesh_multi_interfaces', _('Multiple Mesh Interfaces'),
			_('Allow more than one mesh interface to be brought up, e.g. on more than one radio. Default: disabled.'));
		o.value('disabled', _('Disabled'));
		o.value('enabled', _('Enabled'));
		o.default = 'disabled';
		o.rmempty = false;
		depAuto(o);

		o = s.option(form.Value, 'auto_mesh_network', _('Mesh Firewall Zone'),
			_('Firewall zone used for the mesh, e.g. lan or guest. The wan and wan6 zones are not valid. ' +
			  'May differ per node. Default: lan.'));
		o.placeholder = 'lan';
		o.optional = true;
		o.validate = function(section_id, value) {
			if (value === 'wan' || value === 'wan6')
				return _('The wan and wan6 zones are not valid for the mesh network.');
			return true;
		};
		depAuto(o);

		o = s.option(form.Value, 'country', _('Country Code'),
			_('Overrides the country code in the wireless config (e.g. CN, US, DE). Defaults to DFS-ETSI if not set.'));
		o.datatype = 'maxlength(2)';
		o.optional = true;
		o.validate = function(section_id, value) {
			if (value && !/^[A-Za-z]{2}$/.test(value))
				return _('Enter a two letter country code.');
			return true;
		};
		depAuto(o);

		o = s.option(form.Value, 'mesh_basename', _('Mesh Interface Base Name'),
			_('The first 4 alphanumeric characters are used to build the interface name m-&lt;name&gt;-0. ' +
			  'Default: 11s, giving m-11s-0.'));
		o.placeholder = '11s';
		o.datatype = 'maxlength(4)';
		o.optional = true;
		o.validate = function(section_id, value) {
			if (value && !/^[A-Za-z0-9]+$/.test(value))
				return _('Use alphanumeric characters only, maximum 4.');
			return true;
		};
		/* 有意为之：mesh_basename 仅在自动配置模式下相关（手动模式接口名直接写在 wireless config）。
		   如需手动模式下也可编辑，删除下面这一行即可。 */
		// depAuto(o);

		o = s.option(form.RichListValue, 'portal_detect', _('Node Mode'),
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
		depAuto(o);

		o = s.option(form.Value, 'portal_detect_threshold', _('Portal Detect Watchdog'),
			_('Number of check intervals a peer node can fail to detect the portal before the watchdog ' +
			  'takes recovery action and eventually reboots the node. 0 = disabled. Default: 5.'));
		o.datatype = 'uinteger';
		o.placeholder = '5';
		o.optional = true;
		depAutoMode(o, ['1', '3', '5']);

		o = s.option(form.ListValue, 'portal_channel', _('Portal Channel (2.4 GHz only)'),
			_('Peer nodes automatically track the portal channel regardless of the mesh band.'));
		o.value('default', _('Use channel from wireless config'));
		o.value('auto', _('Auto select'));
		for (var ch = 1; ch <= 13; ch++)
			o.value(String(ch), _('Channel ') + ch);
		o.default = 'default';
		depAuto(o);

		o = s.option(form.Value, 'channel_tracking_checkinterval', _('Channel Tracking Start Interval (s)'),
			_('Minimum interval after which channel tracking begins on peer nodes. ' +
			  'Leave empty for the automatic value: check interval × 8 / 3 (26 s at the default check interval).'));
		o.datatype = 'uinteger';
		o.placeholder = _('auto');
		o.optional = true;
		depAutoMode(o, ['1', '3', '5']);

		o = s.option(form.Flag, 'portal_use_default_ipv4', _('Use Default IPv4 Address'),
			_('When enabled, the portal node uses the IPv4 address from /etc/config/network. ' +
			  'When disabled, the subnet is auto-calculated from the label MAC address.'));
		o.default = '0';
		o.rmempty = false;
		depAutoMode(o, ['0', '1']);

		o = s.option(form.Value, 'mesh_metric_threshold', _('Portal Selection Hysteresis'),
			_('A candidate portal must beat the current portal by at least this airtime metric delta. Default: 50.'));
		o.datatype = 'uinteger';
		o.placeholder = '50';
		o.optional = true;
		depAutoMode(o, ['1', '3', '5']);

		o = s.option(form.ListValue, 'cpe_mode', _('CPE IPv6 Mode'),
			_('Applies only when Node Mode is CPE (3).'));
		o.value('nat66', _('NAT66 (default, compatible with Android)'));
		o.value('prefix_delegation', _('Prefix Delegation'));
		o.value('relay', _('Relay'));
		o.default = 'nat66';
		o.rmempty = false;
		depAutoMode(o, ['3']);

		o = s.option(form.ListValue, 'mesh_gate_enable', _('AP Gate'),
			_('Controls whether this node creates a Wi-Fi access point (SSID).'));
		o.value('0', _('Disabled'));
		o.value('1', _('Enabled on all radios'));
		o.value('2', _('Enabled only on radios not shared with mesh'));
		o.default = '1';
		o.rmempty = false;
		depAuto(o);

		o = s.option(form.Value, 'mesh_gate_base_ssid', _('AP SSID'),
			_('Base SSID for the access point. Max 22 chars with suffix enabled, 30 without. ' +
			  'Leave empty to use the SSID from wireless config.'));
		o.datatype = 'maxlength(30)';
		o.optional = true;
		depGate(o);

		o = s.option(form.Flag, 'ssid_suffix_enable', _('SSID Suffix'),
			_('Append the last 4 digits of the mesh interface MAC to the SSID to distinguish nodes.'));
		o.default = '1';
		o.rmempty = false;
		depGate(o);

		o = s.option(form.RichListValue, 'mesh_gate_encryption', _('AP Encryption'));
		o.value('0', _('None / OWE transition'));
		o.value('1', _('SAE (WPA3)'));
		o.value('2', _('SAE-Mixed (WPA2+WPA3)'));
		o.value('3', _('WPA2 PSK'));
		o.value('4', _('OWE — Opportunistic Wireless Encryption'));
		o.default = '4';
		o.rmempty = false;
		depGate(o);

		o = s.option(form.Value, 'mesh_gate_key', _('AP Password'),
			_('Minimum 8 characters. Ignored for None and OWE encryption.'));
		o.password = true;
		o.datatype = 'minlength(8)';
		o.optional = true;
		depGateKey(o, 'mesh_gate_encryption');

		o = s.option(form.Value, 'mesh_path_cost', _('Mesh Interface Cost'),
			_('Interface cost of the mesh network. Range 0–65534, 0 disables path cost setting. Default: 65525.'));
		o.datatype = 'range(0,65534)';
		o.placeholder = '65525';
		o.optional = true;

		o = s.option(form.ListValue, 'mesh_node_mobility_level', _('Node Mobility Level'),
			_('Higher levels support faster relative movement between nodes at the cost of more backhaul overhead. Default: 2.'));
		o.value('0', _('Stationary (not recommended)'));
		o.value('1', _('HWMP RTS, AQL, rapid path convergence'));
		o.value('2', _('Up to 1.5 m/s relative velocity (default)'));
		o.value('3', _('Higher mobility'));
		o.value('4', _('Higher mobility'));
		o.value('5', _('Higher mobility'));
		o.value('6', _('PA / voice optimised (push-to-talk)'));
		o.default = '2';
		o.rmempty = false;

		o = s.option(form.Flag, 'mesh_path_stabilisation', _('Path Stabilisation'),
			_('Prevents path flapping caused by multipath signal-strength jitter. ' +
			  'Usually not needed when the mobility level is above 0. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;

		o = s.option(form.Value, 'reactive_path_stabilisation_threshold', _('Reactive Path Stabilisation Threshold'),
			_('Number of check intervals an unstable neighbour path must persist before path stabilisation activates. ' +
			  'Default: 10.'));
		o.datatype = 'min(1)';
		o.placeholder = '5';
		o.optional = true;

		o = s.option(form.Flag, 'mesh_mac_forced_forwarding', _('MAC Forced Forwarding'),
			_('Enable MAC forced forwarding on the mesh interface. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.Flag, 'gateway_proxy_arp', _('Gateway Proxy ARP'),
			_('Enable proxy ARP on the gateway bridge interface. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.Flag, 'mesh_leechmode_enable', _('Leech Mode'),
			_('Node acts as AP only: uses mesh backhaul but does not contribute to routing or forwarding. ' +
			  'Useful when the node is within range of 2+ peer nodes to avoid unstable multi-hop paths. ' +
			  'Valid only with mobility level 0 and not on a portal node; in Auto Detect mode it has no effect ' +
			  'while the node is acting as portal.'));
		o.default = '0';
		o.rmempty = false;
		o.depends({ 'mesh_node_mobility_level': '0', 'auto_config': '0' });
		['1', '3', '5'].forEach(function(mode) {
			o.depends({ 'mesh_node_mobility_level': '0', 'auto_config': '1', 'portal_detect': mode });
			o.depends({ 'mesh_node_mobility_level': '0', 'auto_config': '2', 'portal_detect': mode });
		});
		o.retain = true;

		o = s.option(form.Value, 'txpower', _('TX Power (dBm)'),
			_('Transmit power for the mesh radio. Values outside the regulatory domain are ignored. ' +
			  'Leave empty for driver/wireless default.'));
		o.datatype = 'uinteger';
		o.optional = true;

		o = s.option(form.Flag, 'use_default_beacon_interval', _('Force Beacon Interval 100'),
			_('Force beacon interval 100 on the mesh radio instead of deriving it from the mobility level. ' +
			  'Some drivers fail if the beacon interval is changed. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;

		o = s.option(form.Value, 'mesh_dtim_period', _('Mesh DTIM Period'),
			_('DTIM period in beacon intervals for the mesh interface. ' +
			  'Normally derived dynamically from the mobility level; ' +
			  'some drivers ignore this. Default: 2.'));
		o.datatype = 'uinteger';
		o.placeholder = '2';
		o.optional = true;

		o = s.option(form.Flag, 'swconfig_mac_skip', _('Skip swconfig MAC Walk'),
			_('On swconfig targets, leave bridge and port MAC addresses unchanged. ' +
			  'DSA and switchless boards do not use this option. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;

		o = s.option(form.Flag, 'vtun_enable', _('Enable VXLAN Tunnel'),
			_('Point-to-multipoint VXLAN tunnel between the portal and all compatible peers. ' +
			  'Requires <b>ip-full</b> and <b>vxlan</b> packages; ignored otherwise. ' +
			  'Enabled by default when those packages are installed.'));
		o.default = '1';
		o.rmempty = false;
		depAuto(o);

		o = s.option(form.Value, 'tun_id', _('Tunnel ID'),
			_('VXLAN tunnel identifier. Decimal, range 1–16777216 (24-bit). Default: 69.'));
		o.datatype = 'range(1,16777216)';
		o.placeholder = '69';
		o.optional = true;
		depVtun(o);

		o = s.option(form.Value, 'vtun_ip', _('VXLAN Tunnel IPv4 Gateway'),
			_('IPv4 gateway address for the vxlan tunnel bridge. ' +
			  'Active only when this node becomes a portal (mode 0 or 1). Default: auto-generated.'));
		o.datatype = 'ip4addr';
		o.optional = true;
		depVtun(o, ['0', '1', '3', '4']);

		o = s.option(form.Value, 'vtun_mask', _('VXLAN Tunnel Subnet Mask'),
			_('IPv4 subnet mask for the vxlan tunnel bridge. ' +
			  'Active only when this node becomes a portal (mode 0 or 1). Default: 255.255.255.0.'));
		o.datatype = 'ip4addr';
		o.placeholder = '255.255.255.0';
		o.optional = true;
		depVtun(o, ['0', '1']);

		o = s.option(form.Value, 'vtun_path_cost', _('VXLAN Interface Cost'),
			_('Interface cost of the vxlan tunnel network. Range 0–65534, 0 disables path cost setting. Default: 65525.'));
		o.datatype = 'range(0,65534)';
		o.placeholder = '65525';
		o.optional = true;
		depVtun(o);

		o = s.option(form.Value, 'vtun_base_ssid', _('VXLAN AP SSID'),
			_('Base SSID for the AP attached to the vxlan tunnel. Max 22 chars with suffix, 30 without. Default: VTunnel.'));
		o.datatype = 'maxlength(30)';
		o.placeholder = 'VTunnel';
		o.optional = true;
		depVtun(o);

		o = s.option(form.RichListValue, 'vtun_gate_encryption', _('VXLAN AP Encryption'),
			_('Encryption for the AP attached to the vxlan tunnel.'));
		o.value('0', _('None / OWE transition'));
		o.value('1', _('SAE (WPA3)'));
		o.value('2', _('SAE-Mixed (WPA2+WPA3)'));
		o.value('3', _('WPA2 PSK'));
		o.value('4', _('OWE — Opportunistic Wireless Encryption'));
		o.default = '4';
		o.rmempty = false;
		depVtun(o);

		o = s.option(form.Value, 'vtun_gate_key', _('VXLAN AP Password'),
			_('Encryption key for the vxlan-attached AP. Minimum 8 characters.'));
		o.password = true;
		o.datatype = 'minlength(8)';
		o.optional = true;
		dep(o, (function() {
			var conds = [];
			['1', '2'].forEach(function(auto) {
				['1', '2', '3'].forEach(function(enc) {
					conds.push({ 'auto_config': auto, 'vtun_enable': '1', 'vtun_gate_encryption': enc });
				});
			});
			return conds;
		})());

		o = s.option(form.Flag, 'vtun_isolate', _('Isolate VXLAN Clients'),
			_('Block forwarding between the mesh/lan zone and the vxlan zone. ' +
			  'VXLAN clients can then only reach the portal uplink, not the mesh LAN. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;
		depVtun(o);

		o = s.option(form.Flag, 'move_ethernet_to_vxlan_bridge', _('Move LAN Ethernet Ports to VXLAN Bridge'),
			_('Move physical LAN ethernet ports onto the vxlan trunk bridge. ' +
			  'Not used in CPE mode. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;
		depVtun(o, ['0', '1', '4', '5']);

		o = s.option(form.Flag, 'reboot_on_error', _('Reboot on Error'),
			_('Reboot the node when the watchdog detects IPv4 communication failure with the portal. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.Flag, 'stop_on_error', _('Stop on Error (overrides Reboot on Error)'),
			_('When the watchdog detects a portal communication failure, the daemon goes idle instead of rebooting. ' +
			  'Useful for nodes without a reset button. Takes priority over Reboot on Error.'));
		o.default = '0';
		o.rmempty = false;

		o = s.option(form.Flag, 'watchdog_nonvolatile_log', _('Watchdog Non-volatile Log (debug only)'),
			_('<b>Warning:</b> Writes watchdog actions to non-volatile storage (/mesh11sd_log/mesh11sd.log). ' +
			  'Leaving this enabled long-term may cause irreparable flash wear and consume storage. ' +
			  '<b>Disable immediately after debugging.</b>'));
		o.default = '0';
		o.rmempty = false;

		o = s.option(form.Flag, 'apmond_enable', _('Enable AP Monitor (apmond)'),
			_('Collects AP interface data from this node and sends it to the portal. ' +
			  'Requires uhttpd and px5g-mbedtls (or luci-ssl) packages. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.Value, 'apmond_cgi_dir', _('apmond CGI Directory'),
			_('Path for apmond CGI scripts when this node becomes a portal. Default: /www/cgi-bin.'));
		o.placeholder = '/www/cgi-bin';
		o.optional = true;
		dep(o, [
			{ 'apmond_enable': '1', 'auto_config': '0' },
			{ 'apmond_enable': '1', 'auto_config': '1', 'portal_detect': '0' },
			{ 'apmond_enable': '1', 'auto_config': '1', 'portal_detect': '1' },
			{ 'apmond_enable': '1', 'auto_config': '1', 'portal_detect': '4' },
			{ 'apmond_enable': '1', 'auto_config': '2', 'portal_detect': '0' },
			{ 'apmond_enable': '1', 'auto_config': '2', 'portal_detect': '1' },
			{ 'apmond_enable': '1', 'auto_config': '2', 'portal_detect': '4' }
		]);

		o = s.option(form.Flag, 'apmon_verbose_debug_enable', _('apmon Verbose Debug Log'),
			_('Enable verbose apmon debug logging, readable with the mesh11sd read_log command. Default: disabled.'));
		o.default = '0';
		o.rmempty = false;
		dep(o, [{ 'apmond_enable': '1' }]);

		o = s.option(form.Value, 'log_mountpoint', _('Log Mountpoint'),
			_('Storage mountpoint for the mesh11sd logging system; a mesh11sd subdirectory is created there. ' +
			  'Do not use system flash, it will cause premature flash failure. Default: /tmp.'));
		o.placeholder = '/tmp';
		o.optional = true;

		o = s.option(form.Value, 'max_log_entries', _('Max Log Entries'),
			_('Number of rolling log entries kept, shown by the read_log command. Default: 500.'));
		o.datatype = 'uinteger';
		o.placeholder = '500';
		o.optional = true;

		o = s.option(form.ListValue, 'odhcpd_log_level', _('odhcpd Log Level'),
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

		o = s.option(form.ListValue, 'wpad_debuglevel', _('wpad Debug Level'),
			_('wpa_supplicant verbosity via the wpad init script. Default: Warning.'));
		o.value('0', _('Quiet'));
		o.value('1', _('Error'));
		o.value('2', _('Warning'));
		o.value('3', _('Info'));
		o.value('4', _('Debug'));
		o.value('5', _('Excessive'));
		o.default = '2';
		o.rmempty = false;

		o = s.option(form.Value, 'mesh_backhaul_led', _('Mesh Backhaul LED'),
			_('LED is solid when the mesh interface is up; switches to Linux heartbeat when peers are connected. ' +
			  'Set to <b>none</b> to disable, or enter an LED name from /sys/class/leds/ (e.g. blue:run). ' +
			  'Default: auto (uses power/system LED).'));
		o.placeholder = 'auto';
		o.optional = true;

		o = s.option(form.Flag, 'manage_opennds_startup', _('Manage openNDS Startup'),
			_('If openNDS is installed, mesh11sd manages its startup and synchronises nft rulesets. ' +
			  'Disabling may cause crash loops because the openNDS gateway interface may not be ready in time. ' +
			  'Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.Flag, 'connect_show_all', _('Connect: Show All Nodes'),
			_('When listing nodes with mesh11sd connect, also include reachable island meshes. ' +
			  'When disabled, only nodes in this contiguous mesh are listed. Default: enabled.'));
		o.default = '1';
		o.rmempty = false;

		s = m.section(form.NamedSection, 'mesh_params');
		s.anonymous = true;
		s.addremove = false;

		o = s.option(form.Value, 'mesh_rssi_threshold', _('RSSI Threshold (dBm)'),
			_('Minimum signal strength required to establish a peer link. Range: -100 to 0. Default: -63.'));
		o.datatype = 'range(-100,0)';
		o.optional = true;
		o.placeholder = '-63';

		o = s.option(form.Value, 'mesh_max_peer_links', _('Max Peer Links'),
			_('Maximum number of peer links allowed per node. Default: 16.'));
		o.datatype = 'uinteger';
		o.optional = true;
		o.placeholder = '16';

		return m.render();
	}
});
