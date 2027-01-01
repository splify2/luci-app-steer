'use strict';
'require view';
'require rpc';

var bundle;
var methodArgs = {
	dns_map: ['name', 'ip', 'channel', 'limit', 'cursor'], awg_options: ['out', 'draft'],
	amnezia_preview: ['data'], amnezia_import: ['data', 'drafts'], amnezia_cleanup: ['drafts'],
	xsteer_pending: [], xsteer_status: ['out'], xsteer_nodes: ['out'], xsteer_import: ['out', 'data', 'pin', 'draft'], xsteer_enroll: ['out', 'draft'], xsteer_cleanup: ['drafts'], xsteer_rebuild: ['out', 'rev'], xsteer_select: ['out', 'choice', 'rev'], xsteer_probe: ['out'],
	xsteer_sub_import: ['out', 'url', 'draft'], xsteer_sub_status: ['out', 'refresh'], xsteer_sub_reenroll: ['out', 'rev'],
	names_set: ['kind', 'id', 'title'],
	adblock_status: [], adblock_set: ['on', 'level', 'tif', 'strict', 'auto', 'allow', 'block'], adblock_update: [], adblock_check: ['domain'],
	takeover_scan: [], takeover_apply: ['confirm'], takeover_reset: ['confirm'],
	zm_migrate_scan: [], zm_migrate_preview: [], zm_migrate_apply: ['plan', 'confirm'], zm_migrate_undo: ['backup', 'confirm'],

	core_status: [], core_install: [], update_status: ['force'], update_run: ['target'], awg_status: [], awg_install: [], state: [], live: [], diag: [], conns: [], journal: [], nodes: ['out'], node_ping: ['out'], explain: ['target'], dns_log: [], catalog: [], catalog_index: [], catalog_icons: ['have'],
	node_settings: ['out'], plugin_status: [], plugin_update: ['id'], plugin_migrate: [], plugin_install: ['id'], plugin_remove: ['id'], plugin_job: ['job'], apply: ['rev', 'patch', 'files'],
	zapret2_status: [], zapret2_results: ['key'], zapret2_test: ['mode', 'extra', 'domains', 'custom'], zapret2_stop: [], zapret2_apply: ['key', 'name', 'group'],
	zapret2_auto: ['time', 'mode', 'youtube', 'nochange', 'run'], zapret2_install: ['update'], zapret2_clear: ['key'], zapret2_game: ['variant', 'fake', 'xtreme'], zapret2_discord: ['on'],
	zapret2_service: ['action'], zapret2_log: [], zapret2_latest: ['force'], zapret2_exclude: [], zapret2_exclude_set: ['text', 'fetch'], zapret2_conf: ['action'], zapret2_remove: ['confirm'], zapret2_remove_info: [],
	warp_zm_status: [], spec_history: [], spec_history_get: ['id'], warp_zm: ['cmd', 'count', 'repick', 'minutes', 'cfg'],
	select: ['group', 'member', 'auto'], subs: [], sub_set: ['path', 'every'], sub_refresh: ['path'], fetch_lists: [], lists_source: ['url', 'reset'], list_view: ['name', 'list', 'q', 'limit'], engine: ['action']
};

// Unbatched calls with a long timeout: they download, install or rebuild.
var longCalls = ['zm_migrate_preview', 'sub_refresh', 'core_status', 'core_install', 'update_status', 'awg_status', 'awg_install', 'node_ping',
	'zapret2_apply', 'zapret2_game', 'zapret2_discord', 'zapret2_service', 'zapret2_latest', 'zapret2_exclude_set', 'zapret2_conf', 'zapret2_remove_info', 'warp_zm', 'apply', 'fetch_lists'];

