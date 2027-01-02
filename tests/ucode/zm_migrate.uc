'use strict';
import * as fs from 'fs';
import {methods as m,p,base,save,spec} from './fixture.uc';
import {plan} from 'steer_ui.zm_plan';
import {zm_source} from 'steer_ui.zm_source';
const jsonpath=base+'/spec.json', marker=base+'/.steer-ui-pending', z=base+'/zm', share=base+'/share', repo=getenv('ZM_FIXTURES');
const url='https://private.invalid/a?token=hide-me', uuid='be972418-8ccf-4120-adfd-748c6c51a125';
const nodes='vless://'+uuid+'@node.invalid:443#private-node-label\ntrojan://secret-pass@node.invalid:443#two\n';
const f=(root,rel,text)=>save(root+'/'+rel,text);
function secret_free(r) {
    const data=sprintf('%J',r);
    for (let secret in [url,uuid,'secret-pass','https://','private-node-label','secret-warp-key','aa:bb:cc:dd:ee:ff','192.0.2.41']) assert(index(data,secret)<0,data);
    return r;
}
function src(name) {
    const bytes=replace(replace(fs.readfile(repo+'/'+name+'.json'),/@STATE@/g,z),/@SHARE@/g,share);
    save(jsonpath,bytes); return bytes;
}
function preview() { return secret_free(m.zm_migrate_preview()); }
function apply(t) { return secret_free(m.zm_migrate_apply({plan:t,confirm:true})); }
function undo(b) { return secret_free(m.zm_migrate_undo({backup:b,confirm:true})); }
function scan() { return secret_free(m.zm_migrate_scan()); }
for (let d in [z,share,z+'/lists',z+'/user',z+'/sec',z+'/sec/s2',z+'/sec/s3',base+'/lists']) assert(fs.mkdir(d,448));
p.zm={state:z,share,lists:base+'/zm-cache',backend:base+'/backend.sh',autoOff:base+'/auto-off',cron:base+'/cron',hook:base+'/hook',jobs:base+'/jobs'};
p.sync=()=>true;
p.download=p.subDownload=p.cron=()=>die('unexpected network or cron action');
const ctl=p.ctl, engine=p.engine;
p.ctl=(cmd,args,input,seconds)=>{
    const r=ctl(cmd,args,input,seconds);
    if (r && cmd=='version' && !fs.lstat(spec)) r.spec_path=jsonpath;
    return r;
};
const signal_url='https://lists.invalid/signal.srs';
const youtube_url='https://github.com/itdoginfo/allow-domains/releases/download/2026-11-30_21-36/youtube.srs';
const yt_rel='lists/itdoginfo/domains/youtube.srs';
const yt_domains='lists/ui-catalog/itdoginfo/domains/youtube.srs.domains.lst';
p.packaged=()=>({version:'1',base_url:'https://lists.invalid',entries:[
    {id:'other',file:'yt.lst',format:'domains_file'},
    {id:'itdoginfo:youtube',name:'YouTube',file:'itdoginfo/domains/youtube.srs',format:'srs',url:youtube_url},
    {id:'svc_itdoginfo_signal',file:'itdoginfo/signal.srs',format:'srs',url:signal_url}]});
// Synthetic domain/CIDR+L4 SRS (same byte fixture as core tests/srs/uniform.srs).
const srs=b64dec('U1JTA3jaY2JgZGQuTSngYuQ2NQACKzNTU2NTNkYGCGBkOWacwgAi/v9nIKT0AAMTA4gAKgUAfK8Pkw==');
// Core tests/srs/youtube.srs. The real-core run exercises the actual SRS reader.
const yt_srs=b64dec('U1JTA3jaJMkxTsNAEIXhcZQCTWVxD7vhAjlELGpvdrRMst6xnJmg6TgDZ4Bmo7TUnIOaikuASP7m09NrYAVreAGANVyBTfu5ghZagAYAWrxvNnfD8Pq2xfftebhVL8NQf2rd3ibeeBz+/1rruX5d9vWjVrjW1O+GpiD9Tq13pcRyVLTAeSozRX4qYofEPEaeZ3IVUSU+jEnRRNwPJ6JUZJcQmUJGcelztrTDko9JZel6FhOiSImjSDqGMUxGyXszMe4C4sgLaVYlm4myzeZBu+BJTNCs2CjeuUrRLCid+d7mRCQFJfYx+uL0wIyGUU/PGr1DItQlOE5IFExNHH/hLwAA///5Y3YH');
const y='youtube.com\nyoutu.be\n';
const base_dom='YTIMG.COM\r\nmusic.youtube.com\r\n';
const command=p.command, real=getenv('REAL_STEER');
p.command=(argv,...args)=>argv[0]===p.cli && argv[1]==='srs-read'
    ? real ? command([real,...slice(argv,1)],...args) : {code:0,text:y+'ytimg.com\n'}
    : command(argv,...args);
