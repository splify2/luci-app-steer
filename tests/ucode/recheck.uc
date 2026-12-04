'use strict';
import {proxy,missing,unavailable} from 'steer_ui.recheck';
import {p,save,spec} from './fixture.uc';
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
    assert(r.ok && r.queued==123 && r.saved==12345 && r.resource_count==1 && length(r.interfaces)==1,r);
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
p.recheck=()=>unavailable(); assert(start('status').code=='recheck');
print('RPC ReCheck: status projection, settings, catalog, forget, missing object and write guards: OK\n');
