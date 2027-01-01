'use strict';
import {hosts as neighbours} from 'steer_ui.read';
import * as fs from 'fs';
import {methods as m,p,base,save,spec,manifest} from './fixture.uc';
import {opkg_state,bootstrap_mode,traffic_record,traffic_read} from 'steer_ui.read';
import {scheduled} from 'steer_ui.api';
const db='Package: libc\nStatus: install ok installed\n';
assert(opkg_state(db)===false && opkg_state(db+'\nPackage: x\nProvides: splify2\nStatus: install ok installed\n')===true && opkg_state('')===null);
// Демон работает, а спеки нет: свежая установка — панель сразу пишет первую спеку.
assert(m.state().mode=='write' && m.state().rev=='absent');
// Названия: русские, по одному на имя, пустое — убрать; чужие ключи и управляющие символы не проходят.
{ let r=m.names_set({kind:'outputs',id:'finka_vps',title:' Финка ВПС '}); assert(r.ok && r.names.outputs.finka_vps=='Финка ВПС' && m.state().names.outputs.finka_vps=='Финка ВПС',r);
  for (let bad in [{kind:'rules',id:'a',title:'x'},{kind:'outputs',id:'../a',title:'x'},{kind:'outputs',id:'a',title:'x\ny'},{kind:'outputs',id:'a'}]) assert(m.names_set(bad).code=='invalid_args',bad);
  r=m.names_set({kind:'outputs',id:'finka_vps',title:''}); assert(r.ok && !length(keys(r.names.outputs))); fs.unlink(base+'/ui-names.json'); }
// Журнал: строки самого steer, а не всё, где встретилось слово.
{ const cmd=p.command, path=base+'/logread'; save(path,"#!/bin/sh\ncat <<'E'\nFri daemon.notice procd: /etc/rc.d/S25packet_steering: pid 1\nFri daemon.info steer[27]: INFO one\nFri user.notice steer-ui: two\nE\n"); fs.chmod(path,0o755);
  p.command=(c,t)=>cmd([c[0],c[1],replace(c[2],'logread',path)],t); const r=m.journal(); p.command=cmd; fs.unlink(path);
  assert(r.ok && length(split(trim(r.lines),'\n'))==2 && index(r.lines,'packet')<0 && index(r.lines,'two')>0,r); }
{ const ctl=p.ctl; p.ctl=(...x)=>x[0]=='status' || x[0]=='diag' ? {code:2,stdout:'',stderr:'cannot open'} : ctl(...x); const v=m.live(), d=m.diag(); p.ctl=ctl; // ядру без спеки ответить нечем, а интерфейсы нужны уже сейчас
  assert(v.ok && v.status==null && v.ifaces[0].name=='wg0' && length(v.hosts)==2 && v.diag.fail===0,v); assert(d.ok && d.checks[0].id=='no_spec',d); }
 save(base+'/spec.json','{}'); assert(m.state().mode=='no_source'); fs.unlink(base+'/spec.json');
