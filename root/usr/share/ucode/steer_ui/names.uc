'use strict';
// Названия подключений и групп устройств, как их написал человек. Ядро разрешает в именах спеки только
// латиницу, поэтому в спеке — короткое имя, а название лежит рядом и ни на что в маршрутах не влияет.
import * as fs from 'fs';
import {replace_file} from 'steer_ui.files';
const FILE='/ui-names.json', KINDS=['outputs','clients'], LIMIT=300;
export function names_read(p) {
    let v=null; try { v=json(fs.readfile(p.base+FILE,131072)); } catch (_) {}
    const r={};
    for (let k in KINDS) { r[k]={}; if (type(v?.[k])=='object') for (let id in keys(v[k])) if (type(v[k][id])=='string') r[k][id]=v[k][id]; }
    return r;
};
export function names_set(p,a) {
    const title=type(a?.title)=='string' ? trim(a.title) : null;
    if (index(KINDS,a?.kind)<0 || type(a.id)!='string' || !match(a.id,/^[A-Za-z0-9_.-]{1,64}$/) || title==null || length(title)>160 || match(title,/[\x01-\x1f\x7f]/))
        return {ok:false,code:'invalid_args',message:'Название — до 80 букв, в одну строку.'};
    const n=names_read(p), row=n[a.kind];
    if (title==='' || title===a.id) delete row[a.id];
    else { if (!(a.id in row) && length(keys(row))>=LIMIT) delete row[keys(row)[0]]; row[a.id]=title; }
    return p.trustedBase() && replace_file(p.temp(p.base),p.base+FILE,sprintf('%J\n',n)) ? {ok:true,names:n} : {ok:false,code:'io',message:'Не удалось записать название на роутер.'};
};