function loadBundle() {
	if (!bundle) {
		var script = E('script', { src: L.resource('steer-ui/app.js') + '?v=@STEER_ASSET_VERSION@', async: true });
		var style = E('link', { rel: 'stylesheet', href: L.resource('steer-ui/app.css') + '?v=@STEER_ASSET_VERSION@' });
		function load(node) {
			return new Promise(function(resolve, reject) {
				node.onload = resolve;
				node.onerror = reject;
				document.head.appendChild(node);
			});
		}
		bundle = Promise.all([load(script), load(style)]).then(function() {
			if (!window.SteerLuci || typeof window.SteerLuci.mount !== 'function')
				throw new Error('Steer bundle did not register');
			return window.SteerLuci.mount;
		}).catch(function(error) {
			script.remove(); style.remove(); bundle = null;
			throw error;
		});
	}
	return bundle;
}

// Splash: a small loading window drawn by this view file before the bundle arrives,
// so the page never sits on LuCI's grey spinner. Its stage line and bar follow the
// real steps (interface, then steer state); the app fades it out after the first state.
var splashCss = '.sr-splash{position:relative;display:grid;place-items:center;min-height:60vh;z-index:2;' +
	'font:400 13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:#71717a}' +
	'.sr-splash .win{width:min(300px,calc(100vw - 32px));box-sizing:border-box;padding:28px 24px 0;border-radius:16px;text-align:center;' +
	'background:#fff;border:1px solid rgba(23,23,23,.08);box-shadow:0 12px 32px -12px rgba(0,0,0,.22)}' +
	'.sr-splash svg{display:block;width:64px;height:64px;margin:0 auto 16px}' +
	'.sr-splash rect{fill:#f4f4f5;stroke:rgba(23,23,23,.1)}' +
	'.sr-splash path{stroke:#5e72e4}' +
	'.sr-splash .name{font-size:17px;font-weight:500;color:#18181b}' +
	'.sr-splash .st{margin-top:4px;min-height:19px}' +
	'.sr-splash .bar{height:4px;margin:16px 0 20px;border-radius:2px;background:rgba(113,113,122,.16);overflow:hidden}' +
	'.sr-splash .bar i{display:block;height:100%;width:8%;border-radius:2px;background:#5e72e4;transition:width .16s ease-out}' +
	'.sr-splash .tip{margin:0 -24px;padding:12px 24px 16px;border-top:1px solid rgba(23,23,23,.07);font-size:12px;text-align:left}' +
	'.sr-splash .tip b{display:block;font-weight:500;color:#52525b;margin-bottom:2px}' +
	'.sr-splash.dark{color:#a1a1aa}.sr-splash.dark .win{background:#1c1c1e;border-color:rgba(237,237,237,.08);box-shadow:0 12px 32px -12px rgba(0,0,0,.6)}' +
	'.sr-splash.dark rect{fill:#2a2a2d;stroke:rgba(237,237,237,.08)}.sr-splash.dark .name{color:#f4f4f5}.sr-splash.dark .tip{border-color:rgba(237,237,237,.07)}' +
	'.sr-splash.dark .tip b{color:#d4d4d8}.sr-splash.dark .bar{background:rgba(161,161,170,.16)}' +
	'@media (prefers-reduced-motion:reduce){.sr-splash .bar i{transition:none}}';

var splashTips = [
	'Подписку Steer вставляют в «Правила и VPN» → «Добавить подключение».',
	'Правки копятся в плашке внизу и применяются одной кнопкой.',
	'Тройной клик по значку SteerUI проверяет обновления.'
];

