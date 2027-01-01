'use strict';
import * as fs from 'fs';
import {decode,fail,local_text} from 'steer_ui.platform';
import {inventory,plugin_id,private_dir,trusted_dir} from 'steer_ui.plugin_catalog';

// Only the kernel-generated token selects a directory. No argv fragment is shell source.
function token(s) { return type(s)=='string' && length(s)==36 && index(s,chr(0))<0 && !!match(s,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/); }
function err(code,message) { return {ok:false,state:'failed',code,message,log_tail:message}; }
// A byte-capped tail can start in the middle of a UTF-8 character.
function tail(s,n) {
    if (type(s)!='string') return '';
    s=substr(s,-n); let start=0;
    while (start<length(s) && (ord(s,start) & 192)==128) start++;
    return substr(s,start);
}
function clean(s) {
    return trim(join('\n',map(split(tail(s,4096),'\n'),line=>replace(line,/[[:cntrl:]]/g,' '))));
}
export function migration_hint(v) {
    return v?.code==='plugin.lib_abi_breaks' || v?.plugin_code==='plugin.lib_abi_breaks'
        ? {plugin_code:'plugin.lib_abi_breaks',action:'plugin_migrate'} : {};
};
function refusal(v,rc) {
    const code=type(v?.code)=='string' ? v.code : 'plugin_failed', msg=clean(v?.error);
    if (rc==124 || rc==137) return err('timeout','Истекло время операции. Перед повтором обновите состояние плагинов.');
    if (code=='plugin.busy') return err(code,'Менеджер плагинов занят другим запросом.');
    if (code=='plugin.lib_abi_breaks') return {...err(code,'Несовместимый ABI библиотеки. Выполните steer plugin migrate.'),action:'plugin_migrate'};
    if (code=='plugin.no_space_root' || code=='plugin.no_space_tmp') return err(code,'Нет места для установки плагина.');
    if (code=='plugin.archive_download' || code=='plugin.index_download') return err(code,'Не удалось скачать данные: проверьте сеть и доступность репозитория.');
    if ((code=='plugin.package_failed' || code=='plugin.packages_failed' || code=='plugin.net_and_seed') && match(lc(msg),/could not lock|unable to lock|failed to lock|resource temporarily unavailable/)) return err(code,'Пакетный менеджер занят. Повторите позже.');
    if (code=='plugin.needed_by_outputs') return {...err('in_use','Плагин нужен выходам текущей спеки.'),detail:clean(v.args?.outputs)};
    return err(code,substr(msg,0,2048) || 'Менеджер не подтвердил выполнение операции. Обновите состояние плагинов.');
}
function receipt(p,job) {
    if (!token(job)) return fail('invalid_args','Некорректный номер задания.');
    const dir=p.runtime+'/'+job, meta=trusted_dir(p,p.runtime) && trusted_dir(p,dir) ? decode(local_text(dir+'/request',256)) : null;
    if (!meta || !plugin_id(meta.id)) return fail('job_not_found','Задание не найдено или срок его хранения истёк.');
    const update=meta.op=='update_run', progress=update ? decode(local_text(dir+'/step',1024)) : null;
    const step=progress?.step ?? 'download';
    const lost=message=>({...err('job_lost',message),...(meta.op=='core_install' ? {phase:'failed'} : {}),...(update ? {step} : {})});
    const readrc=()=>local_text(dir+'/rc',8);
    let rc=readrc();
    if (rc==null) {
        const fp=fs.open(dir+'/lease','re'); if (!fp) return lost('Не удалось прочитать замок задания.');
        const ended=fp.lock('xn'); fp.close();
        if (!ended && update) {
            const message=progress?.message || 'Подготовка обновления.';
            return {ok:true,state:'running',step,message,log_tail:message};
        }
        if (!ended && meta.op=='core_install') {
            const step=decode(local_text(dir+'/step',1024));
            const message=step?.message || 'Подготовка установки steer-core.';
            return {ok:true,state:'running',phase:step?.phase || 'download',message,log_tail:message};
        }
        if (!ended && meta.op=='awg_install') return {ok:true,state:'running',log_tail:local_text(dir+'/step',256) || 'Подготовка установки AmneziaWG.'};
        const label={migrate:'Совместное обновление плагинов',update_all:'Обновление плагинов',update:'Обновление '+meta.id,install:'Установка '+meta.id,remove:'Удаление '+meta.id,adblock:'Обновление списков рекламы'};
        if (!ended) return {ok:true,state:'running',log_tail:clean(local_text(dir+'/log',4096)) || label[meta.op]};
        rc=readrc(); if (rc==null) return lost('Задание прервано. Обновите состояние панели.');
    }
    const v=decode(local_text(dir+'/out',32768)), log=clean(local_text(dir+'/log',4096));
    // Never return package-manager output, redirect URLs, or worker diagnostics.
    if (update) {
        // Read progress again in case the worker finished while we checked the lease.
        const finalStep=decode(local_text(dir+'/step',1024))?.step ?? step;
        if (rc=='0\n' && v?.ok===true) return {ok:true,state:'done',step:finalStep,message:v.message,log_tail:v.message,...migration_hint(v)};
        return {...(v?.ok===false ? err(v.code,v.message) : err('update_interrupted','Обновление прервано или истекло время ожидания.')),step:finalStep,...migration_hint(v)};
    }
    if (meta.op=='core_install') {
        if (rc=='0\n' && v?.ok===true) return {ok:true,state:'done',phase:'done',message:v.message,log_tail:v.message};
        return {...(v?.ok===false ? err(v.code,v.message) : err('core_interrupted','Установка steer-core прервана.')),phase:'failed'};
    }
    if (meta.op=='awg_install') {
        if (rc=='0\n' && v?.ok===true) return {ok:true,state:'done',log_tail:'Модуль AmneziaWG загружен.'};
        if (v?.ok===false && type(v.message)=='string') return err(v.code,v.message);
        return err('awg_interrupted','Установка AmneziaWG прервана или истекло время ожидания.');
    }
    let res;
    if (rc=='0\n' && v?.ok===true) {
        let version=v.id===meta.id ? v.version : null;
        for (let r in (v.installed ?? [])) if (r.id===meta.id) version=r.version;
        res={ok:true,state:'done',...(type(version)=='string' ? {version} : {}),log_tail:log || 'Готово.'};
    } else res=refusal(v,int(rc));
    if (type(v?.updated)=='array') {
        res.updated=[];
        for (let r in v.updated) if (plugin_id(r?.id) && type(r.version)=='string')
            push(res.updated,{id:r.id,version:r.version,old:r.old ?? null});
    }
    if (!res.ok && log) res.log_tail=tail(log,4095-length(res.message))+'\n'+res.message;
    return res;
}
export function plugin_job(p,a) { return receipt(p,a?.job); };
// Invalid active metadata never authorizes another write.
export function active_job(p) {
    const path=p.runtime+'/active'; if (!trusted_dir(p,p.runtime) || !fs.lstat(path)) return null;
    const job=local_text(path,36), r=receipt(p,job);
    if (!r.state) return {error:fail('jobs_io','Повреждена запись активного задания.')};
    if (r.state!='running') return null;
    return {job,...decode(local_text(p.runtime+'/'+job+'/request',256))};
};
// All publishers share this lock even when /etc/steer does not exist yet.
export function job_lock(p,fn) {
    if (!private_dir(p,p.runtime)) return fail('jobs_io','Недоступен закрытый каталог заданий.');
    const lock=fs.open(p.runtime+'/jobs.lock','ae',384);
    if (!lock?.lock('x')) { lock?.close(); return fail('jobs_io','Не удалось заблокировать запуск задания.'); }
    let r; try { r=fn(); } catch (_) { r=fail('jobs_io','Не удалось запустить задание.'); }
    lock.close(); return r;
};
export function job_conflict(p,op,id) {
    const active=active_job(p);
    return active ? active.error ?? (active.op===op && active.id===id ?
        {ok:true,job:active.job} : fail('busy','Другая запись ещё выполняется.')) : null;
};
function blocked(spec,row) {
    const outputs='outputs' in spec ? spec.outputs : {}, names=[];
    if (type(row.kinds)!='array' || row.state=='failed' || (type(outputs)!='array' && type(outputs)!='object'))
        return fail('unverified','Не удалось проверить виды плагина и выходы спеки.');
    for (let key in (type(outputs)=='array' ? map(outputs,(v,i)=>i) : keys(outputs))) {
        const o=outputs[key], name=type(outputs)=='array' ? o?.name : key, k=o?.kind;
        if (type(name)!='string' || type(k)!='string') return fail('unverified','Не удалось определить имя или вид выхода.');
        if (index(row.kinds,k)>=0 || index(row.kinds,k=='tunnel' ? 'tunnel:'+(o.protocol ?? 'vless') : 'tunnel:'+k)>=0) push(names,name);
    }
    return length(names) ? fail('in_use','Плагин нужен выходам текущей спеки.',join(', ',names)) : null;
};
function prune(p) {
    const prev=local_text(p.runtime+'/active',36);
    const dirs=filter(fs.lsdir(p.runtime) ?? [],s=>token(s) && s!=prev);
    if (length(dirs)<15) return;
    sort(dirs,(a,b)=>fs.stat(p.runtime+'/'+a).mtime-fs.stat(p.runtime+'/'+b).mtime);
    for (let id in slice(dirs,0,length(dirs)-14)) {
        const dir=p.runtime+'/'+id;
        for (let f in ['rc','pending','out','log','lease','request','part','nextlog','step','step-next','VERSION']) fs.unlink(dir+'/'+f);
        fs.rmdir(dir);
    }
};
// ucode has no fork/exec primitive. The constant shell only detaches, drains two
// bounded streams and publishes exit status last. `timeout` owns the command's
// process group; ulimit -f on a package manager would truncate installed files.
const supervise=`(
    umask 077
    dir=$1; seconds=$2; restart=$3; shift 3
    : >"$dir/log"
    { { /usr/bin/timeout -k 2 "$seconds" "$@"; echo "$?" >"$dir/pending"; } | tail -c 32768 >"$dir/out"; } 2>&1 |
    while dd bs=4096 count=1 of="$dir/part" 2>/dev/null && [ -s "$dir/part" ]; do
        cat "$dir/log" "$dir/part" | tail -c 4096 >"$dir/nextlog" && mv "$dir/nextlog" "$dir/log" || exit 1
    done
    rm -f "$dir"/*.apk "$dir"/*.ipk
    if mv "$dir/pending" "$dir/rc" && [ -n "$restart" ] &&
       read -r rc <"$dir/rc" && [ "$rc" = 0 ]; then
        # reload, не restart: rpcd на SIGHUP перезапускает себя с сохранением сессий LuCI — человек остаётся в системе.
        (sleep 2; exec "$restart" reload) &
    fi
) </dev/null >/dev/null 2>&1 &`;
// Caller holds jobs.lock.
function launch(p,op,id,argv,restart) {
    prune(p);
    const job=trim(fs.readfile('/proc/sys/kernel/random/uuid') ?? ''), dir=p.runtime+'/'+job;
    if (!token(job) || !fs.mkdir(dir,448)) return fail('jobs_io','Не удалось создать задание.');
    // Not CLOEXEC: the detached supervisor owns this flock from before publication
    // through rc/rename, even across a restart of rpcd. No PID reuse or clock leases.
    const lease=fs.open(dir+'/lease','a',384); let ok=false;
    try {
        if (lease?.lock('xn') && fs.writefile(dir+'/request',sprintf('%J',{op,id})) && fs.writefile(p.runtime+'/next',job)==36 && fs.rename(p.runtime+'/next',p.runtime+'/active')) {
            if (op=='awg_install' || op=='core_install' || op=='update_run') push(argv,dir);
            const seconds=op=='update_run' ? p.updateSeconds : op=='warp_zm' ? p.jobSeconds*2 : p.jobSeconds; // разведка WARP последовательная, до ~15 минут
            ok=system(['/bin/sh','-c',supervise,'steer-ui',dir,''+seconds,restart ?? '',...argv])===0;
        }
    } catch (_) { ok=false; }
    lease?.close();
    return ok ? {ok:true,job} : fail('jobs_io','Не удалось запустить задание.');
};
export function start_job(p,spec,op,id) {
    if (!plugin_id(id)) return fail('invalid_args','Недопустимый идентификатор плагина.');
    if (!private_dir(p,p.runtime)) return fail('jobs_io','Недоступен закрытый каталог заданий.');
    const active=active_job(p);
    if (active) return active.error ?? (active.id===id && active.op===op ? {ok:true,job:active.job} : fail('busy','Другая операция с плагином ещё выполняется.'));
    const inv=inventory(p,id); if (!inv) return fail('unverified','Менеджер не вернул список установленных плагинов.');
    const row=inv.candidates[id]; if (!row) return fail('unavailable','Этого плагина нет в каталоге роутера.');
    if (op=='remove') {
        if (!row.installed) return fail('not_installed','Плагин не установлен.');
        const r=blocked(spec,inv.own[id]); if (r) return r;
    } else if (row.installed) return fail('already_installed','Плагин уже установлен.');
    const cmd=op=='remove' ? 'remove' : row.source=='seed' ? 'ensure' : 'install';
    return job_lock(p,()=>job_conflict(p,op,id) ?? launch(p,op,id,[p.cli,'plugin',cmd,id,'--json']));
};
// Manual update lets the manager re-evaluate old group rollbacks. Never edit state.json.
export function manage_plugins(p,cmd,args) {
    const named='id' in args;
    if (named && (cmd!='update' || !plugin_id(args.id))) return fail('invalid_args','Недопустимый идентификатор плагина.');
    const op=cmd=='update' && !named ? 'update_all' : cmd, id=named ? args.id : 'plugins';
    const argv=[p.cli,'plugin',cmd,...(named ? [id] : []),'--json'];
    return job_lock(p,()=>job_conflict(p,op,id) ?? launch(p,op,id,argv));
};
// Called by write() under the same lock as start_job. The active lease blocks apply.
export function start_awg_job(p) {
    return job_lock(p,()=>job_conflict(p,'awg_install','amneziawg') ?? launch(p,'awg_install','amneziawg',[p.awgWorker]));
};
// WARP как в ZM LuCI: поднять или убрать туннели suwarpN. Аргументы — только из белого списка api.uc.
export function start_warp_zm_job(p,args) {
    return job_lock(p,()=>job_conflict(p,'warp_zm','warp-zm') ?? launch(p,'warp_zm','warp-zm',[p.warpZmWorker,...args]));
};
// Блокировка рекламы: скачать списки и включить, обновить или выключить.
export function start_adblock_job(p,cmd) {
    return job_lock(p,()=>job_conflict(p,'adblock','adblock') ?? launch(p,'adblock','adblock',[p.adblockWorker,cmd]));
};
export function launch_core_job(p) { return launch(p,'core_install','steer-core',[p.coreWorker]); };
export function launch_update_job(p,target) {
    return launch(p,'update_run',target,[p.updateWorker,target],target=='ui' ? p.rpcdInit : null);
};
export function last_job(p,op) {
    if (!trusted_dir(p,p.runtime)) return null;
    const job=local_text(p.runtime+'/active',36), dir=p.runtime+'/'+job;
    return token(job) && trusted_dir(p,dir) && decode(local_text(dir+'/request',256))?.op==op ? job : null;
};
