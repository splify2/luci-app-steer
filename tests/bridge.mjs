// The LuCI view, the rpcd object and the ACL list the same methods. Check that they agree
// and that the view passes arguments in the order rpcd declares them.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const src=read('htdocs/luci-static/resources/view/steer/index.js');

// rpcd signatures: ucode object literals here are plain JS literals.
const literal=(text,start)=>{ let i=text.indexOf('{',start), d=0; for (let j=i;;j++) { if (text[j]=='{') d++; else if (text[j]=='}' && !--d) return new Function('return '+text.slice(i,j+1))(); } };
const entry=read('root/usr/share/rpcd/ucode/steer-ui.uc');
const signatures=literal(entry,entry.indexOf('const signatures='));
const mutations=new Function('return '+entry.match(/mutation=index\((\[[^\]]+\])/)[1])();
const acl=JSON.parse(read('root/usr/share/rpcd/acl.d/luci-app-steer.json'))['luci-app-steer'];
const aclRead=new Set(acl.read.ubus['steer-ui']), aclWrite=new Set(acl.write.ubus['steer-ui']);

// Remote-only methods: the PWA calls them through steer-ui-remote-exec, the LuCI page does not.
const remoteOnly=['home_url','push_set'];
// push_set takes dev from the remote helper; in LuCI anyone with read rights could rewrite another device's push target.
for (const m of Object.keys(signatures)) assert(aclRead.has(m)||aclWrite.has(m)||m==='push_set',`ACL misses ${m}`);
assert(!aclRead.has('push_set') && !aclWrite.has('push_set'),'push_set must stay remote-only');
for (const m of [...aclRead,...aclWrite]) assert(m in signatures,`ACL lists unknown method ${m}`);
assert.deepEqual([...mutations].sort(),[...aclWrite].sort(),'write ACL and rpcd mutation list differ');
for (const m of mutations) assert(!aclRead.has(m),`${m} is a mutation but readable`);

const calls=[], env={rpctimeout:20};
const node=()=>({style:{},appendChild(){},querySelector:()=>null,replaceWith(){},setAttribute(){},isConnected:true});
globalThis.document={body:{},head:{appendChild(){}},getElementById:()=>null,createElementNS:node};
globalThis.window={addEventListener(){},removeEventListener(){}};
globalThis.requestAnimationFrame=()=>{}; globalThis.getComputedStyle=()=>({});
let callback,bridge;
globalThis.MutationObserver=class {constructor(fn){callback=fn;} observe(){} disconnect(){} };
const view=new Function('view','rpc','L','E','_',src)({extend:v=>v},{declare:d=>(...args)=>{calls.push({...d,args,timeout:env.rpctimeout});}},{env},node,s=>s);
view.render({bundle:Promise.resolve((n,b)=>{bridge=b;return ()=>{};})});
await new Promise(r=>setTimeout(r)); callback();

const luci=Object.keys(signatures).filter(m=>!remoteOnly.includes(m));
assert.deepEqual(Object.keys(bridge).sort(),[...luci,'write_access'].sort());
const slow=new Set(['zm_migrate_preview','sub_refresh','core_status','core_install','update_status','awg_status','awg_install','node_ping','zapret2_apply','zapret2_game','zapret2_discord','zapret2_service','zapret2_latest','zapret2_exclude_set','zapret2_conf','zapret2_remove_info','warp_zm','apply','fetch_lists']);
for (const method of luci) {
    const params=Object.keys(signatures[method]);
    const args=Object.fromEntries(params.map((key,i)=>[key,'value'+i]));
    const migration=['zm_migrate_apply','zm_migrate_undo','takeover_apply','takeover_reset'].includes(method);
    const longCall=migration || method.startsWith('amnezia_') || method.startsWith('xsteer_') || slow.has(method);
    bridge[method](args);
    assert.deepEqual(calls.pop(),{object:'steer-ui',method,params,reject:true,nobatch:longCall,timeout:migration?180:longCall?65:20,args:Object.values(args)},method);
}
assert.equal(env.rpctimeout,20);
bridge.update_status({force:true}); assert.deepEqual(calls.pop().args,[true]);
bridge.update_status(); assert.deepEqual(calls.pop().args,[undefined]);
bridge.write_access(); assert.deepEqual(calls.pop().args,['ubus','steer-ui','apply']);
bridge.write_access({method:'no_such'}); assert.deepEqual(calls.pop().args,['ubus','steer-ui','apply']);
for (const method of mutations) { bridge.write_access({method}); assert.deepEqual(calls.pop().args,['ubus','steer-ui',method]); }

// Remote ACLs and OWN_ACCESS arrays must stay aligned with rpcd signatures and mutation rules.
const mutSet = new Set(mutations);
for (const aclName of ['steer-remote-full', 'steer-remote-view']) {
    const r = JSON.parse(read(`root/usr/share/rpcd/acl.d/${aclName}.json`))[aclName];
    const rRead = r.read?.ubus?.['steer-ui'] ?? [];
    const rWrite = r.write?.ubus?.['steer-ui'] ?? [];
    for (const m of [...rRead, ...rWrite]) {
        assert(m in signatures, `${aclName} lists unknown method ${m}`);
        assert(!m.startsWith('remote_'), `${aclName} must not grant ${m}`);
    }
    if (aclName === 'steer-remote-view') {
        assert.equal(rWrite.length, 0, 'steer-remote-view must not have write methods');
        for (const m of rRead) assert(!mutSet.has(m), `steer-remote-view grants mutation ${m}`);
    }
}
for (const rel of ['ui/src/mobile/ubus.ts', 'ui/src/remote/client.ts']) {
    const txt = read(rel);
    const match = txt.match(/const OWN_ACCESS\s*=\s*(\[[\s\S]*?\])/);
    assert(match, `${rel} is missing OWN_ACCESS`);
    const list = new Function('return ' + match[1])();
    for (const m of list) assert(m in signatures, `${rel} OWN_ACCESS lists unknown method ${m}`);
}
console.log('LuCI bridge: methods agree with rpcd, ACLs and OWN_ACCESS OK');
