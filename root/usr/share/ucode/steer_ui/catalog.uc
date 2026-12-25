'use strict';
import * as fs from 'fs';
import {decode,fail,local_text,safe_rel,https,MiB} from 'steer_ui.platform';
import {put,transaction} from 'steer_ui.files';
import {edit_paths,edited_lists,materialize} from 'steer_ui.list_edit';
// Источник каталога можно сменить на свой манифест того же формата (lists.json splify2-lists).
const default_source='https://github.com/splify2/splify2-lists/releases/latest/download/lists.json', SOURCE='/ui-lists-source.json';
// Поисковый индекс — отдельный файл (локальный после fetch_lists или упакованный снимок).
const INDEX='ui-catalog-index.json';
export function lists_source(p) {
    const v=decode(local_text(p.base+SOURCE,4096));
    return https(v?.url) ? v.url : default_source;
};
export function set_lists_source(p,a) {
    const url=type(a?.url)=='string' ? trim(a.url) : null;
    if (a?.reset===true || url==default_source) { if (fs.lstat(p.base+SOURCE) && !fs.unlink(p.base+SOURCE)) return fail('io','Не удалось сохранить источник списков.'); }
    else if (url) {
        if (!https(url)) return fail('invalid_args','Нужна ссылка https:// на манифест lists.json.');
        if (!put(p.base+SOURCE,sprintf('%J\n',{url}))) return fail('io','Не удалось сохранить источник списков.');
    }
    return {ok:true,source:lists_source(p),default_source};
};
const groups={video:/youtube|netflix|twitch|tiktok|vimeo/,social:/facebook|instagram|twitter|reddit/,messengers:/telegram|whatsapp|discord|signal|viber/,ai:/openai|chatgpt|anthropic|gemini|claude/,games:/steam|xbox|playstation|blizzard|roblox|riot|games/,cloud:/cloud|amazon|azure|digitalocean/};
function category(r) {
    if (r.category=='other' || r.category in groups) return r.category;
    for (let k in keys(groups)) if (match(lc(r.id),groups[k])) return k;
    return 'other';
}
function invalid() { return fail('catalog','Каталог отсутствует или повреждён.'); }
// Значения поискового индекса из записи манифеста (domains).
function samples(v, max) {
    if (type(v)!='array' || length(v)>max) return null;
    const out=[];
    for (let x in v) { if (type(x)!='string' || !length(x) || length(x)>512) return null; push(out,x); }
    return out;
}
function index_ref(v) {
    if (type(v)!='string' || !length(v) || length(v)>255) return null;
    return https(v) || safe_rel(v) ? v : null;
}
function index_url(source, ref) {
    if (https(ref)) return ref;
    return replace(source,/[^\/]*$/,'') + ref;
}
// Индекс schema 2 (только домены): общий фронт-кодированный словарь domains и
// ссылки на него (base64 дельта-varint) в entries[id][0]; entries[id][1] — partial 0/1.
function valid_index(v) {
    if (type(v)!='object' || v.schema!==2 || type(v.version)!='string' || !length(v.version) || length(v.version)>64) return false;
    if (type(v.domains)!='string' || type(v.entries)!='object') return false;
    if (length(v.domains)>2*MiB) return false;
    let n=0;
    for (let id in keys(v.entries)) {
        if (++n>4096) return false;
        const e=v.entries[id];
        if (type(e)!='array' || length(e)!=2 || type(e[0])!='string') return false;
        if (length(e[0])>MiB || (e[1]!==0 && e[1]!==1)) return false;
    }
    return true;
}
// Индекс принадлежит текущему манифесту: упакованный — только упакованному каталогу,
// локальный — только когда манифест объявил index и версии совпали. Чужой/старый
// снимок не подмешивается: без подходящего индекса поиск идёт по названию.
function load_index(p,r,packaged) {
    let v=null;
    if (packaged) { try { v=p.packagedIndex?.(); } catch (e) { v=null; } }
    else if (r.index) {
        const text=local_text(p.base+'/'+INDEX,2*MiB);
        if (text) { try { v=decode(text); } catch (e) { v=null; } }
    }
    return valid_index(v) && v.version===r.version ? v : null;
}
function parse(p,m,packaged) {
    if (type(m?.version)!='string' || !https(m.base_url)) return invalid();
    const indexRef=index_ref(m.index);
    if ('index' in m && !indexRef) return invalid();
    const rows=packaged ? m.entries : (type(m.domain_lists)=='array' && type(m.categories)=='array' ? [...m.domain_lists,...m.categories] : null);
    if (type(rows)!='array' || !length(rows) || length(rows)>4096) return invalid();
    const entries=[], ids={}, files={};
    for (let r in rows) {
        if (type(r)!='object' || type(r.id)!='string' || !safe_rel(r.file)) return invalid();
        const format=r.format=='srs' ? 'srs' : r.kind=='domains' || r.format=='domains_file' ? 'domains' : 'prefixes';
        const file=format=='srs' ? replace(r.file,/\.srs\.lst$/,'.srs') : r.file;
        const url=r.url ?? replace(m.base_url,/\/$/,'')+'/'+r.file;
        if (!https(url) || r.id in ids || file in files || file=='lists.json' || index(file,'ui-catalog/')===0) return invalid();
        ids[r.id]=files[file]=true;
        const path=p.target('lists/'+file), present=path && fs.lstat(path)?.type=='file';
        const e={id:r.id,name:r.name_ru ?? r.name ?? r.id,category:category(r),file,format,url,present:!!present,count:type(r.count)=='int' ? r.count : null};
        const domains=samples(r.domains,20000);
        if (domains && length(domains)) e.domains=domains;
        if (type(r.partial)=='bool') e.partial=r.partial;
        push(entries,e);
    }
    return {ok:true,version:m.version,base_url:m.base_url,entries,index:indexRef};
}
function catalog_doc(p) {
    const path=p.base+'/lists/lists.json';
    if (fs.lstat(path)) return {m:parse(p,decode(local_text(path,8*MiB)),false),packaged:false};
    return {m:parse(p,p.packaged(),true),packaged:true};
}
export function catalog(p) {
    const d=catalog_doc(p), r=d.m;
    if (!r.ok) return r;
    return {...r,source:lists_source(p),default_source};
};
export function catalog_index(p) {
    const d=catalog_doc(p), r=d.m;
    if (!r.ok) return r;
    return {ok:true,index:load_index(p,r,d.packaged)};
};
export function catalog_domains_path(e) {
    return 'lists/ui-catalog/'+e.file+'.domains.lst';
};
export function catalog_domains(p,path,seconds) {
    // No --meta-out: steer refuses a narrowed set rather than broadening its
    // matches. Only project domains; ZM's domain list contributes no CIDRs.
    const r=p.command([p.cli,'srs-read',path],seconds);
    if (r.code!==0 || !r.text) return null;
    const domains=filter(split(r.text,/\r?\n/),line=>{
        const k=trim(line);
        return k && substr(k,0,1)!='#' && !match(k,/^[0-9a-fA-F:.]+\/[0-9]+$/);
    });
    return length(domains) ? join('\n',domains)+'\n' : null;
};
// budget — секунды на всё; из панели — 55 (вызов ждёт до 65 с), из расписания — больше.
export function fetch_lists(p,spec,budget) {
    const tx=transaction(p), failed=[], used={}, deadline=time()+(budget ?? 55);
    for (let key in keys(spec.lists ?? {})) {
        const l=spec.lists[key];
        for (let field in ['srs','domains_file','prefixes_file','url'])
            for (let val in (type(l?.[field])=='array' ? l[field] : [l?.[field]])) if (type(val)=='string') used[val]=true;
    }
    // Исходники правленых списков обновляются как используемые, собранные файлы — пересобираются ниже.
    const edits=edited_lists(p,spec);
    for (let e in edits) for (let field in ['srs','domains_file','prefixes_file']) for (let val in (e.ov.base[field] ?? [])) used[val]=true;
    const referenced=rel=>rel in used || './'+rel in used || p.base+'/'+rel in used;
    let updated=0,result;
    try {
        const row=tx.stage('lists/lists.json');
        if (!p.download(lists_source(p),row.tmp,deadline-time())) result=fail('download','Не удалось обновить каталог по HTTPS.');
        else {
            const m=parse(p,decode(local_text(row.tmp,8*MiB)),false);
            if (!m.ok) result=m;
            else {
                let indexRow=null;
                if (m.index) {
                    const iu=index_url(lists_source(p),m.index);
                    const ir=tx.stage(INDEX);
                    if (!iu || !https(iu) || !p.download(iu,ir.tmp,deadline-time())) result=fail('download','Не удалось обновить индекс каталога по HTTPS.');
                    else {
                        let iv=null;
                        const text=local_text(ir.tmp,2*MiB);
                        if (text) { try { iv=decode(text); } catch (e) { iv=null; } }
                        if (valid_index(iv) && iv.version===m.version) indexRow=ir;
                        else if (valid_index(iv)) result=fail('catalog','Индекс каталога не соответствует версии каталога.');
                        else result=fail('catalog','Индекс каталога повреждён или слишком велик.');
                    }
                }
                if (!result) {
                    if (indexRow) tx.install(indexRow);
                    tx.install(row);
                    // Новый манифест без index: старый локальный индекс больше не принадлежит каталогу.
                    if (!m.index && fs.lstat(p.base+'/'+INDEX)) fs.unlink(p.base+'/'+INDEX);
                    for (let e in m.entries) {
                        const rel='lists/'+e.file, domains=catalog_domains_path(e);
                        const project=e.format=='srs' && referenced(domains);
                        if (!(project || referenced(rel) || e.url in used)) continue;
                        const t=transaction(p);
                        try {
                            if (time()>=deadline) die('download');
                            const r=t.stage(rel); if (!p.download(e.url,r.tmp,deadline-time())) die('download');
                            const prefix=fs.readfile(r.tmp,128);
                            if (!prefix || (e.format=='srs' ? substr(prefix,0,3)!='SRS' : match(prefix,/^[[:space:]]*</))) die('download');
                            const rows=[r];
                            if (project) {
                                if (time()>=deadline) die('download');
                                const text=catalog_domains(p,r.tmp,min(2,deadline-time()));
                                if (!text) die('download');
                                const d=t.stage(domains);
                                if (!put(d.tmp,text)) die('io');
                                push(rows,d);
                            }
                            let changed=false;
                            for (let file in rows) {
                                const previous=file.old ? p.sha(file.old) : null;
                                if (!previous || previous!==p.sha(file.tmp)) { t.install(file); changed=true; }
                            }
                            if (changed) updated++;
                        } catch (_) { t.undo(); push(failed,e.id); }
                        t.clean();
                    }
                    for (let e in edits) {
                        const t=transaction(p), out=edit_paths(e.name);
                        try {
                            const built=materialize(p,e.ov,rel=>p.target(rel),max(1,min(10,deadline-time())));
                            if (built.error) die('edit');
                            let changed=false;
                            for (let part in [[out.domains,built.domains],[out.prefixes,built.prefixes]]) {
                                const r=t.stage(part[0]);
                                if (!put(r.tmp,part[1])) die('io');
                                if (!r.old || p.sha(r.old)!==p.sha(r.tmp)) { t.install(r); changed=true; }
                            }
                            if (changed) updated++;
                        } catch (_) { t.undo(); push(failed,e.name); }
                        t.clean();
                    }
                    result={ok:true,updated,failed};
                }
            }
        }
    } catch (_) { result=fail('io','Не удалось сохранить каталог.'); }
    tx.clean();
    if (!result.ok) return {...result,updated,failed:['lists.json']};
    // Ядро перечитывает файлы списков только при reload: без него обновлённые списки лежали на диске,
    // а правила работали по старым до следующего сохранения.
    if (updated) {
        const v=p.ctl('reload');
        if (type(v?.code)!='int' || v.code!==0 || v.error) result.warn='Списки обновлены, но Steer не перечитал их — нажмите «Сохранить» или перезапустите Steer.';
    }
    return result;
};
