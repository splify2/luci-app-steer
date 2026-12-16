'use strict';
import * as fs from 'fs';
import {decode,fail,https,local_text,MiB,safe_rel} from 'steer_ui.platform';
import {put,transaction} from 'steer_ui.files';
import {skip_reason} from 'steer_ui.read';

const file='ui-subs.json', intervals=[0,21600,43200,86400];
const messages={updated:'Подписка обновлена.', unchanged:'Файл не изменился.',
    download:'Не удалось скачать подписку.', io:'Не удалось сохранить подписку.',
    reload:'Ядро не подтвердило перечитку подписки.'};
function is_sub(path) { return safe_rel(path) && index(path,'sub/')===0; }
export function sub_refs(spec) {
    const refs={};
    for (let name in keys(spec.outputs ?? {})) {
        const path=spec.outputs[name]?.subscription;
        if (is_sub(path)) { refs[path] ??= []; push(refs[path],name); }
    }
    return refs;
};
// Fail closed: never turn an unreadable/corrupt secret file into an empty store.
export function sub_store(p) {
    const dst=p.target(file); if (!dst) die('io');
    const st=fs.lstat(dst); if (!st) return {};
    if ((st.mode & 511)!=384) die('io');
    const db=decode(local_text(dst,8*MiB)); if (type(db)!='object') die('io');
    for (let path in keys(db)) {
        const r=db[path];
        if (!is_sub(path) || !https(r?.url) || type(r.every)!='int' || index(intervals,r.every)<0 ||
            type(r.at)!='int' || type(r.ok)!='bool' || type(r.code)!='string' || !(r.code in messages) ||
            !(r.nodes===null || (type(r.nodes)=='int' && r.nodes>=0))) die('io');
    }
    return db;
};
export function stage_store(tx,db) {
    const row=tx.stage(file), text=sprintf('%J\n',db);
    if (length(text)>8*MiB || !put(row.tmp,text)) die('io');
    return row;
};
function save(p,db) {
    const tx=transaction(p); let ok=false;
    try { tx.install(stage_store(tx,db)); ok=true; } catch (_) {}
    tx.clean(); if (!ok) die('io');
}
function stamp(row,code) {
    row.at=time(); row.ok=code=='updated' || code=='unchanged'; row.code=code; row.message=messages[code];
    delete row.rejected; delete row.reason;
}
// sub-fetch may report only the first rejected node in prose, including its
// private name. Never persist or forward the original message or example.
export function rejection(r) {
    if (type(r?.rejected)!='int' || r.rejected<1) return null;
    const text=type(r.why)=='string' ? r.why : '';
    const reason=skip_reason(split(split(text,'оставлена. ')[-1],' — ')[-1]);
    return {...fail('download',sprintf('В подписке нет пригодных узлов. Пропущено %d. %s',r.rejected,reason)),
        rejected:r.rejected,reason};
};
function counts(r) {
    const data={nodes:r?.nodes ?? null};
    for (let k in ['skipped','foreign']) if (type(r?.[k])=='int' && r[k]>=0) data[k]=r[k];
    return data;
}
export function record(db,path,url,result) {
    const row={url,every:db[path]?.url===url ? db[path].every : 86400,...counts(result)};
    stamp(row,'updated'); db[path]=row;
};
export function subs(p,spec) {
    try {
        const db=sub_store(p), refs=sub_refs(spec), items=[];
        for (let path in sort(keys(refs))) {
            const r=db[path];
            const rejected=r?.code=='download' && type(r.rejected)=='int' && r.rejected>0 ?
                {rejected:r.rejected,reason:skip_reason(r.reason)} : {};
            push(items,{path,outputs:sort(refs[path]),known:!!r,host:r ? match(r.url,/^https:\/\/([^\/?#]+)/)[1]+'/…' : '',
                every:r?.every ?? 0,at:r?.at ?? 0,ok:r?.ok ?? null,code:r?.code ?? '',message:r ? messages[r.code] : '',...counts(r),...rejected});
        }
        return {ok:true,items};
    } catch (_) { return fail('io',messages.io); }
};
function bad() { return fail('invalid_args','Нужны путь подписки из спеки и допустимые параметры.'); }
function unknown() { return fail('no_url','Для этой подписки ещё не сохранена ссылка.'); }
export function sub_set(p,spec,a) {
    if (!is_sub(a.path) || !(a.path in sub_refs(spec)) || type(a.every)!='int' || index(intervals,a.every)<0) return bad();
    const db=sub_store(p), row=db[a.path]; if (!row) return unknown();
    if (!p.cron()) return fail('cron','Не удалось установить расписание cron.');
    if (row.every!==a.every) { row.every=a.every; save(p,db); }
    return {ok:true};
};
// Caller holds the same flock as apply. A null request (never an RPC path)
// selects due entries. Each transfer is independent; reload is shared by the batch.
export function refresh(p,spec,request,rev) {
    const refs=sub_refs(spec), db=sub_store(p);
    if (request!=null) {
        if (!is_sub(request.path) || !(request.path in refs)) return bad();
        if (!db[request.path]) return unknown();
    }
    const tx=transaction(p), changed=[], now=time(); let attempts=0, failure;
    for (let path in keys(refs)) {
        const r=db[path];
        if (!r || (request!=null ? path!==request.path : !r.every || now-r.at<r.every)) continue;
        attempts++; let f,rejected;
        try {
            f=tx.stage(path); const result=p.subDownload(r.url,f.tmp,40);
            rejected=rejection(result);
            if (!result || rejected) die('download');
            const before=f.old ? p.sha(f.old) : null, after=p.sha(f.tmp);
            if (!after || (f.old && !before)) die('io');
            if (before!==after) push(changed,{file:f,previous:{...r}});
            else fs.unlink(f.tmp); // Free flash before downloading the next subscription.
            delete r.skipped; delete r.foreign;
            db[path]={...r,...counts(result)}; stamp(db[path],before===after ? 'unchanged' : 'updated');
        } catch (e) {
            if (f) fs.unlink(f.tmp);
            const code=e.message=='download' ? 'download' : 'io'; stamp(r,code); failure=rejected ?? fail(code,messages[code]);
            if (rejected) { r.rejected=rejected.rejected; r.reason=rejected.reason; }
        }
    }
    if (!attempts) { tx.clean(); return {ok:true,changed:0}; }
    const marker=p.base+'/.steer-ui-pending'; let marked=false, awaiting=false;
    try {
        if (p.rev()!==rev) { tx.clean(); return fail('conflict','Спека изменилась во время загрузки.'); }
        const metadata=stage_store(tx,db);
        if (length(changed)) {
            // Same recovery protocol as apply: don't undo a reload whose ACK was lost.
            const journal=tx.scratch(p.base);
            if (!put(journal,sprintf('%J',[...map(changed,c=>c.file),metadata])) || !fs.rename(journal,marker)) die('io');
            marked=true;
            for (let c in changed) tx.install(c.file);
        }
        tx.install(metadata);
        if (marked) {
            awaiting=true;
            const v=p.ctl('reload');
            if (type(v?.code)!='int') die('unknown');
            awaiting=false;
            if (v.code!==0 || v.error) die('reload');
        }
    } catch (e) {
        if (awaiting || !tx.undo()) {
            for (let c in changed) stamp(db[c.file.rel],'reload');
            // Keep journal and backups even when a status write also fails.
            try { save(p,db); } catch (_) {}
            return fail('unknown','Исход обновления неизвестен. Проверьте журнал .steer-ui-pending.');
        }
        const code=e.message=='reload' ? 'reload' : 'io';
        for (let c in changed) { db[c.file.rel]=c.previous; stamp(c.previous,code); }
        failure=fail(code,messages[code]);
        try { save(p,db); } catch (_) { failure=fail('io',messages.io); }
    }
    if (marked && !fs.unlink(marker)) return fail('unknown','Не удалось закрыть журнал обновления.');
    tx.clean(); return failure ?? {ok:true,changed:length(changed)};
};
