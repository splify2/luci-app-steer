'use strict';
import * as fs from 'fs';
import {methods as m,p,base,save,spec} from './fixture.uc';
import {api} from 'steer_ui.api';
const put=(name,text)=>save(base+'/'+name,text);
put('plugin-suite','1'); save(spec,'{"outputs":{}}');
fs.mkdir(p.seed); const entries={};
for (let id in ['vless','net1','awg','warpbox','pruned']) {
    entries[id]={versions:[{version:'2.3.0',assets:{all:{size:3,path:id+'/arch.s2p'}}}]};
    if (id!='pruned') { fs.mkdir(p.seed+'/'+id); save(p.seed+'/'+id+'/arch.s2p','abc'); }
}
save(p.seed+'/index.json',sprintf('%J',{plugins:entries}));
function rows() { const out={}; for (let r in m.state().plugins_available) out[r.id]=r; return out; }
let r=rows();
assert(join(',',sort(keys(r)))=='awg,net1,repo-demo,tgws,vless,warpbox',r);
assert(r.vless.source=='seed' && !r.vless.needs_network && !r.vless.installed && r.vless.name=='VLESS' && r.vless.version=='2.3.0');
assert(r.awg.needs_network && r.warpbox.needs_network && r.tgws.needs_network && r.tgws.source=='repo');
assert(!fs.lstat(base+'/plugins/repos.d'),'state must not add a feed');
for (let id in ['../bad','--file',"a';#",'bad\n','a'+chr(0)+'b',null,'','A'])
    for (let name in ['plugin_install','plugin_remove']) assert(m[name]({id}).code=='invalid_args',id);
for (let id in ['pruned','other-extended','wrong-arch','unknown']) assert(m.plugin_install({id}).code=='unavailable',id);
assert(m.plugin_remove({id:'vless'}).code=='not_installed'); assert(!fs.lstat(base+'/launches'));
assert(m.plugin_job({job:'../active'}).code=='invalid_args');
assert(m.plugin_job({job:'00000000-0000-0000-0000-000000000000'}).code=='job_not_found');
p.packages=()=>({installed:true}); assert(m.plugin_install({id:'vless'}).code=='readonly'); p.packages=()=>({installed:false});
function poll(job) {
    for (let i=0;i<200;i++) { const s=m.plugin_job({job}); if (s.state!='running') return s; sleep(25); }
    die('job never finished');
}
function start(method,id) { const result=m[method]({id}); assert(result.ok && length(result.job)==36,result); return result.job; }
p.jobSeconds=15; put('hold','1'); const job=start('plugin_install','vless');
let again=api(p).plugin_install({id:'vless'}); assert(again.job==job,sprintf('%J', {again,job,poll:m.plugin_job({job})})); assert(api(p).plugin_remove({id:'vless'}).code=='busy');
assert(m.plugin_install({id:'awg'}).code=='busy'); assert(m.engine({action:'restart'}).code=='busy');
assert(m.apply({rev:p.rev(),patch:[]}).code=='busy');
let live=m.plugin_job({job}); assert(live.ok && live.state=='running',live);
fs.unlink(base+'/hold'); let done=poll(job); assert(done.ok && done.state=='done' && done.version=='2.3.0',done);
assert(fs.readfile(base+'/launches')=='ensure vless\n'); assert(rows().vless.installed && index(m.state().kinds,'tunnel')>=0);
assert(m.plugin_install({id:'vless'}).code=='already_installed');
save(spec,'{"outputs":{"one":{"kind":"tunnel","protocol":"vless"},"two":{"kind":"tunnel"},"other":{"kind":"tunnel","protocol":"http"}}}');
let refusal=m.plugin_remove({id:'vless'}); assert(refusal.code=='in_use' && refusal.detail=='one, two',refusal);
save(spec,'{"outputs":{}}'); assert(poll(start('plugin_remove','vless')).state=='done'); assert(index(m.state().kinds,'tunnel')<0 && !rows().vless.installed);
put('large-log','1'); done=poll(start('plugin_install','tgws')); assert(done.ok && length(done.log_tail)<=4096 && index(done.log_tail,'marker')>=0,done); fs.unlink(base+'/large-log');
assert(rows().tgws.installed && index(m.state().kinds,'tgws')>=0);
assert(json(fs.readfile(base+'/plugins/repos.d/splify2-extended-plugins.json')).official===true);
assert(m.plugin_job({job}).version=='2.3.0');
for (let code in ['plugin.no_space_root','plugin.archive_download','plugin.busy','plugin.package_failed']) {
    put('error',sprintf('%J',{ok:false,code,error:'Could not lock /var/lock/opkg.lock'}));
    let failed=poll(start('plugin_install','repo-demo'));
    assert(!failed.ok && failed.state=='failed' && failed.code==code && length(failed.message) && length(failed.log_tail),failed);
    if (code=='plugin.package_failed') assert(index(failed.message,'Пакетный менеджер занят')>=0);
}
fs.unlink(base+'/error'); p.jobSeconds=1; put('hold','1'); done=poll(start('plugin_install','repo-demo'));
assert(!done.ok && done.state=='failed' && done.code=='timeout',done); fs.unlink(base+'/hold');
assert(poll(start('plugin_install','repo-demo')).ok);
const reg=json(fs.readfile(base+'/installed.json'));
reg[0]={...reg[0],update:null,auto_update:true,bad_versions:{'2.5.0':'Таймаут'},permissions:['private']};
put('installed.json',sprintf('%J',reg));
const state=rows().tgws, status=m.plugin_status();
assert(state.latest=='2.5.0' && state.bad_versions['2.5.0']=='Таймаут' && state.update===null,state);
assert(status.ok && status.busy===false && status.auto.next && status.plugins[0].auto_update && !('permissions' in status.plugins[0]),status);
for (let id in ['--auto','',null,'foo bar','../repo']) assert(m.plugin_update({id}).code=='invalid_args');
assert(m.plugin_migrate({id:'tgws'}).code=='invalid_args');
p.packages=()=>({installed:true});
assert(m.plugin_migrate({}).code=='readonly' && m.plugin_update({}).code=='readonly');
p.packages=()=>({installed:false}); p.jobSeconds=8;
put('hold','1'); put('error','{"ok":false,"code":"plugin.lib_abi_breaks","error":"abi"}');
const retry=start('plugin_update','tgws');
assert(m.plugin_update({id:'tgws'}).job===retry && m.plugin_update({}).code=='busy' && m.plugin_migrate({}).code=='busy');
fs.unlink(base+'/hold'); const abi=poll(retry);
assert(abi.code=='plugin.lib_abi_breaks' && abi.action=='plugin_migrate' && index(abi.message,'steer plugin migrate')>=0,abi);
fs.unlink(base+'/error');
assert(poll(m.plugin_migrate({}).job).state=='done');
assert(poll(m.plugin_update({}).job).updated[0]===null);
assert(poll(start('plugin_update','tgws')).updated[0].version=='2.5.0');
assert(index(fs.readfile(base+'/launches'),'update tgws --json\nmigrate --json\nupdate --json\nupdate tgws --json\n')>=0);
const exec=p.exec; p.exec=()=>({code:1}); assert(m.plugin_status().code=='plugin_status'); p.exec=exec;
print('RPC plugin catalog, trusted feeds, allowlist, output guards, async jobs, duplicate, busy, reload, timeouts and CLI refusals: OK\n');
