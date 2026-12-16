'use strict';
import * as fs from 'fs';
import {methods as m,p,base,save,spec} from './fixture.uc';
const last=base+'/last-nodes', file=base+'/nodes.json', outputs={plain:{kind:'interface'},x:{kind:'tunnel',protocol:'not-a-command'}};
const data={output:'',sub_file:'/private/sub',usable:2,skipped:2,foreign:1,chosen:[0],nodes:[
    {index:0,name:'Berlin 1',cc:'DE',type:'ws',security:'tls',host:'private.example',port:443,uuid:'private',excluded:true},
    {index:1,name:'private.example:443',type:'tcp',security:'none',host:'private.example',port:443}],
    skipped_reasons:[{reason:'private.example: отвечать некому',count:1,example:'priv:443',secret:'private'},
        {reason:'reality без pbk',count:1,example:'Berlin 2'}]};
const cmds={vless:'vless-nodes',hysteria2:'hysteria2-nodes',trojan:'proxy-nodes',vmess:'proxy-nodes',socks:'proxy-nodes',http:'proxy-nodes',shadowsocks:'proxy-nodes'};
for (let proto in keys(cmds)) outputs['exit-'+proto]={kind:'tunnel',protocol:proto};
for (let name in ['--help','/tmp/file','..']) outputs[name]={kind:'tunnel',protocol:'vless'};
save(spec,sprintf('%J',{version:2,outputs})); p.packages=()=>({installed:true}); // read even in read-only mode
for (let out in ['plain','absent','--help','/tmp/file','..',null]) assert(m.nodes({out}).code=='invalid_args');
assert(m.nodes({out:'x'}).code=='unsupported_protocol' && !fs.stat(last));
for (let proto in keys(cmds)) {
    const out='exit-'+proto; data.output=out; save(file,sprintf('%J',data));
    const got=m.nodes({out});
    const want={ok:true,out,usable:2,skipped:2,foreign:1,skipped_reasons:[{reason:'Недопустимый адрес узла',count:1,example:''},{reason:'reality без pbk',count:1,example:'Berlin 2'}],
        nodes:[{index:0,name:'Berlin 1',cc:'DE',type:'ws',security:'tls',excluded:true},{index:1,name:'',cc:'',type:'tcp',security:'none'}]};
    assert(sprintf('%J',got)==sprintf('%J',want),got); assert(fs.readfile(last)==cmds[proto]+'\n'+out+'\n');
}
let limitName='я';
while (length(limitName)<256) limitName+=limitName;
const keep=['Мобильный #4','США, Нью-Йорк','Финляндия | gRPC | Tor','v1.2 node: test',
    '🇷🇺 📱 Мобильный #4','🇺🇸 ⭐️ США, Нью-Йорк',' A/B?x=5% @ EU ','1234567890123456789012345678901',limitName];
const hide=['узел PRIVATE.Example #4','vless://узел','id 01234567-89AB-CDEF-0123-456789ABCDEF',
    'user:pass@','user@zone:443','123456789012345/678901234567890=','до'+chr(0)+'после','до\tпосле',limitName+'!'];
const labels=[...keep,...hide], vless='exit-vless';
save(file,sprintf('%J',{...data,output:vless,usable:length(labels),nodes:map(labels,(name,index)=>({...data.nodes[0],name,index}))}));
const labeled=m.nodes({out:vless});
assert(labeled.ok && length(labeled.nodes)==length(labels) && length(limitName)==256);
for (let i=0;i<length(labels);i++) assert(labeled.nodes[i].name===(i<length(keep) ? labels[i] : ''),labels[i]);
// A Hysteria2 skipped example may contain a hostname with no ':' or domain suffix.
const hy='exit-hysteria2'; save(file,sprintf('%J',{...data,output:hy,skipped_reasons:[{reason:'obfs private не поддержан',count:2,example:'private'}]}));
const filtered=m.nodes({out:hy}); assert(filtered.ok && index(sprintf('%J',filtered),'private')<0);
const reason='pinnedPeerCertificateChainSha256: хеш цепочки не поддержан';
save(file,sprintf('%J',{...data,output:vless,skipped:3,skipped_other:1,skipped_reasons:[
    {reason:'flow=private не поддержан',count:1,example:'Paris 1'},{reason,count:1,example:'priv:443'}]}));
const skipped=m.nodes({out:vless});
assert(skipped.skipped_other===1 && skipped.skipped_reasons[0].reason=='Неизвестный flow' && skipped.skipped_reasons[1].reason==reason);
assert(index(sprintf('%J',skipped),'private')<0);
save(file,sprintf('%J',{...data,output:hy,skipped_reasons:[{reason:'неверное поле Mihomo',count:2,example:''}],
    nodes:[{...data.nodes[0],type:'hysteria2',hop:true,obfs:'gecko',pinned:true,insecure:false},data.nodes[1]]}));
const h=m.nodes({out:hy});
assert(h.nodes[0].obfs=='gecko' && h.nodes[0].hop && h.nodes[0].pinned && h.nodes[0].insecure===false && h.skipped_reasons[0].reason=='неверное поле Mihomo');
const out=data.output; fs.unlink(file); const missing=m.nodes({out});
assert(!missing.ok && missing.code=='no_subscription' && missing.message && length(keys(missing))==3);
save(file,'{bad json'); assert(m.nodes({out}).code=='nodes');
save(file,sprintf('%J',{...data,usable:0,nodes:[]})); assert(m.nodes({out}).ok);
fs.unlink(spec); assert(m.nodes({out}).code=='no_source');
print('RPC nodes: dispatch, whitelist, read-only, projection, empty/missing subscription and malformed reply: OK\n');
