'use strict';
import * as fs from 'fs';
import {zm_source} from 'steer_ui.zm_source';
import {decode,fail} from 'steer_ui.platform';
import {installed,inventory} from 'steer_ui.plugin_catalog';
const limit=1048576, names=['splify2','luci-app-splify2'];
export function opkg_state(raw) {
    if (!raw || length(raw) > limit || substr(raw, -1) != '\n') return null;
    let uncertain = false, seen = false;
    for (let block in split(replace(raw, /\r\n/g, '\n'), /\n[ \t]*\n/)) {
        block = trim(block);
        if (!block) continue;
        const pkg = match(block, /(^|\n)Package: ([^[:space:]]+)(\n|$)/)?.[2];
        const status = match(block, /(^|\n)Status: ([^[:space:]]+) ([^[:space:]]+) ([^[:space:]]+)(\n|$)/);
        if (!pkg || !status) { uncertain = true; continue; }
        seen = true;
        const provides = match(block, /(^|\n)Provides: ([^\n]+)(\n|$)/)?.[2] || '';
        const aliases = map(split(provides, ','), v => split(trim(v), /[[:space:](=]/)[0]);
        if (index(names, pkg) < 0 && !filter(aliases, v => index(names, v) >= 0)[0]) continue;
        if (status[4] == 'installed') return true;
        if (status[4] != 'not-installed' && status[4] != 'config-files') uncertain = true;
    }
    return uncertain || !seen ? null : false;
};
export function coexist(p) {
    const db=p.packages(), installed='opkg' in db ? opkg_state(db.opkg) : db.installed, objects=p.objects();
    if (installed===true || (type(objects)=='array' && index(objects,'splify2')>=0))
        return ['readonly_splify2','Установлен splify2: правилами управляет другая панель.'];
    if (installed!==false || type(objects)!='array' || length(filter(objects,v=>match(v,/^splify2\.p\./))) || p.residue()!==false)
        return ['readonly_unverified','Не удалось подтвердить отсутствие splify2.'];
    return null;
};
export const untrusted='Каталог /etc/steer принадлежит не root или открыт на запись другим — панель в него не пишет. Так бывает после пакетов steer 2.3.0–2.4.0 для apk: chown root:root /etc/steer и файлы в нём.';
// Only first apply may write without a real source; other RPC mutations still use mode().
export const absent='absent', emptySpec={version:2};
export function bootstrap_mode(p) {
    if (fs.stat(p.cli)?.type!='file' || !fs.access(p.cli,'x')) return ['no_core','Клиент Steer не установлен или не исполняется.'];
    const entries=p.trustedBase() ? fs.lsdir(p.base) : null;
    if (!entries) return ['readonly_unverified',untrusted];
    if (index(entries,'.steer-ui-pending')>=0) return ['readonly_unverified','Предыдущая запись не завершена. Проверьте .steer-ui-pending.'];
    if (index(entries,'spec.json')>=0) {
        if (zm_source(p).source!='zm') return ['no_source','Для записи нужен spec.yaml; чужой spec.json не переносится.'];
        return coexist(p) ?? ['migrate_zm','Найдена конфигурация ZapretManager. Для записи сначала выполните перенос.'];
    }
    const shared=coexist(p); if (shared) return shared;
    if (index(entries,'spec.yaml')>=0) return ['conflict','Файл spec.yaml уже существует.'];
    if (p.engine('running')!==1 || !p.offline()) return ['no_source','Для создания spec.yaml служба Steer должна быть остановлена, а сокет недоступен.'];
    return ['write'];
};
export function source(p) {
    if (!p.trustedBase()) return {rev:null,spec:null,spec_error:untrusted};
    const before=p.rev(), result=before ? p.source() : null, spec=result?.code===0 ? decode(result.text) : null;
    if (!before || type(spec)!='object' || before!==p.rev()) return {rev:before===p.rev() ? before : null,spec:null,spec_error:'Не удалось прочитать стабильное исходное дерево spec.yaml.'};
    return {rev:before,spec};
};
export function mode(p,s) {
    if (fs.stat(p.cli)?.type!='file') return ['no_core','Клиент Steer не установлен.'];
    if (!s.spec) return !fs.lstat(p.base+'/spec.yaml') && fs.lstat(p.base+'/spec.json') ? bootstrap_mode(p) : ['no_source',s.spec_error];
    const shared=coexist(p); if (shared) return shared;
    const v=p.ctl('version');
    if (fs.lstat(p.base+'/spec.json') || (!v && p.engine('running')===0) || (v && (v.code!==0 || v.spec_path!=p.base+'/spec.yaml')) || fs.lstat(p.base+'/.steer-ui-pending'))
        return ['readonly_unverified','Источник демона неоднозначен либо предыдущая запись не завершена.'];
    return ['write'];
};
// Mode advertised to the UI, including a verified clean router before first apply.
export function panel_mode(p,s) {
    if (s.rev || fs.lstat(p.base+'/spec.yaml')) return mode(p,s);
    const m=bootstrap_mode(p);
    return m[0]=='conflict' ? ['no_source',s.spec_error] : m;
};
export function plugins(p) {
    const rows=installed(p), result={}; if (!rows) return null;
    for (let row in rows) if (type(row.id)=='string') result[row.id]=row.version;
    return result;
};
export function hosts(leases,ethers) {
    const seen={}, rows=[];
    function add(mac,ip,name) {
        if (!mac || !match(mac,/^[a-fA-F0-9]{2}(:[a-fA-F0-9]{2}){5}$/)) return;
        mac=lc(mac); name=name && name!='*' ? substr(name,0,253) : '';
        if (!(mac in seen)) { seen[mac]={mac,ip:'',name:''}; push(rows,seen[mac]); }
        if (ip && !seen[mac].ip) seen[mac].ip=ip;
        if (name && !seen[mac].name) seen[mac].name=name;
    }
    for (let line in split(leases ?? '','\n')) {
        const f=split(trim(line),/[ \t]+/);
        if (match(f[0],/^[0-9]+$/) && (!int(f[0]) || int(f[0])>=time()) && f[2] && iptoarr(f[2])) add(f[1],f[2],f[3]);
    }
    for (let line in split(ethers ?? '','\n')) {
        const f=split(trim(split(line,'#')[0]),/[ \t]+/);
        if (f[1]) add(f[0],iptoarr(f[1]) ? f[1] : '',iptoarr(f[1]) ? '' : f[1]);
    }
    return rows;
};
export function core_error(code,v) {
    const msg={diag:'Не удалось получить диагностику.',status:'Не удалось получить состояние ядра.',explain:'Ядро не смогло объяснить маршрут.','dns-log':'Не удалось прочитать журнал DNS.',warp:'Команда WARP недоступна.'};
    return fail(code,msg[code] ?? 'Ядро отклонило команду.',v?.stderr || v?.message || (type(v?.error)=='string' ? v.error : null));
};
const proxyProtocols=['trojan','shadowsocks','socks','http','vmess'];
const nodeTypes=[...proxyProtocols,'tcp','grpc','xhttp','ws','httpupgrade','hysteria2'];
function count(v) { return type(v)=='int' && v>=0; }
// Labels may be synthesized from an endpoint. Don't forward links, addresses or opaque tokens.
function node_label(s,host) {
    if (type(s)!='string' || length(s)>256 || index(s,chr(0))>=0 || match(s,/[[:cntrl:]]/)) return '';
    if (type(host)=='string' && host && index(lc(s),lc(host))>=0) return '';
    if (index(s,'://')>=0 || (index(s,'@')>=0 && index(s,':')>=0)) return '';
    if (match(s,/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i) ||
        match(s,/[A-Za-z0-9_+\/=-]{32,}/)) return '';
    return s;
}
// Several core reasons interpolate subscription fields (even host). Only forward constant text.
export function skip_reason(s) {
    if (type(s)!='string' || index(s,chr(0))>=0) return 'Ядро отклонило параметры узла';
    if (index(s,'flow=')===0) return 'Неизвестный flow';
    if (index(s,'vision поверх ')===0) return 'Vision требует TCP';
    if (index(s,'транспорт ')===0 && match(s,/не поддержан$/)) return 'Транспорт не поддержан';
    if (index(s,'obfs ')===0 && match(s,/не поддержан$/)) return 'Тип obfs не поддержан';
    if (match(s,/^неверно задан (initStreamReceiveWindow|maxStreamReceiveWindow|initConnReceiveWindow|maxConnReceiveWindow|maxIdleTimeout|keepAlivePeriod|disablePathMTUDiscovery|lazy)$/)) return s;
    if (index(['Неизвестный flow','Vision требует TCP','Транспорт не поддержан','Тип obfs не поддержан','Недопустимый адрес узла','reality без pbk','allowInsecure: включите insecure у выхода явно','нет адреса или порта',
        'flow должен быть строкой','pinnedPeerCertificateChainSha256: хеш цепочки не поддержан',
        'идентификатор пуст','идентификатор: 31 знак, нужен UUID','идентификатор длиннее UUID','UUID с недопустимым знаком',
        'порты: диапазонов больше 8','порт не разбирается','нулевой байт в значении',
        'порт не задан или вне диапазона','pqv: не ключ ML-DSA-65','encryption не поддержан',
        'tcp headerType=http не поддержан','негодные headers у xhttp','xhttp: обфускация не поддержана',
        'xhttp: неверные пределы xmux','xhttp: неверный scMinPostsIntervalMs','негодный user_agent у grpc',
        'негодный authority у grpc','ech: не ECHConfigList в base64','ech: запрос записи из DNS не поддержан',
        'pcs: не SHA-256 в hex','certificate_public_key_sha256: не SHA-256','vcn: слишком длинный список имён',
        'pinSHA256 не разбирается','pinnedPeerCertSha256 не разбирается','неверное поле Mihomo','подписка Mihomo не разобрана',
        'неверный интервал прыжков','минимум больше максимума','неверный размер пакета Gecko','диапазон Gecko перевёрнут',
        'пароль salamander короче 4 знаков','mport не разбирается','mport: диапазонов больше 8',
        'ошибка в finalmask','неверный JSON в fm','sing-box: неверный выход или TLS','нулевой байт в ссылке',
        'tls по адресу без sni: нечем сверить','vmess id не UUID','salamander без пароля',
        'конфиг подписки не разобран','адрес в скобках не закрыт','trojan без пароля'],s)>=0) return s;
    if (match(s,/не поддерж/)) return 'Параметры узла не поддерживаются';
    if (match(s,/отвечать некому$/)) return 'Недопустимый адрес узла';
    return 'Ядро отклонило параметры узла';
};
function subscription_nodes(p,out) {
    const bad=()=>fail('invalid_args','Нужно имя туннельного выхода из текущей спеки.');
    if (type(out)!='string' || !length(out) || length(out)>63 || out=='.' || out=='..' || substr(out,0,1)=='-' ||
        index(out,chr(0))>=0 || match(out,/[^A-Za-z0-9_.-]/)) return bad();
    const s=source(p), cfg=s.spec?.outputs?.[out];
    if (!s.spec) return fail('no_source',s.spec_error);
    if (cfg?.kind!='tunnel') return bad();
    const proto=cfg.protocol, cmd=index(proxyProtocols,proto)>=0 ? 'proxy-nodes' :
        proto==='hysteria2' ? 'hysteria2-nodes' : proto==='vless' ? 'vless-nodes' : null;
    if (!cmd) return fail('unsupported_protocol','У этого протокола нет команды списка узлов.');
    const v=p.nodeList(cmd,out), invalid=()=>fail('nodes','Не удалось получить список узлов от ядра.');
    if (s.rev!==p.rev()) return fail('no_source','Спека изменилась. Обновите список выходов.');
    if (v.code===1 || v.code===2) return fail('no_subscription','Не удалось прочитать подписку выхода. Возможно, она ещё не скачана.');
    const d=v.code===0 ? decode(v.text) : null;
    if (d?.output!==out || type(d.nodes)!='array' || !count(d.usable) || d.usable!==length(d.nodes) ||
        !count(d.skipped) || !count(d.foreign) || type(d.skipped_reasons)!='array') return invalid();
    const nodes=[], skipped_reasons=[];
    for (let n in d.nodes) {
        if (!count(n?.index) || n.index!==length(nodes) || type(n.name)!='string' || type(n.type)!='string' || type(n.security)!='string') return invalid();
        const flags={};
        if (n.type=='hysteria2') {
            for (let k in ['insecure','pinned','hop']) if (type(n[k])=='bool') flags[k]=n[k];
            if (index(['','salamander','gecko'],n.obfs)>=0) flags.obfs=n.obfs;
        }
        push(nodes,{index:n.index,name:node_label(n.name,n.host),cc:type(n.cc)=='string' && length(n.cc)==2 && !match(n.cc,/[^A-Z]/) ? n.cc : '',
            type:index(nodeTypes,n.type)>=0 ? n.type : '',
            security:index(['none','tls','reality'],n.security)>=0 ? n.security : '',...flags,...(n.excluded===true ? {excluded:true} : {})});
    }
    for (let r in d.skipped_reasons) {
        if (type(r?.reason)!='string' || !count(r.count) || type(r.example)!='string') return invalid();
        // Examples have no host to compare against; Hysteria2 can even return a bare host.
        const ex=match(r.example,/[.:@\/?#=%]/) ? '' : node_label(r.example);
        push(skipped_reasons,{reason:skip_reason(r.reason),count:r.count,example:proto=='hysteria2' && !match(ex,/ /) ? '' : ex});
    }
    if ('skipped_other' in d && (!count(d.skipped_other) || d.skipped_other>d.skipped)) return invalid();
    return {ok:true,out,usable:d.usable,skipped:d.skipped,foreign:d.foreign,skipped_reasons,nodes,
        ...('skipped_other' in d ? {skipped_other:d.skipped_other} : {})};
}
export function reads(p) {
    let last=null;
    function snapshot(cmd) {
        const v=p.ctl(cmd), data=decode(v?.stdout);
        return type(data)=='object' && !v.error && (v.code===0 || (cmd=='diag' && v.code===1 && type(data.checks)=='array')) ? {...data,ok:true} : core_error(cmd,v);
    }
    function diag() {
        const d=snapshot('diag');
        if (d.ok) last={at:time(), counts:{warn:d.warn,fail:d.fail}};
        return d;
    }
    return {
        state:()=>{
            let s=source(p); const m=panel_mode(p,s);
            if (!s.rev && m[0]=='write') s={rev:absent,spec:emptySpec};
            const ver=p.exec(['version','--json']), schema=decode(p.exec(['spec-schema','--json']).text);
            const variants=schema?.properties?.outputs?.additionalProperties?.['x-variants'] ?? {}, kinds=[];
            for (let key in keys(variants)) {
                const k=split(key,':')[0]; if (!variants[key]['x-absent'] && index(kinds,k)<0) push(kinds,k);
            }
            const inv=inventory(p), versions={};
            for (let id in keys(inv?.own ?? {})) versions[id]=inv.own[id].version;
            return {ok:true,...s,mode:m[0],reasons:slice(m,1),core:{version:decode(ver.text)?.core,running:p.engine('running')===0,enabled:p.engine('enabled')===0},plugins:versions,plugins_available:inv?.available ?? [],kinds};
        }, diag,
        live:()=>{
            const v=p.ctl('status'), status=decode(v?.stdout);
            if (v?.code!==0 || v.error || type(status)!='object') return core_error('status',v);
            if (!last || time()<last.at || time()-last.at>=60) { const d=diag(); if (!d.ok) return d; }
            const devices=p.devices(); if (type(devices)!='object') return fail('netifd','Нет ответа netifd.');
            return {ok:true,at:time(),status,diag:last.counts,hosts:hosts(p.leases(),p.ethers()),ifaces:map(keys(devices),name=>({name,up:devices[name].up===true,kind:devices[name].devtype ?? devices[name].type ?? 'unknown'}))};
        },
        nodes:a=>subscription_nodes(p,a?.out),
        dns_log:()=>snapshot('dns-log'),
        explain:a=>{
            let t=a?.target;
            if (type(t)!='string' || !length(t) || length(t)>1024 || index(t,chr(0))>=0) t=null;
            if (t && !iptoarr(t)) {
                if (match(t,/[^\x01-\x7f]/)) t=p.idn(t);
                if (t && substr(t,-1)=='.') t=substr(t,0,-1);
                if (!t || length(t)>253 || match(t,/^[0-9.]+$/) || length(filter(split(t,'.'),x=>!match(x,/^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/) || match(x,/[^a-zA-Z0-9-]/)))) t=null;
            }
            if (!t) return fail('invalid_args','Нужен корректный домен или IP-адрес.');
            const v=p.ctl('explain',[t]);
            return v?.code===0 && !v.error ? {ok:true,text:v.stdout} : core_error('explain',v);
        }
    };
};
