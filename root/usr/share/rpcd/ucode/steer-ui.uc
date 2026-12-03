'use strict';
import { api } from 'steer_ui.read';
import { apply } from 'steer_ui.apply';
import { platform, writer } from 'steer_ui.platform';

const methods = api(platform);
return { 'steer-ui': {
    capabilities: { call: () => methods.capabilities() },
    status_get: { args: { fast: true }, call: r => methods.status_get(r.args) },
    dns_status: { call: () => methods.dns_status() },
    diag_get: { call: () => methods.diag_get() },
    explain: { args: { target: '' }, call: r => methods.explain(r.args) },
    spec_get: { args: { section: '', cursor: 0, rev: '' }, call: r => methods.spec_get(r.args) },
    objects_get: { args: { section: '', cursor: 0, rev: '' }, call: r => methods.objects_get(r.args) },
    devices_get: { call: () => methods.devices_get() },
    // uhttpd enforces the distinct write ACL before forwarding the session.
    apply: { args: { draft_ops: [], rev: '' }, call: r => apply(platform, writer, r.args,
        !!r.args?.ubus_rpc_session || r.info?.acl?.user == 'root') },
    splify2_present: { call: () => methods.splify2_present() }
} };
