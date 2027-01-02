'use strict';
import * as fs from 'fs';
import {MiB,decode,fail,safe_rel,https} from 'steer_ui.platform';
import {transaction,put} from 'steer_ui.files';
import {check_xsteer} from 'steer_ui.xsteer';
import {check_awg,patch_awg} from 'steer_ui.awg_options';
import {commit_drafts} from 'steer_ui.drafts';
import {patch_nodes} from 'steer_ui.node_settings';
import {sub_store,sub_refs,record,stage_store,rejection} from 'steer_ui.subs';
import {active_job} from 'steer_ui.plugin_jobs';
import {force as force_xdns,sync as sync_xdns} from 'steer_ui.xdns';
import {absent,emptySpec,bootstrap_mode,coexist,idle_daemon,mode,source,untrusted} from 'steer_ui.read';
import {history_push} from 'steer_ui.history';
import {EDIT_DIR,edit_paths,parse_overlay,materialize,why as edit_why} from 'steer_ui.list_edit';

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
        const active=pluginStart || p.ownJob===true ? null : active_job(p);
        r=active ? (active.error ?? fail('busy',sprintf('Дождитесь окончания задания %s в /tmp/steer-ui-plugins.',substr(active.job ?? '',0,8)))) : fn();
    } catch(e) { const c=e.message in messages ? e.message : 'io'; r=error(c,c=='file' ? p.why : null); }
    p.why=null; lock.close(); return r;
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
function bootstrap_gate(p) {
    const m=bootstrap_mode(p);
    return m[0]=='write' ? null : m[0]=='conflict' ? conflict(p) : error('readonly',m[1]);
}
function start_bootstrap(p,dst,restart) {
    // Демон, работавший без спеки, перезапускается: он берёт только что положенную spec.yaml.
    for (let action in ['enable',restart ? 'restart' : 'start'])
        if (p.engine(action)!==0) return error('apply','Не выполнена команда службы steer '+action+'.');
    const until=time()+15;
    let other=null;
    while (time()<until) {
        const v=p.ctl('version',[],null,1);
        if (v && v.code===0 && !v.error && v.spec_path===dst) return null;
        if (v) other=v;
        sleep(250);
    }
    return other ? error('apply','Демон не подтвердил путь '+dst+'.') : error('apply','Сокет Steer не ответил за 15 секунд.');
}
// Caller holds the regular apply lock. Keep the staging hard link as evidence of
// ownership: a journal written before publication is NOT proof we created dst.
function bootstrap(p,tx,s,checkFile) {
    const idle=idle_daemon(p), check=p.checkOffline(checkFile), denied=bootstrap_gate(p);
    if (denied) return denied;
    let result=check.code===0 ? null : error('check',check.text || 'Не выполнена автономная проверка.');
    if (result && (idle || p.engine('enabled')===1)) return result; // already stopped and disabled, or someone else's idle daemon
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
                result=start_bootstrap(p,s.dst,idle) ?? {ok:true,rev};
            }
        }
    } catch (e) { result=error('io'); }
    const ours=()=>fs.lstat(s.dst)?.inode===fs.lstat(s.tmp)?.inode && p.rev()===rev;
    if (s.installed && !ours()) return error('unknown');
    if (!result.ok) {
        // A conflict belongs to another writer: never stop/disable their service.
        if (!idle && (starting || result.code=='check')) {
            if (starting) p.engine('stop');
            p.engine('disable');
            if (p.engine('running')!==1 || p.engine('enabled')!==1) return error('unknown');
        }
        if ((s.installed && !ours()) || !tx.undo()) return error('unknown');
        // Демон работал без спеки до нас — после отката он снова такой же.
        if (idle && starting) p.engine('restart');
    }
    // Persist the terminal state (including rc.d links) before retiring the journal.
    return p.sync() && fs.unlink(marker) ? result : error('unknown');
}
export function apply(p,a,prepare) {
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
        // Server-side operations may need the locked source to prepare their patch.
        if (prepare) {
            a=prepare(decode(raw));
            if (type(a.ok)=='bool') return a; // live command already completed under the lock
        }
        const tree=patch_tree(raw,a.patch), xdns=force_xdns(p,tree.data), body=tree.encode(tree.data), files=a.files ?? [];
        if (length(body)>MiB) return error('file',sprintf('Настройки steer после изменения занимают %d КБ, больше предела 1024 КБ. Обычно так бывает, когда длинный список адресов или доменов записан прямо в правило: вынесите его в файл списка.',length(body)/1024));
        if (type(files)!='array' || length(files)>32) return error('file',sprintf('За одно применение можно записать до 32 файлов, а здесь %d. Примените изменения частями.',type(files)=='array' ? length(files) : 0));
        let changedProfile=false;
        if (length(filter(a.patch,op=>op.path[0]=='outputs'))) {
            const before=decode(raw), after=decode(body), xs=check_xsteer(p,before,after);
            if (!xs.ok) return xs;
            const awg=check_awg(p,before,after);
            if (awg) return awg;
            changedProfile=xs.changed;
        }
        // A parser diagnostic can quote an inline trust value or the contents
        // of a staged profile. Ordinary rule edits keep their core diagnostics.
        const imported=length(filter(values(tree.data.outputs ?? {}),o=>
            (type(o?.conf)=='string' && match(o.conf,/(^|\/)awg\/az-/)) ||
            (type(o?.subscription)=='string' && match(o.subscription,/(^|\/)sub\/az-/))));
        const privateOutput=imported || changedProfile || length(filter(values(tree.data.outputs ?? {}),o=>o?.kind=='xsteer' &&
            ('provider_root' in o || 'certificate' in o))) ||
            length(filter(files,f=>type(f?.path)=='string' && match(f.path,/^(xsteer|awg)\//)));
        const db=sub_store(p), refs=sub_refs(tree.data);
        let dirty=false;
        for (let path in keys(db)) if (!(path in refs)) { delete db[path]; dirty=true; }
        if (!boot && !length(a.patch) && !length(files) && !dirty && !xdns.changed) { sync_xdns(p,xdns.plan); return {ok:true,rev}; }
        const tx=transaction(p), paths={}, seen={}, patched=[], edits=[], deadline=time()+20, marker=p.base+'/.steer-ui-pending';
        let marked=false, uncertain=false, result,rejected;
        function accepted(v) {
            const r={ok:true,rev:p.rev(),...(v.stderr && !privateOutput ? {warn:v.stderr} : {})};
            if (!prepare || !a.rebuild) return r;
            const helpers=v.changed?.helpers;
            if (!v.applied || type(helpers)!='array' || index(helpers,a.rebuild)<0)
                r.warn='Настройки записаны, но демон не подтвердил перезапуск выхода. Проверьте его состояние.';
            else if (length(helpers)>1)
                r.warn='Помимо этого выхода демон применил изменения и для других подключений. Проверьте журнал Steer.';
            return r;
        }
        try {
            for (let f in files) {
                const bad=why=>{ p.why=why; die('file'); };
                if (type(f)!='object' || type(f.path)!='string') bad('Панель прислала файл без пути — обновите страницу (Ctrl+F5) и повторите.');
                if (!path_ok(f.path)) bad(p.explain && !safe_rel(f.path) ? p.explain(f.path) : sprintf('Файл «%s» вне каталогов lists, awg, xsteer и sub, куда панель может писать.',f.path));
                if (f.path in seen) bad(sprintf('Файл %s записывается дважды за одно применение — отмените изменения и повторите.',f.path));
                if (length(filter(['text','url','patch','awg'],k=>k in f))!=1) bad('Панель прислала файл в неизвестном виде — обновите страницу (Ctrl+F5) и повторите.');
                seen[f.path]=true;
                if ('url' in f && !https(f.url)) bad(sprintf('Список %s можно скачать только по https://, а адрес другой.',f.path));
                if ('text' in f && (type(f.text)!='string' || length(f.text)>MiB)) bad(sprintf('Файл %s больше 1 МБ — разделите список на несколько.',f.path));
                if ('url' in f && index(f.path,'lists/')===0 && fs.lstat(p.target(f.path) ?? '')?.type=='file') continue;
                const r=tx.stage(f.path);
                if ('awg' in f) {
                    const text=patch_awg(p,tree.data,f);
                    if (!put(r.tmp,text)) die('io');
                    push(patched,{dst:r.dst,rev:f.rev});
                } else if ('patch' in f) {
                    if (boot || !r.old) { p.why=sprintf('Файл %s, который нужно дополнить, не найден на роутере.',f.path); die('file'); }
                    const text=patch_nodes(p,tree.data,refs,db,f,source_tree);
                    if (!put(r.tmp,text)) die('io');
                    push(patched,{dst:r.dst,rev:f.rev});
                } else if ('text' in f) {
                    if (!put(r.tmp,f.text)) die('io');
                    const m=match(f.path,regexp('^'+EDIT_DIR+'([A-Za-z0-9_][A-Za-z0-9_.-]*)\\.json$'));
                    if (m) push(edits,{name:m[1],text:f.text});
                    if (prepare && f.rev) push(patched,{dst:r.dst,rev:f.rev});
                    if (f.path in db) { delete db[f.path]; dirty=true; }
                } else if (index(f.path,'sub/')===0) {
                    const fetched=p.subDownload(f.url,r.tmp,deadline-time());
                    rejected=rejection(fetched);
                    if (!fetched || rejected) die('download');
                    if (f.path in refs) { record(db,f.path,f.url,fetched); dirty=true; }
                }
                // Списки каталога лежат в пакете (/usr/share/steer-ui/lists): первое применение не ждёт
                // GitHub и работает без него. Свежие версии потом приносит обновление каталога.
                else if (!(index(f.path,'lists/')===0 && p.seedList?.(f.path,r.tmp)) && !p.download(f.url,r.tmp,deadline-time())) die('download');
                paths[f.path]=paths['./'+f.path]=paths[r.dst]=r.tmp;
            }
            // Правленый список собирается здесь, из исходника на роутере или скачанного этим же применением.
            for (let e in edits) {
                const ov=parse_overlay(p,e.text), out=edit_paths(e.name);
                if (!ov) { p.why=sprintf('Правки списка %s повреждены — отмените изменения и повторите.',e.name); die('file'); }
                const built=materialize(p,ov,rel=>paths[rel] ?? p.target(rel),max(1,min(10,deadline-time())));
                if (built.error) { p.why=sprintf('Список %s: %s',e.name,edit_why(built)); die('file'); }
                for (let part in [[out.domains,built.domains],[out.prefixes,built.prefixes]]) {
                    if (part[0] in seen) { p.why=sprintf('Файл %s собирает панель, его нельзя прислать.',part[0]); die('file'); }
                    const r=tx.stage(part[0]);
                    if (!put(r.tmp,part[1])) die('io');
                    paths[part[0]]=paths['./'+part[0]]=paths[r.dst]=r.tmp;
                }
            }
            if (dirty) {
                const metadata=stage_store(tx,db);
                if (!boot && !length(a.patch) && !length(files)) {
                    if (p.rev()!==rev) die('conflict');
                    tx.install(metadata); tx.clean(); return {ok:true,rev};
                }
            }
            const s=tx.stage('spec.yaml',boot); if ((!boot && !s.old) || !put(s.tmp,body)) die('io');
            // Без файлов и записей подписок меняется одна спека, и демону не нужны ни отдельная проверка, ни
            // наш журнал: он сам проверяет кандидата до записи, сам кладёт его на место и сам возвращает прежнюю.
            const light=!boot && length(tx.rows)==1;
            let checkFile=s.tmp;
            if (length(keys(paths))) {
                const staged=staged_refs(tree.data,paths);
                for (let name in keys(staged.outputs ?? {})) {
                    const o=staged.outputs[name], tmp=paths['awg/'+name+'.conf'];
                    if (o?.kind=='awg' && !o.conf && tmp) o.conf=tmp;
                }
                checkFile=tx.scratch(p.base);
                if (!put(checkFile,tree.encode(staged))) die('io');
            }
            const check=boot || light ? null : p.ctl('check',[],checkFile);
            if (light) {
                const candidateRev=p.sha(s.tmp); if (!candidateRev) die('io');
                if (p.rev()!==rev) die('conflict');
                const v=p.ctl('apply',[],s.tmp), now=p.rev();
                if (v?.code===0 && !v.error && v.saved===true && type(v.applied)=='bool' && now===candidateRev) {
                    result=accepted(v);
                    // Спека уже действует: без прежней копии рядом применение не становится неудачей.
                    try { const prev=tx.stage('spec.yaml.prev'); if (p.link(s.old,prev.tmp)) tx.install(prev); } catch(e) {}
                } else if (v && v.saved===false && v.applied===false && now===rev)
                    result=error('rolled_back' in v ? 'apply' : 'check',privateOutput ? null : reason(v));
                else uncertain=true;
            } else if (boot && length(filter(patched,r=>p.sha(r.dst)!==r.rev))) result=conflict(p);
            else if (boot) {
                result=bootstrap(p,tx,s,checkFile);
                uncertain=result.code=='unknown';
            } else if (check?.code!==0 || check.error) result=error('check',privateOutput ? null : reason(check));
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
                    uncertain=false; result=accepted(v);
                } else if (v && v.saved===false && v.applied===false) {
                    uncertain=false; result=error('apply',privateOutput ? null : reason(v));
                }
            }
        } catch(e) {
            if (boot && fs.lstat(marker)) uncertain=true; // never discard journal witnesses on an unexpected exception
            result=rejected ?? (e.message=='conflict' ? conflict(p) : e.message=='file' ? error('file',p.why) : error(e.message in messages ? e.message : 'io'));
            p.why=null;
        }
        if (marked && !uncertain) {
            if (!result?.ok && !tx.undo()) uncertain=true;
            if (!uncertain && !fs.unlink(marker)) uncertain=true;
        }
        if (uncertain && (marked || boot)) return error('unknown');
        tx.clean();
        if (uncertain) return error('unknown','Демон не подтвердил применение. Перечитайте состояние: на роутере осталась прежняя или новая спека целиком.');
        if (result?.ok && !boot) history_push(p,raw);
        if (privateOutput && result?.detail) delete result.detail;
        if (result?.ok && imported) commit_drafts(p,tree.data,true);
        if (result?.ok && changedProfile) commit_drafts(p,tree.data);
        if (result?.ok && !sync_xdns(p,xdns.plan))
            result.warn=join('\n',filter([result.warn,'Не запустился DNS ноды для выхода с сервисами: проверьте службу steer-ui-xdns.'],s=>!!s));
        // A path rebuild changes neither devices nor firewall membership. The zone script reads only outputs
        // and dns.mesh_clients, so a rule switch does not wait for it.
        const zoned=boot || length(files) || length(filter(a.patch,op=>op.path[0]=='outputs' ||
            (op.path[0]=='dns' && (length(op.path)==1 || op.path[1]=='mesh_clients'))));
        if (result?.ok && zoned && !(prepare && a.rebuild)) {
            const fw=p.firewall();
            const text=trim(fw.text ?? '');
            if (fw.code!==0 || text) result.warn=join('\n',filter([result.warn,fw.code!==0 ? 'Спека сохранена, но зона steer не синхронизирована.' : null,substr(text,0,512)],s=>!!s));
        }
        return result;
    });
};
