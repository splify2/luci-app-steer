'use strict';
import * as fs from 'fs';
import {locked,error} from 'steer_ui.apply';
import {put,transaction} from 'steer_ui.files';
import {coexist} from 'steer_ui.read';
import {sub_store,record,stage_store} from 'steer_ui.subs';
import {decode,fail,MiB,safe_rel} from 'steer_ui.platform';
import {zm_source,zm_paths,zm_file,zm_busy,below} from 'steer_ui.zm_source';
import {inventory,plan} from 'steer_ui.zm_plan';

const previewFile='steer-ui-zm-preview.json', pending='.steer-ui-pending';
const warnings=['no_zm_actions','restart','local_lists_snapshot','zm_tasks_unchanged','undo_guard'];
const failures={no_zm:'Нет подходящего spec.json ZapretManager.',engine:'Не подтверждён источник или состояние службы Steer.',
    stale_preview:'Предпросмотр устарел. Повторите проверку.',blocked:'Конфигурацию нельзя перенести без потерь. Смотрите предпросмотр.',
    warp_back:'Конфигурация возвращена, но туннели WARP ZapretManager не поднялись. Поднимите их в ZapretManager.',
    zm_busy:'В ZapretManager выполняется операция Steer. Дождитесь окончания.',limit:'Исходные файлы превышают лимиты переноса.',
    no_backup:'Нет завершённого переноса для отката.',undo_conflict:'После переноса конфигурация изменилась. Автоматический откат не выполнен.',
    warp:'Не удалось перенести туннели WARP. Восстановлено прежнее состояние.',
    check:'Ядро не подтвердило автономную проверку. Конфигурация не изменена.',
    apply:'Служба не подтвердила новый источник. Восстановлено прежнее состояние.'};
