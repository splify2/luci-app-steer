'use strict';
'require view';
'require rpc';

var bundle;
var methodArgs = {
	zm_migrate_scan: [], zm_migrate_preview: [], zm_migrate_apply: ['plan', 'confirm'], zm_migrate_undo: ['backup', 'confirm'],
	recheck_status: [], recheck_catalog: ['scope', 'label'], recheck_forget: ['output'],
	recheck_set: ['enabled', 'wan', 'strict', 'persist', 'watch_active', 'cache_limit', 'family_limit', 'predict_limit', 'resources', 'catalog_priors', 'catalog_label'],

	core_status: [], core_install: [], update_status: ['force'], update_run: ['target'], awg_status: [], awg_install: [], state: [], live: [], diag: [], nodes: ['out'], explain: ['target'], dns_log: [], catalog: [],
	node_settings: ['out'], plugin_status: [], plugin_update: ['id'], plugin_migrate: [], plugin_install: ['id'], plugin_remove: ['id'], plugin_job: ['job'], plugin_get: ['id'], warp: ['cmd', 'args'], apply: ['rev', 'patch', 'files'],
	plugin_set: ['id', 'settings'], select: ['group', 'member', 'auto'], subs: [], sub_set: ['path', 'every'], sub_refresh: ['path'], fetch_lists: [], engine: ['action']
};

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

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,
	load: function() { return loadBundle().catch(function() { return null; }); },
	render: function(mount) {
		if (!mount) return E('p', { 'class': 'alert-message error' }, _('Unable to load Steer UI assets.'));
		var node = E('div');
		var bridge = {};
		Object.keys(methodArgs).forEach(function(method) {
			var keys = methodArgs[method];
			var migration = method === 'zm_migrate_apply' || method === 'zm_migrate_undo';
			var longCall = migration || ['zm_migrate_preview', 'sub_refresh', 'core_status', 'core_install', 'update_status', 'awg_status', 'awg_install'].indexOf(method) >= 0;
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
			return L.env ? access('ubus', 'steer-ui', ['zm_migrate_apply', 'zm_migrate_undo', 'core_install', 'plugin_update', 'plugin_migrate', 'update_run', 'awg_install', 'sub_set', 'sub_refresh', 'recheck_set', 'recheck_forget'].indexOf(method) >= 0 ? method : 'apply') : undefined;
		};
		var dispose;
		var observer = new MutationObserver(function() {
			if (node.isConnected && !dispose) dispose = mount(node, bridge);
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
