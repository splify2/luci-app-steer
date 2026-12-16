'use strict';
import * as fs from 'fs';
import {reads,plugins,source,mode,panel_mode,core_error} from 'steer_ui.read';
import {fail,decode,local_text} from 'steer_ui.platform';
import {apply,locked,error} from 'steer_ui.apply';
import {transaction,put} from 'steer_ui.files';
import {subs,sub_set,refresh} from 'steer_ui.subs';
import {catalog,fetch_lists} from 'steer_ui.catalog';
import {start_job,plugin_job,manage_plugins} from 'steer_ui.plugin_jobs';
import {plugin_status} from 'steer_ui.plugin_catalog';
import {node_settings} from 'steer_ui.node_settings';
import {core_status,core_install} from 'steer_ui.core';
import {update_status,update_run} from 'steer_ui.update';
import {zm_scan,zm_preview,zm_apply,zm_undo} from 'steer_ui.zm_migrate';
import {awg_status,awg_install} from 'steer_ui.awg';
function bad() { return fail('invalid_args','Проверьте параметры запроса.'); }
function id(s) { return type(s)=='string' && length(s)<=63 && index(s,chr(0))<0 && !!match(s,/^[a-zA-Z0-9_]/) && !match(s,/[^a-zA-Z0-9_.-]/); }
function settings(p,name) {
    if (!id(name)) return bad();
    if (!(name in (plugins(p) ?? {}))) return fail('not_installed','Плагин не установлен.');
    const schema=p.schema(name); if (type(schema?.properties)!='object') return fail('no_settings','У плагина нет поддерживаемой схемы настроек.');
    const path=p.base+'/plugins/conf/'+name+'/settings.json';
    const values=fs.lstat(path) ? decode(local_text(path,262144)) : {};
    return type(values)=='object' ? {ok:true,settings:values,schema} : fail('settings','Файл настроек не читается.');
}
// Subset used by tgws/settings.schema.json. Reject unknown keys/types, never coerce.
// Returns null when valid, otherwise the offending key (or '' for the object itself).
function invalid_key(values,schema) {
    if (type(values)!='object' || length(sprintf('%J',values))>262144) return '';
    for (let k in keys(values)) {
        const s=schema.properties[k], v=values[k]; if (!s) return k;
        if (s.type=='boolean' && type(v)=='bool') continue;
        if (s.type!='array' || type(v)!='array' || s.items?.type!='string') return k;
        const seen={};
        for (let x in v) {
            if (type(x)!='string' || index(x,chr(0))>=0 || match(x,/[[:cntrl:]]/) || length(x)>(s.items.maxLength ?? 1024) || (s.items.pattern && !match(x,regexp(s.items.pattern))) || (s.uniqueItems && x in seen)) return k;
            seen[x]=true;
        }
    }
    return null;
}
function warp_settings(cur,values) {
    const policy=values?.registration_policy, props=cur.schema.properties.registration_policy?.properties;
    if (type(values)!='object' || length(keys(values))!=1 || type(policy)!='object' || !length(keys(policy)) ||
        type(props)!='object' || ('registration_policy' in cur.settings && type(cur.settings.registration_policy)!='object')) return null;
    for (let k in keys(policy)) {
        const s=props[k], v=policy[k];
        if (!s || index(['builtin_bootstrap','min_interval_s','router_max_24h','member_rotate_min_s','fallback'],k)<0) return null;
        if (s.type=='integer') {
            if (type(v)!='int' || ('minimum' in s && v<s.minimum) || ('maximum' in s && v>s.maximum)) return null;
        } else if (s.type=='boolean' ? type(v)!='bool' : s.type!='string' || type(v)!='string') return null;
        if (s.enum && index(s.enum,v)<0) return null;
    }
    return {...cur.settings,registration_policy:{...(cur.settings.registration_policy ?? {}),...policy}};
}
function set_plugin(p,a) {
    if (a.id!=='tgws' && a.id!=='warpbox') return bad();
    const cur=settings(p,a.id); if (!cur.ok) return cur;
    const values=a.id=='warpbox' ? warp_settings(cur,a.settings) : a.settings;
    if (!values || length(sprintf('%J',values))>(a.id=='warpbox' ? 8191 : 262143)) return bad();
    const badKey=a.id=='tgws' ? invalid_key(values,cur.schema) : null;
    if (badKey!==null) return fail('invalid_args',badKey ? sprintf('Настройка плагина «%s» не подходит под его схему — ничего не сохранено.',substr(badKey,0,63)) : 'Проверьте параметры запроса.');
    const tx=transaction(p), marker=p.base+'/.steer-ui-pending';
    let result,marked=false,unknown=false;
    try {
        const r=tx.stage('plugins/conf/'+a.id+'/settings.json');
        if (!put(r.tmp,sprintf('%J\n',values))) die('io');
        const journal=tx.scratch(p.base);
        if (!put(journal,sprintf('%J',tx.rows)) || !fs.rename(journal,marker)) die('io');
        marked=true; tx.install(r); unknown=true;
        const reply=p.ctl('reload');
        if (reply && type(reply.code)=='int') {
            unknown=false;
            if (reply.code===0 && !reply.error) result={ok:true};
            else result=fail('apply','Ядро отклонило настройки плагина.',reply.stderr);
        }
    } catch (_) { result=error('io'); }
    if (marked && !unknown) {
        if (!result?.ok && !tx.undo()) unknown=true;
        if (!unknown && !fs.unlink(marker)) unknown=true;
    }
    if (unknown) return error('unknown');
    tx.clean(); return result;
}
function select_member(p,spec,a) {
    if (!id(a.group)) return bad();
    const group=spec.outputs?.[a.group], pick=group?.pick ?? 'order';
    if (group?.kind!='group' || type(group.members)!='array' || index(['manual','order','latency'],pick)<0) return bad();
    if ('auto' in a) {
        if (a.auto!==true || 'member' in a || pick=='manual') return bad();
    } else if (!id(a.member) || index(group.members,a.member)<0) return bad();
    const v=p.ctl('select',[a.group,a.auto ? '--auto' : a.member]);
    return v?.code===0 && !v.error ? {ok:true} : core_error('select',v);
}
function warp(p,cmd,args) {
    if (index(['caps','status','action','job'],cmd)<0 || type(args)!='object') return bad();
    let words=[],input=null;
    if (cmd!='caps') { if (!id(args.out)) return bad(); push(words,args.out); }
    if (cmd=='job') {
        if (type(args.request_id)!='string' || length(args.request_id)!=32 || match(args.request_id,/[^a-f0-9]/)) return bad();
        push(words,args.request_id);
    }
    if (cmd=='action') {
        const caps=warp(p,'caps',{}); if (!caps.ok) return caps;
        const body={...args}; delete body.out;
        if (type(caps.reply?.actions)!='array' || index(caps.reply.actions,body.action)<0 || length(sprintf('%J',body))>8192) return bad();
        input=p.temp(p.base); if (!input) return error('io');
        if (!put(input,sprintf('%J',body))) { fs.unlink(input); return error('io'); }
    }
    const v=p.ctl('warp-'+cmd,words,input); if (input) fs.unlink(input);
    const reply=decode(v?.stdout);
    if (type(reply)!='object' || v.error) return core_error('warp',v);
    if (v.code!==0 || !reply.ok) {
        // Причина плагина (код и его текст) нужна человеку: «отклонил» без неё не объясняет, что делать.
        const why=type(reply.error?.message)=='string' ? substr(reply.error.message,0,300) : '', code=type(reply.error?.code)=='string' ? reply.error.code : '';
        return {...fail(code || 'warp','Плагин WARP отклонил запрос'+(why ? ': '+why : code ? ': '+code : '.'),why),reply};
    }
    const builtin=reply.registration_policy?.builtin_bootstrap;
    if (cmd=='caps' && type(builtin)=='bool' && !('bootstrap_profile' in reply))
        reply.bootstrap_profile=fs.lstat(p.base+'/warp/bootstrap.reg') ? 'file' : builtin ? 'builtin' : 'disabled';
    const repair=reply.repair, limit=repair?.max_attempts;
    // Older scheduled policies stop at the limit. Only the new policy schedules a daily retry.
    if (cmd=='status' && type(repair?.members)=='array' && type(limit)=='int' && limit>=1 && limit<=4 &&
        p.schema('warpbox')?.properties?.registration_policy?.properties?.builtin_bootstrap) {
        for (let r in repair.members) {
            if (type(r?.attempts)!='int' || r.attempts<0 || index(['running','waiting','paused'],r.state)<0) continue;
            if (!('stage' in r)) r.stage=min(limit,max(1,r.attempts+(r.state=='running' ? 0 : 1)));
            if (r.state=='waiting' && r.attempts>=limit && type(r.next_attempt_at)=='int' && !('daily_retry_at' in r))
                r.daily_retry_at=r.next_attempt_at;
        }
    }
    return {ok:true,reply};
}
// The cron worker shares apply's nonblocking flock, plugin-job and mode checks.
export function scheduled(p) {
    if (!fs.lstat(p.base+'/ui-subs.json')) return {ok:true,changed:0};
    return locked(p,()=>{
        const s=source(p); return mode(p,s)[0]=='write' ? refresh(p,s.spec,null,s.rev) : error('readonly');
    });
};
export function api(p) {
    const r=reads(p);
    function write(fn,pluginStart) { return locked(p,()=>{
        const s=source(p); return mode(p,s)[0]=='write' ? fn(s.spec,s.rev) : error('readonly');
    },pluginStart); }
    return {...r,zm_migrate_scan:()=>zm_scan(p),zm_migrate_preview:()=>zm_preview(p),
        zm_migrate_apply:a=>zm_apply(p,a),zm_migrate_undo:a=>zm_undo(p,a),core_status:()=>core_status(p),core_install:()=>core_install(p),
        update_status:a=>update_status(p,a),update_run:a=>update_run(p,a),awg_status:()=>awg_status(p),
        awg_install:()=>!p.trustedBase() ? error('readonly') : locked(p,()=>panel_mode(p,source(p))[0]=='write' ? awg_install(p) : error('readonly'),true),
        select:a=>write(spec=>select_member(p,spec,a)),plugin_job:a=>plugin_job(p,a),
        plugin_install:a=>write(spec=>start_job(p,spec,'install',a.id),true),
        plugin_remove:a=>write(spec=>start_job(p,spec,'remove',a.id),true),
        plugin_status:()=>plugin_status(p),
        node_settings:a=>node_settings(p,a),
        plugin_update:a=>write(()=>manage_plugins(p,'update',a ?? {}),true),
        plugin_migrate:a=>write(()=>manage_plugins(p,'migrate',a ?? {}),true),
        catalog:()=>catalog(p),plugin_get:a=>settings(p,a.id),apply:a=>apply(p,a),
        warp:a=>a.cmd=='action' ? write(()=>warp(p,a.cmd,a.args ?? {})) : warp(p,a.cmd,a.args ?? {}),
        subs:()=>{ const s=source(p); return s.spec ? subs(p,s.spec) : fail('no_source',s.spec_error); },
        sub_set:a=>write(spec=>sub_set(p,spec,a)), sub_refresh:a=>write((spec,rev)=>refresh(p,spec,a ?? {},rev)),
        fetch_lists:()=>write(spec=>fetch_lists(p,spec)),plugin_set:a=>write(()=>set_plugin(p,a)),
        engine:a=>index(['start','stop','restart'],a.action)<0 ? bad() : write(()=>{
            const running=p.engine('running')===0;
            if ((a.action=='start' && running) || (a.action=='stop' && !running)) return {ok:true,running};
            return p.engine(a.action)===0 ? {ok:true,running:p.engine('running')===0} : fail('engine','Служба Steer отклонила команду.');
        })};
};
