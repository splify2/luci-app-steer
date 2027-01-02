'use strict';
import * as fs from 'fs';
import {catalog,catalog_domains,catalog_domains_path} from 'steer_ui.catalog';
import {decode,https,MiB,safe_rel} from 'steer_ui.platform';
import {zm_paths,zm_file,below} from 'steer_ui.zm_source';

const kinds=['interface','tunnel','group','direct'];
const protocols=['vless','hysteria2','trojan','shadowsocks','socks','http','vmess','masque'];
const fields={srs:'srs',domains_file:'domains',prefixes_file:'prefixes'};
const flags={autorestart:'zm-steer',warp_repair:'zm-wfix',subscriptions:'zm-subupd',ping:'zm-subping',lists:'zm-stlists'};
const names=/^[a-zA-Z0-9_.-]{1,15}$/;
const version=/^[vV]?[0-9]{1,4}(\.[0-9]{1,4}){1,4}$/;
function array(v) { return type(v)=='array' ? v : v==null ? [] : [v]; }
function nlines(v) { return length(filter(split(v ?? '',/\r?\n/),line=>trim(line) && !match(line,/^\s*#/))); }
function vpn_id(id) { return match(id,/^(zm_vpn|zmv)([0-9]*)(_|$)/)?.[2]; }
function sec_id(n) { return n ? 's'+n : 'main'; }
function safe_id(id,prefix) { return (match(id,/^[a-z]/) ? '' : prefix+'_')+substr(replace(lc(id),/[^a-z0-9]+/g,'_'),0,24); }
function unique(used,id) { let key=id,n=1; while (key in used) key=id+(++n); used[key]=true; return key; }
function label(id) {
    // Never echo raw labels, service IDs from user catalogs, node names, or client identifiers.
    return match(id,/^(zm_(warp[0-9]*|vpn[0-9]*|if[0-9]*|direct|fo[0-9]+|masque)|zmv[0-9]*_(vless|hy2|trojan|ss|socks|http|vmess)|zmwarp[0-9]*)$/) ? id : null;
}
function only(v,allowed) { return type(v)=='object' && !length(filter(keys(v),k=>index(allowed,k)<0)); }
// Ключ, которого панель не знает (новая версия ZM), переносится как есть: примет ли его Steer, решает
// проверка ядром. Останавливают только значения, которые надо было бы перевести: путь или ссылка на имя.
function portable(obj,allowed,names) {
    if (type(obj)!='object') return false;
    for (let k in keys(obj)) {
        if (index(allowed,k)>=0) continue;
        for (let v in array(obj[k]))
            if (index(['string','int','double','bool'],type(v))<0 || (type(v)=='string' && (index(v,'/')===0 || v in names))) return false;
    }
    return true;
}
function pick(v,valid) { return index(valid,v)>=0 ? v : null; }
function service(id) { return replace(id,/^s[2-9]_/,''); }
function list_type(id) {
    const s=service(id);
    // t_* — списки внешнего каталога ZM: панель их не переносит.
    return s=='zm_excl' ? 'exclude' : s=='custom' || match(s,/^own_/) ? 'custom' : match(s,/^t_/) ? null : 'service';
}
function vpn_dir(z,n) { return n ? z.state+'/sec/s'+n : z.state; }

export function inventory(p,s) {
    const z=zm_paths(p), a=s.spec, outputs=[], sections={}, lists={}, emit={};
    const file=(path,max)=>zm_file(p,path,max);
    function section(id) {
        if (!(id in sections)) {
            const dir=id=='main' ? z.state : z.state+'/sec/'+id;
            const requested=trim(file(dir+'/exit',32) ?? file(dir+'/kind',32) ?? '');
            sections[id]={id,kind:pick(requested,['warp','vpn','iface','masque','none']),
                selected:nlines(file(dir+'/services')), devices:nlines(file(dir+'/devices')), effective_rules:0,
                scoped_rules:0, all_rules:0, inventory_only:0};
        }
        return sections[id];
    }
    if (a) section('main');
    for (let id in sort(fs.lsdir(z.state+'/sec') ?? [])) if (match(id,/^s[2-9]$/)) section(id);
    const out_ids=keys(a?.outputs ?? {});
    for (let id in out_ids) {
        const o=a.outputs[id], vpn=vpn_id(id), name=label(id) ?? 'output_'+(length(outputs)+1);
        const warp=!!match(id,/^zm_?warp[0-9]*$/);
        const src=o?.kind=='tunnel' && vpn!==null ? file(vpn_dir(z,vpn)+'/sub.url',8192) : null;
        const device=o?.kind=='interface' && type(o.device)=='string' && match(o.device,names) ? o.device : null;
        const sfx=match(id,/^zm_if([2-9])$/)?.[1];
        if (vpn!==null || sfx) section(sec_id(sfx ?? vpn)).kind ??= vpn!==null ? 'vpn' : 'iface';
        push(outputs,{id:name,kind:pick(o?.kind,kinds) ?? 'other',device,warp,protocol:pick(o?.protocol,protocols),
            subscription:o?.kind!='tunnel' || o?.protocol=='masque' ? null : src ? 'url' : 'manual',members:length(array(o?.members)),
            on_fail:pick(o?.on_fail,['direct','drop'])});
    }
    for (let id in keys(a?.lists ?? {})) {
        const k=list_type(id); if (k===null) continue; lists[k]=(lists[k] ?? 0)+1;
        const sec=sec_id(match(id,/^s([2-9])_/)?.[1]);
        emit[sec] ??= {}; emit[sec][service(id)]=true;
    }
    let scoped=0,all=0,direct=0,realip=0,dns=0;
    const torrent={},quic={};
    for (let r in array(a?.rules)) {
        if (length(array(r?.for))) scoped++;
        if (index(array(r?.to),'all')>=0) all++;
        if (a?.outputs?.[r?.out]?.kind=='direct' || r?.out=='direct') direct++;
        if (r?.resolve=='realip') realip++;
        if (r?.dns) dns++;
        for (let field in ['torrent','quic']) {
            const counts=field=='torrent' ? torrent : quic;
            if (pick(r?.[field],['allow','direct','block'])) counts[r[field]]=(counts[r[field]] ?? 0)+1;
        }
        const t=array(r?.to)[0];
        const n=(type(t)=='string' ? match(t,/^s([2-9])_/)?.[1] : null) ??
            (type(r?.name)=='string' ? match(r.name,/^s([2-9])_all_/)?.[1] : null);
        if (t!='zm_excl') {
            const row=section(sec_id(n));
            row.effective_rules++;
            if (length(array(r?.for))) row.scoped_rules++;
            if (t=='all') row.all_rules++;
        }
    }
    for (let id in keys(sections)) {
        const dir=id=='main' ? z.state : z.state+'/sec/'+id;
        for (let l in split(file(dir+'/services') ?? '',/\r?\n/)) {
            l=trim(l); if (l && !match(l,/^#/) && !(l in (emit[id] ?? {}))) sections[id].inventory_only++;
        }
    }
    if (sections.main && !sections.main.kind) {
        sections.main.kind='zm_vpn' in (a.outputs ?? {}) ? 'vpn' : 'zm_if' in (a.outputs ?? {}) ? 'iface' : 'zm_warp' in (a.outputs ?? {}) ? 'warp' : null;
    }
    const cron=file(z.cron) ?? '', jobs={};
    const cron_lines=filter(map(split(cron,'\n'),line=>trim(line)),line=>line && substr(line,0,1)!='#');
    for (let k in keys(flags)) jobs[k]=!!length(filter(cron_lines,line=>match(line,regexp('# '+flags[k]+'$'))));
    jobs.hotplug=!!fs.lstat(z.hook);
    const backend=file(z.backend), zmv=match(backend ?? '',/(^|\n)ZM_VERSION="([0-9.]+)"(\r?\n|$)/)?.[2];
    const core=decode(p.exec(['version','--json']).text)?.core;
    const ttl=a?.dns?.cache_ttl?.min;
    return {source:s.source,detected:s.source=='zm',spec_version:type(a?.version)=='int' ? a.version : null,
        zm_version:match(zmv ?? '',version) ? zmv : null,core_version:type(core)=='string' && match(core,version) ? core : null,
        outputs,sections:values(sections),rules:{total:length(array(a?.rules)),scoped,all,direct},lists,clients:length(keys(a?.clients ?? {})),
        lan:{devices:length(array(a?.lan?.devices)),extra:nlines(file(z.state+'/lan.extra'))},
        policies:{dns_rules:dns,realip_rules:realip,ttl_min:type(ttl)=='int' ? ttl : null,torrent,quic},jobs};
};

function fallback_rule_name(r,original) {
    const list=array(r.to)[0];
    if (list=='zm_excl') return 'exclude';
    if (list=='all') return original.outputs?.[r.out]?.kind=='direct' ? 'bypass' : 'all_traffic';
    return 'rule';
}
function clip_label(s,max) {
    let n=length(s);
    if (n<=max) return s;
    n=max;
    while (n && (ord(s,n) & 192)==128) n--;
    return substr(s,0,n);
}
function rule_label(v) {
    // Steer rule names are display labels (max 31 bytes), not list keys.
    return type(v)=='string' ? clip_label(replace(replace(v,/[[:cntrl:]"]/g,' '),/\\/g,' '),31) : '';
}
function preview_label(v) {
    // The ZM generator also embeds client addresses in machine-generated names.
    return v && !match(v,/:\/\/|([a-fA-F0-9]{2}[:_-]){5}[a-fA-F0-9]{2}|([0-9]{1,3}\.){3}[0-9]{1,3}|[a-fA-F0-9]*:[a-fA-F0-9]*:/) ? v : null;
}
function slug(s) {
    return replace(replace(lc(s),/[^a-z0-9_]+/g,'_'),/^_+|_+$/g,'') || 'list';
}
function list_id(used,base) {
    let id=substr(base,0,31), n=1;
    while (id in used) {
        const suffix=''+(++n);
        id=substr(base,0,31-length(suffix))+suffix;
    }
    used[id]=true; return id;
}
function itdog_set(url) {
    return match(url,/^https:\/\/github\.com\/itdoginfo\/allow-domains\/releases\/(latest\/download|download\/[^/]+)\/([a-z0-9_-]+)\.srs$/)?.[2];
}
function catalog_rank(e,svc,builtin,sources) {
    if (index(sources,e.url)>=0) return 50;
    const upstream=itdog_set(e.url);
    if (upstream && length(filter(sources,u=>itdog_set(u)===upstream))) return 40;
    if (upstream && index(builtin?.sets ?? [],upstream)>=0) return 30;
    const id=lc(split(e.id,':')[-1]);
    if (replace(id,/^(svc_)?itdoginfo_/,'')==svc || replace(id,/^svc_/,'')==svc || upstream==svc) return 20;
    return builtin?.name && type(e.name)=='string' && lc(e.name)==lc(builtin.name) ? 10 : 0;
}
function lines(text) {
    return split(text,/\r?\n/);
}
function list_line(line) {
    const k=trim(line);
    return match(k,/^=?[a-zA-Z0-9_-]+(\.[a-zA-Z0-9_-]+)+$/) ? lc(k) : k;
}
function without_catalog(text,known) {
    const extra=[];
    let changed=false, nonempty=false;
    for (let line in lines(text)) {
        const k=list_line(line);
        if (k && substr(k,0,1)!='#') {
            // Compare entries, not inferred matches: keep an explicit
            // subdomain or pattern even if the current catalog covers it.
            if (k in known) { changed=true; continue; }
            nonempty=true;
        }
        push(extra,line);
    }
    return nonempty ? changed ? join('\n',extra) : text : null;
}

// Paths in the effective JSON, not the current selection files, define what
// actually works on the router (including fallback groups and narrowed SRS).
export function plan(p,s) {
    const z=zm_paths(p), original=s.spec, data=decode(s.raw), items=[], files={}, inputs={}, urls={}, checks={},
        out_names={}, list_names={}, client_names={}, out_used={all:true,lan:true}, list_used={all:true,lan:true};
    let bytes=0, count=0, blocked=false;
    const note=(kind,id,status,code)=>push(items,{kind,id,status,code});
    function stop(kind,id,code) { blocked=true; note(kind,id,'skipped',code); }
    function capture(path,max) {
        if (path in inputs) return inputs[path];
        const text=zm_file(p,path,max);
        if (text!==null && ((bytes+=length(text))>32*MiB || ++count>2048)) die('limit');
        inputs[path]=text; return text;
    }
    function add(path,text) {
        if (path in files) { if (text!==files[path]) die('conflict'); return; }
        files[path]=text;
    }
    function refs(obj,field,dict) {
        const v=obj?.[field];
        if (type(v)=='array') obj[field]=map(v,k=>dict[k] ?? k);
        else if (type(v)=='string' && v in dict) obj[field]=dict[v];
    }
    if (!only(data,['version','lan','clients','outputs','lists','rules','dns']) || data.version!==2 || type(data.outputs)!='object' || type(data.rules)!='array' ||
        (data.lists!=null && type(data.lists)!='object') || (data.clients!=null && type(data.clients)!='object')) {
        stop('configuration','spec','unsupported_spec'); return {blocked,items};
    }
    // Имена, которые перенос меняет: неизвестный ключ с таким значением остался бы со старым именем.
    // WARP ZapretManager забирает SteerUI: туннель suwarpN на прежних ключах, точку и параметры подбирает сама панель.
    const warp_if={}, can=decode(p.command([p.warpZmWorker,'adopt_check'],10)?.text)?.devices, used=map(values(data.outputs),o=>o?.kind=='interface' ? o.device : null);
    for (let dev in array(can)) if (index(used,dev)>=0) warp_if[dev]='suwarp'+(length(keys(warp_if))+1);
    for (let o in values(data.outputs)) if (o?.kind=='interface' && type(o.device)=='string' && o.device in warp_if) o.device=warp_if[o.device];
    const renamed={...data.outputs,...(data.lists ?? {}),...(data.clients ?? {})};
    for (let k in keys(data.outputs)) {
        const o=data.outputs[k], n=vpn_id(k), warp=!!match(k,/^zm_?warp[0-9]*$/);
        if (!portable(o,['kind','ipv6','on_fail','device','protocol','subscription','over','default','nodes','exclude_name','fm_on','fm_off','pick','members'],renamed) || !pick(o.kind,kinds)) { stop('output','output_'+(length(keys(out_names))+1),'unsupported_output'); continue; }
        const id=o.kind=='direct' ? 'direct' : o.kind=='interface' && type(o.device)=='string' && match(o.device,names) ? safe_id(o.device,'out') :
            warp ? (length(keys(warp_if)) ? 'WARP' : 'warp') : o.kind=='tunnel' && pick(o.protocol,protocols) ? (n ? 'vpn_'+n+'_' : '')+o.protocol :
            o.kind=='group' && n!==null ? (n ? 'vpn_'+n : 'vpn') : o.kind=='group' ? 'reserve' : 'output';
        out_names[k]=unique(out_used,id);
    }
    if (blocked) return {blocked,items};
    const outputs={}, sub_paths={};
    for (let k in keys(data.outputs)) {
        const o=data.outputs[k], id=out_names[k];
        refs(o,'over',out_names); refs(o,'members',out_names); refs(o,'default',out_names);
        let code=o.kind=='interface' && index(values(warp_if),o.device)>=0 ? 'warp_adopted' : o.kind=='interface' ? 'netifd_unchanged' : 'name_changed';
        if (o.kind=='tunnel' && o.protocol=='masque') {
            // Ключи MASQUE записаны в самом выходе. Устройство прежнее: на нём держится зона фаервола ZM.
            if (o.subscription!=null) { stop('output',id,'unsupported_subscription'); continue; }
            o.device ??= k; code='masque_keys';
        } else if (o.kind=='tunnel') {
            const n=vpn_id(k), dir=n!==null && match(n,/^([2-9])?$/) ? vpn_dir(z,n) : null;
            if (!dir || o.subscription!==dir+'/sub.txt' || !pick(o.protocol,protocols)) { stop('output',id,'unsupported_subscription'); continue; }
            const content=capture(o.subscription,16*MiB), url_path=dir+'/sub.url';
            if (!content || (fs.lstat(url_path) && capture(url_path,8192)===null)) { stop('output',id,'missing_subscription'); continue; }
            const url=trim(split(capture(url_path,8192) ?? '',/\r?\n/)[0]);
            const group=out_names['zm_vpn'+n];
            const path=sub_paths[dir] ??= 'sub/'+(group ?? id);
            add(path,content); o.subscription=path;
            if (https(url)) { urls[path]=url; code='subscription_cache'; }
            else code=url ? 'subscription_cache_only' : 'manual_nodes';
        }
        outputs[id]=o; note('output',id,'changed',code);
    }
    data.outputs=outputs;
    const cat=catalog(p), entries=cat.ok ? cat.entries : [], sets={}, builtin={}, rule_labels={}, catalog_names={}, inspected={};
    for (let line in split(capture(z.state+'/catalog.idx') ?? '','\n')) {
        const f=split(trim(line),'|'); if (f[0] && https(f[2])) sets[f[0]]=f[2];
    }
    for (let line in split(capture(z.share+'/services.conf') ?? '','\n')) {
        const f=split(trim(line),'|');
        if (f[0] && !match(f[0],/^#/)) builtin[lc(f[0])]={name:f[1],sets:map(split(f[7] ?? '',','),v=>trim(v))};
    }
    for (let r in data.rules) for (let key in array(r?.to)) {
        if (type(key)=='string') rule_labels[key] ??= preview_label(rule_label(r?.name));
    }
    function catalog_file(e) {
        const rel='lists/'+e.file, dst=p.target(rel);
        return dst ? capture(dst,8*MiB) : null;
    }
    let reads=0;
    function text_index(e,bytes) {
        if (!(e.id in inspected)) {
            let text=bytes;
            let path='lists/'+e.file, create=false;
            if (e.format=='srs') {
                // Keep SRS out of rules that had a plain domain list. The
                // core rejects e.g. quic:block with SRS, but accepts text.
                path=catalog_domains_path(e);
                text=safe_rel(path) && reads++<8 ? catalog_domains(p,p.base+'/lists/'+e.file,2) : null;
                if (text) {
                    const dst=p.target(path);
                    create=!fs.lstat(p.base+'/'+path);
                    if (!create && (!dst || capture(dst,8*MiB)!==text)) text=null;
                }
            }
            const known={};
            for (let line in lines(text ?? '')) {
                const k=list_line(line);
                if (k && substr(k,0,1)!='#') known[k]=true;
            }
            inspected[e.id]=length(keys(known)) ? {known,path,generated:create ? text : null} : null;
        }
        return inspected[e.id];
    }
    function choose(part,svc,info) {
        const candidates=[];
        for (let e in entries) {
            if (e.format!==fields[part.f] && !(part.f=='domains_file' && e.format=='srs')) continue;
            const rank=catalog_rank(e,svc,info,[part.source]);
            if (rank) push(candidates,{e,rank});
        }
        sort(candidates,(a,b)=>b.rank-a.rank);
        const best=[];
        for (let c in candidates) {
            if (length(best) && c.rank<best[0].rank) break;
            const e=c.e, bytes=catalog_file(e), rel='lists/'+e.file;
            if (part.f=='srs') {
                // Keep binary semantics, including narrowing. Only seed a
                // missing cache with unmodified SRS from a confirmed source.
                const upstream=itdog_set(e.url), own=itdog_set(part.source ?? '');
                const seed=part.source===e.url || (upstream && (upstream===own || (part.set===svc && index(info?.sets ?? [],upstream)>=0)));
                if (bytes===part.text || (seed && substr(part.text,0,3)=='SRS' && !fs.lstat(p.base+'/'+rel)))
                    push(best,{...c,path:rel,generated:bytes===null ? part.text : null});
            } else if (bytes) {
                const idx=text_index(e,bytes);
                if (idx) push(best,{...c,...idx});
            }
        }
        if (!length(best)) return null;
        if (length(best)==1) return best[0];
        // The manifest can contain both the domain tile and a second entry
        // for the same upstream asset. Use the same domain path as the panel.
        if (!length(filter(best,b=>b.e.url!==best[0].e.url)))
            return filter(best,b=>index(b.e.file,'/domains/')>=0)[0] ?? best[0];
        return null;
    }
    const lists={};
    for (let key in keys(data.lists ?? {})) {
        const l=data.lists[key], kind=list_type(key), svc=lc(service(key)), info=builtin[svc];
        const name=preview_label(rule_label(info?.name)) ?? rule_labels[key] ?? preview_label(rule_label(key)) ?? 'Список';
        const bundle=[];
        if (kind===null) { list_names[key]=[]; note('list',name,'skipped','list_not_migrated'); continue; }
        if (!only(l,['srs','domains_file','prefixes_file'])) { stop('list',name,'unsupported_list'); continue; }
        for (let f in keys(fields)) for (let path in array(l[f])) {
            if (!below(z.state,path) && !below(z.share,path) && !below(z.lists,path)) { stop('list',name,'outside_zm'); continue; }
            const text=capture(path,8*MiB);
            if (!text) { stop('list',name,'missing_list'); continue; }
            const set=below(z.state+'/lists',path) ? replace(fs.basename(path),/\.(srs|dom|pfx)$/,'') : null;
            push(bundle,{f,text,set,source:set ? sets[set] : null});
        }
        const ids=[], local={}, suffix={srs:'.srs',domains_file:'.lst',prefixes_file:'.ip.lst'};
        for (let b in bundle) {
            const hit=kind=='service' ? choose(b,svc,info) : null;
            let text=b.text;
            if (hit) {
                const e=hit.e, rel=hit.path, raw='lists/'+e.file;
                if (hit.generated) add(rel,hit.generated); else checks[rel]=true;
                if (rel!==raw) checks[raw]=true;
                let id=catalog_names[rel];
                if (!id) {
                    id=catalog_names[rel]=list_id(list_used,'cat_'+slug(split(e.id,':')[-1]));
                    lists[id]={[b.f]:[rel]};
                }
                if (index(ids,id)<0) push(ids,id);
                text=hit.known ? without_catalog(text,hit.known) : null;
            }
            if (text!==null) push(local[b.f] ??= [],text);
        }
        const linked=length(ids)>0, copied=length(keys(local))>0;
        if (copied || !linked) {
            const id=list_id(list_used,'user_'+substr(slug(key),0,linked ? 19 : 25)+(linked ? '_local' : '')), own={};
            for (let f in keys(local)) {
                own[f]=[];
                for (let text in local[f]) {
                    const seq=length(own[f])+1;
                    const rel='lists/user/'+id+(seq>1 ? '-'+seq : '')+suffix[f];
                    add(rel,text); push(own[f],rel);
                }
            }
            lists[id]=own; push(ids,id);
        }
        list_names[key]=ids;
        const sources=map(bundle,b=>b.source);
        const unavailable=!cat.ok || length(filter(entries,e=>catalog_rank(e,svc,info,sources)));
        note('list',name,'changed',linked ? copied ? 'catalog_plus_local' : 'catalog' :
            kind=='service' ? unavailable ? 'catalog_unavailable' : 'local_copy' : kind+'_copy');
    }
    // Правило, у которого не осталось ни одного списка, не переносится: иначе оно ловило бы всё.
    {
        const kept=[];
        for (let r in data.rules) {
            const src=array(r?.to);
            if (length(src) && !length(filter(src,k=>length(list_names[k] ?? [k]))))
                note('rule',preview_label(rule_label(r?.name)) ?? 'rules','skipped','list_not_migrated');
            else push(kept,r);
        }
        data.rules=kept;
    }
    data.lists=lists;
    if (data.clients) {
        const clients={};
        for (let k in keys(data.clients)) { const id='device_'+(length(keys(clients))+1); client_names[k]=id; clients[id]=data.clients[k]; }
        data.clients=clients;
    }
    const rule_used={}, reserved={};
    for (let r in data.rules) {
        const name=rule_label(r?.name);
        if (name) reserved[name]=true;
    }
    for (let r in data.rules) {
        if (!portable(r,['name','to','out','for','scope','resolve','dns','torrent','quic'],renamed)) { stop('rule','rules','unsupported_rule'); break; }
        const src=rule_label(r.name), fallback=fallback_rule_name(r,original), base=src || fallback;
        const to=[], seen={};
        for (let k in array(r.to)) for (let id in list_names[k] ?? [k]) {
            if (!(id in seen)) { seen[id]=true; push(to,id); }
        }
        if (type(r.to)=='array' || length(to)>1) r.to=to;
        else if (length(to)) r.to=to[0];
        refs(r,'for',client_names); refs(r,'out',out_names);
        let name=base,n=1;
        while (name in rule_used || ((n>1 || !src) && name in reserved)) {
            const tail=' ('+(++n)+')';
            name=clip_label(base,31-length(tail))+tail;
        }
        rule_used[name]=true;
        note('rule',preview_label(name) ?? fallback,name===r.name ? 'kept' : 'changed',name===r.name ? 'rule_name_kept' : 'rule_name_adjusted');
        r.name=name;
    }
    for (let k in keys(data.dns?.upstreams ?? {})) refs(data.dns.upstreams[k],'out',out_names);
    note('configuration','rules','kept','ordered_rules');
    if (data.lan) note('configuration','lan','kept','lan_devices');
    if (data.dns || length(data.rules)) note('configuration','policies','kept','effective_policies');
    note('configuration','zm','skipped','zm_automation');
    note('configuration','selections','skipped','zm_selection_state');
    if (length(keys(urls))) note('configuration','subscriptions','changed','refresh_manual');
    if (length(keys(urls)) && length(filter(values(outputs),o=>o.nodes && o.subscription in urls)))
        note('configuration','subscription_filters','changed','verify_node_indices_before_refresh');
    for (let f in keys(files)) if (!safe_rel(f) || fs.lstat(p.base+'/'+f)) stop('configuration','files','file_conflict');
    return {data,files,urls,items,inputs,checks,blocked,warp:keys(warp_if)};
};
