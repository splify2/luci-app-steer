'use strict';
import {proxy,missing,unavailable} from 'steer_ui.recheck';
import * as fs from 'fs';
import {base,p,save,spec} from './fixture.uc';
save(spec,'{"version":2}');
let installed=true, last, pending, answer, calls=0;
p.objects=()=>installed ? ['recheck'] : [];
p.recheck=(method,args,done)=>{
    if (!installed) return missing();
    last={method,args}; pending=done; calls++; return 'deferred';
};
const dispatch=proxy(p);
function start(m,a) { return dispatch('recheck_'+m,a ?? {},r=>{answer=r;}); }
function call(m,a,up) { assert(start(m,a)=='deferred',m); pending(0,up ?? {ok:true}); return answer; }
const set={enabled:true,wan:'wan-2',strict:false,persist:false,watch_active:true,catalog_priors:true,catalog_label:'Метка',
    cache_limit:0,family_limit:16,predict_limit:2147483647,resources:["https://name:secret@example.net/path?token=a&b=x%20y"]};
assert(call('set',{...set,ubus_rpc_session:'secret'}).ok && last.method=='set' && sprintf('%J',last.args)==sprintf('%J',set));
assert(call('set',{persist:true}).ok && !('resources' in last.args));
assert(call('set',{resources:[]}).ok && !length(last.args.resources));
assert(call('forget',{}).ok && last.method=='forget');
const zeros='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0';
const entry='12000 1 4 6 443 0 0 192.0.2.11 video.example 7 1 0 1 2 3 4 '+zeros+' 23000';
for (let ver in [7,8]) {
    const e=ver==8 ? 'E ' : '';
    const r=call('status',{}, {ok:true,installed:true,enabled:true,state:'DPI'+ver+' 12345\n'+e+entry+'\n'+e+replace(entry,'192.0.2.11','192.0.2.12')+'\nF secret\nP secret\nE broken',
        events:'13:11:12 event=direct-failed ms=0 host=video.example ip=192.0.2.11 port=443\n13:11:13 event=confirmed secret host= ip=2001:db8::1 port=443',
        resources:set.resources,private_key:'secret',message:'secret',queued:123,interfaces:['wan','bad/secret']});
    assert(r.mode=='standalone' && r.ok && r.queued==123 && r.saved==12345 && r.resource_count==1 && length(r.interfaces)==1,r);
    assert(length(r.sites)==1 && length(r.sites[0].ips)==2 && r.sites[0].mods[0]===0 && r.sites[0].confirmed && r.sites[0].until==23000,r);
    assert(length(r.events)==2 && r.events[0].kind=='confirmed' && r.events[0].host=='' && r.events[1].host=='video.example',r);
    assert(!('resources' in r) && !('state' in r) && index(sprintf('%J',r),'secret')<0,r);
}
const cat=call('catalog',{scope:'GV',label:'Пример'},{ok:true,scope:'GV',families:['split'],revision:'123abc',provider_hint:false,first_base_recipe:2,first_base_source:'global',token:'secret'});
assert(cat.families[0]=='split' && cat.first_base_recipe==2 && !('token' in cat) && last.args.label=='Пример');
const prev=calls;
for (let a in [{},{extra:1},{cache_limit:15},{cache_limit:-1},{predict_limit:2147483648},{family_limit:'16'},{enabled:1},{wan:'wan;bad'},
    {resources:['ftp://host']},{resources:['https://bad path']},{resources:['https://'+sprintf('%0500d',1)]},{resources:[1]},{resources:map([0,1,2,3,4],()=>'https://host')},
    {catalog_label:'a\nb'},{catalog_label:sprintf('%0257d',1)}]) assert(start('set',a).code=='invalid_args',a);
assert(start('forget',{id:1}).code=='invalid_args' && start('catalog',{}).code=='invalid_args' && start('catalog',{scope:'BAD'}).code=='invalid_args');
assert(calls==prev); p.packages=()=>({installed:true}); assert(start('forget').code=='readonly'); p.packages=()=>({installed:false});
assert(start('set',{strict:true})=='deferred' && start('forget').code=='busy'); pending(7,null); assert(answer.code=='recheck');
assert(call('set',{strict:true},{ok:false,error:'secret'}).code=='recheck' && index(sprintf('%J',answer),'secret')<0);
assert(call('status',{}, {ok:true,installed:false}).code=='not_installed');
installed=false;
for (let m in ['status','catalog','set','forget']) assert(start(m,m=='catalog'?{scope:'UDP'}:m=='set'?{enabled:false}:{}).code=='not_installed',m);
installed=true; p.recheck=()=>unavailable(); assert(start('status').code=='recheck');
print('RPC ReCheck: status projection, settings, catalog, forget, missing object and write guards: OK\n');

