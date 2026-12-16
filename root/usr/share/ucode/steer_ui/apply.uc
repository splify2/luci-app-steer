'use strict';
import * as fs from 'fs';
import {MiB,decode,fail,safe_rel,https} from 'steer_ui.platform';
import {transaction,put} from 'steer_ui.files';
import {patch_nodes} from 'steer_ui.node_settings';
import {sub_store,sub_refs,record,stage_store,rejection} from 'steer_ui.subs';
import {active_job} from 'steer_ui.plugin_jobs';
import {absent,emptySpec,bootstrap_mode,coexist,mode,source,untrusted} from 'steer_ui.read';

// Preserve original numeric tokens, including uint64/decimals outside VM precision.
const token = /"([^"\\]|\\.)*"|-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/g;
function source_tree(raw, ops) {
    const decoded = decode(raw);
    if (type(decoded)!='object') die('no_source');
    const existing = sprintf('%J', decoded) + sprintf('%J', ops);
    let tag = 'STEER_UI_NUM_';
    while (index(existing, tag) >= 0) tag += '_';
    const nums = [];
    const masked = replace(raw, token, value => {
        if (substr(value, 0, 1) == '"') return value;
        push(nums, value);
        return '"' + tag + (length(nums)-1) + '"';
    });
    return { data: decode(masked), encode: data => replace(sprintf('%J', data), token, value => {
        if (index(value, '"' + tag) !== 0) return value;
        return nums[int(substr(value, length(tag)+1, length(value)-length(tag)-2))];
    }) + '\n' };
};
function subscript(node,key,append) {
    if (type(node)=='object' && type(key)=='string') return;
    if (type(node)=='array' && type(key)=='int' && key>=0 && key<length(node)+(append ? 1 : 0)) return;
    die('patch');
};
export function patch_tree(raw,ops) {
    if (type(ops)!='array' || length(ops)>4096) die('patch');
    const tree=source_tree(raw,ops);
    for (let op in ops) {
        if (type(op)!='object' || type(op.path)!='array' || !length(op.path) || length(op.path)>64) die('patch');
        let parent=tree.data;
        for (let key in slice(op.path,0,-1)) { subscript(parent,key,false); parent=parent[key]; }
        const key=op.path[-1]; subscript(parent,key,op.op=='insert');
        switch (op.op) {
        case 'set': if (!('value' in op)) die('patch'); parent[key]=op.value; break;
        case 'del':
            if (type(parent)=='array') splice(parent,key,1);
            else { if (!(key in parent)) die('patch'); delete parent[key]; } break;
        case 'insert': if (type(parent)!='array' || !('value' in op)) die('patch'); splice(parent,key,0,op.value); break;
        case 'move': if (type(parent)!='array') die('patch'); subscript(parent,op.to,false);
            const item=parent[key]; splice(parent,key,1); splice(parent,op.to,0,item); break;
        default: die('patch');
        }
    }
    return tree;
};
const messages={busy:'Другая запись уже выполняется.',readonly:'Запись недоступна: проверьте режим панели и источник демона.',patch:'Неверная операция, путь или тип в патче.',file:'Недопустимый путь, размер или содержимое файла.',download:'Не удалось скачать файл по HTTPS в пределах лимита.',io:'Не удалось безопасно сохранить файлы.',check:'Ядро отклонило проверку. Файлы не изменены.',apply:'Ядро отказало в применении. Изменения файлов отменены.',unknown:'Исход записи неизвестен. Проверьте демон и журнал .steer-ui-pending перед следующей записью.',conflict:'Файл изменился. Обновите состояние.'};
export function error(code,detail) { return fail(code,messages[code] ?? messages.io,detail); };
export function locked(p,fn,pluginStart) {
    // A lock file we refuse to open is not "another write": say why instead of busy.
    if (p.trustedBase && !p.trustedBase()) return fail('readonly',untrusted);
    const lock=p.lock();
    if (!lock) return fail('busy','Запись держит другой процесс панели (файл /etc/steer/steer-ui.lock). Обычно это проверка подписок или фаервола — повторите через минуту.');
    let r; try {
        const active=pluginStart ? null : active_job(p);
        r=active ? (active.error ?? fail('busy',sprintf('Дождитесь окончания задания %s в /tmp/steer-ui-plugins.',substr(active.job ?? '',0,8)))) : fn();
    } catch(e) { r=error(e.message in messages ? e.message : 'io'); }
    lock.close(); return r;
};
export function permitted(p) {
    return fs.stat(p.cli)?.type=='file' && !coexist(p) && !fs.lstat(p.base+'/spec.json') && !fs.lstat(p.base+'/.steer-ui-pending') && p.rev()!=null;
};
function path_ok(rel) {
    return safe_rel(rel) && match(rel,/^(lists|awg|xsteer|sub)\//) && rel!='lists/lists.json';
};
function staged_refs(x,paths) {
    if (type(x)=='string') return paths[x] ?? x;
    if (type(x)=='array') return map(x,v=>staged_refs(v,paths));
    if (type(x)=='object') { const out={}; for (let k in keys(x)) out[k]=staged_refs(x[k],paths); return out; }
    return x;
};
function reason(v) { return v?.stderr || v?.message || (type(v?.error)=='string' ? v.error : null) || v?.stdout; }
function conflict(p) { return {...error('conflict'),rev:p.rev()}; }
function validate_repairs(before,after) {
    for (let name in keys(after.outputs ?? {})) {
        const out=after.outputs[name], r=out?.repair, prev=before.outputs?.[name];
        if (out?.kind!='warp' || !('repair' in out) ||
            (prev?.kind=='warp' && prev.transport===out.transport && sprintf('%J',prev.repair)===sprintf('%J',r))) continue;
        if (type(r)!='object' || index(['legacy','scheduled','off'],r.mode)<0) die('patch');
        const scheduled=r.mode=='scheduled', delay=scheduled || (r.mode=='legacy' && out.transport!='masque');
        if (scheduled && !('delay_s' in r)) die('patch');
        if ('delay_s' in r && (!delay || type(r.delay_s)!='int' || r.delay_s<1 || r.delay_s>10800)) die('patch');
        if ('max_attempts' in r && (!scheduled || type(r.max_attempts)!='int' || r.max_attempts<1 || r.max_attempts>4)) die('patch');
        if ('rotate_from' in r && (!scheduled || (r.rotate_from!==null && r.rotate_from!==3))) die('patch');
    }
}
function bootstrap_gate(p) {
    const m=bootstrap_mode(p);
    return m[0]=='write' ? null : m[0]=='conflict' ? conflict(p) : error('readonly',m[1]);
}
function start_bootstrap(p,dst) {
    for (let action in ['enable','start'])
        if (p.engine(action)!==0) return error('apply','Не выполнена команда службы steer '+action+'.');
    const until=time()+15;
    while (time()<until) {
        const v=p.ctl('version',[],null,1);
        if (v) return v.code===0 && !v.error && v.spec_path===dst ? null : error('apply','Демон не подтвердил путь '+dst+'.');
        sleep(250);
    }
    return error('apply','Сокет Steer не ответил за 15 секунд.');
}
// Caller holds the regular apply lock. Keep the staging hard link as evidence of
// ownership: a journal written before publication is NOT proof we created dst.
function bootstrap(p,tx,s,checkFile) {
    const check=p.checkOffline(checkFile), denied=bootstrap_gate(p);
    if (denied) return denied;
    let result=check.code===0 ? null : error('check',check.text || 'Не выполнена автономная проверка.');
    if (result && p.engine('enabled')===1) return result; // already stopped and disabled
    const rev=p.sha(s.tmp), marker=p.base+'/.steer-ui-pending', journal=tx.scratch(p.base);
    s.bootstrap=true;
    if (!rev || !put(journal,sprintf('%J',tx.rows)) || !p.createLink(journal,marker)) die('io');
    // Persist the marker, candidate and old inodes before any visible change.
    if (!p.sync()) return error('unknown');
    let starting=false;
    try {
        if (fs.lstat(s.dst)) result=conflict(p);
        else if (!result) {
            if (!p.createLink(s.tmp,s.dst)) {
                if (!fs.lstat(s.dst)) die('io');
                result=conflict(p);
            } else {
                s.installed=true;
                for (let row in tx.rows) if (row!==s) tx.install(row);
                starting=true;
                result=start_bootstrap(p,s.dst) ?? {ok:true,rev};
            }
        }
    } catch (e) { result=error('io'); }
    const ours=()=>fs.lstat(s.dst)?.inode===fs.lstat(s.tmp)?.inode && p.rev()===rev;
    if (s.installed && !ours()) return error('unknown');
    if (!result.ok) {
        // A conflict belongs to another writer: never stop/disable their service.
        if (starting || result.code=='check') {
            if (starting) p.engine('stop');
            p.engine('disable');
            if (p.engine('running')!==1 || p.engine('enabled')!==1) return error('unknown');
        }
        if ((s.installed && !ours()) || !tx.undo()) return error('unknown');
    }
    // Persist the terminal state (including rc.d links) before retiring the journal.
    return p.sync() && fs.unlink(marker) ? result : error('unknown');
}
export function apply(p,a) {
    // Mode takes precedence even if no base directory exists to lock.
    const boot=a.rev===absent;
    function gate() {
        if (boot) return bootstrap_gate(p);
        if (permitted(p)) return null;
        if (!fs.lstat(p.base+'/spec.yaml') && bootstrap_mode(p)[0]=='write') return {...error('conflict'),rev:absent};
        return error('readonly');
    }
    const denied=gate(); if (denied) return denied;
    return locked(p,()=>{
        const denied=gate(); if (denied) return denied;
        const rev=boot ? absent : p.rev();
        let raw=sprintf('%J',emptySpec);
        if (!boot) {
            if (rev!==a.rev) return mode(p,source(p))[0]=='write' ? conflict(p) : error('readonly');
            const src=p.source();
            if (src.code!==0 || type(decode(src.text))!='object' || mode(p,{spec:true})[0]!='write' || p.ctl('version')?.spec_path!=p.base+'/spec.yaml') return error('readonly');
            if (p.rev()!==rev) return conflict(p);
            raw=src.text;
        }
        const tree=patch_tree(raw,a.patch), body=tree.encode(tree.data), files=a.files ?? [];
        if (length(body)>MiB || type(files)!='array' || length(files)>32) return error('file');
        if (length(filter(a.patch,op=>op.path[0]=='outputs'))) validate_repairs(decode(raw),decode(body));
        const db=sub_store(p), refs=sub_refs(tree.data);
        let dirty=false;
        for (let path in keys(db)) if (!(path in refs)) { delete db[path]; dirty=true; }
        if (!boot && !length(a.patch) && !length(files) && !dirty) return {ok:true,rev};
        const tx=transaction(p), paths={}, seen={}, patched=[], deadline=time()+20, marker=p.base+'/.steer-ui-pending';
        let marked=false, uncertain=false, result,rejected;
        try {
            for (let f in files) {
                if (type(f)!='object' || !path_ok(f.path) || f.path in seen ||
                    length(filter(['text','url','patch'],k=>k in f))!=1) die('file');
                seen[f.path]=true;
                if ('url' in f && !https(f.url)) die('file');
                if ('text' in f && (type(f.text)!='string' || length(f.text)>MiB)) die('file');
                if ('url' in f && index(f.path,'lists/')===0 && fs.lstat(p.target(f.path) ?? '')?.type=='file') continue;
                const r=tx.stage(f.path);
                if ('patch' in f) {
                    if (boot || !r.old) die('file');
                    const text=patch_nodes(p,tree.data,refs,db,f,source_tree);
                    if (!put(r.tmp,text)) die('io');
                    push(patched,{dst:r.dst,rev:f.rev});
                } else if ('text' in f) {
                    if (!put(r.tmp,f.text)) die('io');
                    if (f.path in db) { delete db[f.path]; dirty=true; }
                } else if (index(f.path,'sub/')===0) {
                    const fetched=p.subDownload(f.url,r.tmp,deadline-time());
                    rejected=rejection(fetched);
                    if (!fetched || rejected) die('download');
                    if (f.path in refs) { record(db,f.path,f.url,fetched); dirty=true; }
                }
                else if (!p.download(f.url,r.tmp,deadline-time())) die('download');
                paths[f.path]=paths['./'+f.path]=paths[r.dst]=r.tmp;
            }
            if (dirty) {
                const metadata=stage_store(tx,db);
                if (!boot && !length(a.patch) && !length(files)) {
                    if (p.rev()!==rev) die('conflict');
                    tx.install(metadata); tx.clean(); return {ok:true,rev};
                }
            }
            const s=tx.stage('spec.yaml',boot); if ((!boot && !s.old) || !put(s.tmp,body)) die('io');
            let checkFile=s.tmp;
            if (length(keys(paths))) { checkFile=tx.scratch(p.base); if (!put(checkFile,tree.encode(staged_refs(tree.data,paths)))) die('io'); }
            const check=boot ? null : p.ctl('check',[],checkFile);
            if (boot) {
                result=bootstrap(p,tx,s,checkFile);
                uncertain=result.code=='unknown';
            } else if (check?.code!==0 || check.error) result=error('check',reason(check));
            else if (p.rev()!==rev || length(filter(patched,r=>p.sha(r.dst)!==r.rev))) result=conflict(p);
            else if (!permitted(p) || p.ctl('version')?.spec_path!=s.dst) result=error('readonly');
            else {
                const candidate=tx.scratch(p.base);
                if (!p.link(s.tmp,candidate)) die('io');
                const candidateRev=p.sha(candidate); if (!candidateRev) die('io');
                const prev=tx.stage('spec.yaml.prev'); if (!p.link(s.old,prev.tmp)) die('io');
                const journal=tx.scratch(p.base);
                if (!put(journal,sprintf('%J',tx.rows)) || !fs.rename(journal,marker)) die('io');
                marked=true;
                tx.install(prev);
                for (let row in tx.rows) if (row!==prev) tx.install(row);
                uncertain=true; // Timeout/lost ACK is not proof of rejection.
                if (p.rev()!==candidateRev) die('unknown');
                const v=p.ctl('apply',[],candidate);
                if (p.rev()!==candidateRev && !(v?.saved===false && p.rev()===rev)) die('unknown');
                if (v?.code===0 && !v.error && v.saved===true && type(v.applied)=='bool') {
                    uncertain=false; result={ok:true,rev:p.rev(),...(v.stderr ? {warn:v.stderr} : {})};
                } else if (v && v.saved===false && v.applied===false) {
                    uncertain=false; result=error('apply',reason(v));
                }
            }
        } catch(e) {
            if (boot && fs.lstat(marker)) uncertain=true; // never discard journal witnesses on an unexpected exception
            result=rejected ?? (e.message=='conflict' ? conflict(p) : error(e.message in messages ? e.message : 'io'));
        }
        if (marked && !uncertain) {
            if (!result?.ok && !tx.undo()) uncertain=true;
            if (!uncertain && !fs.unlink(marker)) uncertain=true;
        }
        if (uncertain) return error('unknown');
        tx.clean();
        if (result?.ok) {
            const fw=p.firewall();
            const text=trim(fw.text ?? '');
            if (fw.code!==0 || text) result.warn=join('\n',filter([result.warn,fw.code!==0 ? 'Спека сохранена, но зона steer не синхронизирована.' : null,substr(text,0,512)],s=>!!s));
        }
        return result;
    });
};