save(spec,'{"version":2,"lists":{"one":{"srs":["lists/core/a.srs"]}}}');
let s=m.state(); assert(s.mode=='write' && s.spec.version==2 && length(s.rev)==71 && s.plugins.hysteria2=='1.0' && join(',',s.kinds)=='direct,awg',s);
p.packages=()=>({installed:true}); assert(m.state().mode=='readonly_splify2'); p.packages=()=>({installed:null}); assert(m.state().mode=='readonly_unverified'); p.packages=()=>({installed:false});
const l=m.live(); assert(l.ok && l.status.channels[0].bytes==72 && l.diag.warn==1 && l.diag.fail==1 && l.ifaces[0].kind=='wireguard',l);
assert(length(l.hosts)==2 && l.hosts[0].name=='Pixel-7' && l.hosts[0].ip=='192.0.2.1' && l.hosts[1].ip=='192.0.2.8',l.hosts);
assert(m.live().ok && fs.readfile(base+'/diags')=='hit\n'); assert(m.diag().ok && fs.readfile(base+'/diags')=='hit\nhit\n');
// Проверка DNS: предупреждение ТОЛЬКО когда (1) по умолчанию незащищённый DNS,
// (2) домен есть в списке активного правила, (3) нет нормального ответа (127.0.0.1 / 0.0.0.0 / NXDOMAIN).
// Живое состояние (live) resolve не вызывает.
{
    const keep=fs.readfile(spec);
    save(spec,'{"version":2,"lists":{"one":{"domains":["instagram.com","blocked.example"]}},"rules":[{"name":"r1","to":["one"],"out":"wg0"}]}');
    let resolved=0;
    p.resolve=n=>{ resolved++; return {code:0,text:'Server:\t\t127.0.0.1\nAddress:\t127.0.0.1:53\n\nNon-authoritative answer:\nName:\t'+n+'\nAddress: '+(n=='instagram.com' ? '127.0.0.1' : '0.0.0.0')+'\n'}; };
    let dg=m.diag(), pz=filter(dg.checks,c=>c.id=='dns_poison');
    assert(length(pz)==1 && index(pz[0].what,'instagram.com')>=0 && index(pz[0].what,'blocked.example')>=0 && pz[0].verdict=='warn',dg);
    // NXDOMAIN тоже считается отсутствием нормального ответа.
    p.resolve=n=>({code:1,text:'Server: 127.0.0.1\n** server can\'t find '+n+': NXDOMAIN\n'});
    pz=filter(m.diag().checks,c=>c.id=='dns_poison');
    assert(length(pz)==1 && index(pz[0].what,'NXDOMAIN')>=0,pz);
    // Нормальные ответы / 198.18.x.x — предупреждения нет.
    p.resolve=n=>({code:0,text:'Server: 127.0.0.1\nAddress: 127.0.0.1:53\n\nName: '+n+'\nAddress: 198.18.0.7\n'});
    assert(!length(filter(m.diag().checks,c=>c.id=='dns_poison')));
    // Если по умолчанию включён зашифрованный DNS — предупреждения нет.
    save(spec,'{"version":2,"dns":{"upstream":"cf","upstreams":{"cf":{"url":"https://1.1.1.1/dns-query"}}},"lists":{"one":{"domains":["instagram.com"]}},"rules":[{"name":"r1","to":["one"],"out":"wg0"}]}');
    p.resolve=n=>({code:0,text:'Server: 127.0.0.1\nName: '+n+'\nAddress: 127.0.0.1\n'});
    assert(!length(filter(m.diag().checks,c=>c.id=='dns_poison')));
    // Если домена нет в списках активных правил — предупреждения нет.
    save(spec,'{"version":2,"lists":{"one":{"srs":["lists/core/a.srs"]}}}');
    resolved=0;
    assert(!length(filter(m.diag().checks,c=>c.id=='dns_poison')) && resolved==0);
    // live() не вызывает resolve и накапливает трафик в RAM-файле.
    resolved=0; p.resolve=n=>{ resolved++; return {code:1}; };
    const lv=m.live(); assert(resolved==0 && type(lv.traffic)=='object' && type(lv.traffic.channels)=='object');
    // История трафика: точка — не чаще раза в 10 с, скорость за весь шаг, сколько бы раз ни звали live.
    {
        const tf=base+'/traffic.json', tp={trafficFile:tf}, now=time();
        const stat=n=>({outputs:{nl:{}},channels:[{name:'c',out:'nl',down_bytes:n,bytes:0}]});
        save(tf,sprintf('%J',{since:now-60,at:now-5,mark:now-20,pend:{nl:{d:1000,u:0}},prev_ch:{c:{d:0,u:0}},tot_ch:{},tot_out:{},hist:{}}));
        const r1=traffic_record(tp,stat(19000));
        assert(length(r1.series.nl)==1 && r1.series.nl[0][1]==1000,r1.series);
        const r2=traffic_record(tp,stat(29000));
        assert(length(r2.series.nl)==1,r2.series);
        // Свежий файл сборщика live только читает: счётчики не трогает.
        const r3=traffic_read(tp,stat(99000));
        assert(r3.series.nl[0][1]==1000 && sprintf('%J',r3)==sprintf('%J',traffic_read(tp,stat(5))),r3);
        // Группа переключилась: новый выход получает только прирост. Два правила в один выход складываются.
        fs.unlink(tf);
        const grp=(sel,n)=>({outputs:{g:{group:{selected:sel}},a:{},b:{}},channels:[{name:'c',out:'g',down_bytes:n,bytes:0},{name:'k',out:'a',down_bytes:7,bytes:0}]});
        const g1=traffic_record(tp,grp('a',100)); assert(g1.outputs.a.d==107 && g1.outputs.g.d==100,g1.outputs);
        save(tf,sprintf('%J',{...json(fs.readfile(tf)),at:now-5,mark:now-5}));
        const g2=traffic_record(tp,grp('b',101)); assert(g2.outputs.a.d==107 && g2.outputs.b.d==1 && g2.outputs.g.d==101,g2.outputs);
        fs.unlink(tf);
    }
    // TCP-ping выходов.
    save(spec,'{"version":2,"outputs":{"wg0":{"kind":"interface","device":"wg0"}}}');
    // Выход проверяется через своё устройство (proto tun), а не пингом сервера.
    let seen=null;
    p.tcpPing=ts=>{ seen=ts; return {wg0:{ok:true,rtt_ms:21,method:'tun'}}; };
    const pr=m.node_ping({}); assert(pr.ok && pr.outputs.wg0.ok && pr.outputs.wg0.rtt_ms==21 && pr.outputs.wg0.method=='tun',pr);
    assert(length(seen)==1 && seen[0].proto=='tun' && seen[0].dev=='wg0' && !seen[0].host,seen);
    save(spec,keep);
}
for (let t in ['example.org','xn--e1afmkfd.xn--p1ai','2001:db8::1','192.0.2.3']) assert(m.explain({target:t}).text=='route '+t,t);
p.idn=t=>'xn--e1afmkfd.xn--p1ai'; assert(m.explain({target:'пример.рф'}).text=='route xn--e1afmkfd.xn--p1ai');
for (let t in ['-evil','bad..name','999.0.0.0','bad;sh','ok\n', 'bad::h']) assert(!m.explain({target:t}).ok,t);
assert(m.dns_log().names[0]=='host.test');
{
    const ctl=p.ctl; p.ctl=c=>c=='conns' ? {code:0,stdout:'{"conns":[{"src":"a","bytes":1,"mark":"0x1"},{"src":"b","bytes":10,"reply_bytes":90}]}'} : ctl(c);
    const c=m.conns(); assert(c.ok && c.total==2 && c.conns[0].src=='b' && !('mark' in c.conns[1]),c); p.ctl=ctl;
    const command=p.command; p.command=()=>({code:0,text:'строка'}); assert(m.journal().lines=='строка'); p.command=()=>({code:1}); assert(m.journal().code=='journal'); p.command=command;
    const arp='IP address HW type Flags HW address Mask Device\n10.0.0.5 0x1 0x2 02:00:00:00:00:05 * br-lan\n10.0.0.6 0x1 0x0 02:00:00:00:00:06 * br-lan\n203.0.113.1 0x1 0x2 02:00:00:00:00:07 * eth1\n';
    const h=neighbours('0 02:00:00:00:00:05 10.0.0.5 phone *','',arp,['br-lan']); assert(length(h)==1 && h[0].name=='phone',h);
    assert(length(neighbours('','',arp,['br-lan']))==1 && length(neighbours('','',arp,null))==0);
}
 let pc=m.catalog(); assert(pc.version=='v1' && pc.entries[0].id=='test' && !pc.entries[0].domains,pc);
