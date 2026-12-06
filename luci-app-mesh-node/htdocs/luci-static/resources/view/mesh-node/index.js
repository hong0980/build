'use strict';
'require view';
'require form';
'require fs';
'require rpc';
'require uci';
'require ui';
'require tools.widgets as widgets';

var COMBO_MODES = [
  ['bridge_dhcp', _('Bridge + DHCP Client')],
  ['bridge_static', _('Bridge + Static IP')],
  ['pppoe_none', _('PPPoE Gateway')],
  ['dhcp_none', _('DHCP Gateway')],
  ['custom', _('Custom / Manual')]
];

var BAND_DEFS = [
  { band: '2g', title: _('2.4 GHz'), ssid: 'ssid_2g', key: 'key_2g' },
  { band: '5g', title: _('5 GHz'), ssid: 'ssid_5g', key: 'key_5g' },
  { band: '6g', title: _('6 GHz'), ssid: 'ssid_6g', key: 'key_6g' }
];

var PROTECTED = ['mesh_node', 'network', 'system', 'ucitrack', 'uhttpd', 'dropbear', 'log', 'wpad', 'mesh11sd', 'usteer'];

function showModal(title, content) {
  var div = E('div', { 'class': 'cbi-section' }, [ E('p', { 'style': 'white-space:pre-wrap;word-break:break-all' }, content) ]);
  ui.showModal(title, [ div ], [ E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Close')) ]);
}

return view.extend({
  load: function() {
	var m11Running = fs.exec('/etc/init.d/mesh11sd', ['running']).then(function(r) { return r.code === 0; }).catch(function() { return false; });
	var usteerRunning = fs.exec('/etc/init.d/usteer', ['running']).then(function(r) { return r.code === 0; }).catch(function() { return false; });
	var initList = fs.list('/etc/init.d').then(function(entries) {
	  var out = [];
	  entries.forEach(function(e) {
		if (e.type !== 'file') return;
		if (PROTECTED.indexOf(e.name) >= 0) return;
		out.push(e.name);
	  });
	  out.sort();
	  return out;
	}).catch(function() { return []; });
	var lanMac = fs.exec_direct('/usr/bin/jsonfilter', ['-i', '/etc/board.json', '-e', '@.network.lan.macaddr']).then(function(s) { return (s || '').trim().replace(/:/g, ''); }).catch(function() { return ''; });

	return Promise.all([
		uci.load('mesh_node'),
		uci.load('wireless'),
		uci.load('network'),
		uci.load('mesh11sd'),
		uci.load('usteer'),
		m11Running,
		usteerRunning,
		initList,
		lanMac
	]).then(function(res) {
	  var info = {
		m11Running: res[5],
		usteerRunning: res[6],
		initList: res[7],
		lanMac: res[8],
		wifi_ssid: '',
		wifi_pass: '',
		ssid_2g: '',
		key_2g: '',
		ssid_5g: '',
		key_5g: '',
		ssid_6g: '',
		key_6g: '',
		mesh_id: '',
		mesh_pass: '',
		lan_ip: '',
		gateway: ''
	  };
	  // per band ssid/key from mesh_node
	  BAND_DEFS.forEach(function(b) {
		info[b.ssid] = uci.get('mesh_node', 'main', b.ssid) || '';
		info[b.key] = uci.get('mesh_node', 'main', b.key) || '';
	  });
	  // fix: backfill merged ssid from per band when they are equal
	  if (info.ssid_2g && info.ssid_2g === info.ssid_5g) {
		info.wifi_ssid = info.ssid_2g;
		info.wifi_pass = info.key_2g;
	  } else {
		info.wifi_ssid = uci.get('mesh_node', 'main', 'wifi_ssid') || '';
		info.wifi_pass = uci.get('mesh_node', 'main', 'wifi_pass') || '';
	  }
	  info.mesh_id = uci.get('mesh_node', 'main', 'mesh_id') || '';
	  info.mesh_pass = uci.get('mesh_node', 'main', 'mesh_pass') || '';
	  info.lan_ip = uci.get('mesh_node', 'main', 'lan_ip') || '';
	  info.gateway = uci.get('mesh_node', 'main', 'gateway') || '';
	  return info;
	});
  },

  render: function(info) {
	var m = new form.Map('mesh_node', _('Mesh Node'), _('One page to manage mesh, AP and gateway mode.'));
	m.chain('mesh11sd');
	m.chain('network');
	m.chain('usteer');

	var s = m.section(form.NamedSection, 'main', 'main', _('Mesh Node'));
	s.anonymous = true;
	s.addremove = false;
	s.tab('basic', _('Basic'));
	s.tab('wireless', _('Wireless'));
	s.tab('mesh', _('Mesh'));
	s.tab('batadv', _('【entity-Batman¦canonical_name=Batman】-adv'));
	s.tab('mesh11sd', _('Mesh11sd'));
	s.tab('usteer', _('Usteer'));
	s.tab('services', _('Services'));

	function m11opt(widget, name, section, conditions, title, desc) {
	  var o = s.taboption('mesh11sd', widget, name, title, desc);
	  o.uciconfig = 'mesh11sd';
	  o.ucisection = section || 'setup';
	  var base = { 'mesh_node.main.band_mode': '2' };
	  if (!conditions) {
		o.depends(base);
	  } else if (Array.isArray(conditions)) {
		conditions.forEach(function(c) { o.depends(Object.assign({}, base, c)); });
	  } else {
		o.depends(Object.assign({}, base, conditions));
	  }
	  return o;
	}

	function batadvopt(widget, name, uciKey, conditions, title, desc) {
	  var o = s.taboption('batadv', widget, name, title, desc);
	  var base = { 'mesh_node.main.use_batadv': '1' };
	  if (!conditions) o.depends(base);
	  else if (Array.isArray(conditions)) conditions.forEach(function(c) { o.depends(Object.assign({}, base, c)); });
	  else o.depends(Object.assign({}, base, conditions));
	  o.load = function(section_id) {
		var proto = uci.get('mesh_node', section_id, 'batadv_proto');
		if (!proto) return null;
		return uci.get('network', proto, uciKey);
	  };
	  o.write = function(section_id, value) {
		var proto = s.formvalue(section_id, 'batadv_proto');
		if (!proto) return;
		uci.set('network', proto, uciKey, value);
	  };
	  o.remove = function(section_id) {
		var proto = uci.get('mesh_node', section_id, 'batadv_proto');
		if (proto) uci.unset('network', proto, uciKey);
	  };
	  return o;
	}

	function usteeropt(widget, name, conditions, title, desc) {
	  var o = s.taboption('usteer', widget, name, title, desc);
	  o.uciconfig = 'usteer';
	  o.ucisection = '@usteer[0]';
	  // fix: usteer must also depend on use_batadv == 0, not only enable_usteer
	  var base = { 'mesh_node.main.use_batadv': '0', 'mesh_node.main.enable_usteer': '1' };
	  if (!conditions) o.depends(base);
	  else if (Array.isArray(conditions)) conditions.forEach(function(c) { o.depends(Object.assign({}, base, c)); });
	  else o.depends(Object.assign({}, base, conditions));
	  return o;
	}

	// Basic
	var o;
	o = s.taboption('basic', form.Flag, 'enabled', _('Enable'), _('Enable mesh_node management.'));
	o.default = '0';
	o.rmempty = false;

	o = s.taboption('basic', form.ListValue, 'combo_mode', _('Mode'), _('Gateway or bridge mode.'));
	COMBO_MODES.forEach(function(v) { o.value(v[0], v[1]); });
	o.default = 'bridge_static';
	o.onchange = function(ev, section_id, value) {
	  var lanEl = this.section.getUIElement(section_id, 'lan_proto');
	  var wanEl = this.section.getUIElement(section_id, 'wan_proto');
	  if (!lanEl || !wanEl) return;
	  if (value === 'bridge_dhcp') { wanEl.setValue('bridge'); lanEl.setValue('dhcp'); }
	  else if (value === 'bridge_static') { wanEl.setValue('bridge'); lanEl.setValue('static'); }
	  else if (value === 'pppoe_none') { wanEl.setValue('pppoe'); lanEl.setValue('none'); }
	  else if (value === 'dhcp_none') { wanEl.setValue('dhcp'); lanEl.setValue('none'); }
	  else if (value === 'custom') { wanEl.setValue('dhcp'); lanEl.setValue('none'); }
	};

	o = s.taboption('basic', form.ListValue, 'wan_proto', _('WAN Proto'), _('WAN protocol.'));
	o.value('bridge', _('Bridge'));
	o.value('pppoe', _('PPPoE'));
	o.value('dhcp', _('DHCP Client'));
	o.default = 'bridge';
	// fix: do not map dhcp to custom, custom is only reachable via combo_mode
	o.defaults = { 'pppoe': [{ 'combo_mode': 'pppoe_none' }], 'dhcp': [{ 'combo_mode': 'dhcp_none' }], 'bridge': [{ 'combo_mode': 'bridge_dhcp' }] };

	o = s.taboption('basic', form.ListValue, 'lan_proto', _('LAN Proto'), _('LAN protocol.'));
	o.value('dhcp', _('DHCP Client'));
	o.value('static', _('Static IP'));
	o.value('none', _('Gateway / None'));
	o.default = 'static';
	o.defaults = { 'dhcp': [{ 'combo_mode': 'bridge_dhcp' }], 'static': [{ 'combo_mode': 'bridge_static' }], 'none': [{ 'combo_mode': 'dhcp_none' }] };

	// fix: only depend on lan_proto static, not OR with combo custom
	o = s.taboption('basic', form.Value, 'lan_ip', _('LAN IP'), _('Static LAN IP.'));
	o.datatype = 'ip4addr';
	o.rmempty = false;
	o.default = info.lan_ip;
	o.depends('lan_proto', 'static');

	o = s.taboption('basic', form.Value, 'gateway', _('Gateway'), _('Gateway for static LAN.'));
	o.datatype = 'ip4addr';
	o.rmempty = false;
	o.default = info.gateway;
	o.depends('lan_proto', 'static');

	o = s.taboption('basic', form.Value, 'pppoe_user', _('PPPoE User'), _('PPPoE username.'));
	o.datatype = 'minlength(1)';
	o.rmempty = false;
	o.depends('wan_proto', 'pppoe');

	o = s.taboption('basic', form.Value, 'pppoe_pass', _('PPPoE Password'), _('PPPoE password.'));
	o.password = true;
	o.datatype = 'minlength(1)';
	o.rmempty = false;
	o.depends('wan_proto', 'pppoe');

	o = s.taboption('basic', form.Value, 'hostname', _('Hostname'), _('Device hostname.'));
	if (info.lanMac) o.default = 'OpenWrt-' + info.lanMac.slice(-6).toUpperCase();

	o = s.taboption('basic', form.ListValue, 'log_level', _('Hostapd Log Level'), _('Log level for hostapd.'));
	o.value('0', _('0'));
	o.value('1', _('1'));
	o.value('2', _('2'));
	o.default = '1';

	o = s.taboption('basic', form.ListValue, 'band_mode', _('Band Mode'), _('How mesh works.'));
	o.value('0', _('Wireless + Wired'));
	o.value('1', _('Wired Only'));
	o.value('2', _('Mesh11sd'));
	o.default = '0';

	// Wireless
	o = s.taboption('wireless', form.Flag, 'band_merge', _('Band Merge'), _('Use one SSID for all bands.'));
	o.default = '0';
	o.rmempty = false;
	o.depends('band_mode', /(0|1)/);

	o = s.taboption('wireless', form.Value, 'wifi_ssid', _('Merged SSID'), _('One SSID for all bands.'));
	o.datatype = 'minlength(1)';
	o.rmempty = false;
	o.default = info.wifi_ssid;
	o.depends('band_merge', '1');

	o = s.taboption('wireless', form.Value, 'wifi_pass', _('Merged Password'), _('Password for merged SSID.'));
	o.password = true;
	o.datatype = 'wpakey';
	o.rmempty = false;
	o.default = info.wifi_pass;
	o.depends('band_merge', '1');

	BAND_DEFS.forEach(function(b) {
	  var so = s.taboption('wireless', form.Value, b.ssid, b.title + ' ' + _('SSID'), _('SSID for ') + b.title);
	  so.datatype = 'minlength(1)';
	  so.rmempty = false;
	  so.default = info[b.ssid] || 'HomeWiFi';
	  so.depends('band_merge', '0');
	  var ko = s.taboption('wireless', form.Value, b.key, b.title + ' ' + _('Password'), _('Password for ') + b.title);
	  ko.password = true;
	  ko.datatype = 'wpakey';
	  ko.rmempty = false;
	  ko.default = info[b.key] || '';
	  ko.depends('band_merge', '0');
	});

	// Mesh
	o = s.taboption('mesh', form.ListValue, 'mesh_radio', _('Mesh Radio'), _('Which band builds mesh.'));
	o.value('none', _('All Bands'));
	o.value('2g', _('2.4 GHz'));
	o.value('5g', _('5 GHz'));
	o.value('6g', _('6 GHz'));
	o.default = 'none';
	o.depends('band_mode', '0');

	o = s.taboption('mesh', widgets.NetworkSelect, 'mesh_network', _('Mesh Network'), _('Network for mesh interface.'));
	o.default = 'lan';
	o.depends('band_mode', '0');

	o = s.taboption('mesh', form.Value, 'mesh_id', _('Mesh ID'), _('802.11s mesh ID.'));
	o.datatype = 'minlength(1)';
	o.rmempty = false;
	o.default = info.mesh_id || 'HomeMesh';
	o.depends('band_mode', '0');

	o = s.taboption('mesh', form.Value, 'mesh_pass', _('Mesh Password'), _('Password for mesh link.'));
	o.password = true;
	o.datatype = 'wpakey';
	o.rmempty = false;
	o.default = info.mesh_pass || '';
	o.depends('band_mode', '0');

	o = s.taboption('mesh', form.Flag, 'use_batadv', _('Use 【entity-Batman¦canonical_name=Batman】-adv'), _('Use 【entity-batman¦canonical_name=Batman】-adv instead of 802.11s forwarding.'));
	o.default = '0';
	o.rmempty = false;
	o.depends('band_mode', '0');
	// fix: removed old tab click hack

	o = s.taboption('mesh', form.Button, '_mesh_status_btn', _('Mesh Status'), _('Show live mesh status.'));
	o.inputtitle = _('Show Mesh Status');
	o.onclick = function(ev, section_id) {
	  var useBat = s.formvalue(section_id, 'use_batadv') === '1';
	  var proto = s.formvalue(section_id, 'batadv_proto') || 'bat0';
	  if (useBat) {
		var cmds = [
		  ['meshif', proto, 'neighbors', 'json'],
		  ['meshif', proto, 'originators', 'json'],
		  ['meshif', proto, 'gateways', 'json'],
		  ['meshif', proto, 'statistics', 'json'],
		  ['meshif', proto, 'statistics']
		];
		var promises = cmds.map(function(a) {
		  return fs.exec_direct('/usr/sbin/batctl', a).then(function(r) { return (r || '').trim(); }).catch(function(e) { return '(error: ' + e + ')'; });
		});
		return Promise.all(promises).then(function(rs) {
		  var out = '';
		  rs.forEach(function(content, i) {
			try { content = JSON.stringify(JSON.parse(content), null, 2); } catch (e) {}
			out += '=== ' + cmds[i].join(' ') + ' ===\n' + content + '\n\n';
		  });
		  showModal(_('Batman Status'), out);
		});
	  } else {
		// fix: derive mesh ifname from radio, not only UCI ifname which is often empty
		var ifaces = [];
		uci.sections('wireless', 'wifi-iface', function(sec) {
		  if (sec.mode !== 'mesh') return;
		  var dev = sec.device || '';
		  var ifname = sec.ifname || '';
		  if (!ifname && dev) {
			var idx = dev.replace('radio', '');
			ifname = 'phy' + idx + '-mesh0';
		  }
		  if (ifname) ifaces.push(ifname);
		});
		if (ifaces.length === 0) {
		  showModal(_('Mesh Status'), _('No active mesh interface found.'));
		  return;
		}
		var ps = [];
		ifaces.forEach(function(ifn) {
		  ps.push(fs.exec_direct('/usr/sbin/iw', ['dev', ifn, 'station', 'dump']).then(function(r) { return '=== ' + ifn + ' station dump ===\n' + (r || ''); }).catch(function(e) { return '(error: ' + e + ')'; }));
		  ps.push(fs.exec_direct('/usr/sbin/iw', ['dev', ifn, 'mpath', 'dump']).then(function(r) { return '=== ' + ifn + ' mpath dump ===\n' + (r || ''); }).catch(function(e) { return '(error: ' + e + ')'; }));
		});
		return Promise.all(ps).then(function(rs) { showModal(_('Mesh Status'), rs.join('\n\n')); });
	  }
	};
	o.depends('band_mode', '0');

	// Batadv
	o = s.taboption('batadv', form.Value, 'batadv_proto', _('Batman Interface'), _('e.g. bat0'));
	o.default = 'bat0';
	o.rmempty = false;
	o.depends('use_batadv', '1');

	o = s.taboption('batadv', form.Value, 'batadv_hardif', _('Batman Hard Interface'), _('e.g. batmesh'));
	o.default = 'batmesh';
	o.rmempty = false;
	o.depends('use_batadv', '1');

	batadvopt(form.ListValue, 'gw_mode', 'gw_mode', '', _('Gateway Mode'), _('Batman gateway mode.')).value('off', _('Off')).value('client', _('Client')).value('server', _('Server'));
	batadvopt(form.ListValue, 'routing_algo', 'routing_algo', '', _('Routing Algo'), _('BATMAN IV or V.')).value('BATMAN_IV', _('BATMAN IV')).value('BATMAN_V', _('BATMAN V'));
	batadvopt(form.Flag, 'multicast_mode', 'multicast_mode', '', _('Multicast Mode'), _('Enable multicast.'));

	// Mesh11sd
	o = m11opt(form.Flag, 'm11_enable', 'setup', '', _('Enable Mesh11sd'), _('Enable mesh11sd daemon.'));
	o.default = '0';
	o.rmempty = false;
	o.write = function(section_id, value) {
	  uci.set('mesh_node', section_id, 'm11_enable', value);
	  return form.Flag.prototype.write.call(this, section_id, value);
	};

	o = m11opt(form.DummyValue, '_m11_badge', 'setup', '', _('Live Status'), _('Current mesh11sd status.'));
	o.rawhtml = true;
	o.cfgvalue = function(section_id) {
	  var status = info.m11Running ? _('Running') : _('Stopped');
	  return E('div', {}, [ E('span', {}, status + ' '), E('button', {
		'class': 'btn cbi-button',
		'click': ui.createHandlerFn(this, function() {
		  return fs.exec_direct('/usr/sbin/mesh11sd', ['status']).then(function(r) {
			var c = r || '';
			try { c = JSON.stringify(JSON.parse(c), null, 2); } catch (e) {}
			showModal(_('Mesh11sd Status'), c);
		  }).catch(function(e) { showModal(_('Mesh11sd Status'), '(error: ' + e + ')'); });
		})
	  }, _('Show Status')) ]);
	};

	m11opt(form.Flag, 'auto_config', 'setup', '', _('Auto Config'), _('Let mesh11sd auto configure.'));
	m11opt(form.ListValue, 'mesh_gate_enable', 'setup', '', _('Mesh Gate'), _('Enable mesh gate.')).value('0', _('Off')).value('1', _('On')).value('2', _('On + DHCP'));
	m11opt(form.Value, 'mesh_gate_base_ssid', 'setup', { 'mesh_gate_enable': /(1|2)/ }, _('Gate Base SSID'), _('Base SSID for gate.'));
	m11opt(form.ListValue, 'mesh_gate_encryption', 'setup', { 'mesh_gate_enable': /(1|2)/ }, _('Gate Encryption'), _('Encryption for gate.')).value('0', _('None / OWE Transition')).value('4', _('OWE'));
	m11opt(form.ListValue, 'portal_detect', 'setup', '', _('Portal Detect'), _('How to detect portal.')).value('0', _('Forced Portal')).value('1', _('Auto')).value('3', _('CPE')).value('4', _('Forced Non-Portal')).value('5', _('TPN'));
	// fix: portal_channel also for auto
	m11opt(form.Value, 'portal_channel', 'setup', { 'portal_detect': /(0|1)/ }, _('Portal Channel'), _('Channel for portal.'));
	m11opt(form.Flag, 'portal_use_default_ipv4', 'setup', { 'portal_detect': /(0|1|4)/ }, _('Portal Default IPv4'), _('Use default IPv4 for portal.'));
	m11opt(form.Flag, 'cpe_mode', 'setup', { 'portal_detect': '3' }, _('CPE Mode'), _('Enable CPE mode.'));
	m11opt(form.ListValue, 'mesh_node_mobility_level', 'setup', '', _('Mobility Level'), _('Mobility level.')).value('0', _('Static')).value('1', _('Mobile'));
	m11opt(form.Flag, 'leechmode', 'setup', [{ 'mesh_node_mobility_level': '0', 'auto_config': '0' }, { 'mesh_node_mobility_level': '0', 'portal_detect': /(1|3|5)/ }], _('Leech Mode'), _('Enable leech mode.'));
	m11opt(form.Flag, 'vtun_enable', 'setup', [{ 'auto_config': '0' }, { 'portal_detect': /(0|1|4|5)/ }], _('VTUN'), _('Enable VTUN.'));
	m11opt(form.ListValue, 'vtun_gate_encryption', 'setup', { 'vtun_enable': '1' }, _('VTUN Encryption'), _('Encryption for VTUN.')).value('0', _('None')).value('4', _('OWE'));
	m11opt(form.Value, 'mesh_rssi_threshold', 'mesh_params', '', _('RSSI Threshold'), _('Minimum RSSI for mesh.'));
	m11opt(form.Value, 'mesh_max_peer_links', 'mesh_params', '', _('Max Peer Links'), _('Max mesh peer links.'));

	// Usteer
	o = s.taboption('usteer', form.Flag, 'enable_usteer', _('Enable Usteer'), _('Enable usteer steering.'));
	o.default = '0';
	o.rmempty = false;
	o.depends('use_batadv', '0');
	o.write = function(section_id, value) {
	  uci.set('usteer', '@usteer[0]', 'enabled', value);
	  return form.Flag.prototype.write.call(this, section_id, value);
	};

	usteeropt(form.Flag, 'band_steering', '', _('Band Steering'), _('Steer between bands.'));
	usteeropt(form.Value, 'sta_block_timeout', '', _('STA Block Timeout'), _('Block timeout for STA.'));
	usteeropt(form.Value, 'local_sta_timeout', '', _('Local STA Timeout'), _('Local STA timeout.'));

	// Services, fix: load init list in load(), not in render()
	o = s.taboption('services', form.MultiValue, 'init', _('Disabled Services'), _('Services selected here will be stopped and disabled on save. Gateway will keep firewall and dnsmasq.'));
	info.initList.forEach(function(name) { o.value(name, name); });
	// fix: array default, not space string, and do not include firewall/dnsmasq by default
	o.default = ['arpbind', 'miniupnpd', 'odhcpd'];

	// fix: batadv migrate, do not leave old interfaces when disabling
	var origParse = m.parse.bind(m);
	m.parse = function() {
	  var enabled = s.formvalue('main', 'enabled');
	  var proto = s.formvalue('main', 'batadv_proto');
	  var hardif = s.formvalue('main', 'batadv_hardif');
	  var useBat = s.formvalue('main', 'use_batadv');
	  function migrate(oldName, newName, defaults) {
		if (!newName) return;
		if (oldName && oldName !== newName) {
		  var oldSec = uci.get('network', oldName);
		  if (oldSec) {
			var newSec = uci.get('network', newName);
			if (!newSec) {
			  uci.add('network', 'interface', newName);
			  Object.keys(oldSec).forEach(function(k) {
				if (k.charAt(0) === '.') return;
				uci.set('network', newName, k, oldSec[k]);
			  });
			}
			uci.remove('network', oldName);
			return;
		  }
		}
		var cur = uci.get('network', newName);
		if (!cur) {
		  uci.add('network', 'interface', newName);
		  Object.keys(defaults).forEach(function(k) { uci.set('network', newName, k, defaults[k]); });
		}
	  }
	  var oldProto = uci.get('mesh_node', 'main', 'batadv_proto');
	  var oldHardif = uci.get('mesh_node', 'main', 'batadv_hardif');
	  if (enabled === '1' && useBat === '1') {
		migrate(oldProto, proto, { proto: 'batadv', multipath: 'off' });
		migrate(oldHardif, hardif, { proto: 'batadv_hardif', mtu: '2304' });
		if (proto && hardif) uci.set('network', hardif, 'master', proto);
	  }
	  return origParse();
	};

	return m.render();
  }
});
