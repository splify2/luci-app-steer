// Exercise the LuCI declaration and argument order independently of the UI bundle.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../htdocs/luci-static/resources/view/steer/index.js',import.meta.url),'utf8');
const calls=[];
const view=new Function('view','rpc','L','E','_',src)({extend:v=>v},{declare:d=>(...args)=>{calls.push({...d,args});}}, {env:{}},()=>({isConnected:true}),s=>s);
let callback,bridge;
globalThis.MutationObserver=class {constructor(fn){callback=fn;} observe(){} disconnect(){} };
globalThis.document={body:{}}; globalThis.window={addEventListener(){}};
view.render((node,b)=>{bridge=b;return ()=>{};});callback();
const methods={
	recheck_status: [], recheck_catalog: ['scope', 'label'], recheck_forget: [],
	recheck_set: ['enabled', 'wan', 'strict', 'persist', 'watch_active', 'cache_limit', 'family_limit', 'predict_limit', 'resources', 'catalog_priors', 'catalog_label'],
state:[],live:[],diag:[],nodes:['out'],explain:['target'],dns_log:[],catalog:[],plugin_install: ['id'], plugin_remove: ['id'], plugin_job: ['job'], plugin_get:['id'],warp:['cmd','args'],apply:['rev','patch','files'],plugin_set:['id','settings'],select: ['group', 'member', 'auto'], fetch_lists:[],engine:['action']};
assert.deepEqual(Object.keys(bridge).sort(),[...Object.keys(methods),'write_access'].sort());
for(const [method,params] of Object.entries(methods)){
    const args=Object.fromEntries(params.map((key,i)=>[key,'value'+i]));
    bridge[method](args); assert.deepEqual(calls.pop(),{object:'steer-ui',method,params,reject:true,args:Object.values(args)});
}
bridge.write_access(); assert.deepEqual(calls.pop().args,['ubus','steer-ui','apply']);
for (const method of ['recheck_set', 'recheck_forget']) { bridge.write_access({method}); assert.deepEqual(calls.pop().args,['ubus','steer-ui',method]); }
bridge.recheck_set({enabled:false}); assert.deepEqual(calls.pop().args,[false,...Array(10).fill(undefined)]);
console.log('LuCI bridge: all v2 methods and ordered arguments OK');