function darkPage() {
	var m = (getComputedStyle(document.body).backgroundColor || '').match(/\d+(\.\d+)?/g);
	if (m && m.length >= 3 && !(m.length >= 4 && +m[3] === 0)) return (m[0] * 299 + m[1] * 587 + m[2] * 114) / 1000 < 128;
	return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

// Stage of the loading window: text and bar share. The app calls the same thing
// through the node's srStage property once it starts reading steer state.
function splashStage(cover, text, part) {
	var st = cover.querySelector('.st'), bar = cover.querySelector('.bar i');
	if (st) st.textContent = text;
	if (bar) bar.style.width = Math.round(part * 100) + '%';
}

function splash() {
	if (!document.getElementById('sr-splash-css')) document.head.appendChild(E('style', { id: 'sr-splash-css' }, splashCss));
	var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('viewBox', '0 0 160 160'); svg.setAttribute('aria-hidden', 'true');
	var rect = document.createElementNS(ns, 'rect');
	[['x', 4], ['y', 4], ['width', 152], ['height', 152], ['rx', 36], ['stroke-width', 2]].forEach(function(a) { rect.setAttribute(a[0], a[1]); });
	var path = document.createElementNS(ns, 'path');
	[['d', 'M112 34 H78 a22 22 0 0 0 0 44 h4 a22 22 0 0 1 0 44 H44'], ['pathLength', 1], ['fill', 'none'], ['stroke-width', 16], ['stroke-linecap', 'round']]
		.forEach(function(a) { path.setAttribute(a[0], a[1]); });
	svg.appendChild(rect); svg.appendChild(path);
	var tip = splashTips[Math.floor(Math.random() * splashTips.length)];
	var cover = E('div', { 'class': 'sr-splash' + (darkPage() ? ' dark' : ''), role: 'status', 'aria-live': 'polite' },
		E('div', { 'class': 'win' }, [
			svg,
			E('div', { 'class': 'name' }, 'SteerUI'),
			E('div', { 'class': 'st' }, 'Загружаю интерфейс…'),
			E('div', { 'class': 'bar' }, E('i')),
			E('div', { 'class': 'tip' }, [E('b', {}, 'Подсказка'), tip])
		]));
	cover.srStage = function(text, part) { splashStage(cover, text, part); };
	splashStage(cover, 'Загружаю интерфейс…', 0.3);
	return cover;
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,
	// Do not make LuCI wait for the bundle: render the splash at once and mount later.
	load: function() { return { bundle: loadBundle() }; },
	render: function(data) {
		var node = E('div', { style: 'position:relative' }), cover = splash(), mount = null;
		node.appendChild(cover);
		data.bundle.then(function(m) {
			mount = m;
			cover.srStage('Читаю настройки steer…', 0.7);
			if (node.isConnected && !dispose) dispose = mount(node, bridge);
		}, function() {
			cover.replaceWith(E('p', { 'class': 'alert-message error' }, _('Unable to load Steer UI assets.')));
		});
		var bridge = {};
		Object.keys(methodArgs).forEach(function(method) {
			var keys = methodArgs[method];
			var migration = method === 'zm_migrate_apply' || method === 'zm_migrate_undo' || method === 'takeover_apply' || method === 'takeover_reset';
			var longCall = migration || method.indexOf('amnezia_') === 0 || method.indexOf('xsteer_') === 0 || longCalls.indexOf(method) >= 0;
			var call = rpc.declare({ object: 'steer-ui', method: method, params: keys, reject: true, nobatch: longCall });
			bridge[method] = function(args) {
				var values = keys.map(function(key) { return args && args[key]; });
				if (!longCall || !L.env) return call.apply(null, values);
				// LuCI reads rpctimeout synchronously when starting an unbatched request.
				// Leave the rest of the panel (including polling) at its own timeout.
				var timeout = L.env.rpctimeout;
				L.env.rpctimeout = Math.max(timeout || 0, migration ? 180 : 65);
				try { return call.apply(null, values); }
				finally { if (timeout === undefined) delete L.env.rpctimeout; else L.env.rpctimeout = timeout; }
			};
		});
		var access = rpc.declare({ object: 'session', method: 'access', params: ['scope', 'object', 'function'], reject: true });
		bridge.write_access = function(args) {
			var method = args && args.method;
			// Any known method is asked for by name; anything else falls back to the apply right.
			return L.env ? access('ubus', 'steer-ui', methodArgs.hasOwnProperty(method) ? method : 'apply') : undefined;
		};
		var dispose;
		var observer = new MutationObserver(function() {
			if (node.isConnected && !dispose && mount) dispose = mount(node, bridge);
			else if (!node.isConnected && dispose) cleanup();
		});
		function cleanup() {
			observer.disconnect();
			window.removeEventListener('pagehide', onHide);
			if (dispose) dispose();
		}
		function onHide(event) { if (!event.persisted) cleanup(); }
		observer.observe(document.body, { childList: true, subtree: true });
		window.addEventListener('pagehide', onHide);
		return node;
	}
});
