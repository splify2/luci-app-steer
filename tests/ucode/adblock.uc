'use strict';
import * as fs from 'fs';
import {methods as m,p,base,save,spec} from './fixture.uc';
import {adblock_worker,adblock_tick,domain} from 'steer_ui.adblock';
const dir=base+'/lists/ui-adblock/', read=f=>fs.readfile(dir+f), rule={name:'AdBlock',to:['ui_adblock'],out:'ui_adblock'};
const cur=()=>json(fs.readfile(spec));
// Задание запускается вместо оболочки: проверяем саму работу и то, что она просит ровно одно задание.
let asked=[], urls=[], body={}, mem={total:512000,avail:300000}, free=100000;
p.adblockWorker=base+'/worker'; save(p.adblockWorker,'#!/bin/sh\necho "$1" >>"$FIX/jobs"\necho \'{"ok":true,"id":"adblock"}\'\n'); fs.chmod(p.adblockWorker,0o755);
p.memory=()=>mem; p.freeKb=()=>free;
p.download=(url,tmp)=>{ push(urls,url); const k=match(url,/wildcard\/(.*)-onlydomains/)[1]; const t=body[k+(index(url,'jsdelivr')>=0 ? '@cdn' : '')] ?? null; return t!=null && fs.writefile(tmp,t)===length(t); };
function list(n,extra) { const o=['# Title: test']; for (let i=0;i<n;i++) push(o,'ad'+i+'.example'); return join('\n',[...o,...(extra ?? [])])+'\n'; }
function settle() { for (let i=0;i<60 && m.adblock_status().job;i++) sleep(50); }
function run(a) { const r=m.adblock_set(a); assert(r.ok,r); settle(); p.ownJob=null; const w=adblock_worker(p,a.on===false ? 'off' : 'on'); p.ownJob=null; return w; }

assert(domain('https://Ads.Example.com/x?y')=='ads.example.com' && domain('*.a.b # c')=='a.b' && domain('1.2.3.4')==null && domain('нет')==null);
save(spec,sprintf('%J',{version:2,rules:[{name:'r',to:'all',out:'direct'}]}));
const before=fs.readfile(spec);
let s=m.adblock_status(); assert(s.ok && !s.on && s.writable && s.supported && s.level=='pro' && s.count===0,s);
assert(m.adblock_set({level:'max'}).code=='invalid_args' && m.adblock_set({allow:'bad domain!'}).code=='invalid_args' && m.adblock_update().code=='off');
// Выключенная блокировка: настройки сохраняются без задания.
assert(m.adblock_set({level:'light'}).job==null && m.adblock_status().level=='light' && !fs.lstat(base+'/jobs'));

// Пока задание идёт, вторая правка отклоняется: иначе её затёрли бы настройки задания.
save(p.adblockWorker,'#!/bin/sh\nsleep 1\necho \'{"ok":true,"id":"adblock"}\'\n');
assert(m.adblock_set({on:true}).job); assert(m.adblock_set({level:'pro'}).code=='busy' && m.adblock_status().level=='light'); settle();
fs.unlink(base+'/ui-adblock.next.json');
save(p.adblockWorker,'#!/bin/sh\necho "$1" >>"$FIX/jobs"\necho \'{"ok":true,"id":"adblock"}\'\n');

// Оборванный файл с первого адреса не принимается, второй адрес выручает.
body.light=list(50); body['light@cdn']=list(50000,['tracker.site.example.org','x.allowed.org','allowed.org','captive.apple.com','BAD line','1.2.3.4']);
let w=run({on:true,allow:'allowed.org\nsub.tracker.site.example.org'}); assert(w.ok,w);
assert(length(urls)==2 && trim(fs.readfile(base+'/jobs'))=='on',urls);
let c=cur(); assert(c.rules[0].out=='ui_adblock' && c.rules[1].name=='r' && c.outputs.ui_adblock.kind=='block' && c.lists.ui_adblock.domains_file[0]=='lists/ui-adblock/light.dom' && length(c.lists.ui_adblock.domains_file)==1,c);
// Разрешённый домен, его поддомены и блок целого родителя убраны; проверка интернета не блокируется никогда.
assert(read('light.off')=='tracker.site.example.org\nx.allowed.org\nallowed.org\ncaptive.apple.com\n',read('light.off'));
s=m.adblock_status(); assert(s.on && s.count==50000 && s.src.light.n==50000 && s.at>0 && !s.error,s);
assert(m.adblock_check({domain:'a.ad7.example'}).by=='ad7.example' && m.adblock_check({domain:'allowed.org'}).state=='allowed' && m.adblock_check({domain:'ok.test'}).state=='clean' && m.adblock_check({domain:'!'}).code=='invalid_args');
assert(!length(filter(fs.lsdir(dir),f=>match(f,/\.(new|old|dl)$/))) && !fs.lstat(base+'/ui-adblock.next.json'));

