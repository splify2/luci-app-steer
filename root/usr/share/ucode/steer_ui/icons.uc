'use strict';
import * as fs from 'fs';
import {decode,local_text,https} from 'steer_ui.platform';
import {put,transaction} from 'steer_ui.files';
// Значки списков: icons.json splify2-lists рядом с манифестом каталога. Копия на роутере нужна, чтобы новый
// список получил значок без выпуска новой панели; запасной набор вшит в саму панель (ui/src/logos.ts).
const FILE='ui-catalog-icons.json', MAX=256*1024, MAX_PATH=6000, MAX_ICONS=1024, MAX_LISTS=4096;
// Файл приходит из сети: дальше идут только известные поля известного вида. Негодная запись выпадает одна,
// без остальных; лишние поля (источник, лицензия) на роутере не хранятся.
export function clean_icons(v) {
    if (type(v)!='object' || v.schema!==1 || type(v.version)!='string' || !match(v.version,/^[A-Za-z0-9_.-]{1,64}$/)) return null;
    if (type(v.icons)!='object' || type(v.lists)!='object' || length(v.icons)>MAX_ICONS || length(v.lists)>MAX_LISTS) return null;
    const icons={}, lists={};
    for (let k in keys(v.icons)) {
        const i=v.icons[k], d=i?.d;
        if (!match(k,/^[a-z][a-z0-9-]{0,39}$/) || type(i)!='object' || type(d)!='string' || length(d)>MAX_PATH) continue;
        if (!match(d,/^[Mm]/) || match(d,/[^MmLlHhVvCcSsQqTtAaZz0-9 .,eE+-]/)) continue;
        if (type(i.color)!='string' || !match(i.color,/^#[0-9a-f]{6}$/)) continue;
        const o={d,color:i.color};
        if ('w' in i) {
            if ((type(i.w)!='int' && type(i.w)!='double') || !(i.w>=0.5 && i.w<=4)) continue;
            o.w=i.w;
        }
        if (i.evenodd===true) o.evenodd=true;
        icons[k]=o;
    }
    for (let id in keys(v.lists)) {
        const k=v.lists[id];
        if (match(id,/^[A-Za-z0-9_.:-]{1,128}$/) && type(k)=='string' && k in icons) lists[id]=k;
    }
    return length(lists) ? {schema:1,version:v.version,icons,lists} : null;
};
function load(p,path) {
    const text=local_text(path,MAX);
    if (!text) return null;
    try { return decode(text); } catch (e) { return null; }
}
// Качается вместе с каталогом и после него. Любая неудача (нет файла, 404, мусор) — не ошибка каталога:
// остаётся прежняя копия, а без неё вшитый набор.
export function fetch_icons(p,source,seconds) {
    const url=replace(source,/[^\/]*$/,'')+'icons.json';
    if (!https(url) || seconds<1) return false;
    const tx=transaction(p); let ok=false;
    try {
        const r=tx.stage(FILE);
        if (p.download(url,r.tmp,min(10,seconds))) {
            const v=clean_icons(load(p,r.tmp));
            if (v) {
                if (!put(r.tmp,sprintf('%J\n',{...v,source}))) die('io');
                if (!r.old || p.sha(r.old)!==p.sha(r.tmp)) tx.install(r);
                ok=true;
            }
        }
    } catch (_) { tx.undo(); ok=false; }
    tx.clean();
    return ok;
};
// have — версия вшитого в панель набора: совпала — отдавать нечего. Копия от другого источника не в счёт.
export function catalog_icons(p,source,have) {
    const raw=load(p,p.base+'/'+FILE);
    if (raw?.source!==source || raw.version===have) return {ok:true,icons:null};
    return {ok:true,icons:clean_icons(raw)};
};