save(base+'/rc-installed','1');
assert(start('status').mode=='plugin' && !length(keys(start('status').outputs)));
save(spec,sprintf('%J',{outputs:{adaptive:{kind:'recheck'},old:{kind:'recheck'},idle:{kind:'recheck'},vpn:{kind:'tunnel'}}}));
save(base+'/rc-status',sprintf('%J',{v:1,cmd:'status',code:0,stdout:sprintf('%J',{outputs:{old:{kind:'recheck',up:false,queue:4300,watch_queue:4301,plugin:{state:{pid:12,ready:false,epoch:3,interface:'eth1'}}}}})}));
save(base+'/recheck-info-adaptive',sprintf('%J',{output:'adaptive',ready:true,counters:{probes:0,secret:1},sites:[{target:'example.org',state:'trial',secret:1}],events:[],saved_at:0,presets:{sites:{name:'fake-md5+split',ok:3,total:3,at:1765000000,secret:1},youtube:{name:'bad name"',ok:1,total:3,at:5},quic:null,running:false,phase:'idle',secret:2}}));
save(base+'/recheck-info-idle','{"ok":false,"code":"not_running"}');
const st=start('status'); assert(st.ok && st.mode=='plugin' && length(keys(st.outputs))==3 && !('vpn' in st.outputs));
assert(st.outputs.old.up===false && st.outputs.old.pid==12 && st.outputs.old.watch_queue==4301 && !('counters' in st.outputs.old));
assert(st.outputs.adaptive.ready && st.outputs.adaptive.counters.probes===0 && st.outputs.adaptive.sites[0].state=='trial' && index(sprintf('%J',st),'secret')<0);
const pr=st.outputs.adaptive.presets; assert(pr.phase=='idle' && pr.sites.name=='fake-md5+split' && pr.sites.ok===3 && pr.youtube.name===null && pr.quic===null && !('presets' in st.outputs.old));
assert(pr.cdn===null && pr.sites.total===3 && pr.sites.at===1765000000,pr);
for (let s in [pr.sites,pr.youtube]) {
    assert(s.direct===null && s.dead===null && s.hosts===null && s.no_bypass===false && s.freeze_checked===null,s);
}
assert(st.outputs.idle.info_error=='not_running');
save(base+'/recheck-info-idle','{"ok":false,"code":"unavailable","message":"secret"}');
save(base+'/recheck-forget-idle','{"ok":false,"code":"unavailable"}');
const unavailable=start('status').outputs.idle;
assert(unavailable.info_error=='unavailable' && !('message' in unavailable));
assert(start('forget',{output:'idle'}).code=='unavailable');
const cli=p.recheckCli; p.recheckCli=()=>({code:124,text:''});
assert(start('status').outputs.old.info_error=='unavailable' && start('forget',{output:'old'}).code=='unavailable');
p.recheckCli=cli;
function projected_presets(presets) {
    save(base+'/recheck-info-adaptive',sprintf('%J',{output:'adaptive',presets}));
    return start('status').outputs.adaptive.presets;
}
const at=1790000000;
const sites={name:'fake-md5+split',ok:11,total:12,direct:5,dead:1,hosts:18,at,no_bypass:false};
const youtube={name:'yv08-hostfake-ts',ok:28,total:30,direct:0,dead:2,hosts:32,at,no_bypass:false};
const cdn={name:'fake-md5+split',ok:2,total:3,direct:32,dead:1,hosts:36,at,no_bypass:false,freeze_checked:true};
const qs={name:'direct',ok:0,total:0,direct:17,dead:1,hosts:18,at,no_bypass:true};
const qy={name:null,ok:0,total:0,direct:0,dead:32,hosts:32,at,no_bypass:false};
const modern=projected_presets({phase:'cdn',running:true,sites,youtube,cdn,quic:{sites:qs,youtube:qy}});
assert(modern.phase==='cdn' && modern.running===true,modern);
for (let pair in [[modern.sites,sites],[modern.youtube,youtube],[modern.cdn,cdn],[modern.quic.sites,qs],[modern.quic.youtube,qy]]) {
    const actual=pair[0], want=pair[1];
    for (let k in keys(want)) assert(actual[k]===want[k],{k,actual,want});
    assert(actual.freeze_checked===(want.freeze_checked ?? null),actual);
}
const untested=projected_presets({phase:'idle',cdn:{...cdn,freeze_checked:false}});
assert(untested.cdn.freeze_checked===false,untested);
for (let bad in [-1,1.5,'1',true,[],{},null]) {
    const junk=projected_presets({phase:'cdn',running:1,sites:[],quic:{sites:'bad'},cdn:{
        name:'bad name"',ok:bad,total:bad,at:bad,direct:bad,dead:bad,hosts:bad,no_bypass:'true',freeze_checked:1,secret:1}});
    const s=junk.cdn;
    assert(junk.running===false && junk.sites===null && junk.quic.sites===null,junk);
    assert(s.name===null && s.ok===0 && s.total===0 && s.at===0 && s.direct===null && s.dead===null && s.hosts===null &&
        s.no_bypass===false && s.freeze_checked===null && !('secret' in s),s);
}
assert(projected_presets({phase:'unknown',cdn})===null);
const before=fs.readfile(base+'/rc-calls');
for (let a in [{},{output:'vpn'},{output:'other'},{output:'--help'},{output:'../old'}]) assert(start('forget',a).code=='invalid_args');
assert(start('set',{strict:true}).code=='unsupported' && start('catalog',{scope:'TCP'}).code=='unsupported');
p.packages=()=>({installed:true}); assert(start('forget',{output:'adaptive'}).code=='readonly'); p.packages=()=>({installed:false});
assert(fs.readfile(base+'/rc-calls')==before);
save(base+'/recheck-forget-adaptive','{"ok":true}'); assert(start('forget',{output:'adaptive'}).ok);
assert(fs.readfile(base+'/rc-calls')==before+'recheck-forget adaptive\n');
fs.unlink(base+'/rc-installed'); installed=true; assert(start('forget',{output:'adaptive'}).code=='invalid_args');
print('RPC ReCheck: выбор владельца, выходы, пресеты 0.3.3/0.3.4 и адресная очистка: OK\n');
