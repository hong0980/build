'use strict';
'require view';
'require rpc';
'require poll';
'require dom';
'require ui';

var callMyshaperLog = rpc.declare({
	object: 'myshaper',
	method: 'log',
	expect: { '': {} }
});

return view.extend({
	render: function() {
		var logEl = E('div', { 'id': 'myshaper-log' });
		var logCache = '';

		var pollLog = function() {
			return callMyshaperLog().then(function(result) {
				var items = (result && result.log) || [];
				var rows = items.map(function(msg) {
					var cls = /警告|失败|错误|Warning|failed|error/i.test(msg)
						? ' style="color:#b00"' : '';
					return '<div' + cls + '>' + msg + '</div>';
				});
				var body = E('div');
				dom.content(body, E([], []));
				body.innerHTML = rows.join('');
				var html = E('div', { 'class': 'cbi-section' }, [
					E('h3', {}, _('Log') + ' (' + items.length + ')'),
					items.length === 0
						? E('em', {}, _('No log entries yet (records appear after the first rule apply)'))
						: E('div', {
							style: 'max-height:480px; overflow-y:auto; font-family:monospace; font-size:0.85em; background:#f6f6f6; padding:8px; border-radius:4px;'
						}, body)
				]);
				if (html.outerHTML !== logCache) {
					logCache = html.outerHTML;
					dom.content(logEl, html);
				}
			});
		};

		poll.add(pollLog, 5);

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, _('Log')),
			E('div', { 'class': 'cbi-map-descr' },
				_('Auto refresh every 5 seconds. Shows rule hits and errors. Source: /var/log/myshaper.log')),
			E('div', { 'style': 'margin-bottom:1em' },
				E('button', {
					'class': 'btn cbi-button cbi-button-action important',
					click: pollLog
				}, _('Refresh now'))),
			logEl
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