f(share,'services.conf','youtube|YouTube|yt.lst|||||youtube|\n'); f(share,'yt.lst',y); f(base,'lists/yt.lst',y);
f(z,'lists/youtube.base.dom',base_dom); f(z,'custom','custom.example\n'); f(z,'services','youtube\nc_itdoginfo_signal\nmissing\n');
f(z,'lists/c_itdoginfo_signal.srs',srs); f(z,'catalog.idx','c_itdoginfo_signal|srs|'+signal_url+'|d\n'); f(z,'lan.extra','br-guest\n');
f(z,'warp.conf','PrivateKey = secret-warp-key\n'); f(base,'backend.sh','#!/bin/sh\nZM_VERSION="2.9.4"\n');
f(base,'cron','0 4 * * * /opt/zapret-manager-luci/backend.sh steer_action cron_restart x # zm-steer\n# 0 2 * * * example # zm-subping\n0 0 * * * example # zm-subupd\n');
f(base,'hook','#!/bin/sh\n');
assert(scan().source=='none');
f(base,'spec.json','{"version":2,"outputs":{"vpn":{"kind":"direct"}},"rules":[{"out":"vpn","to":"all"}]}');
assert(scan().source=='foreign_json' && m.state().mode=='no_source' && preview().code=='no_zm');
const warp=src('warp');
assert(m.state().mode=='migrate_zm');
let r=scan();
assert(r.ok && r.detected && r.zm_version=='2.9.4' && r.core_version=='2.3.0' && r.policies.ttl_min==300 && r.outputs[0].warp && r.outputs[0].device=='zmwarp' && r.sections[0].inventory_only==1 && r.jobs.autorestart && r.jobs.subscriptions && !r.jobs.ping && r.jobs.hotplug,r);
assert(m.apply({rev:'absent',patch:[]}).code=='readonly');
p.packages=()=>({installed:true}); assert(m.state().mode=='readonly_splify2' && preview().code=='readonly'); p.packages=()=>({installed:false});
f(base,'spec.json.zm.123','in flight'); assert(preview().code=='zm_busy'); fs.unlink(base+'/spec.json.zm.123');
const item=(r,kind,id,code)=>!!length(filter(r.items,i=>i.kind==kind && i.id==id && i.code==code));
const packaged=p.packaged;
p.packaged=()=>null;
r=preview(); assert(r.check=='passed' && item(r,'list','YouTube','catalog_unavailable'),r);
const fallback=plan(p,zm_source(p));
assert(fallback.data.rules[0].to=='user_youtube' && fallback.data.lists.user_youtube.domains_file[0]=='lists/user/user_youtube.lst');
assert(fallback.files['lists/user/user_youtube.lst']==y && fallback.files['lists/user/user_youtube-2.lst']==base_dom);
p.packaged=packaged;
r=preview(); assert(r.check=='passed' && item(r,'list','YouTube','catalog_unavailable'),r);
const no_asset=r.plan;
assert(fs.mkdir(base+'/lists/itdoginfo',448) && fs.mkdir(base+'/lists/itdoginfo/domains',448));
f(base,yt_rel,yt_srs);
assert(apply(no_asset).code=='stale_preview' && !fs.lstat(spec));
// Without a set hint or matching display name, the normalized catalog ID suffices.
f(share,'services.conf','youtube|Видео|yt.lst||||||\n');
r=preview(); assert(r.check=='passed' && item(r,'list','Видео','catalog_plus_local'),r);
f(share,'services.conf','youtube|YouTube|yt.lst|||||youtube|\n');
if (real) {
    const check=p.checkOffline;
    p.checkOffline=path=>p.command([real,'apply','--dry-run','--spec',path],15,true);
    r=preview(); p.checkOffline=check;
    assert(r.check=='passed',r);
}
r=preview(); assert(r.check=='passed' && length(r.plan)==32 && item(r,'list','YouTube','catalog_plus_local') && item(r,'list','Signal','catalog'),r);
assert(item(r,'list','Свой список','custom_copy') && item(r,'rule','YouTube','rule_name_kept') &&
    item(r,'rule','Свой список','rule_name_kept') && item(r,'rule','Свой список (2)','rule_name_adjusted'),r);
