// Exercise the LuCI declaration and argument order independently of the UI bundle.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../htdocs/luci-static/resources/view/steer/index.js',import.meta.url),'utf8');
const calls=[], env={rpctimeout:20};
const view=new Function('view','rpc','L','E','_',src)({extend:v=>v},{declare:d=>(...args)=>{calls.push({...d,args,timeout:env.rpctimeout});}}, {env},()=>({isConnected:true}),s=>s);
let callback,bridge;
globalThis.MutationObserver=class {constructor(fn){callback=fn;} observe(){} disconnect(){} };
globalThis.document={body:{}}; globalThis.window={addEventListener(){}};
view.render((node,b)=>{bridge=b;return ()=>{};});callback();
const methods={
    zm_migrate_scan:[],zm_migrate_preview:[],zm_migrate_apply:['plan','confirm'],zm_migrate_undo:['backup','confirm'],
	recheck_status: [], recheck_catalog: ['scope', 'label'], recheck_forget: ['output'],
	recheck_set: ['enabled', 'wan', 'strict', 'persist', 'watch_active', 'cache_limit', 'family_limit', 'predict_limit', 'resources', 'catalog_priors', 'catalog_label'],
core_status:[],core_install:[],update_status:['force'],update_run:['target'],awg_status:[],awg_install:[],state:[],live:[],diag:[],nodes:['out'],explain:['target'],dns_log:[],catalog:[],node_settings: ['out'], plugin_status: [], plugin_update: ['id'], plugin_migrate: [], plugin_install: ['id'], plugin_remove: ['id'], plugin_job: ['job'], plugin_get:['id'],warp:['cmd','args'],apply:['rev','patch','files'],plugin_set:['id','settings'],select: ['group', 'member', 'auto'], subs: [], sub_set: ['path', 'every'], sub_refresh: ['path'], fetch_lists:[],engine:['action']};
assert.deepEqual(Object.keys(bridge).sort(),[...Object.keys(methods),'write_access'].sort());
for(const [method,params] of Object.entries(methods)){
    const args=Object.fromEntries(params.map((key,i)=>[key,'value'+i]));
    const migration=['zm_migrate_apply','zm_migrate_undo'].includes(method);
    const longCall=migration || ['zm_migrate_preview','sub_refresh','core_status','core_install','update_status','awg_install','awg_status'].includes(method);
    bridge[method](args); assert.deepEqual(calls.pop(),{object:'steer-ui',method,params,reject:true,nobatch:longCall,timeout:migration?180:longCall?65:20,args:Object.values(args)});
}
assert.equal(env.rpctimeout,20);
bridge.update_status({force:true}); assert.deepEqual(calls.pop().args,[true]);
bridge.update_status(); assert.deepEqual(calls.pop().args,[undefined]);
bridge.write_access(); assert.deepEqual(calls.pop().args,['ubus','steer-ui','apply']);
for (const method of ['zm_migrate_apply', 'zm_migrate_undo', 'core_install', 'plugin_update', 'plugin_migrate', 'update_run', 'awg_install', 'sub_set', 'sub_refresh', 'recheck_set', 'recheck_forget']) { bridge.write_access({method}); assert.deepEqual(calls.pop().args,['ubus','steer-ui',method]); }
bridge.recheck_set({enabled:false}); assert.deepEqual(calls.pop().args,[false,...Array(10).fill(undefined)]);
console.log('LuCI bridge: all v2 methods and ordered arguments OK');
