'use strict';
import * as fs from 'fs';
import {methods as m,p,base,save,spec} from './fixture.uc';
let syncs=0; p.firewall=()=>{ syncs++; return {code:1,text:'fw4 busy'}; };
const original='{"version":2,"rules":[{"a":1},{"b":2}],"other":{"n":123456789012345678901.2300,"null":null}}'; save(spec,original);
const rev=p.rev(), files=[{path:'lists/user/a.lst',text:'domains'},{path:'sub/nl',url:'https://sub.test/key?token=a&b=c'}];
const patch=[{op:'set',path:['rules',0,'enabled'],value:false},{op:'del',path:['rules',1,'b']},{op:'insert',path:['rules',2],value:{c:3}},{op:'move',path:['rules',2],to:0}];
function call(q) {return m.apply({rev,patch,files,...q});}
assert(call({rev:'stale'}).code=='conflict');
const lock=p.lock(); assert(call({}).code=='busy'); lock.close();
p.packages=()=>({installed:true}); assert(call({}).code=='readonly'); p.packages=()=>({installed:false});
for (let bad in [{op:'del',path:['missing']},{op:'insert',path:['other','x'],value:1},{op:'set',path:['rules','0'],value:2},{op:'move',path:['rules',0],to:2},{op:'del',path:['other','null','x']}]) assert(call({patch:[bad]}).code=='patch',bad);
for (let path in ['../bad','/etc/passwd','lists/../bad','lists/.','lists//bad','other/a','awg','xsteer/./f','lists/lists.json']) assert(call({files:[{path,text:'x'}]}).code=='file',path);
fs.symlink('/tmp',base+'/awg'); assert(call({files:[{path:'awg/out',text:'x'}]}).code=='file'); fs.unlink(base+'/awg');
fs.mkdir(base+'/sub'); fs.symlink(spec,base+'/sub/sym'); assert(call({files:[{path:'sub/sym',text:'x'}]}).code=='file');
for (let url in ['http://a/test','file:///etc/hosts','https://a\nb']) assert(call({files:[{path:'sub/nl',url}]}).code=='file');
// Подробность ошибки 'file': путь, причина и команда исправления (раньше было только «Недопустимый путь…»).
let fr=call({files:[{path:'lists/user/Мой список.lst',text:'x'}]});
assert(fr.code=='file' && index(fr.detail ?? '','латинские')>=0,fr);
fs.mkdir(base+'/lists'); fs.mkdir(base+'/lists/user'); fs.chmod(base+'/lists/user',0o777);
fr=call({files:[{path:'lists/user/a.lst',text:'x'}]});
assert(fr.code=='file' && index(fr.detail ?? '','chmod go-w '+base+'/lists/user')>=0,fr);
fs.chmod(base+'/lists/user',0o755);
fr=call({files:[{path:'other/a',text:'x'}]});
assert(fr.code=='file' && index(fr.detail ?? '','lists, awg, xsteer и sub')>=0,fr);
let big='x'; while (length(big)<1048576) big+=big;
assert(call({files:[{path:'xsteer/config',text:big+'x'}]}).code=='file');
assert(call({files:[{path:'sub/nl',url:'https://oversize.test/x'}]}).code=='download');
assert(fs.readfile(spec)==original && !fs.stat(base+'/sub/nl'));
// A new input must be visible to check, but only under a private staging name.
const ctl=p.ctl; let staged=false;
p.ctl=(cmd,args,input)=>{
    if (cmd=='check') {
        const x=json(fs.readfile(input)).lists?.staged?.domains_file?.[0];
        if (x) { staged=index(x,base+'/lists/user/.steer-ui.')===0 && fs.readfile(x)=='domains' && !fs.stat(base+'/lists/user/a.lst'); }
    }
    return ctl(cmd,args,input);
};
save(base+'/reject-check','on'); assert(call({patch:[{op:'set',path:['lists'],value:{staged:{domains_file:['lists/user/a.lst']}}}]}).code=='check' && staged);
fs.unlink(base+'/reject-check'); p.ctl=ctl;
save(base+'/sub/nl','old'); save(base+'/reject-check','on'); let r=call({}); assert(r.code=='check' && r.detail=='refused',r); fs.unlink(base+'/reject-check');
assert(fs.readfile(spec)==original && fs.readfile(base+'/sub/nl')=='old' && !fs.stat(base+'/lists/user/a.lst') && !fs.stat(spec+'.prev'));
save(base+'/reject-apply','on'); r=call({}); assert(r.code=='apply' && r.detail=='refused',r); fs.unlink(base+'/reject-apply');
assert(fs.readfile(spec)==original && fs.readfile(base+'/sub/nl')=='old' && !fs.stat(base+'/lists/user/a.lst') && !fs.stat(base+'/.steer-ui-pending'));
assert(syncs==0); r=call({}); assert(syncs==1 && index(r.warn,'fw4 busy')>=0); assert(r.ok && r.rev==p.rev() && r.rev!=rev,r); assert(fs.readfile(spec+'.prev')==original);
const body=fs.readfile(spec), tree=json(body); assert(index(body,'123456789012345678901.2300')>=0 && 'null' in tree.other);
assert(tree.rules[0].c==3 && tree.rules[1].enabled===false && !('b' in tree.rules[2]));
assert(fs.readfile(base+'/lists/user/a.lst')=='domains' && fs.readfile(base+'/sub/nl')=='SRSfixture');
for (let enabled in [true,false]) {
    p.firewall=()=>{
        syncs++;
        assert(json(fs.readfile(spec)).dns.mesh_clients===enabled && !fs.stat(base+'/.steer-ui-pending'));
        return {code:0,text:enabled ? 'mesh-интерфейс tailscale0 вне зоны\n' : ''};
    };
    r=call({rev:p.rev(),patch:[{op:'set',path:['dns'],value:{mesh_clients:enabled}}],files:[]});
    assert(r.ok && r.warn===(enabled ? 'mesh-интерфейс tailscale0 вне зоны' : null),r);
}
assert(syncs==3);
{
    const keep=p.seedList; let asked=null;
    p.seedList=(rel,tmp)=>{ asked=rel; return fs.writefile(tmp,'SRSseed')==7; };
    const sr=m.apply({rev:p.rev(),patch:[],files:[{path:'lists/core/seed.srs',url:'https://fail.test/seed.srs'}]});
    assert(sr.ok && asked=='lists/core/seed.srs' && fs.readfile(base+'/lists/core/seed.srs')=='SRSseed',sr);
    p.seedList=()=>false;
    assert(m.apply({rev:p.rev(),patch:[],files:[{path:'lists/core/none.srs',url:'https://fail.test/none.srs'}]}).code=='download');
    p.seedList=keep;
}
// История: каждое успешное применение кладёт прежнюю спеку (0600), не больше пяти; xsteer в ответе скрыт.
{
    const hdir=p.uiState+'/history';
    for (let f in fs.lsdir(hdir) ?? []) fs.unlink(hdir+'/'+f);
    for (let i=0;i<7;i++) {
        const r=m.apply({rev:p.rev(),patch:[{op:'set',path:['other','n'],value:i}]}); assert(r.ok,r);
    }
    const h=m.spec_history(); assert(h.ok && length(h.items)==5,h);
    for (let f in fs.lsdir(hdir)) assert((fs.stat(hdir+'/'+f).mode & 511)==384,f);
    const g=m.spec_history_get({id:h.items[0].id}); assert(g.ok && g.spec.other.n==5,g);
    const before=length(fs.lsdir(hdir)); assert(m.apply({rev:p.rev(),patch:[]}).ok && length(fs.lsdir(hdir))==before);
    for (let id in [null,'../x','1-1','12345678901-0']) assert(m.spec_history_get({id}).code=='invalid_args',id);
    assert(m.spec_history_get({id:'1000000000-0'}).code=='not_found');
    save(hdir+'/1999999999-0.json','{"version":2,"outputs":{"x":{"kind":"xsteer","provider_root":"SECRET","pin":"1"}}}');
    const x=m.spec_history_get({id:'1999999999-0'}); assert(x.ok && x.spec.outputs.x.provider_root=='***' && index(sprintf('%J',x),'SECRET')<0,x);
}
// Меняется одна спека: один запрос к демону, без журнала и без зоны; отказ и потерянный ответ не портят файлы.
{
    const before=fs.readfile(spec), prevBefore=fs.readfile(spec+'.prev'), rev0=p.rev(), ctl0=p.ctl, fw0=syncs, seen=[];
    const flip=v=>m.apply({rev:p.rev(),patch:[{op:'set',path:['rules',1,'enabled'],value:v}],files:[]});
    p.ctl=(cmd,args,input)=>{
        push(seen,cmd);
        if (cmd=='apply') assert(!fs.lstat(base+'/.steer-ui-pending') && p.rev()==rev0,'демон получает кандидата, прежняя спека ещё на месте');
        return ctl0(cmd,args,input);
    };
    save(base+'/reject-apply','on'); let x=flip(true);
    assert(x.code=='check' && x.detail=='refused' && p.rev()==rev0 && fs.readfile(spec+'.prev')==prevBefore,x);
    save(base+'/rolled-back','on'); x=flip(true); assert(x.code=='apply' && p.rev()==rev0,x);
    fs.unlink(base+'/rolled-back'); fs.unlink(base+'/reject-apply');
    assert(index(seen,'check')<0 && syncs==fw0,seen);
    x=flip(true); assert(x.ok && x.rev==p.rev() && x.rev!=rev0 && syncs==fw0,x);
    assert(fs.readfile(spec+'.prev')==before && json(fs.readfile(spec)).rules[1].enabled===true);
    assert((fs.stat(spec).mode & 511)==384 && !length(filter(fs.lsdir(base),f=>index(f,'.steer-ui.')===0)),fs.lsdir(base));
    p.ctl=ctl0;
    save(base+'/lost-apply','true'); x=flip(false); fs.unlink(base+'/lost-apply');
    assert(x.code=='unknown' && !fs.lstat(base+'/.steer-ui-pending') && m.state().mode=='write',x);
    assert(json(fs.readfile(spec)).rules[1].enabled===false && flip(true).ok);
    x=m.apply({rev:p.rev(),patch:[{op:'set',path:['outputs'],value:{}}],files:[]}); assert(x.ok && syncs==fw0+1,x);
}
save(base+'/lost-apply','true'); r=call({rev:p.rev(),patch:[],files:[{path:'awg/key',text:big}]}); assert(r.code=='unknown' && fs.stat(base+'/.steer-ui-pending') && m.state().mode=='readonly_unverified',r);
print('RPC apply: patch, conflict, readonly, lock, unchanged check failure, rollback, retained unknown outcome, file policy and limits: OK\n');