assert(m.zm_migrate_apply({plan:r.plan,confirm:false}).code=='invalid_args');
const stale=r.plan; f(z,'lists/youtube.base.dom','changed.example\n');
assert(apply(stale).code=='stale_preview' && !fs.lstat(spec) && fs.readfile(jsonpath)==warp);
f(z,'lists/youtube.base.dom',base_dom);
const originalCheck=p.checkOffline;
p.checkOffline=path=>({code:2,text:url+' '+uuid});
assert(preview().check=='failed');
p.checkOffline=originalCheck; r=preview(); assert(r.check=='passed',r);
p.checkOffline=path=>({code:2,text:url+' '+uuid});
assert(apply(r.plan).code=='check' && !fs.lstat(spec) && !fs.lstat(marker) && !fs.lstat(base+'/backup') && fs.readfile(jsonpath)==warp);
p.checkOffline=originalCheck;
// Reject only the YAML activation; restart of the original source works.
p.engine=action=>action=='restart' && fs.lstat(spec) ? 1 : engine(action);
assert(apply(r.plan).code=='apply' && !fs.lstat(spec) && !fs.lstat(marker) && fs.readfile(jsonpath)==warp && m.state().mode=='migrate_zm');
p.engine=engine;
r=apply(r.plan); assert(r.ok && r.rev==p.rev() && !fs.lstat(jsonpath) && m.state().mode=='write',r);
let dir=base+'/backup/'+r.backup, d=json(fs.readfile(spec));
assert(fs.stat(dir).mode==448 && fs.stat(dir+'/spec.json').mode==384 && fs.stat(dir+'/zm-steer/warp.conf').mode==384);
assert(d.outputs.zmwarp.device=='zmwarp' && d.rules[0].out=='zmwarp' && d.rules[0].resolve=='realip' && d.rules[0].quic=='block');
assert(d.rules[0].to[0]=='cat_youtube' && d.rules[0].to[1]=='user_youtube_local' && d.lists.cat_youtube.domains_file[0]==yt_domains);
assert(d.rules[0].name=='YouTube' && d.rules[2].name=='Свой список' && d.rules[3].name=='Свой список (2)');
assert(d.rules[2].to=='user_custom' && d.lists.user_custom.domains_file[0]=='lists/user/user_custom.lst');
assert(d.lists.cat_svc_itdoginfo_signal.srs[0]=='lists/itdoginfo/signal.srs' && fs.readfile(base+'/lists/itdoginfo/signal.srs')==srs);
assert(d.lists.user_youtube_local.domains_file[0]=='lists/user/user_youtube_local.lst' &&
    fs.readfile(base+'/lists/user/user_youtube_local.lst')=='music.youtube.com\n' && scan().undo==r.backup);
const saved=fs.readfile(spec); save(spec,saved+'\n'); assert(undo(r.backup).code=='undo_conflict'); save(spec,saved);
f(z,'lists/youtube.base.dom','changed.example\n'); assert(undo(r.backup).code=='undo_conflict'); f(z,'lists/youtube.base.dom',base_dom);
// Catalog refresh follows the derived path even though spec.yaml doesn't
// reference the raw SRS. It updates that path without touching local extras.
const downloaded={version:'2',base_url:'https://lists.invalid',
    domain_lists:[{id:'itdoginfo:youtube',file:'itdoginfo/domains/youtube.srs.lst',format:'srs',url:youtube_url}],categories:[]};
const old_domains=fs.readfile(base+'/'+yt_domains), download=p.download, reader=p.command;
p.download=(url,dst)=>fs.writefile(dst,url===youtube_url ? yt_srs : sprintf('%J',downloaded));
p.command=(argv,...args)=>argv[0]===p.cli && argv[1]==='srs-read' ? {code:1,text:''} : reader(argv,...args);
let update=m.fetch_lists();
assert(update.ok && update.updated==0 && update.failed[0]=='itdoginfo:youtube' && fs.readfile(base+'/'+yt_domains)==old_domains,update);
p.command=(argv,...args)=>argv[0]===p.cli && argv[1]==='srs-read' ? {code:0,text:y+'new.example\n192.0.2.0/24\n'} : reader(argv,...args);
update=m.fetch_lists();
assert(update.ok && update.updated==1 && !length(update.failed) && fs.readfile(base+'/'+yt_domains)==y+'new.example\n',update);
assert(fs.readfile(base+'/lists/user/user_youtube_local.lst')=='music.youtube.com\n' && undo(r.backup).code=='undo_conflict');
p.download=download; p.command=reader;
f(base,yt_domains,old_domains); assert(fs.unlink(base+'/lists/lists.json'));
assert(undo(r.backup).ok && !fs.lstat(spec) && fs.readfile(jsonpath)==warp && fs.readfile(base+'/'+yt_rel)==yt_srs && !scan().undo);
assert(!fs.lstat(base+'/lists/user/user_youtube_local.lst') && !fs.lstat(base+'/'+yt_domains) && !fs.lstat(base+'/lists/itdoginfo/signal.srs'));

