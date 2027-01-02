'use strict';
import * as fs from 'fs';
import {methods as m,p,base} from './fixture.uc';

// Метода warp (плагин warpbox ядра) больше нет: в steer 2.8 его убрали.
assert(!('warp' in m) && !('plugin_get' in m) && !('plugin_set' in m));
// WARP как в ZM LuCI: туннели suwarpN. Аргументы — белый список, работа — задание с итогом JSON.
p.warpZmStatus=()=>({code:0,text:'{"ok":true,"keys":2,"tunnels":[{"n":1,"device":"suwarp1","endpoint":"188.114.97.1:4500","colo":"AMS","up":true}]}\n'});
let zs=m.warp_zm_status(); assert(zs.ok && zs.keys==2 && zs.tunnels[0].device=='suwarp1' && zs.job===null,zs);
p.warpZmStatus=()=>({code:1,text:''}); assert(m.warp_zm_status().code=='warp_zm');
for (let a in [{cmd:'up'},{cmd:'up',count:0},{cmd:'up',count:4},{cmd:'up',count:'2'},{cmd:'rm'},{cmd:'up;reboot',count:1},null])
    assert(m.warp_zm(a).code=='invalid_args',a);
const zw=base+'/warp-zm-worker';
fs.writefile(zw,'#!/bin/sh\necho "$*" > "$0.args"\necho "WARP 1: разведка точек входа" >&2\necho \'{"ok":true,"tunnels":[]}\'\n'); fs.chmod(zw,0755);
p.warpZmWorker=zw;
function zpoll(job) { for (let i=0;i<200;i++) { const s=m.plugin_job({job}); if (s.state!='running') return s; sleep(25); } die('warp_zm job timed out'); }
let zj=m.warp_zm({cmd:'up',count:2,repick:true}); assert(zj.ok && length(zj.job)==36,zj);
let zr=zpoll(zj.job); assert(zr.ok && zr.state=='done',zr); assert(trim(fs.readfile(zw+'.args'))=='up 2 repick');
p.warpZmStatus=()=>({code:0,text:'{"ok":true,"keys":2,"tunnels":[]}\n'});
assert(m.warp_zm_status().job===null,'finished warp_zm job must not be returned as running');
fs.writefile(zw,'#!/bin/sh\necho \'{"ok":false,"code":"none_up","error":"Туннель WARP не поднялся"}\'\nexit 1\n');
zr=zpoll(m.warp_zm({cmd:'tune'}).job); assert(zr.state=='failed',zr);
zj=m.warp_zm({cmd:'down'}); zr=zpoll(zj.job); assert(zr.state=='failed' && index(sprintf('%J',zr),'не поднялся')>=0,zr);
// Автопочинка: только 0/5/15/30, сразу и без задания; в статусе — интервал и журнал без мусора.
fs.writefile(zw,'#!/bin/sh\necho "$*" > "$0.args"\necho \'{"ok":true}\'\n');
for (let x in [1,60,'5',null]) assert(m.warp_zm({cmd:'autofix',minutes:x}).code=='invalid_args',x);
assert(m.warp_zm({cmd:'autofix',minutes:15}).ok && trim(fs.readfile(zw+'.args'))=='autofix 15');
assert(m.warp_zm({cmd:'autofix',minutes:0}).ok && trim(fs.readfile(zw+'.args'))=='autofix off');
fs.writefile(zw,'#!/bin/sh\necho \'{"ok":false,"code":"cron","error":"Не удалось записать расписание в cron."}\'\nexit 1\n');
assert(m.warp_zm({cmd:'autofix',minutes:5}).code=='cron');
p.warpZmStatus=()=>({code:0,text:'{"ok":true,"keys":1,"awg_v3":true,"awg_v30":true,"autofix":{"minutes":5,"max":4,"last_check":99,"nonet":true,"dead":[{"n":1,"device":"suwarp1","since":10,"tries":2,"last":50,"why":"ru:DME"},{"bad":1}],"log":[{"at":100,"text":"починено"},{"at":"x"}]},"config":{"mtu":1280},"scan":{"at":100,"items":[]},"tunnels":[]}\n'});
zs=m.warp_zm_status(); assert(zs.awg_v3===true && zs.awg_v30===true && zs.autofix.minutes==5 && zs.autofix.max==4 && zs.autofix.last_check==99 && zs.autofix.nonet===true && length(zs.autofix.dead)==1 && zs.autofix.dead[0].why=='ru:DME' && length(zs.autofix.log)==1 && zs.autofix.log[0].text=='починено' && zs.config.mtu==1280 && zs.scan.at==100,zs);
// Параметры туннелей/подбора: белый список и диапазоны.
for (let bad in [{}, {mtu:100}, {mtu:1200,ipv6:true}, {jmin:90,jmax:40}, {i1_mode:'evil'}, {i1_host:'a;id'}, {targets:'1.2.3.4;id'}, {unknown:1}, {scan_mode:'x'}, {random_trailers:'yes'}, {ping_target:'bad'}, {cpa:'100-50'}, {max_loss:90}, {sweep_ports:1}])
    assert(m.warp_zm({cmd:'config',cfg:bad}).code=='invalid_args',bad);
