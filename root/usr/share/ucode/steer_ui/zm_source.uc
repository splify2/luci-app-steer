'use strict';
import * as fs from 'fs';
import {decode,local_text,MiB,safe_rel} from 'steer_ui.platform';

// ZapretManager stl_spec_whose(): nonempty YAML wins; the quoted names below
// are its JSON ownership signature. Require valid JSON before offering a writer.
const signature=/"(zm_(warp[0-9]*|vpn[0-9]*|if[0-9]*|direct)|zmv[0-9]*_[A-Za-z0-9]+)"/;
export function zm_source(p) {
    if (!p.trustedBase()) return {source:'unverified'};
    if (fs.lstat(p.base+'/spec.yaml')) return {source:'yaml'};
    if (!fs.lstat(p.base+'/spec.json')) return {source:'none'};
    const path=p.target('spec.json'), raw=path ? local_text(path) : null;
    if (raw===null) return {source:'unverified'};
    const spec=decode(raw);
    if (type(spec)!='object' || !match(raw,signature)) return {source:'foreign_json'};
    return {source:'zm',spec,raw,path};
};
export function zm_paths(p) {
    return p.zm ?? {state:'/etc/zm-steer', share:'/usr/share/zm-redbtn', lists:'/opt/zapret-manager-luci/lists',
        warpOwn:'/etc/zm-warp-own.conf', backend:'/opt/zapret-manager-luci/backend.sh', autoOff:'/opt/zapret-manager-luci/state/st.subauto.off',
        cron:'/etc/crontabs/root', hook:'/etc/hotplug.d/iface/95-zm-steer', jobs:'/tmp/zapret-manager-luci'};
};
// Never follow a symlink into an unrelated local file. No request supplies paths.
export function zm_file(p,path,max) {
    const st=fs.lstat(path);
    if (st?.uid!==p.owner || (st.mode & 18)) return null;
    const data=local_text(path,max ?? MiB);
    return data!==null && length(data)===st.size ? data : null;
};
export function below(root,path) {
    return type(path)=='string' && index(path,root+'/')===0 && safe_rel(substr(path,length(root)+1));
};
export function zm_busy(p) {
    const z=zm_paths(p), dir=z.jobs;
    for (let name in fs.lsdir(dir) ?? []) {
        if (!match(name,/^steer([_.-][a-zA-Z0-9_.-]+)?\.pid$/)) continue;
        const pid=trim(zm_file(p,dir+'/'+name,32) ?? '');
        if (!match(pid,/^[1-9][0-9]{0,8}$/) || !fs.lstat('/proc/'+pid)) continue;
        const log=fs.lstat(dir+'/'+replace(name,/\.pid$/,'.log'));
        // A missing/unreadable/oversize log cannot prove the job finished.
        if (log?.type!='file' || !match(zm_file(p,dir+'/'+replace(name,/\.pid$/,'.log'),MiB) ?? '',/(^|\n)__DONE__/)) return true;
    }
    if (length(filter(fs.lsdir(p.base) ?? [],name=>match(name,/^spec\.json\.zm\./)))) return true;
    // Some ZM tasks (notably cron_restart and sub_ping_tick) run inline,
    // without a job PID file, and can already be past their ownership check.
    if (fs.lstat(z.backend)) for (let pid in fs.lsdir('/proc') ?? []) {
        if (!match(pid,/^[0-9]+$/)) continue;
        const argv=split(fs.readfile('/proc/'+pid+'/cmdline',4096) ?? '',chr(0));
        const i=index(argv,z.backend);
        if (i>=0 && argv[i+1]=='steer_action' && index(['cron_restart','sub_ping_tick','wfix_tick','mqfix_tick','masque_cron','tun_up'],argv[i+2])>=0) return true;
    }
    return false;
};