function failure(code) { return code in failures ? fail(code,failures[code]) : error(code); }
function bad() { return fail('invalid_args','Нужно явно подтвердить операцию и передать идентификатор предпросмотра или бэкапа.'); }
function caught(e) { return failure(e.message in failures || index(['conflict','io','unknown','file'],e.message)>=0 ? e.message : 'io'); }
function read_state(p,path) {
    const running=p.engine('running'), enabled=p.engine('enabled');
    if (index([0,1],running)<0 || index([0,1],enabled)<0) return null;
    if (running===1) return p.offline() ? {running:false,enabled:enabled===0} : null;
    const v=p.ctl('version');
    return v?.code===0 && !v.error && v.spec_path===path ? {running:true,enabled:enabled===0} : null;
}
function common(p) {
    if (!p.trustedBase() || fs.lstat(p.base+'/'+pending) || !fs.access(p.cli,'x')) return 'readonly';
    if (coexist(p)) return 'readonly';
    if (zm_busy(p)) return 'zm_busy';
}
function source_gate(p,s) {
    const c=common(p); if (c) return c;
    if (s.source!='zm') return 'no_zm';
}
// Туннели WARP меняет только steer-ui-warp-zm: adopt забирает их у ZapretManager, release возвращает.
function warp_worker(p,args) { return decode(p.command([p.warpZmWorker,...args],25)?.text)?.ok===true; }
function sha_row(p,path) { const hash=p.sha(path); if (!hash) die('io'); return hash; }
function write(path,body) { if (!put(path,body)) die('io'); }
function body(data) { return sprintf('%J\n',data); }
function check_matches(p,paths) {
    for (let path in keys(paths)) if (zm_file(p,path,16*MiB)!==paths[path]) return false;
    return true;
}
function fresh(p,s,c) {
    return zm_source(p).raw===s.raw && check_matches(p,c.inputs);
}
// Hash private bytes for equality at apply. The digest never crosses RPC; the
// returned nonce is independently random. Frame each fragment to avoid ambiguity.
function fingerprint(p,tx,s,c,state,db) {
    const file=tx.scratch('/tmp'), fp=fs.open(file,'we',384);
    if (!fp) die('io');
    function part(v) {
        return fp.write(length(v)+':')>0 && fp.write(v)===length(v);
    }
    let ok=part(s.raw) && part(body(c.data)) && part(body(state)) && part(body(db)) && part(body(c.items));
    // Include the generated files too: catalog deltas depend on the offline
    // SRS reader as well as on the captured input bytes.
    for (let k in sort(keys(c.inputs)))
        if (ok) ok=part(k) && part(c.inputs[k]===null ? '0' : '1'+c.inputs[k]);
    if (ok) ok=part('staged');
    for (let k in sort(keys(c.files)))
        if (ok) ok=part(k) && part(c.files[k]);
    if (!fp.close() || !ok) die('io');
    return sha_row(p,file);
}
function random_id() {
    const bytes=fs.readfile('/dev/urandom',16);
    if (length(bytes)!==16) die('io');
    let id=''; for (let i=0;i<16;i++) id+=sprintf('%02x',ord(bytes,i));
    return id;
}
function token_ok(id) { return type(id)=='string' && length(id)===32 && !match(id,/[^0-9a-f]/); }
function backup_ok(id) { return type(id)=='string' && !!match(id,/^zm-[0-9]{10,12}-[0-9a-f]{12}$/); }
function preview_reply(c,state,check,id) { return {ok:true,check,plan:id ?? null,running_before:state.running,items:c.items,warnings}; }
function stage(p,tx,c,apply,db) {
    const refs={}, rows=[];
    for (let rel in keys(c.files)) {
        const row=apply ? tx.stage(rel,true) : {tmp:tx.scratch('/tmp')};
        write(row.tmp,c.files[rel]); refs[rel]=row.tmp;
        if (apply) push(rows,row);
    }
    let meta=null, yaml=null;
    if (apply) {
        const updated={...db};
        for (let rel in keys(c.urls)) {
            if (rel in db) die('conflict');
            record(updated,rel,c.urls[rel],null);
            // No cron mutation as part of the cutover. Use sub_set to opt in.
            updated[rel].every=0;
        }
        if (length(keys(c.urls))) meta=stage_store(tx,updated);
        yaml=tx.stage('spec.yaml',true); write(yaml.tmp,body(c.data));
    }
    const check=tx.scratch('/tmp');
    const tree=decode(body(c.data));
    for (let l in values(tree.lists ?? {})) for (let f in ['srs','domains_file','prefixes_file'])
        if (type(l[f])=='array') l[f]=map(l[f],v=>refs[v] ?? (p.base+'/'+v));
    for (let o in values(tree.outputs ?? {}))
        if (o.kind=='tunnel' && o.subscription!=null) o.subscription=refs[o.subscription] ?? (p.base+'/'+o.subscription);
    write(check,body(tree));
    return {check,rows,meta,yaml};
}
function preflight(p,s) {
    const state=read_state(p,s.path);
    if (!state) die('engine');
    const c=plan(p,s);
    return {state,c};
}
function latest(p) {
    if (!p.trustedBase() || fs.realpath(p.base+'/backup')!==p.base+'/backup') return null;
    for (let id in sort(filter(fs.lsdir(p.base+'/backup') ?? [],backup_ok),(a,b)=>a>b ? -1 : a<b ? 1 : 0)) {
        const rel='backup/'+id+'/', file=p.target(rel+'manifest.json');
        if (!file || !fs.lstat(file)) continue;
        const m=decode(zm_file(p,file));
        if (!m || m.id!==id || fs.lstat(p.base+'/'+rel+'undone.json')) return null;
        return {id,m,dir:fs.dirname(file)};
    }
    return null;
}
export function zm_scan(p) {
    try {
        const s=zm_source(p);
        return {ok:true,...inventory(p,s),blocked:s.source=='zm' ? source_gate(p,s) ?? null : 'no_zm',undo:latest(p)?.id ?? null};
    } catch (e) { return caught(e); }
};
export function zm_preview(p) {
    return locked(p,()=>{
        const s=zm_source(p), denied=source_gate(p,s); if (denied) return failure(denied);
        const tx=transaction(p); let r;
        try {
            const pre=preflight(p,s), state=pre.state, c=pre.c;
            if (c.blocked) r=preview_reply(c,state,'blocked');
            else {
                const db=sub_store(p), st=stage(p,tx,c,false,db);
                if (p.checkOffline(st.check).code!==0) r=preview_reply(c,state,'failed');
                else if (!fresh(p,s,c) || zm_busy(p)) r=failure('stale_preview');
                else {
                    const dst=p.target(previewFile), journal=tx.scratch(p.base), id=random_id();
                    const hash=fingerprint(p,tx,s,c,state,db);
                    write(journal,body({id,hash,expires:time()+600}));
                    if (!dst || !fs.rename(journal,dst)) die('io');
                    r=preview_reply(c,state,'passed',id);
                }
            }
        } catch (e) { r=caught(e); }
        tx.clean(); return r;
    });
};
function make_backup(p,id) {
    const root=p.base+'/backup';
    if (!fs.lstat(root) && !fs.mkdir(root,448)) die('io');
    const dest=p.target('backup/'+id+'/manifest.json',[]);
    if (!dest) die('io');
    return fs.dirname(dest);
}
function snapshot(p,backup) {
    const z=zm_paths(p);
    let total=0, entries=0;
    function copy(from,to,depth) {
        const st=fs.lstat(from);
        if (!st || depth>12 || ++entries>8192 || st.uid!==p.owner || (st.mode & 18) || fs.realpath(from)!==from) die('io');
        if (st.type=='directory') {
            if (!fs.mkdir(to,448)) die('io');
            const children=fs.lsdir(from); if (!children) die('io');
            for (let name in children) copy(from+'/'+name,to+'/'+name,depth+1);
        } else {
            if (st.type!='file') die('io');
            if (st.size>32*MiB || (total+=st.size)>96*MiB) die('limit');
            const data=zm_file(p,from,32*MiB); if (data===null) die('io');
            write(to,data);
        }
    }
    if (fs.lstat(z.state)) copy(z.state,backup+'/zm-steer',0);
    if (fs.lstat(z.autoOff)) copy(z.autoOff,backup+'/st.subauto.off',0);
    if (z.warpOwn && fs.lstat(z.warpOwn)) copy(z.warpOwn,backup+'/zm-warp-own.conf',0);
}
function discard(path) {
    if (fs.lstat(path)?.type!='directory') return fs.unlink(path);
    for (let name in fs.lsdir(path) ?? []) discard(path+'/'+name);
    return fs.rmdir(path);
}
function mark(p,tx,backup,op) {
    const file=tx.scratch(p.base);
    write(file,body({operation:op,backup,rows:tx.rows}));
    if (!p.createLink(file,p.base+'/'+pending)) die('io');
}
function retire(p) { return p.sync() && fs.unlink(p.base+'/'+pending); }
function same_state(a,b) { return a && b && a.running===b.running && a.enabled===b.enabled; }
function activate(p,path,running,enabled) {
    // Use init restart (preserves nft/DNS on current core); no ctl apply with
    // a temporary file, since ctl apply saves to the daemon's current source.
    const status=p.engine('running');
    if (index([0,1],status)<0) return false;
    if (!running) return (status===1 || p.engine('stop')===0) && same_state(read_state(p,path),{running,enabled});
    if (p.engine(status===0 ? 'restart' : 'start')!==0) return false;
    const until=time()+9;
    while (time()<until) {
        const v=p.ctl('version',[],null,1);
        if (v?.code===0 && !v.error && v.spec_path===path) {
            const r=p.ctl('reload');
            return r?.code===0 && !r.error && r.enabled!==false && same_state(read_state(p,path),{running,enabled});
        }
        sleep(200);
    }
    return false;
}
function install_new(p,row) {
    if (p.target(row.rel)!==row.dst || !p.createLink(row.tmp,row.dst)) die(fs.lstat(row.dst) ? 'conflict' : 'io');
    row.installed=true;
}
function installed_match(p,rows,hashes) {
    for (let row in rows) if (row?.installed && (p.target(row.rel)!==row.dst || p.sha(row.dst)!==hashes[row.rel])) return false;
    return true;
}
function ready_db(p,db,hadDb) { return !!fs.lstat(p.base+'/ui-subs.json')===hadDb && body(sub_store(p))===body(db); }
export function zm_apply(p,a) {
    if (a?.confirm!==true || !token_ok(a.plan)) return bad();
    return locked(p,()=>{
        const s=zm_source(p), denied=source_gate(p,s); if (denied) return failure(denied);
        const tx=transaction(p); let id,dir,m,st,state,c,r,marked=false,moved=false,activated=false,committed=false,adopted=false,writing=[];
        try {
            const receipt=p.target(previewFile), expected=receipt ? decode(zm_file(p,receipt)) : null;
            if (expected?.id!==a.plan || !(expected.expires>=time())) die('stale_preview');
            const pre=preflight(p,s); state=pre.state; c=pre.c;
            if (c.blocked) die('blocked');
            const db=sub_store(p), hadDb=!!fs.lstat(p.base+'/ui-subs.json');
            if (fingerprint(p,tx,s,c,state,db)!==expected.hash || !fresh(p,s,c)) die('stale_preview');
            st=stage(p,tx,c,true,db);
            if (p.checkOffline(st.check).code!==0) die('check');
            const old_mode=fs.lstat(s.path).mode & 511;
            id='zm-'+time()+'-'+substr(random_id(),0,12); dir=make_backup(p,id);
            snapshot(p,dir);
            let oldDbSha=null;
            if (st.meta?.old) {
                const old=zm_file(p,st.meta.old,8*MiB); if (old===null) die('io');
                write(dir+'/ui-subs.json',old);
                oldDbSha=sha_row(p,dir+'/ui-subs.json');
            }
            const original=sha_row(p,s.path), deps={}, hashes={};
            for (let path in keys(c.inputs)) if (c.inputs[path]!==null && (below(zm_paths(p).state,path) || below(zm_paths(p).share,path) || below(zm_paths(p).lists,path)))
                deps[path]=sha_row(p,path);
            writing=[...st.rows, ...(st.meta ? [st.meta] : []),st.yaml];
            for (let row in writing) hashes[row.rel]=sha_row(p,row.tmp);
            for (let rel in keys(c.checks)) hashes[rel]=sha_row(p,p.base+'/'+rel);
            m={id,state,old_mode,original,deps,hashes,created:map(st.rows,row=>row.rel),metadata:!!st.meta,hadDb,oldDbSha,warp:length(c.warp)};
            write(dir+'/prepare.json',body(m));
            // Revalidate after the slow steps, then again after the journal fsync.
            const still=()=>fresh(p,s,c) && ready_db(p,db,hadDb) && same_state(read_state(p,s.path),state) && !zm_busy(p);
            if (!still()) die('stale_preview');
            mark(p,tx,id,'zm_apply'); marked=true;
            if (!p.sync()) die('unknown');
            if (!still()) die('stale_preview');
            for (let row in st.rows) install_new(p,row);
            if (st.meta) tx.install(st.meta);
            // Publish the foreign-owner guard before removing JSON. Neither
            // init nor reload is called while both names exist.
            install_new(p,st.yaml);
            if (zm_busy(p) || zm_file(p,s.path)!==s.raw) die('stale_preview');
            if (!fs.rename(s.path,dir+'/spec.json')) die('io');
            moved=true;
            if (!fs.chmod(dir+'/spec.json',384) || !p.sync()) die('io');
            if (length(c.warp)) { adopted=true; if (!warp_worker(p,['adopt',...c.warp])) die('warp'); }
            activated=true;
            if (!activate(p,st.yaml.dst,true,state.enabled)) die('apply');
            if (!installed_match(p,writing,hashes) || fs.lstat(s.path) || zm_busy(p)) die('unknown');
            if (!fs.rename(dir+'/prepare.json',dir+'/manifest.json')) die('io');
            committed=true;
            if (!retire(p)) die('unknown');
            fs.unlink(receipt);
            if (adopted) p.firewall?.();
            r={ok:true,backup:id,rev:hashes['spec.yaml'],running:true,warp:length(c.warp)};
        } catch (e) {
            r=caught(e);
            if (committed) return failure('unknown');
            if (adopted && !warp_worker(p,['release'])) return failure('unknown');
            if (marked) {
                if (!installed_match(p,writing,m.hashes) || (moved && (fs.lstat(s.path) || p.sha(dir+'/spec.json')!==m.original))) return failure('unknown');
                if (moved && (!fs.chmod(dir+'/spec.json',m.old_mode) || !fs.rename(dir+'/spec.json',s.path))) return failure('unknown');
                if (!tx.undo() || (activated && !activate(p,s.path,state.running,state.enabled)) || !retire(p)) return failure('unknown');
                if (r.code=='unknown') r=failure('io');
            }
            if (dir) discard(dir);
        }
        tx.clean(); return r;
    });
};
function matches_hashes(p,dir,hashes) {
    for (let k in keys(hashes)) {
        const path=dir+k;
        if ((dir && p.target(k)!==path) || fs.realpath(path)!==path || p.sha(path)!==hashes[k]) return false;
    }
    return true;
}
export function zm_undo(p,a) {
    if (a?.confirm!==true || !backup_ok(a.backup)) return bad();
    return locked(p,()=>{
        const c=common(p); if (c) return failure(c);
        const b=latest(p); if (!b) return failure('no_backup');
        if (b.id!==a.backup) return failure('undo_conflict');
        const m=b.m, dir=b.dir, yaml=p.base+'/spec.yaml', json=p.base+'/spec.json', old=dir+'/spec.json';
        const clean=()=>!fs.lstat(json) && fs.realpath(old)===old && p.sha(old)===m.original && matches_hashes(p,p.base+'/',m.hashes) && matches_hashes(p,'',m.deps) && !zm_busy(p);
        if (!clean()) return failure('undo_conflict');
        const current=read_state(p,yaml);
        // No other panel start/stop or enable/disable is implicitly undone.
        if (!same_state(current,{running:true,enabled:m.state.enabled})) return failure('undo_conflict');
        const tx=transaction(p); let r,restore,marked=false,activated=false,undone=false;
        try {
            restore=tx.stage('spec.json',true);
            const raw=zm_file(p,old); if (!raw) die('io');
            write(restore.tmp,raw);
            if (p.checkOffline(restore.tmp).code!==0) die('check');
            if (!fs.chmod(restore.tmp,m.old_mode)) die('io');
            const rows=map(['spec.yaml',...m.created,...(m.metadata ? ['ui-subs.json'] : [])],rel=>{
                if (!safe_rel(rel) || !(rel in m.hashes)) die('io');
                const row=tx.stage(rel);
                if (!row.old) die('undo_conflict');
                return row;
            });
            const metadata=m.metadata && m.hadDb ? rows[-1] : null;
            if (metadata) {
                const db=zm_file(p,dir+'/ui-subs.json',8*MiB);
                if (!db || p.sha(dir+'/ui-subs.json')!==m.oldDbSha) die('undo_conflict');
                write(metadata.tmp,db);
            }
            mark(p,tx,b.id,'zm_undo'); marked=true;
            if (!p.sync()) die('io');
            if (!clean() || !same_state(read_state(p,yaml),current)) die('undo_conflict');
            install_new(p,restore);
            // Remove YAML first; leave its files until after the daemon has
            // switched, so the active snapshot can still use them until then.
            function remove(row) {
                if (p.target(row.rel)!==row.dst || p.sha(row.dst)!==m.hashes[row.rel] || !fs.unlink(row.dst)) die('undo_conflict');
                row.installed=true;
            }
            remove(rows[0]);
            if (!p.sync()) die('io');
            activated=true;
            if (!activate(p,json,m.state.running,m.state.enabled)) die('apply');
            for (let row in slice(rows,1)) {
                if (row===metadata) {
                    if (p.sha(row.dst)!==m.hashes[row.rel]) die('undo_conflict');
                    tx.install(row);
                } else remove(row);
            }
            if (!fs.rename(dir+'/manifest.json',dir+'/undone.json')) die('io');
            undone=true;
            if (!retire(p)) die('unknown');
            r=m.warp && !warp_worker(p,['release']) ? failure('warp_back') : {ok:true,backup:b.id,running:m.state.running};
        } catch (e) {
            r=caught(e);
            if (undone) return failure('unknown');
            if (marked) {
                if (restore.installed && p.sha(json)!==m.original) return failure('unknown');
                for (let row in tx.rows) if (row.installed && row.old && fs.lstat(row.dst) &&
                    !(row.rel=='ui-subs.json' && m.hadDb && p.sha(row.dst)===m.oldDbSha)) return failure('unknown');
                if (!tx.undo() || (activated && !activate(p,yaml,true,current.enabled)) || !retire(p)) return failure('unknown');
            }
        }
        tx.clean(); return r;
    });
};
