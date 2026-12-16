'use strict';
import * as fs from 'fs';
import {decode,fail} from 'steer_ui.platform';
import {locked} from 'steer_ui.apply';
import {mode,plugins,source} from 'steer_ui.read';

export const signatures={recheck_status:{},recheck_catalog:{scope:'',label:''},recheck_forget:{output:''},
    recheck_set:{enabled:false,wan:'',strict:false,persist:false,watch_active:false,cache_limit:0,
        family_limit:0,predict_limit:0,resources:[],catalog_priors:false,catalog_label:''}};
export const missing=()=>fail('not_installed','ReCheck не установлен. Он ставится плагином steer');
export const unavailable=()=>fail('recheck','Не удалось получить ответ от ReCheck.');
const scopes=['TCP','GV','UDP','RKN'];
function clean(s,max) { return type(s)=='string' && length(s)<=max && index(s,chr(0))<0 && !match(s,/[[:cntrl:]]/); }
function iface(s) { return clean(s,256) && !!length(s) && !match(s,/[^a-zA-Z0-9_-]/); }
function output_name(n) {
    return clean(n,63) && !!length(n) && n!='.' && n!='..' && !match(n,/^-|[^A-Za-z0-9_.-]/);
}
function valid(k,v) {
    switch (k) {
    case 'output': return output_name(v);
    case 'wan': return type(v)=='string' && index(v,chr(0))<0 && !match(v,/[^A-Za-z0-9_-]/);
    case 'scope': return index(scopes,v)>=0;
    case 'catalog_label': case 'label': return clean(v,256);
    case 'cache_limit': case 'family_limit': case 'predict_limit': return type(v)=='int' && (v==0 || v>=16 && v<=2147483647);
    case 'resources': return type(v)=='array' && length(v)<=4 && !length(filter(v,u=>
        !clean(u,500) || !match(u,/^https:\/\//) || match(u,/[^A-Za-z0-9:\/._~%?=&+@!$'()*,;#-]/)));
    default: return type(v)=='bool';
    }
}
function number(s) { return type(s)=='string' && !!match(s,/^[0-9]+$/); }
function host(s) { return clean(s,253) && !match(s,/[^a-zA-Z0-9.-]/); }
function addr(s) { return clean(s,45) && length(s) && !match(s,/[^a-fA-F0-9:.]/); }
// DPI7: one line per entry. DPI8 prefixes entries with E and adds F/P records.
// Keep only display fields; never return the snapshot, history, or log lines.
function memory(text) {
    const groups={}, rows=[], lines=split(substr(text ?? '',0,262144),'\n');
    const h=match(shift(lines),/^DPI[78] ([0-9]+)$/);
    if (h) for (let line in lines) {
        const f=split(trim(line),/\s+/); if (f[0]=='E') shift(f);
        if (!number(f[0]) || !addr(f[7]) || !host(f[8]) || !number(f[10]) || +f[10]>8) continue;
        const learned=f[11+5*(+f[10])+18]; if (!number(learned)) continue;
        const name=f[8]=='-' ? '' : f[8], ip=f[7];
        const transport=f[3]=='6' ? 'TCP' : f[6]=='3' ? 'STUN' : f[6]=='4' ? 'Discord' : 'QUIC';
        const key=(name||ip)+'|'+transport;
        if (!(key in groups)) { groups[key]={host:name,transport,ips:[],mods:[],confirmed:false,until:0}; push(rows,groups[key]); }
        const g=groups[key]; if (index(g.ips,ip)<0) push(g.ips,ip);
        for (let i=0;i<+f[10];i++) { const k=f[11+i*5]; if (number(k) && index(g.mods,+k)<0) push(g.mods,+k); }
        g.confirmed ||= f[1]=='1'; g.until=max(g.until,+f[0],+learned);
    }
    return {saved:h ? +h[1] : 0,sites:rows};
}
function events(text) {
    const rows=[];
    for (let line in split(text ?? '', '\n')) {
        const m=match(line,/^([0-9:]+) event=([a-z-]+) .*host=([^ ]*) ip=([^ ]+) port=([0-9]+)/);
        if (m && host(m[3]) && addr(m[4])) unshift(rows,{time:m[1],kind:m[2],host:m[3]=='-'?'':m[3],ip:m[4]});
    }
    return slice(rows,0,80);
}
function project(method,r) {
    if (r?.ok!==true) {
        // Do not echo arbitrary upstream errors (may contain URLs).
        if (r?.error=='Включён ReCheck в splify2 — два перехвата сразу не работают. Выключите один из них.') return fail('conflict',r.error);
        if (r?.error=='Движок не установлен') return missing();
        return fail('recheck','ReCheck не выполнил запрос.');
    }
    if (method=='catalog') {
        if (index(scopes,r.scope)<0 || !clean(r.revision,64) || !match(r.revision,/^[a-fA-F0-9]+$/) ||
            type(r.provider_hint)!='bool' || type(r.families)!='array' || length(r.families)>32 ||
            length(filter(r.families,s=>!clean(s,32) || !match(s,/^[a-z0-9+-]+$/))) ||
            type(r.first_base_recipe)!='int' || index(['none','global','provider'],r.first_base_source)<0) return unavailable();
        return {ok:true,scope:r.scope,revision:r.revision,provider_hint:r.provider_hint,
            families:r.families,first_base_recipe:r.first_base_recipe,first_base_source:r.first_base_source};
    }
    if (method!='status') return {ok:true};
    if (r.installed===false) return missing();
    if (r.installed!==true) return unavailable();
    const out={ok:true,mode:'standalone',installed:true,...memory(r.state),events:events(r.events),resource_count:length(r.resources ?? []),
        interfaces:filter(r.interfaces ?? [],iface)};
    for (let k in ['running','enabled','strict','persist','watch_active','catalog_priors','conflict','table']) out[k]=r[k]===true;
    for (let k in ['cache_limit','family_limit','predict_limit','queue','watch_queue','queued','watched']) out[k]=type(r[k])=='int' ? r[k] : 0;
    for (let k in ['version','wan','wan_dev','lan_devs','catalog_label']) out[k]=clean(r[k],256) ? r[k] : '';
    return out;
}
function pick(obj,fields) {
    const r={}; for (let k in fields) if (obj && k in obj) r[k]=obj[k]; return r;
}
function preset_score(x) {
    if (type(x)!='object') return null;
    const name=type(x.name)=='string' && match(x.name,/^[a-z0-9+-]{1,32}$/) ? x.name : null;
    const n=k=>type(x[k])=='int' && x[k]>=0 ? x[k] : null;
    return {name,ok:n('ok') ?? 0,total:n('total') ?? 0,at:n('at') ?? 0,
        direct:n('direct'),dead:n('dead'),hosts:n('hosts'),no_bypass:x.no_bypass===true,
        freeze_checked:type(x.freeze_checked)=='bool' ? x.freeze_checked : null};
}
// Background preset selection (ReCheck 0.3.3+): only known fields, names from the engine catalog.
function presets(x) {
    if (type(x)!='object' || index(['disabled','idle','dns','sites','youtube','cdn','quic-sites','quic-youtube'],x.phase)<0) return null;
    const q=type(x.quic)=='object' ? {sites:preset_score(x.quic.sites),youtube:preset_score(x.quic.youtube)} : null;
    return {phase:x.phase,running:x.running===true,sites:preset_score(x.sites),youtube:preset_score(x.youtube),cdn:preset_score(x.cdn),quic:q};
}
function plugin_status(p,s) {
    const outputs={}, cfg=s.spec.outputs ?? {};
    const names=filter(keys(cfg),n=>cfg[n]?.kind=='recheck');
    const status=length(names) ? p.ctl('status') : null;
    const live=status?.code===0 ? decode(status.stdout)?.outputs : null;
    for (let n in names) {
        const o=live?.[n]?.kind=='recheck' ? live[n] : null;
        const row=outputs[n]={...pick(o,['up','queue','watch_queue']),...pick(o?.plugin?.state,['pid','ready','epoch','interface'])};
        if (!output_name(n)) continue;
        const r=p.recheckCli('recheck-info',n), info=decode(r.text);
        if (r.code===124 || r.code===137 || (info?.ok===false && info.code=='unavailable')) { row.info_error='unavailable'; continue; }
        if (info?.ok===false && info.code=='not_running') { row.info_error='not_running'; continue; }
        if (r.code!==0 || info?.output!==n || info.ok===false) continue;
        for (let k in ['pid','ready','epoch','interface','saved_at']) if (k in info) row[k]=info[k];
        if (type(info.counters)=='object') row.counters=pick(info.counters,['prefix_packets','watch_packets','verdicts','probes']);
        if (type(info.sites)=='array') row.sites=map(info.sites,x=>pick(x,['target','proto','addresses','recipe','state','until']));
        const pr=presets(info.presets); if (pr) row.presets=pr;
        if (type(info.events)=='array') row.events=map(slice(info.events,0,80),x=>pick(x,['at','target','kind','text']));
    }
    return {ok:true,mode:'plugin',outputs};
}
function plugin_call(p,method,a) {
    if (method!='status' && method!='forget') return fail('unsupported','Настройки плагина меняются в спеке steer.');
    const s=source(p); if (!s.spec) return fail('no_source',s.spec_error);
    if (method=='status') return plugin_status(p,s);
    if (!a.output || s.spec.outputs?.[a.output]?.kind!='recheck') return fail('invalid_args','Нужен выход ReCheck из текущей спеки.');
    if (mode(p,s)[0]!='write') return fail('readonly','Запись в режиме просмотра недоступна.');
    return locked(p,()=>{
        if (p.rev()!==s.rev) return fail('conflict','Спека изменилась. Обновите страницу.');
        const r=p.recheckCli('recheck-forget',a.output), data=decode(r.text);
        if (data?.ok===false && data.code=='not_running') return fail('not_running','Выход ReCheck не запущен.');
        if (r.code===124 || r.code===137 || (data?.ok===false && data.code=='unavailable'))
            return fail('unavailable','Движок ReCheck недоступен.');
        return r.code===0 && data?.ok===true ? {ok:true} : unavailable();
    });
}
// Returns an immediate error or an ubus.deferred. Only the latter replies via callback.
export function proxy(p) {
    let writing=false;
    return (name,args,reply)=>{
        const method=substr(name,8), a={};
        for (let k in keys(args)) {
            if (k=='ubus_rpc_session') continue;
            if (!(k in signatures[name]) || !valid(k,args[k])) return fail('invalid_args','Проверьте параметры ReCheck.');
            a[k]=args[k];
        }
        if (method=='catalog' && !a.scope || method=='set' && !length(keys(a))) return fail('invalid_args','Не указаны параметры ReCheck.');
        const write=method=='set' || method=='forget';
        const inventory=fs.stat(p.cli) ? plugins(p) : {};
        if (inventory==null) return unavailable(); // Unknown owner: never send a mutation to the other service.
        if ('recheck' in inventory) return plugin_call(p,method,a);
        if ('output' in a) return fail('invalid_args','У самостоятельной службы нет именованных выходов.');
        const objects=p.objects(); if (type(objects)!='array') return unavailable();
        if (index(objects,'recheck')<0) return missing();
        if (write) {
            if (mode(p,source(p))[0]!='write') return fail('readonly','Запись в режиме просмотра недоступна.');
            if (writing) return fail('busy','ReCheck уже применяет изменения.');
            writing=true;
        }
        try {
            const result=p.recheck(method,a,(code,r)=>{
                if (write) writing=false;
                let out; try { out=code===0 ? project(method,r) : unavailable(); } catch (_) { out=unavailable(); }
                reply(out);
            });
            if (write && type(result)=='object') writing=false;
            return result;
        } catch (_) { if (write) writing=false; return unavailable(); }
    };
};
