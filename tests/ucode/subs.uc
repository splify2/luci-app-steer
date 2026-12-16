'use strict';
import * as fs from 'fs';
import {scheduled} from 'steer_ui.api';
import {p,methods as m,base,spec,save} from './fixture.uc';
p.firewall=()=>({code:0});
const db=base+'/ui-subs.json', one='sub/one', two='sub/two', old='sub/old', url="https://panel.example.net:443/a'b?key=NEVER_SHOW";
const files=[{path:one,url},{path:two,url:url+'2'}];
const output=path=>({kind:'tunnel',subscription:path});
save(spec,sprintf('%J',{outputs:{c:output(one),a:output(one),b:output(two),d:output(old)}}));
function apply(files,patch) { return m.apply({files,patch:patch ?? [],rev:p.rev()}); }
function clean(reply) { const text=sprintf('%J',reply); assert(index(text,'NEVER_SHOW')<0 && index(text,'https://')<0,text); return reply; }
function item(path) { return filter(clean(m.subs()).items,x=>x.path===path)[0]; }
function content(f) { return fs.readfile(base+'/'+f); }
function hits(f) { return length(match(content(f) ?? '',/\n/g) ?? []); }
function due() { const data=json(fs.readfile(db)); for (let path in keys(data)) data[path].at=time()-data[path].every; save(db,sprintf('%J',data)); }
assert(item(old).known===false && item(old).host=='');
save(base+'/has-sub-fetch','1'); save(base+'/body','first');
assert(clean(apply(files)).ok); const initial=fs.readfile(db);
assert(item(one).foreign===5 && item(one).skipped===2);
assert((fs.stat(db).mode & 511)==384 && json(initial)[one].url===url && index(fs.readfile(spec),'NEVER_SHOW')<0);
let i=item(one); assert(i.known && i.host=='panel.example.net:443/…' && i.every==86400 && i.ok && i.at>0 && i.nodes==3 && join(',',i.outputs)=='a,c',i);
save(base+'/reject-apply','1'); assert(!clean(apply([{path:one,url:url+'replacement'}])).ok && fs.readfile(db)===initial); fs.unlink(base+'/reject-apply');
const reads=hits('fetches'); let r=scheduled(p); assert(r.ok && !r.changed && hits('fetches')==reads);
for (let path in [null,'','../sub/one','sub/unused',123]) {
    assert(m.sub_refresh({path}).code=='invalid_args'); assert(m.sub_set({path,every:0}).code=='invalid_args');
}
assert(m.sub_refresh({}).code=='invalid_args'); assert(m.sub_refresh({path:old}).code=='no_url');
for (let every in [null,false,'21600',1,-1,172800]) assert(m.sub_set({path:one,every}).code=='invalid_args');
const lock=p.lock(); assert(scheduled(p).code=='busy' && m.sub_refresh({path:one}).code=='busy'); lock.close();
p.packages=()=>({installed:true}); assert(scheduled(p).code=='readonly' && m.sub_set({path:one,every:0}).code=='readonly' && m.sub_refresh({path:one}).code=='readonly'); p.packages=()=>({installed:false});
assert(m.sub_set({path:one,every:21600}).ok && m.sub_set({path:two,every:43200}).ok);
const tab=base+'/crontabs/root', line=fs.readfile(tab); assert(index(line,'*/30 * * * * /usr/libexec/steer-ui-sub-refresh # steer-ui')==0 && hits('cron-restarts')==1);
const other='# keep\n0 0 * * * /other # steer-ui\n'; save(tab,other+line+line);
assert(m.sub_set({path:one,every:21600}).ok && fs.readfile(tab)==other+line && hits('cron-restarts')==2);
save(base+'/body','second'); due(); r=scheduled(p); assert(r.ok && r.changed==2 && hits('reloads')==1 && content(one)=='second' && content(two)=='second',r);
due(); r=scheduled(p); assert(r.ok && !r.changed && hits('reloads')==1 && item(one).code=='unchanged');
assert(m.sub_set({path:one,every:0}).ok); due(); save(base+'/body','third'); r=scheduled(p);
assert(r.ok && r.changed==1 && hits('reloads')==2 && content(one)=='second');
r=clean(m.sub_refresh({path:one})); assert(r.changed==1 && hits('reloads')==3 && content(one)=='third');
save(base+'/bad-sub','1'); save(base+'/body','partial'); r=clean(m.sub_refresh({path:one}));
assert(r.code=='download' && content(one)=='third' && hits('reloads')==3 && item(one).ok===false && item(one).at>0 && item(one).nodes==3);
assert(length(filter(fs.lsdir(base+'/sub'),x=>index(x,'.steer-ui')==0))==0);
assert(!clean(apply(files)).ok && content(one)=='third'); fs.unlink(base+'/bad-sub');
save(base+'/rejected-nodes','1');
r=clean(m.sub_refresh({path:one})); assert(r.code=='download' && r.rejected===4 && r.reason=='Неизвестный flow',r);
assert(item(one).rejected===4 && item(one).reason=='Неизвестный flow' && item(one).skipped===2 && item(one).nodes===3);
assert(clean(apply(files)).rejected===4 && content(one)=='third'); fs.unlink(base+'/rejected-nodes');
save(base+'/reject-reload','1'); assert(m.sub_refresh({path:one}).code=='reload' && content(one)=='third' && item(one).code=='reload'); fs.unlink(base+'/reject-reload');
assert(m.sub_set({path:one,every:21600}).ok); due(); save(base+'/bad-second','1');
const reloads=hits('reloads'); r=clean(scheduled(p));
assert(!r.ok && item(one).ok && !item(two).ok && content(one)=='partial' && content(two)=='third' && hits('reloads')==reloads+1);
fs.unlink(base+'/bad-second'); assert(m.sub_set({path:one,every:0}).ok);
assert(apply([files[0]]).ok && item(one).every==0); assert(apply([{path:one,url:url+'new'}]).ok && item(one).every==86400);
// Old core: fallback has no usable count, still atomic and content-gated.
fs.unlink(base+'/has-sub-fetch'); assert(m.sub_refresh({path:one}).changed==1 && item(one).nodes===null && content(one)=='SRSfixture');
assert(m.sub_refresh({path:one}).changed===0);
assert(!('skipped' in item(one)) && !('foreign' in item(one)));
assert(apply([{path:one,text:'manual'}],[{op:'del',path:['outputs','b']}]).ok && !item(one).known && !item(two) && !length(keys(json(fs.readfile(db)))));
assert(!fs.popen(base+'/cron-helper remove','r').close() && fs.readfile(tab)==other && hits('cron-restarts')==3);
save(tab,'# no newline'); assert(!fs.popen(base+'/cron-helper remove','r').close() && fs.readfile(tab)=='# no newline' && hits('cron-restarts')==3);
// No-op apply prunes paths removed outside the panel without rewriting spec.yaml.
save(db,initial); const rev=p.rev(); assert(apply([]).ok && p.rev()==rev && !(two in json(fs.readfile(db))));
save(db,'corrupt'); assert(clean(m.subs()).code=='io' && !apply([]).ok && fs.readfile(db)=='corrupt');
save(db,initial); save(base+'/has-sub-fetch','1'); save(base+'/lost-reload','1');
assert(clean(m.sub_refresh({path:one})).code=='unknown' && item(one).ok===false);
assert(index(content('.steer-ui-pending'),'NEVER_SHOW')<0 && m.sub_set({path:one,every:0}).code=='readonly');
print('RPC subscriptions: secret store, apply/rollback/prune, capabilities, due, shared lock, one reload, cron install/remove: OK\n');
