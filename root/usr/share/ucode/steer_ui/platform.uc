'use strict';
import * as fs from 'fs';
import * as ubus from 'ubus';

export const MiB = 1048576;
export function decode(s) { try { return json(s); } catch (_) { return null; } };
export function fail(code, message, detail) {
    return {ok:false, code, message, ...(detail ? {detail:substr(detail,0,4096)} : {})};
};
function quote(s) {
    if (type(s) != 'string' || index(s, chr(0)) >= 0) die('invalid word');
    return "'" + replace(s, /'/g, "'\\''") + "'";
};
// All executable names/options are chosen by the adapter. Every word, including
// a subscription URL, is independently quoted; no shell source comes from ubus.
function run(argv, input, seconds, fileLimit, output, privateFiles) {
    let cmd = join(' ', map(argv, quote));
    if (fileLimit) cmd = 'ulimit -f ' + (fileLimit===true ? 16384 : fileLimit) + ' || exit 1; exec ' + cmd;
    if (privateFiles) cmd = 'umask 077; exec ' + cmd;
    const redirect=output==='discard' ? ' >/dev/null 2>&1' : output==='stderr' ? ' 2>&1 >/dev/null' : output==='stdout' ? ' 2>/dev/null' : ' 2>&1';
    const proc = fs.popen('exec /usr/bin/timeout -k 1 ' + (seconds ?? 5) + ' /bin/sh -c ' + quote(cmd) + ' <' + quote(input ?? '/dev/null') + redirect, 'r');
    if (!proc) return {code:-1};
    const text = proc.read(MiB+1), code = proc.close();
    return {code, text:length(text)<=MiB ? text : null};
};
export function local_text(path, max) {
    max ??= MiB;
    const st = fs.lstat(path);
    if (st?.type != 'file' || st.size > max || fs.realpath(path) != path) return null;
    return fs.readfile(path,max+1);
};
export function safe_rel(path) {
    if (type(path)!='string' || length(path)>255 || index(path,chr(0))>=0) return false;
    for (let part in split(path,'/'))
        if (!length(part) || !match(part,/^[A-Za-z0-9_-]/) || match(part,/[^a-zA-Z0-9_.-]/)) return false;
    return true;
};
export function https(url) {
    return type(url)=='string' && length(url)<=4096 && index(url,chr(0))<0 && !match(url,/[[:space:][:cntrl:]\\]/) && !!match(url,/^https:\/\/(\[[a-fA-F0-9:]+\]|[a-zA-Z0-9.-]+)(:[0-9]{1,5})?([\/?#]|$)/);
};
export function bus(object, method, args) {
    const conn = ubus.connect();
    if (!conn) return null;
    let result;
    try { result = object ? conn.call(object,method,args ?? {}) : conn.list(); } catch (_) { result=null; }
    conn.disconnect(); return result;
};
function apk_state() {
    // apk 3 checks local installed providers too. First check the database can be opened;
    // the packages are queried individually so code 1 means that one package is absent.
    if (fs.stat('/lib/apk/db/installed')?.type != 'file') return null;
    // A successful installed-only listing, which must not be empty on a router, is stronger.
    const installed = run(['/usr/bin/apk','--no-network','--repositories-file','/dev/null','info']);
    if (installed.code != 0 || !installed.text) return null;
    let uncertain = false;
    for (let name in ['splify2', 'luci-app-splify2']) {
        const result = run(['/usr/bin/apk','--no-network','--repositories-file','/dev/null','info','--installed',name]);
        if (result.code == 0 && result.text) return true;
        if (result.code != 1 || result.text != '') uncertain = true;
    }
    return uncertain ? null : false;
};

// Overrides are for local integration tests, never taken from RPC arguments.
export function adapter(opts) {
    const base=opts?.base ?? '/etc/steer', cli=opts?.cli ?? '/usr/sbin/steer', init=opts?.init ?? '/etc/init.d/steer';
    const owner=opts?.owner ?? 0;
    function trusted(dir) {
        const st=fs.lstat(dir);
        return st?.type=='directory' && st.uid===owner && !(st.mode & 18) && fs.realpath(dir)==dir;
    }
    function target(rel, dirs) {
        if (!safe_rel(rel) || !trusted(base)) return null;
        let parent=base;
        const parts=split(rel,'/'), leaf=pop(parts);
        for (let part in parts) {
            parent+='/'+part;
            if (dirs && !fs.lstat(parent) && fs.mkdir(parent,448)) push(dirs,parent);
            if (!trusted(parent)) return null;
        }
        const path=parent+'/'+leaf, st=fs.lstat(path);
        return !st || (st.type=='file' && st.uid===owner && !(st.mode & 18)) ? path : null;
    }
    function temp(dir) {
        const r=run([opts?.mktemp ?? '/bin/mktemp',dir+'/.steer-ui.XXXXXXXX']);
        return r.code===0 ? trim(r.text) : null;
    }
    function sha(path) {
        if (fs.lstat(path)?.type!='file') return null;
        const r=run([opts?.sha ?? '/bin/busybox', ...(opts?.sha ? [] : ['sha256sum']),path]);
        return r.code===0 ? 'sha256:'+split(r.text,' ')[0] : null;
    }
    function ctl(cmd, args, stdin, seconds) {
        const r=run([cli,'ctl','--socket',base+'/steer.sock',cmd,...(args ?? [])],stdin,seconds ?? (cmd=='apply' || cmd=='reload' ? 20 : 10));
        const v=decode(r.text);
        if (v?.v===1 && type(v.error)=='string' && !v.cmd) return v;
        // steer ctl maps remote nonzero statuses (e.g. validation code 2) to exit 1.
        return v?.v===1 && v.cmd===cmd && type(v.code)=='int' &&
            (v.code===0 ? r.code===0 : r.code===1 || r.code===v.code) ? v : null;
    }
    const curl=opts?.curl ?? '/usr/bin/curl', fetch=opts?.fetch ?? '/bin/uclient-fetch', wget=opts?.wget ?? '/usr/bin/wget';
    const executable=bin=>fs.stat(bin)?.type=='file' && fs.access(bin,'x');
    const fetchBin=()=>executable(fetch) ? fetch : executable(wget) ? wget : null;
    const downloader=()=>executable(curl) ? curl : fetchBin();
    function download(url,tmp,seconds) {
        if (!https(url) || type(seconds)!='int' || seconds<1) return false;
        const bin=downloader();
        if (!bin) return false;
        const argv=bin==curl
            ? [bin,'-q','--globoff','-fsSL','--proto','=https','--proto-redir','=https','--max-redirs','4','--max-time',''+seconds,'--max-filesize','8388608','-o',tmp,'--',url]
            : [bin,'-q','-T',''+seconds,'-O',tmp,'--',url];
        // One block of slack keeps a write clipped at the hard limit distinguishable
        // from a valid file of exactly 8 MiB, even if the client returns success.
        const r=run(argv,null,seconds+1,16385,'discard');
        const st=fs.lstat(tmp);
        if (r.code===0 && st?.type=='file' && st.size>0 && st.size<=8*MiB) return true;
        fs.unlink(tmp);
        return false;
    }
    function head(url) {
        if (!https(url)) return {code:1,text:'0'};
        const bin=downloader();
        if (!bin) return {code:127,text:'0'};
        if (bin==curl) return run([bin,'-q','--globoff','-sSIL','--proto','=https','--proto-redir','=https','--max-redirs','4','--max-time','5','-o','/dev/null','-w','%{http_code}','--',url],null,6,false,'stdout');
        // -q suppresses uclient-fetch's HTTP errors too. Never return the raw stderr.
        const r=run([bin,'--spider','-T','5','--',url],null,6,false,'stderr');
        if (r.code===0) return {code:0,text:'200'};
        const missing=match(r.text ?? '',/(^|[[:space:]])(HTTP error |HTTP\/[0-9.]+ |ERROR )?404([[:space:]:]|$)|(^|\n)Not Found[.]?(\n|$)/);
        return {code:missing ? 0 : r.code,text:missing ? '404' : '0'};
    }
    return {base,cli,target,temp,sha,ctl,owner,trustedBase:()=>trusted(base),
        offline:()=>{
            // Exit 2 alone can also mean a bad command. Never bootstrap on a timeout,
            // malformed reply, permission error, or merely a failed init status call.
            const sock=base+'/steer.sock', r=run([cli,'ctl','--socket',sock,'version']);
            const prefix='steer: ctl: нет соединения с '+sock+': ';
            return r.code===2 && index([prefix+'No such file or directory',prefix+'Connection refused'],trim(r.text ?? ''))>=0;
        },
        // dry-run prints the entire nft ruleset to stdout; only keep diagnostics.
        checkOffline:path=>run([cli,'apply','--dry-run','--spec',path],null,15,false,'stderr'),
        sync:()=>run(['/bin/sync'],null,15).code===0,
        createLink:(src,dst)=>run(['/bin/ln','-T',src,dst]).code===0,
        seed:opts?.seed ?? '/usr/share/steer/seed',
        runtime:opts?.runtime ?? '/tmp/steer-ui-plugins', jobSeconds:opts?.jobSeconds ?? 600, updateSeconds:opts?.jobSeconds ?? 750,
        searchView:dir=>run(['/usr/bin/env','STEER_PLUGIN_ETC='+dir,'STEER_PLUGIN_RUN='+dir+'/cache',cli,'plugin','search','--json']),
        idn:t=>{ const r=run(['/usr/bin/idn2','--',t]); return r.code===0 ? trim(r.text) : null; },
        rev:()=>target('spec.yaml') ? sha(base+'/spec.yaml') : null,
        source:()=>run([cli,'spec','source','--json','--spec',base+'/spec.yaml']),
        // Let the adapter return its own five-second engine timeout first.
        recheckCli:(cmd,out)=>run([cli,cmd,out],null,7,false,'stdout'),
        nodeList:(cmd,out)=>run([cli,cmd,out,'--spec',base+'/spec.yaml'],null,5,false,'stdout'),
        exec:args=>run([cli,...args]), engine:act=>run([init,act],null,30).code,
        objects:()=>bus(), devices:()=>{
            const devices=bus('network.device','status');
            // A WireGuard link may be reported merely as a generic netdevice.
            for (let iface in (bus('network.interface','dump')?.interface ?? [])) {
                const dev=devices?.[iface.l3_device];
                if (dev && (iface.proto=='wireguard' || iface.proto=='amneziawg')) dev.devtype=iface.proto;
            }
            return devices;
        },
        residue:()=>fs.lstat('/usr/libexec/rpcd/splify2')!=null,
        packages:()=>fs.stat('/usr/bin/apk') || fs.stat('/lib/apk/db/installed') ? {installed:apk_state()} : {opkg:local_text('/usr/lib/opkg/status')},
        firewall:()=>run(['/usr/libexec/steer-ui-fw-zone'],null,30,false,'stderr'),
        lock:wait=>{
            const path=target('steer-ui.lock');
            if (!path || (fs.lstat(path)?.nlink ?? 1)!=1) return null;
            const fp=fs.open(path,'ae',384);
            if (!fp) return null;
            if (wait===true) { if (fp.lock('x')) return fp; fp.close(); return null; }
            // Panel writes wait a bounded time: hotplug-driven firewall syncs hold the lock
            // for a moment at a time, and an instant "busy" made every save fail during them.
            const ms=()=>{ const c=clock(true); return c[0]*1000+c[1]/1000000; };
            const until=ms()+(wait ?? opts?.lockWaitMs ?? 15000);
            for (;;) {
                if (fp.lock('xn')) return fp;
                const now=ms();
                if (now>=until) break;
                sleep(min(200,until-now));
            }
            fp.close(); return null;
        },
        download,head,hasDownloader:()=>!!downloader(),
        board:()=>bus('system','board')?.release,
        releaseFile:opts?.releaseFile ?? '/etc/openwrt_release',
        apk:opts?.apk ?? '/usr/bin/apk', opkg:opts?.opkg ?? '/bin/opkg',
        modprobe:opts?.modprobe ?? '/sbin/modprobe',
        awgLoaded:()=>fs.stat(opts?.awgModule ?? '/sys/module/amneziawg')?.type=='directory',
        coreWorker:opts?.coreWorker ?? '/usr/libexec/steer-ui-core-install',
        updateWorker:opts?.updateWorker ?? '/usr/libexec/steer-ui-update',
        rpcdInit:opts?.rpcdInit ?? '/etc/init.d/rpcd',
        coreLib:opts?.coreLib ?? '/usr/lib/steer',
        coreFetch:(url,file,version)=>{
            const bin=fetchBin();
            if (!bin) return 0;
            // Keep diagnostics private; only distinguish a confirmed HTTP 404 from other failures.
            const r=run([bin,'-O',file,url],null,version ? 4 : 60,version ? 2 : 131072);
            if (r.code===0 && fs.stat(file)?.size>0) return 200;
            return r.code!==0 && match(r.text ?? '',/(HTTP error |HTTP\/[0-9.]+ |ERROR )404([^0-9]|$)/) ? 404 : 0;
        },
        packageInstall:argv=>run(argv,null,180),
        ipkControl:file=>run(['/bin/sh','-c','/bin/tar -xOzf "$1" ./control.tar.gz | /bin/tar -xOzf - ./control','steer-ui',file],null,30,false,'stdout'),
        awgWorker:opts?.awgWorker ?? '/usr/libexec/steer-ui-awg-install',
        command:(argv,seconds,quiet)=>run(argv,null,seconds,false,quiet ? 'discard' : 'stdout'),
        cron:()=>run([opts?.cron ?? '/usr/libexec/steer-ui-sub-cron','install'],null,10).code===0,
        subDownload:(url,tmp,seconds)=>{
            if (!https(url) || seconds<1) return null;
            const deadline=time()+seconds;
            // Unknown command/help on older cores exits 2. A failed transfer must
            // never be retried with another client: the plugin may have rejected an empty list.
            const help=run([cli,'help','sub-fetch'],null,min(5,seconds),false,'stdout');
            seconds=deadline-time();
            if (help.code===2) return download(url,tmp,seconds) ? {nodes:null} : null;
            if (help.code!==0 || seconds<1) return null;
            const r=run([cli,'sub-fetch',url,'--out',tmp,'--info',tmp+'.info'],null,seconds,false,'stdout',true);
            // A timeout can kill the plugin before it removes its private scratch files.
            for (let ext in ['.tmp','.tmp.gz','.hdr','.json.tmp','.json.tmp.gz','.json.hdr','.info','.info.tmp']) fs.unlink(tmp+ext);
            const v=decode(r.text), st=fs.lstat(tmp);
            if (r.code===1 && v?.ok===false && type(v.skipped)=='int' && v.skipped>0)
                return {rejected:v.skipped,why:v.error};
            if (r.code!==0 || v?.ok!==true || st?.type!='file' || !st.size || st.size>64*MiB) return null;
            const counts={nodes:type(v.usable)=='int' && v.usable>=0 ? v.usable : null};
            for (let k in ['skipped','foreign']) if (type(v[k])=='int' && v[k]>=0) counts[k]=v[k];
            return counts;
        },
        link:(src,dst)=>run(['/bin/ln','-f',src,dst]).code===0,
        schema:id=>{
            const dir=(opts?.plugins ?? '/usr/lib/steer/plugins')+'/'+id;
            const rel=decode(local_text(dir+'/plugin.json'))?.splify2?.settings?.schema;
            return safe_rel(rel) ? decode(local_text(dir+'/'+rel)) : null;
        },
        packaged:()=>decode(local_text('/usr/share/steer-ui/catalog.json')),
        leases:()=>fs.readfile('/tmp/dhcp.leases',131072), ethers:()=>fs.readfile('/etc/ethers',131072)
    };
};