fs.writefile(zw,'#!/bin/sh\necho "$*" > "$0.args"\necho \'{"ok":true}\'\n');
assert(m.warp_zm({cmd:'config',cfg:{mtu:1420,jc:12,jmin:40,jmax:80,s3:0,s4:0,i1_mode:'sip_call',random_trailers:true,disable_cookies:true,awg30:true,cpa:'20-80',sweep_ports:true,ping_target:'8.8.8.8',max_rtt:150,max_loss:15,scan_mode:'deep',ping_count:15,no_santa:true,auto_junk:true}}).ok);
assert(index(fs.readfile(zw+'.args'),'mtu=1420')>=0 && index(fs.readfile(zw+'.args'),'i1_mode=sip_call')>=0 && index(fs.readfile(zw+'.args'),'random_trailers=1')>=0 && index(fs.readfile(zw+'.args'),'disable_cookies=1')>=0 && index(fs.readfile(zw+'.args'),'awg30=1')>=0 && index(fs.readfile(zw+'.args'),'cpa=20-80')>=0 && index(fs.readfile(zw+'.args'),'sweep_ports=1')>=0 && index(fs.readfile(zw+'.args'),'ping_target=8.8.8.8')>=0 && index(fs.readfile(zw+'.args'),'max_rtt=150')>=0 && index(fs.readfile(zw+'.args'),'max_loss=15')>=0 && index(fs.readfile(zw+'.args'),'scan_mode=deep')>=0);
// Точечная починка fix и сброс автопочинки.
for (let bad in [{n:0},{n:4},{n:'1'},{n:1,keys:'yes'},null])
    assert(m.warp_zm({cmd:'fix',cfg:bad}).code=='invalid_args',bad);
zj=m.warp_zm({cmd:'fix',cfg:{n:2,keys:false}}); assert(zj.ok && length(zj.job)==36,zj);
zr=zpoll(zj.job); assert(zr.ok && zr.state=='done' && trim(fs.readfile(zw+'.args'))=='fix 2',zr);
zj=m.warp_zm({cmd:'fix',cfg:{n:1,keys:true}}); zr=zpoll(zj.job);
assert(zr.ok && zr.state=='done' && trim(fs.readfile(zw+'.args'))=='fix 1 keys',zr);
assert(m.warp_zm({cmd:'autofix_reset'}).ok && trim(fs.readfile(zw+'.args'))=='autofix_reset');
// genkey и pin.
fs.writefile(zw,'#!/bin/sh\necho \'{"ok":true,"priv":"k1","pub":"p1","peer":"r1","v4":"172.16.0.2","v6":"fd01::2","source":"api.cloudflareclient.com"}\'\n');
let gk=m.warp_zm({cmd:'genkey'}); assert(gk.ok && gk.priv=='k1' && gk.peer=='r1',gk);
for (let bad in [{n:0,endpoint:'1.1.1.1:2408'},{n:1,endpoint:'bad:2408'},{n:1,endpoint:'1.1.1.1:99999'}])
    assert(m.warp_zm({cmd:'pin',cfg:bad}).code=='invalid_args',bad);
fs.writefile(zw,'#!/bin/sh\necho "$*" > "$0.args"\necho \'{"ok":true}\'\n');
assert(m.warp_zm({cmd:'pin',cfg:{n:1,endpoint:'188.114.97.1:4500',colo:'AMS'}}).ok && trim(fs.readfile(zw+'.args'))=='pin 1 188.114.97.1 4500 AMS');
print('WARP like ZM LuCI: status, argument whitelist, job with JSON result, config/fix/autofix_reset/genkey/pin: OK\n');