let pi=m.catalog_index(); assert(pi.ok && pi.index.schema==2 && pi.index.version=='v1' && pi.index.domains=='0 test.old' && pi.index.entries.test[0]=='AA==' && pi.index.entries.test[1]==0,pi);
save(base+'/manifest',sprintf('%J',manifest));
const idx2={schema:2,version:'v2',domains:'0 com.googlevideo\n4 youtube',entries:{'m:youtube':['AAA=',1]}};
save(base+'/index',sprintf('%J',idx2));
const reloads=()=>length(match(fs.readfile(base+'/reloads') ?? '',/hit/g) ?? []), r0=reloads();
const f=m.fetch_lists(); assert(f.ok && f.updated==1 && !length(f.failed),f); assert(reloads()==r0+1,'обновлённые списки — reload ядра'); const e=m.catalog().entries[0]; assert(e.present && e.file=='core/a.srs' && e.category=='video' && e.format=='srs' && !e.domains,e);
let ni=m.catalog_index(); assert(ni.ok && ni.index.schema==2 && ni.index.version=='v2' && ni.index.domains=='0 com.googlevideo\n4 youtube' && ni.index.entries['m:youtube'][0]=='AAA=' && ni.index.entries['m:youtube'][1]==1,ni);
assert(m.fetch_lists().updated===0 && reloads()==r0+1);
// Версия индекса не совпала с манифестом — индекс не подключается.
save(base+'/ui-catalog-index.json',sprintf('%J',{...idx2,version:'v1'})); assert(m.catalog_index().index===null);
save(base+'/ui-catalog-index.json',sprintf('%J',idx2));
// Манифест без index: старый локальный индекс удаляется и не подмешивается.
save(base+'/manifest',sprintf('%J',{version:'v2',base_url:manifest.base_url,domain_lists:manifest.domain_lists,categories:[]}));
const f2=m.fetch_lists(); assert(f2.ok,f2); assert(!fs.lstat(base+'/ui-catalog-index.json') && m.catalog_index().index===null);
// Индекс не скачался, повреждён или другой версии — списки всё равно обновляются, поиск идёт по названию.
for (let bad in [null,'<html>',sprintf('%J',{...idx2,version:'v1'})]) {
    fs.unlink(base+'/lists/lists.json'); save(base+'/ui-catalog-index.json',sprintf('%J',idx2)); save(base+'/manifest',sprintf('%J',manifest));
    if (bad===null) save(base+'/noindex','1'); else save(base+'/index',bad);
    const x=m.fetch_lists(); fs.unlink(base+'/noindex');
    assert(x.ok && x.failed[0]=='index.json' && length(x.failed)==1,x); assert(m.catalog().version=='v2' && m.catalog_index().index===null && !fs.lstat(base+'/ui-catalog-index.json'),bad);
}
// Значки: рядом с манифестом. Хороший файл ложится копией без лишних полей, негодные записи выпадают.
{
    const copy=base+'/ui-catalog-icons.json', got=have=>m.catalog_icons({have}).icons, run=()=>{ const x=m.fetch_lists(); assert(x.ok && !length(x.failed),x); };
    const good={d:'M0 0h1.5z',color:'#ff0033',source:'https://x',license:'CC0-1.0'};
    const doc={schema:1,version:'i1',icons:{youtube:good,line:{...good,w:1.5,evenodd:true}},lists:{'m:youtube':'youtube','m:line':'line'},without:{}};
    save(base+'/index',sprintf('%J',idx2)); save(base+'/manifest',sprintf('%J',manifest));
    run(); assert(!fs.lstat(copy) && m.catalog_icons({}).ok && got()===null,'404 — тихо');
    save(base+'/icons',sprintf('%J',doc)); run();
    assert(got().icons.youtube.d=='M0 0h1.5z' && got().lists['m:line']=='line' && got().icons.line.w==1.5 && got().icons.line.evenodd===true,got());
    assert(!('license' in got().icons.youtube) && !('source' in got()) && (fs.lstat(copy).mode & 511)==384,fs.readfile(copy));
    assert(got('i1')===null && got('i0').version=='i1','та же версия, что вшита в панель, не отдаётся');
    const keep=fs.readfile(copy), ino=fs.lstat(copy).inode; run(); assert(fs.lstat(copy).inode==ino,'без изменений флеш не пишется');
    // Битый, не той версии, слишком большой, 404 — прежняя копия на месте, каталог обновляется как обычно.
    for (let bad in ['{','[]','<html>',sprintf('%J',{...doc,schema:2}),sprintf('%J',{...doc,version:'a b'}),sprintf('%J',{...doc,lists:[]}),
        sprintf('%J',{...doc,version:'big',pad:join('',map(split(sprintf('%262144d',0),''),()=>'x'))}),null]) {
        if (bad===null) fs.unlink(base+'/icons'); else save(base+'/icons',bad);
        run(); assert(fs.readfile(copy)==keep,substr(bad ?? '404',0,40));
    }
    // Недопустимое содержимое записи отбрасывает её одну.
    const evil={};
    for (let k,v in {a:{...good,d:'M0 0"/><script>'},b:{...good,d:'L0 0'},c:{...good,d:'M0 0url(#x)'},d:{...good,color:'red'},e:{...good,color:'#FF0033;x'},
        f:{...good,w:9},g:{...good,w:'2'},h:{...good,d:'M'+join('',map(split(sprintf('%6000d',0),''),()=>'1'))},i:'M0 0',j:null,'K':good,'x y':good}) evil[k]=v;
    const ids={}; for (let k in keys(evil)) ids['m:'+k]=k;
    save(base+'/icons',sprintf('%J',{schema:1,version:'i2',icons:{...evil,ok:good},lists:{...ids,'m:ok':'ok','bad id':'ok','m:none':'none'}})); run();
    assert(join(',',keys(got().icons))=='ok' && join(',',keys(got().lists))=='m:ok',got());
    // Слишком много записей — файл не берётся.
    const many={}; for (let i=0;i<1025;i++) many['k'+i]={d:'M0 0',color:'#000000'};
    save(base+'/icons',sprintf('%J',{...doc,version:'i3',icons:many,lists:{x:'k1'}})); run(); assert(got().version=='i2');
    // Каталог из другого источника: копия прежнего источника не подмешивается.
    save(base+'/ui-lists-source.json',sprintf('%J',{url:'https://lists.test/lists.json'})); assert(got()===null);
    fs.unlink(base+'/ui-lists-source.json'); assert(got().version=='i2');
    save(copy,'{'); assert(m.catalog_icons({}).ok && got()===null);
    fs.unlink(copy); fs.unlink(base+'/icons');
}
save(base+'/manifest','{}'); assert(!m.fetch_lists().ok && m.catalog().version=='v2');
// Каталог скачан — списки обновляются сами раз в сутки; после неудачи (манифест испорчен) — через 3 ч.
{
    const stamp=base+'/ui-lists-auto.json', at=()=>json(fs.readfile(stamp));
    assert(!fs.lstat(stamp) && scheduled(p).ok && at().ok===false && at().at>0,fs.readfile(stamp));
    const t=at().at; assert(scheduled(p).ok && at().at==t);
    save(stamp,sprintf('%J',{at:t-4*3600,ok:false})); assert(scheduled(p).ok && at().at>=t);
    save(stamp,sprintf('%J',{at:t-4*3600,ok:true})); assert(scheduled(p).ok && at().at==t-4*3600);
    fs.unlink(stamp);
}
for (let action in ['stop','start','restart']) assert(m.engine({action}).ok && trim(fs.readfile(base+'/engine'))==action);
assert(!m.engine({action:'disable'}).ok);
// Каталога настроек нет (rm -rf /etc/steer): панель создаёт его сама, а не просит команд в терминале.
const gone=base+'/gone-etc/steer'; fs.mkdir(base+'/gone-etc');
const bm=bootstrap_mode({...p,base:gone,trustedBase:()=>fs.lstat(gone)?.type=='directory',ctl:()=>({code:0,spec_path:gone+'/spec.json'}),
    engine:()=>0,offline:()=>false,packages:()=>({installed:false}),objects:()=>[],residue:()=>false});
assert(fs.lstat(gone)?.type=='directory' && (fs.lstat(gone).mode & 511)==493 && bm[0]=='write',bm);
print('RPC read, catalog refresh, plugins, engine: OK\n');