const multi=src('multi');
f(z,'exit','iface\n'); f(z,'sec/s2/kind','vpn\n'); f(z,'sec/s2/services','custom\nt_messengers\n'); f(z,'sec/s2/devices','all aa:bb:cc:dd:ee:ff\n'); f(z,'sec/s3/kind','vpn\n');
f(z,'sec/s2/sub.url',url+'\n'); f(z,'sec/s2/sub.txt',nodes); f(z,'sec/s3/sub.txt',split(nodes,'\n')[0]+'\n');
f(z,'user/exclude.lst','exclude.example\n'); f(z,'user/exclude.pfx','192.0.2.0/28\n'); f(z,'lists/t_skip.pfx','198.51.100.0/24\n');
f(z,'sec/s2/custom.lst','custom.example\n'); f(z,'sec/s2/custom.pfx','203.0.113.0/24\n'); f(z,'lists/t_messengers.srs',srs);
const store=base+'/ui-subs.json', oldmeta='{"sub/old":{"url":"https://old.invalid/secret","at":0,"every":0,"ok":true,"code":"updated","nodes":null}}\n';
assert(fs.open(store,'we',384).close()); save(store,oldmeta);
r=scan(); assert(r.rules.total==7 && r.rules.scoped==4 && r.rules.all==2 && r.rules.direct==3 && r.lists.custom==1 && length(keys(r.lists))==3 && r.sections[1].effective_rules==3 && r.policies.dns_rules==2,r);
const tmp=z+'/sec/s2/custom.lst'; fs.unlink(tmp); r=preview(); assert(r.check=='blocked' && filter(r.items,i=>i.code=='missing_list')[0],r);
f(z,'sec/s2/custom.lst','custom.example\n');
// A previously stopped/disabled installation is started for apply, but its
// boot setting is untouched; undo restores the stopped service.
p.engine('stop'); p.engine('disable');
r=preview(); assert(r.check=='passed' && item(r,'list','YouTube','catalog') && length(filter(r.items,i=>i.code=='list_not_migrated'))==2 && filter(r.items,i=>i.code=='subscription_cache')[0] && filter(r.items,i=>i.code=='manual_nodes')[0],r);
r=apply(r.plan); assert(r.ok,r); d=json(fs.readfile(spec));
assert(d.outputs.vpn_2.members[0]=='vpn_2_vless' && d.outputs.vpn_2_vless.over=='wg0' && d.outputs.vpn_2_vless.nodes[0]==0);
assert(d.outputs.vpn_2_vless.subscription=='sub/vpn_2' && d.outputs.vpn_2_trojan.subscription=='sub/vpn_2' && fs.readfile(base+'/sub/vpn_2')==nodes);
assert(d.outputs.vpn_3_vless.subscription=='sub/vpn_3_vless' && index(fs.readfile(base+'/sub/vpn_3_vless'),uuid)>=0);
assert(d.dns.upstreams.zm_tun2_cf.out=='vpn_2' && d.dns.upstreams.zm_tunf1_cf.out=='reserve' && d.rules[0].out=='direct' && d.rules[2].scope=='device');
// Список внешнего каталога ZM (t_messengers) не переносится, и правило без списков — тоже.
assert(d.rules[2].for[0]=='device_1' && length(d.rules)==6 && !length(filter(keys(d.lists),k=>index(k,'messengers')>=0)),d.rules);
const db=json(fs.readfile(store)); assert(db['sub/vpn_2'].url==url && db['sub/vpn_2'].every==0 && !db['sub/vpn_3_vless'] && db['sub/old']);
assert(fs.stat(base+'/sub/vpn_2').mode==384 && fs.stat(store).mode==384 && p.engine('enabled')==1);
f(base,'sub/vpn_2',nodes+'changed'); assert(undo(r.backup).code=='undo_conflict'); f(base,'sub/vpn_2',nodes);
p.engine=action=>action=='stop' && fs.lstat(jsonpath) ? 1 : engine(action);
assert(undo(r.backup).code=='apply' && fs.lstat(spec) && !fs.lstat(jsonpath) && !fs.lstat(marker));
p.engine=engine;
assert(undo(r.backup).ok && p.engine('running')==1 && p.engine('enabled')==1 && fs.readfile(jsonpath)==multi && fs.readfile(store)==oldmeta && !fs.lstat(spec));
// Спек генератора ZM 5.160: url у группы WARP, MASQUE без подписки, fm_off, cache_ttl, torrent и quic в правилах.
p.engine('start'); src('current');
f(z,'user/custom.lst','custom.example\n'); f(z,'lists/discord.dom','discord.com\n');
const mq=json(fs.readfile(jsonpath)).outputs.zm_masque;
const no_keys=r=>{ assert(index(sprintf('%J',r),mq.private_key)<0,'masque key leaked'); return r; };
// Путь подписки в проверочной копии подменяется только там, где подписка есть: лишний ключ ядро отклоняет.
const staged=p.checkOffline; let checked;
p.checkOffline=path=>{ checked=json(fs.readfile(path)); return staged(path); };
no_keys(scan()); r=no_keys(preview()); p.checkOffline=staged;
assert(checked.outputs.masque && !('subscription' in checked.outputs.masque));
assert(r.check=='passed' && item(r,'output','masque','masque_keys'),r);
r=no_keys(apply(r.plan)); assert(r.ok,r); d=json(fs.readfile(spec));
assert(d.outputs.warp.url=='https://www.gstatic.com/generate_204' && d.outputs.warp.tolerance==200 && d.outputs.warp.interval==600,d.outputs.warp);
assert(d.outputs.masque.device=='zm_masque' && d.outputs.masque.private_key==mq.private_key && d.outputs.masque.sni=='google.com' && !d.outputs.masque.subscription);
assert(d.outputs.vpn_2_vless.fm_off[0]=='private-node-label' && d.dns.cache_ttl.min==300 && d.rules[4].out=='masque',d.rules);
assert(undo(r.backup).ok);
// Незнакомый простой ключ переносится как есть, путь или ссылка на другой выход останавливает перенос.
const tweak=(k,v)=>{ src('current'); const c=json(fs.readfile(jsonpath)); c.outputs.zm_vpn2[k]=v; save(jsonpath,sprintf('%J',c)); return preview(); };
assert(tweak('future_key',5).check=='passed');
for (let v in ['/etc/zm-steer/x','zm_warp',['zm_warp'],{a:1}]) assert(tweak('future_key',v).check=='blocked',v);
// WARP: туннели ZapretManager забирает SteerUI, точку и параметры подбирает потом задание tune.
src('current');
const tunnels=base+'/warp-worker', calls=()=>fs.readfile(tunnels+'.log') ?? '', oldWorker=p.warpZmWorker;
function worker(adopt) {
    save(tunnels,'#!/bin/sh\necho "$*" >> "$0.log"\ncase "$1" in adopt_check) echo \'{"ok":true,"devices":["zmwarp","zmwarp2","zmwarp3"]}\' ;; adopt) '+adopt+' ;; *) echo \'{"ok":true}\' ;; esac\n');
    fs.chmod(tunnels,448); fs.unlink(tunnels+'.log');
}
p.warpZmWorker=tunnels;
worker('echo \'{"ok":true,"count":2}\''); p.engine('start');
r=preview(); assert(r.check=='passed' && item(r,'output','suwarp1','warp_adopted') && item(r,'output','suwarp2','warp_adopted'),r);
r=apply(r.plan); assert(r.ok && r.warp==2,r); d=json(fs.readfile(spec));
assert(d.outputs.suwarp1.device=='suwarp1' && d.outputs.suwarp2.device=='suwarp2' && d.outputs.WARP.members[1]=='suwarp2' && d.rules[3].out=='WARP',d.outputs);
assert(index(calls(),'adopt zmwarp zmwarp2\n')>=0 && index(calls(),'release')<0,calls());
assert(undo(r.backup).ok && index(calls(),'release')>=0 && !fs.lstat(spec));
worker('echo \'{"ok":false,"code":"io"}\'; exit 1');
r=preview(); const before=fs.readfile(jsonpath);
assert(apply(r.plan).code=='warp' && index(calls(),'release')>=0 && !fs.lstat(spec) && !fs.lstat(marker) && fs.readfile(jsonpath)==before);
p.warpZmWorker=oldWorker;
src('multi');
// A failed rollback is not reported as success. The private journal blocks
// every later writer until the root operator reconciles files and daemon.
p.engine=engine;
p.engine('start');
r=preview(); assert(r.check=='passed',r);
p.engine=action=>action=='restart' ? 1 : engine(action);
assert(apply(r.plan).code=='unknown' && fs.lstat(marker)?.mode===384 && !fs.lstat(spec) && fs.readfile(jsonpath)==multi);
assert(m.state().mode=='readonly_unverified' && preview().code=='readonly');
print('ZM migration: scan, preview, offline check, conflicts, private backup, rollback and undo: OK\n');
