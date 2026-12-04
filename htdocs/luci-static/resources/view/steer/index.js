'use strict';
'require view';
'require rpc';

var bundle;
var methodArgs = {
	recheck_status: [], recheck_catalog: ['scope', 'label'], recheck_forget: [],
	recheck_set: ['enabled', 'wan', 'strict', 'persist', 'watch_active', 'cache_limit', 'family_limit', 'predict_limit', 'resources', 'catalog_priors', 'catalog_label'],

	state: [], live: [], diag: [], nodes: ['out'], explain: ['target'], dns_log: [], catalog: [],
	plugin_install: ['id'], plugin_remove: ['id'], plugin_job: ['job'], plugin_get: ['id'], warp: ['cmd', 'args'], apply: ['rev', 'patch', 'files'],
	plugin_set: ['id', 'settings'], select: ['group', 'member', 'auto'], fetch_lists: [], engine: ['action']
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
			var call = rpc.declare({ object: 'steer-ui', method: method, params: keys, reject: true });
			bridge[method] = function(args) {
				return call.apply(null, keys.map(function(key) { return args && args[key]; }));
			};
		});
		var access = rpc.declare({ object: 'session', method: 'access', params: ['scope', 'object', 'function'], reject: true });
		bridge.write_access = function(args) {
			var method = args && args.method;
			return L.env ? access('ubus', 'steer-ui', method === 'recheck_set' || method === 'recheck_forget' ? method : 'apply') : undefined;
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
