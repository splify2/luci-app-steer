'use strict';
import {api} from 'steer_ui.api';
import {adapter,fail} from 'steer_ui.platform';
import * as ubus from 'ubus';
import {signatures as recheck_signatures,proxy,missing,unavailable} from 'steer_ui.recheck';
const platform=adapter(), methods=api(platform);
// Both objects live in rpcd: a synchronous nested invocation would deadlock.
platform.recheck=(method,args,done)=>{
    const conn=ubus.connect(); if (!conn) return unavailable();
    const pending=conn.defer('recheck',method,args,done);
    if (pending) return pending;
    return ubus.error(true)==ubus.STATUS_NOT_FOUND ? missing() : unavailable();
};
const recheck=proxy(platform);
const signatures={...recheck_signatures,zm_migrate_scan:{},zm_migrate_preview:{},zm_migrate_apply:{plan:"",confirm:false},zm_migrate_undo:{backup:"",confirm:false},core_install:{},core_status:{},update_status:{force:false},update_run:{target:''},awg_install:{},awg_status:{},state:{},live:{},diag:{},nodes:{out:''},explain:{target:''},dns_log:{},catalog:{},node_settings:{out:''},plugin_status:{},plugin_update:{id:''},plugin_migrate:{},plugin_job:{job:''},plugin_install:{id:''},plugin_remove:{id:''},plugin_get:{id:''},warp:{cmd:'',args:{}},apply:{rev:'',patch:[],files:[]},plugin_set:{id:'',settings:{}},subs:{},sub_set:{path:'',every:0},sub_refresh:{path:''},fetch_lists:{},select:{group:'',member:'',auto:false},engine:{action:''}};
const object={};
function handler(name) {
    return req=>{
        try {
            const a=req.args, mutation=index(['zm_migrate_apply','zm_migrate_undo','core_install','update_run','awg_install','apply','select','plugin_install','plugin_remove','plugin_update','plugin_migrate','plugin_set','fetch_lists','sub_set','sub_refresh','engine','recheck_set','recheck_forget'],name)>=0 || (name=='warp' && a.cmd=='action');
            const invoke=()=>name in recheck_signatures ? recheck(name,a,v=>req.reply(v)) : methods[name](a);
            if (mutation) {
                const sid=a.ubus_rpc_session;
                const denied=()=>fail('auth','Нет права на запись.');
                // session.access lives inside this same rpcd process. A synchronous
                // call would block the event loop that must service the request.
                if (sid!=null) {
                    const conn=ubus.connect(); if (!conn) return denied();
                    return conn.defer('session','access',{ubus_rpc_session:sid,scope:'ubus',object:'steer-ui',function:name=='warp' ? 'apply' : name},(code,v)=>{
                        let result=denied();
                        try { if (code===0 && v?.access===true) result=invoke(); }
                        catch (_) { result=fail('internal','Не удалось обработать запрос.'); }
                        if (type(result)=='object') req.reply(result); // a nested deferred replies later
                    }) ?? denied();
                }
                if (req.info?.acl?.user!=='root') return denied();
            }
            return invoke();
        } catch (_) { return fail('internal','Не удалось обработать запрос.'); }
    };
}
for (let name in keys(signatures)) object[name]={args:signatures[name],call:handler(name)};
return {'steer-ui':object};
