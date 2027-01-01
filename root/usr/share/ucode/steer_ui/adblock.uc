'use strict';
// AdBlock: реклама, трекеры и фишинг для всех устройств, чей трафик забирает steer.
// Списки — HaGeZi DNS Blocklists (GPL-3.0). Правило — первое в спеке, выход kind: block: резолвер
// ядра отвечает на имена списка пустым адресом. Поэтому блокировка действует и на домены из других
// правил, и при своём DNS для сайтов вне правил, где список в dnsmasq не сработал бы.
// Уровни, защита от фишинга, проверка полноты списков, белый список по умолчанию и «никогда не
// блокировать» — по модулю adblock Zapret Manager (Apache-2.0, docs/ZapretManager-NOTICE.txt).
import * as fs from 'fs';
import {decode,fail,local_text,core_version,since} from 'steer_ui.platform';
import {apply,locked,error} from 'steer_ui.apply';
import {absent,emptySpec,source,panel_mode} from 'steer_ui.read';
import {replace_file} from 'steer_ui.files';
import {start_adblock_job,last_job,plugin_job} from 'steer_ui.plugin_jobs';

export const LIST='ui_adblock', PORT='ui_adblock_dns', OUT='ui_adblock', DIR='lists/ui-adblock';
// Шифрованный DNS на своём порту: DoT (TCP 853) и DoQ (UDP 853). DoH неотличим от сайтов, его закрывает список имён.
const PORT_LIST={all:true,ports:['853']};
const STATE='/ui-adblock.json', DAY=86400, RETRY=3*3600, TEXT=65536;
// min — меньше строк бывает только у оборванного файла.
const SOURCES={
    light:{file:'light',title:'Light',min:40000}, multi:{file:'multi',title:'Multi',min:80000},
    pro:{file:'pro',title:'Pro',min:100000}, proplus:{file:'pro.plus',title:'Pro++',min:120000},
    ultimate:{file:'ultimate',title:'Ultimate',min:130000}, tif:{file:'tif.mini',title:'защита от фишинга',min:40000},
    doh:{file:'doh',title:'серверы защищённого DNS',min:2000},
};
const LEVELS=['light','multi','pro','proplus','ultimate'];
// Память резолвера на тысячу доменов. На 242 тысячах мерили 41 МБ, а с ядра 2.8.5 — 9 МБ;
// при обновлении прежний и новый списки недолго лежат рядом.
function kb_per_1000(p) {
    const m=match(core_version(p) ?? '',/^([0-9]+)\.([0-9]+)\.([0-9]+)/);
    return m && int(m[1],10)*10000+int(m[2],10)*100+int(m[3],10)>=20805 ? 65 : 175;
}
const RESERVE_KB=24576;
const URLS=['https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/','https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/wildcard/'];
export const ALLOW_DEFAULT='# Переходы по рекламе в поиске и магазинах\nyabs.yandex.ru\nredirect.appmetrica.yandex.com\ntrk.mail.ru\ns.click.aliexpress.com\nwidgets.kinopoisk.ru';
// Проверка интернета, время и вход: без них телефон или компьютер считает, что сети нет.
const NEVER=['connectivitycheck.gstatic.com','connectivitycheck.android.com','clients1.google.com','clients3.google.com',
    'play.googleapis.com','android.clients.google.com','time.android.com','time.google.com','pool.ntp.org','ntp.org',
    'connect.rom.miui.com','connectivitycheck.platform.hicloud.com','connectivitycheck.cbg-app.huawei.com','www.qualcomm.cn',
    'captive.apple.com','time.apple.com','www.msftconnecttest.com','www.msftncsi.com','time.windows.com','detectportal.firefox.com',
    'nmcheck.gnome.org','connectivity-check.ubuntu.com','antibot.wildberries.ru'];