// Правка своих списков — без скачивания: убранное раньше возвращается.
urls=[]; w=run({allow:'',block:'my.ads.test\nhttps://my.ads.test/'}); assert(w.ok && !length(urls),w);
assert(read('own.dom')=='my.ads.test\n' && read('light.off')=='captive.apple.com\n' && m.adblock_check({domain:'x.allowed.org'}).state=='blocked' && m.adblock_check({domain:'my.ads.test'}).source=='own');
assert(length(cur().lists.ui_adblock.domains_file)==2);
// То же самое ещё раз — задания нет.
assert(m.adblock_set({level:'light',auto:false}).job==null && m.adblock_status().auto===false); m.adblock_set({auto:true});

// Чужой DNS: порт 853 и серверы DoH закрываются отдельным правилом и уходят без следа.
body['doh']=list(3000); w=run({strict:true}); assert(w.ok,w); c=cur();
assert(c.lists.ui_adblock_dns.all===true && c.lists.ui_adblock_dns.ports[0]=='853' && c.rules[0].to[0]=='ui_adblock' && c.rules[1].to[0]=='ui_adblock_dns' && c.rules[1].out=='ui_adblock' && c.rules[2].name=='r',c);
assert(fs.lstat(dir+'doh.dom') && m.adblock_status().strict===true && m.adblock_status().on);
w=run({strict:false}); c=cur(); assert(w.ok && !c.lists.ui_adblock_dns && length(c.rules)==2 && c.rules[1].name=='r' && !fs.lstat(dir+'doh.dom'),[w,c]);

// Ядро отклонило: файлы, спека и настройки прежние, ошибка видна.
const good=read('light.dom'), sgood=fs.readfile(spec);
body.pro=list(120000); save(base+'/reject-apply','x'); w=run({level:'pro'}); fs.unlink(base+'/reject-apply');
assert(!w.ok && read('light.dom')==good && !fs.lstat(dir+'pro.dom') && fs.readfile(spec)==sgood && m.adblock_status().level=='light' && m.adblock_status().error,w);
save(base+'/reject-check','x'); w=run({level:'pro'}); fs.unlink(base+'/reject-check'); assert(!w.ok && !fs.lstat(dir+'pro.dom') && fs.readfile(spec)==sgood,w);
// Нет памяти или места — ничего не меняется.
mem={total:128000,avail:30000}; w=run({level:'pro'}); assert(w.code=='memory' && m.adblock_status().level=='light' && read('light.dom')==good,w); mem={total:512000,avail:300000};
free=1000; w=run({level:'pro'}); assert(w.code=='space',w); free=100000;
// Список не скачался: прежний продолжает работать.
body['light@cdn']=null; body.light=null; w=adblock_worker(p,'update'); p.ownJob=null; assert(w.code=='download' && read('light.dom')==good && m.adblock_status().on,w);

// Смена уровня и защита от фишинга: файлы прежнего уровня убраны.
body['tif.mini']=list(60000); w=run({level:'pro',tif:true}); assert(w.ok,w);
assert(!fs.lstat(dir+'light.dom') && fs.lstat(dir+'pro.dom') && fs.lstat(dir+'tif.dom') && m.adblock_status().count==180000);
// Обновление: те же имена файлов — ядро перечитывает, спека не меняется.
const sb=fs.readfile(spec); body.pro=list(130000); save(base+'/reloads','x'); w=adblock_worker(p,'update'); p.ownJob=null;
assert(w.ok && fs.readfile(spec)==sb && length(fs.readfile(base+'/reloads'))>0 && m.adblock_status().count==190000,w);
const pgood=read('pro.dom'); body.pro=list(140000); save(base+'/reject-reload','x'); w=adblock_worker(p,'update'); p.ownJob=null; fs.unlink(base+'/reject-reload');
assert(!w.ok && read('pro.dom')==pgood,w);

// Расписание: после неудачи — через 3 часа, при успехе — раз в сутки.
function at(h,err) { const f=base+'/ui-adblock.json', v=json(fs.readfile(f)); v.tried=time()-h*3600; if (err) v.error='x'; else delete v.error; save(f,sprintf('%J',v)); }
at(2,true); assert(!adblock_tick(p).job); at(4,true); assert(adblock_tick(p).job); settle(); at(23); assert(!adblock_tick(p).job); at(25); assert(adblock_tick(p).job); settle();

// Человек выключил правило — включение возвращает его на место, а не добавляет второе.
c=cur(); c.rules[0].enabled=false; save(spec,sprintf('%J',c)); assert(!m.adblock_status().on); w=run({on:true}); assert(w.ok && length(cur().rules)==2 && m.adblock_status().on,w);
// Выключение убирает правило, выход, список и файлы; остальная спека цела.
c=cur(); push(c.rules,{name:'x',to:['ui_adblock'],out:'direct'}); save(spec,sprintf('%J',c)); w=run({on:false}); assert(w.code=='in_use' && m.adblock_status().on,w);
pop(c.rules); save(spec,sprintf('%J',c)); w=run({on:false}); assert(w.ok,w);
c=cur(); assert(length(c.rules)==1 && c.rules[0].name=='r' && !c.lists.ui_adblock && !c.outputs.ui_adblock && !fs.lstat(dir) && !m.adblock_status().on && m.adblock_status().level=='pro',c);
save(base+'/spec.json','{}'); assert(m.adblock_set({on:true}).code=='readonly'); fs.unlink(base+'/spec.json');
print('AdBlock: скачивание, полнота, исключения, откат, расписание и выключение: OK\n');