const NAME=/^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)+$/;
// Строка человека: домен, ссылка или «*.домен»; комментарий после #.
export function domain(s) {
    s=lc(trim(replace(s ?? '',/#.*$/,'')));
    s=replace(replace(replace(s,/^[a-z]+:\/\//,''),/[\/:?].*$/,''),/^(\*)?\./,'');
    s=replace(s,/\.$/,'');
    return length(s)<=253 && match(s,NAME) && !match(s,/^[0-9.]+$/) ? s : null;
};
function domains(text) {
    const seen={}, out=[];
    for (let line in split(text ?? '',/\r?\n/)) { const d=domain(line); if (d && !(d in seen)) { seen[d]=true; push(out,d); } }
    return out;
}
function wrong(text) {
    return filter(split(text,/\r?\n/),l=>length(trim(replace(l,/#.*$/,''))) && !domain(l));
}
function parents(d) {
    const out=[]; let i;
    while ((i=index(d,'.'))>=0) { d=substr(d,i+1); if (index(d,'.')>0) push(out,d); }
    return out;
}
function load(p) {
    const v=decode(local_text(p.base+STATE,4*TEXT));
    const s={level:'pro',tif:false,strict:false,auto:true,allow:ALLOW_DEFAULT,block:'',src:{},...(type(v)=='object' ? v : {})};
    if (index(LEVELS,s.level)<0) s.level='pro';
    if (type(s.src)!='object') s.src={};
    return s;
}
function store(p,s) { return p.trustedBase() && replace_file(p.temp(p.base),p.base+STATE,sprintf('%J\n',s)); }
function wanted(s) { return [s.level,...(s.tif ? ['tif'] : []),...(s.strict ? ['doh'] : [])]; }
function find_rule(spec,port) {
    const rules=type(spec?.rules)=='array' ? spec.rules : [];
    for (let i=0;i<length(rules);i++) if (type(rules[i])=='object' && rules[i].out===OUT) {
        const to=rules[i].to, own=(type(to)=='array' ? index(to,PORT)>=0 : to===PORT);
        if (own===port) return i;
    }
    return -1;
}
const rule_at=spec=>find_rule(spec,false), port_at=spec=>find_rule(spec,true);
export function active(spec) { const i=rule_at(spec); return i>=0 && spec.rules[i].enabled!==false; };
const path=(p,name)=>p.base+'/'+DIR+'/'+name;
function total(s) { let n=0; for (let id in wanted(s)) n+=s.src[id]?.n ?? 0; return n; }

function supported(p) { return since(core_version(p),1); }
export function adblock_status(p) {
    const src=source(p), s=load(p), m=panel_mode(p,src);
    const job=last_job(p,'adblock'), jr=job ? plugin_job(p,{job}) : null;
    const meminfo=p.memory();
    return {ok:true,on:active(src.spec),writable:m[0]=='write',reason:m[0]=='write' ? null : m[1],supported:supported(p),
        level:s.level,tif:!!s.tif,strict:!!s.strict,auto:!!s.auto,allow:s.allow,allow_default:ALLOW_DEFAULT,block:s.block,count:total(s),at:s.at ?? 0,now:time(),
        src:s.src,error:s.error ?? null,mem:meminfo,job:jr?.state=='running' ? job : null};
};

// Один список: скачать, проверить полноту, отложить разрешённое в .off — чтобы вернуть его без скачивания.
function write_source(p,id,lines,allow,min) {
    const own={}, up={};
    for (let d in allow) { own[d]=true; for (let x in parents(d)) up[x]=true; }
    const on=path(p,id+'.dom.new'), off=path(p,id+'.off.new'), a=fs.open(on,'we',420), b=fs.open(off,'we',420);
    if (!a || !b) { a?.close(); b?.close(); return null; }
    let n=0, seen=0, ok=true, buf='', bn=0;
    lines(line=>{
        const d=rtrim(line);
        if (!length(d) || substr(d,0,1)=='#' || !match(d,/^[a-z0-9_][a-z0-9_.-]*\.[a-z][a-z0-9-]*$/)) return;
        seen++;
        let skip=(d in own) || (d in up), x=d, i;
        while (!skip && (i=index(x,'.'))>=0) { x=substr(x,i+1); skip=x in own; }
        if (skip) { if (!b.write(d+'\n')) ok=false; return; }
        buf+=d+'\n'; n++;
        if (++bn==512) { if (a.write(buf)!==length(buf)) ok=false; buf=''; bn=0; }
    });
    if (length(buf) && a.write(buf)!==length(buf)) ok=false;
    if (!a.close()) ok=false;
    if (!b.close()) ok=false;
    return ok && seen>=min ? n : ok ? -1 : null;
}
function each(file,fn) {
    const f=fs.open(file,'re'); if (!f) return false;
    let line; while (length(line=f.read('line'))) fn(line);
    f.close(); return true;
}
function drop_new(p) { for (let f in (fs.lsdir(p.base+'/'+DIR) ?? [])) if (match(f,/\.(new|old|dl)$/)) fs.unlink(path(p,f)); }
function wipe(p) {
    for (let f in (fs.lsdir(p.base+'/'+DIR) ?? [])) fs.unlink(path(p,f));
    fs.rmdir(p.base+'/'+DIR);
}
// Файлы меняются вместе со спекой: пока ядро не приняло новые, прежние лежат рядом как .old.
function swap(p,names) {
    for (let n in names) {
        const f=path(p,n);
        if (fs.lstat(f) && !p.link(f,f+'.old')) return false;
        if (!fs.rename(f+'.new',f)) return false;
    }
    return true;
}
function unswap(p,names) {
    for (let n in names) { const f=path(p,n); if (fs.lstat(f+'.old')) fs.rename(f+'.old',f); else if (!fs.lstat(f+'.new')) fs.unlink(f); }
}
function plan(spec,files,strict) {
    const ops=[], list={domains_file:files};
    const set=(path,value)=>{ push(ops,{op:'set',path,value}); };
    for (let k in ['lists','outputs']) if (type(spec[k])!='object') set([k],{});
    if (type(spec.rules)!='array') set(['rules'],[]);
    if (sprintf('%J',spec.lists?.[LIST])!==sprintf('%J',list)) set(['lists',LIST],list);
    if (strict && sprintf('%J',spec.lists?.[PORT])!==sprintf('%J',PORT_LIST)) set(['lists',PORT],PORT_LIST);
    if (spec.outputs?.[OUT]?.kind!=='block') set(['outputs',OUT],{kind:'block'});
    let i=rule_at(spec), j=port_at(spec);
    if (!strict && j>=0) { push(ops,{op:'del',path:['rules',j]}); if (i>j) i--; j=-1; }
    if (i<0) { push(ops,{op:'insert',path:['rules',0],value:{name:'AdBlock',to:[LIST],out:OUT}}); i=0; if (j>=0) j++; }
    else if (spec.rules[i].enabled===false) push(ops,{op:'del',path:['rules',i,'enabled']});
    // Отдельным правилом: имена и порт в одном ядро не принимает.
    if (strict && j<0) push(ops,{op:'insert',path:['rules',i+1],value:{name:'AdBlock: чужой DNS',to:[PORT],out:OUT}});
    if (!strict && spec.lists?.[PORT]) push(ops,{op:'del',path:['lists',PORT]});
    return ops;
}
const say=t=>{ warn(t+'\n'); };
const grouped=n=>{ let s=''+n, o=''; while (length(s)>3) { o=' '+substr(s,-3)+o; s=substr(s,0,length(s)-3); } return s+o; };

// fresh — скачать заново даже свежие списки. next — настройки, которые станут сохранёнными при успехе.
function enable(p,next,fresh) {
    const s=next, allow=[...NEVER,...domains(s.allow)], own=domains(s.block), names=[], src={};
    const dir=p.target(DIR+'/x',[]); // создаёт каталоги с нужными правами
    if (!dir) return fail('io','Нет доступа к каталогу '+p.base+'/'+DIR+'.');
    drop_new(p);
    for (let id in wanted(s)) {
        const d=SOURCES[id], have=s.src[id], age=time()-(have?.at ?? 0);
        let n=null;
        const local=fs.lstat(path(p,id+'.dom')) && have?.n;
        if (local && !fresh && age>=0 && age<DAY)
            n=write_source(p,id,fn=>{ each(path(p,id+'.dom'),fn); each(path(p,id+'.off'),fn); },allow,d.min);
        if (!(n>0)) {
            say('Скачиваю список '+d.title);
            const free=p.freeKb(p.base);
            if (free!=null && free<12288) return fail('space','Мало места: для списков нужно 12 МБ на разделе с настройками, свободно '+int(free/1024)+' МБ.');
            for (let url in URLS) {
                const tmp=path(p,id+'.dl');
                if (!p.download(url+d.file+'-onlydomains.txt',tmp,120)) continue;
                n=write_source(p,id,fn=>each(tmp,fn),allow,d.min);
                fs.unlink(tmp);
                if (n==null) return fail('io','Не удалось записать список: проверьте свободное место.');
                if (n>0) break;
                say('Список пришёл не целиком, пробую другой адрес');
            }
            if (!(n>0)) return fail('download','Список '+d.title+' не скачался. Проверьте интернет на роутере и повторите.');
            src[id]={n,at:time()};
        } else src[id]={n,at:have.at};
        push(names,id+'.dom',id+'.off');
        say(d.title+': '+grouped(n)+' доменов');
    }
    const files=map(wanted(s),id=>DIR+'/'+id+'.dom');
    if (length(own)) {
        if (fs.writefile(path(p,'own.dom.new'),join('\n',own)+'\n')==null) return fail('io','Не удалось записать свой список.');
        push(names,'own.dom'); push(files,DIR+'/own.dom');
    }
    s.src=src;
    const avail=p.memory()?.avail, need=int(total(s)*kb_per_1000(p)/1000)+RESERVE_KB;
    if (avail && avail<need) return fail('memory','Не хватит памяти: для '+grouped(total(s))+' доменов нужно около '+int(need/1024)+' МБ свободной, а есть '+int(avail/1024)+' МБ. Выберите список поменьше.');
    say('Передаю списки ядру');
    // Файлы и спека меняются под одним замком панели: чужая запись между ними невозможна.
    const cur=source(p), rev=cur.rev ?? absent, spec=cur.spec ?? emptySpec, ops=plan(spec,files,s.strict);
    let r;
    if (length(ops)) {
        if (!swap(p,names)) { unswap(p,names); return fail('io','Не удалось заменить файлы списков.'); }
        r=apply(p,{rev,patch:ops});
    } else r=locked(p,()=>{
        if (!swap(p,names)) return fail('io','Не удалось заменить файлы списков.');
        const v=p.ctl('reload');
        return type(v?.code)=='int' && v.code===0 && !v.error ? {ok:true} : fail('reload','Steer не принял новые списки.');
    });
    if (!r?.ok) {
        if (r?.code!='unknown') { unswap(p,names); if (!length(ops)) p.ctl('reload'); }
        return r;
    }
    for (let f in (fs.lsdir(p.base+'/'+DIR) ?? [])) if (index(names,f)<0) fs.unlink(path(p,f));
    delete s.error; s.at=time(); s.tried=s.at;
    if (!store(p,s)) return fail('io','Блокировка включена, но настройки не сохранились.');
    say('Готово: к блокировке '+grouped(total(s)+length(own))+' доменов');
    return {ok:true,id:'adblock',...(r.warn ? {warn:r.warn} : {})};
}
function disable(p,s) {
    const cur=source(p), spec=cur.spec, ops=[];
    if (spec) {
        const rules=type(spec.rules)=='array' ? spec.rules : [];
        for (let i=length(rules)-1;i>=0;i--) if (rules[i]?.out===OUT) push(ops,{op:'del',path:['rules',i]});
        if (length(filter(rules,r=>r?.out!==OUT && length(filter(type(r?.to)=='array' ? r.to : [r?.to],t=>t===LIST || t===PORT)))))
            return fail('in_use','Список рекламы используется ещё в одном правиле. Уберите его там и повторите.');
        for (let l in [LIST,PORT]) if (spec.lists?.[l]) push(ops,{op:'del',path:['lists',l]});
        if (spec.outputs?.[OUT]) push(ops,{op:'del',path:['outputs',OUT]});
    }
    if (length(ops)) { const r=apply(p,{rev:cur.rev,patch:ops}); if (!r.ok) return r; }
    wipe(p); s.src={}; delete s.error; delete s.at;
    return store(p,s) ? {ok:true,id:'adblock'} : fail('io','Не удалось сохранить настройки.');
}
function settings(s,a) {
    const n={...s};
    if (a.level!=null && a.level!=='') { if (index(LEVELS,a.level)<0) return null; n.level=a.level; }
    for (let k in ['tif','strict','auto']) if (a[k]!=null) { if (type(a[k])!='bool') return null; n[k]=a[k]; }
    for (let k in ['allow','block']) if (a[k]!=null) { if (type(a[k])!='string' || length(a[k])>TEXT || index(a[k],chr(0))>=0) return null; n[k]=a[k]; }
    return n;
}
const PENDING='/ui-adblock.next.json';
// Работает в фоне: p.ownJob снимает собственную запись задания с проверки «другая запись идёт».
export function adblock_worker(p,cmd) {
    p.ownJob=true;
    const pending=p.base+PENDING, asked=decode(local_text(pending,4*TEXT));
    fs.unlink(pending);
    const s=load(p), next=asked?.settings ? settings(s,asked.settings) : s;
    let r;
    try { r=cmd=='off' ? disable(p,next ?? s) : enable(p,next ?? s,cmd=='update'); }
    catch (_) { r=fail('io','Не удалось завершить операцию.'); }
    drop_new(p);
    if (!r.ok) {
        const old=load(p); old.error=r.message; old.tried=time();
        if (active(source(p).spec)) store(p,old);
        return {...r,error:r.message+(r.detail ? ' '+r.detail : '')};
    }
    return r;
};
export function adblock_set(p,a) {
    a??={};
    if (a.on!=null && type(a.on)!='bool') return fail('invalid_args','Проверьте параметры запроса.');
    for (let k in ['allow','block']) if (type(a[k])=='string') {
        const w=wrong(a[k]); if (length(w)) return fail('invalid_args','Это не домен: '+substr(trim(w[0]),0,80));
    }
    return locked(p,()=>{
        const src=source(p), m=panel_mode(p,src);
        if (m[0]!='write') return error('readonly');
        if (!supported(p)) return fail('upgrade','AdBlock работает со steer 2.1.0 или новее. Обновите ядро в разделе «Настройки».');
        // Задание в конце запишет свои настройки поверх: вторую правку в это время не принимаем.
        const job=last_job(p,'adblock');
        if (job && plugin_job(p,{job}).state=='running') return fail('busy','Списки ещё обновляются, подождите.');
        const s=load(p), n=settings(s,a); if (!n) return fail('invalid_args','Проверьте параметры запроса.');
        const was=active(src.spec), on=a.on ?? was;
        const same=n.level===s.level && n.tif===s.tif && !!n.strict===!!s.strict && n.allow===s.allow && n.block===s.block;
        // Выключенной блокировке и одному автообновлению работа в фоне не нужна.
        if ((!on && !was && rule_at(src.spec)<0) || (on && was && same)) return store(p,n) ? {ok:true} : error('io');
        if (!replace_file(p.temp(p.base),p.base+PENDING,sprintf('%J',{settings:{level:n.level,tif:n.tif,strict:!!n.strict,auto:n.auto,allow:n.allow,block:n.block}}))) return error('io');
        const r=start_adblock_job(p,on ? 'on' : 'off');
        if (!r.ok) fs.unlink(p.base+PENDING);
        return r;
    },true);
};
export function adblock_update(p) {
    return locked(p,()=>{
        const src=source(p);
        if (panel_mode(p,src)[0]!='write') return error('readonly');
        return active(src.spec) ? start_adblock_job(p,'update') : fail('off','Блокировка выключена.');
    },true);
};
// Почему сайт блокируется: сам домен или его родитель в списках.
export function adblock_check(p,a) {
    const d=domain(a?.domain); if (!d) return fail('invalid_args','Введите домен, например googlesyndication.com.');
    const s=load(p), on=active(source(p).spec), all=[d,...parents(d)];
    if (!on) return {ok:true,domain:d,state:'off'};
    const pats=[]; for (let x in all) push(pats,'-e',x);
    function find(name) {
        if (!fs.lstat(path(p,name))) return null;
        const r=p.command(['grep','-m1','-xF',...pats,path(p,name)],5); return r.code===0 ? trim(r.text) : null;
    }
    let by=find('own.dom'); if (by) return {ok:true,domain:d,state:'blocked',by,source:'own'};
    for (let id in wanted(s)) if (by=find(id+'.dom')) return {ok:true,domain:d,state:'blocked',by,source:id};
    for (let id in wanted(s)) if (by=find(id+'.off')) return {ok:true,domain:d,state:'allowed',by,source:id};
    return {ok:true,domain:d,state:'clean'};
};
// Из расписания панели (каждые 30 минут): раз в сутки, после неудачи — через 3 часа.
export function adblock_tick(p) {
    if (!fs.lstat(p.base+STATE)) return {ok:true};
    const s=load(p), last=s.tried ?? s.at ?? 0;
    if (!s.auto || (last<=time() && time()-last<(s.error ? RETRY : DAY)) || !active(source(p).spec)) return {ok:true};
    return adblock_update(p);
};
