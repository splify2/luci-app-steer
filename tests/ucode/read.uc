'use strict';
import { api, opkg_state } from 'steer_ui.read';

const good_db = 'Package: libc\nStatus: install ok installed\n';
const installed_db = good_db + '\nPackage: replacement\nProvides: unrelated, splify2 (= 1.0), another\nStatus: install user installed\n';
assert(opkg_state(good_db) === false, 'opkg clean');
assert(opkg_state(installed_db) === true, 'opkg installed virtual provider');
assert(opkg_state(good_db + '\nPackage: luci-app-splify2\nStatus: install ok installed\n') === true, 'old name');
assert(opkg_state(good_db + '\nPackage: not-splify2\nStatus: install ok installed\n') === false, 'exact match');
assert(opkg_state(good_db + '\nPackage: splify2\nStatus: deinstall ok config-files\n') === false, 'removed');
assert(opkg_state(good_db + '\nPackage: splify2\nStatus: install ok unpacked\n') === null, 'partial install');
assert(opkg_state('') === null && opkg_state(good_db + 'bad') === null, 'invalid database');

const hash = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
let spec = {
    version: 2, lan: { devices: ['br-lan'], token: 'SECRET' },
    rules: [{ name: 'first', to: ['example'], out: 'wan', dns: { url: 'https://dns.example/query?secret=SECRET', ips: ['192.0.2.2'], token: 'SECRET' } },
            { name: 'second', enabled: false, to: 'all', out: 'wan', dns: { url: 'https://SECRET@dns.example/query' } }],
    outputs: { wan: { kind: 'awg', private_key: 'SECRET', on_fail: 'direct' } },
    lists: { example: { domains_file: ['/root/SECRET'], ports: [443], proto: 'tcp' } }
};
function reply(cmd, data, code, extra) {
    code ??= 0;
    return { code, text: sprintf('%J', { v: 1, cmd, code, stdout: sprintf('%J', data), stderr: 'SECRET', ...(extra ?? {}) }) };
}
const env = {
    packages: () => ({ opkg: good_db }), objects: () => [], residue: () => false,
    core: () => true, sources: () => ['yaml'], hash: () => hash,
    convert: () => ({ code: 0, text: sprintf('%J', spec) }),
    version: () => ({ code: 0, text: '{"core":"2.3.0","secret":"SECRET"}' }),
    ctl: cmd => {
        switch (cmd) {
        case 'version': return reply(cmd, {}, 0, { spec_path: '/etc/steer/spec.yaml' });
        case 'status': case 'fast': return reply('status', { outputs: { wan: { kind: 'awg', up: false, failed: true, awg: { key: 'SECRET' } } } });
        case 'diag': return reply(cmd, { checks: [{ id: 'output', verdict: 'fail', what:'Выход не отвечает', why:'Проверьте подключение', internal:'SECRET' }] }, 1);
        case 'explain': return reply(cmd, '', 0, { stdout: '192.0.2.1 -> rule "a" -> output "wan"\n     DNS: https://SECRET\n' });
        }
        return { code: 2 };
    },
    devices: () => ({ 'br-lan': { up: true, present: true, macaddr: 'SECRET' } })
};
function no_secret(v) { assert(index(sprintf('%J', v), 'SECRET') < 0, 'must not expose diagnostic/config secrets'); }
function adapt(override) { return api({ ...env, ...override }); }
const rpcs = api(env);
const caps = rpcs.capabilities();
assert(caps.mode == 'preview' && caps.core.version == '2.3.0' && caps.daemon.available && !caps.daemon.customSource && caps.features.write === false, 'capabilities');
no_secret(caps);
assert(adapt({ packages: () => ({ opkg: installed_db }), objects: () => null }).splify2_present().mode == 'readonly_splify2');
assert(adapt({ packages: () => ({ installed: true }) }).splify2_present().present === true);
assert(adapt({ packages: () => ({ installed: false }) }).splify2_present().present === false);
assert(adapt({ packages: () => null, objects: () => ['splify2'] }).splify2_present().present === true);
assert(adapt({ packages: () => ({ installed: null }) }).splify2_present().mode == 'readonly_unverified');
assert(adapt({ objects: () => ['splify2.p.plugin'] }).splify2_present().reasons[0] == 'residue');
assert(adapt({ objects: () => null }).splify2_present().reasons[0] == 'ubus');
assert(adapt({ residue: () => true }).splify2_present().present === null);
assert(adapt({ core: () => false }).status_get().code == 'no_core');
assert(adapt({ sources: () => [] }).spec_get().code == 'no_spec');
assert(adapt({ sources: () => ['json', 'yaml'] }).spec_get().code == 'two_sources');
assert(adapt({ convert: () => ({ code: 0, text: '{' }) }).spec_get().code == 'invalid_spec');
const empty = adapt({ convert: () => ({ code: 0, text: '{"version":2}' }) }).spec_get();
assert(empty.ok && length(empty.page.items) == 0, 'version-only spec is valid');
assert(adapt({ convert: () => ({ code: 0, text: '{"version":2,"rules":{}}' }) }).spec_get().code == 'invalid_spec');
assert(adapt({ convert: () => ({ code: 0, oversized: true }) }).spec_get().code == 'oversized');
assert(adapt({ hash: () => 'oversized' }).spec_get().code == 'oversized');
let count = 0;
assert(adapt({ hash: () => ++count == 1 ? hash : 'changed' }).spec_get().code == 'stale');
assert(rpcs.spec_get({ section: '../../etc' }).code == 'invalid_args');
assert(rpcs.spec_get({ cursor: 1 }).code == 'invalid_args');
assert(rpcs.spec_get({ rev: 'json:' + hash }).code == 'stale');
const rules = rpcs.spec_get();
assert(rules.ok && rules.rev == 'yaml:' + hash && rules.reason == 'lossy_convert' && !rules.editable && rules.page.next == null, 'rule page');
assert(rules.page.items[0].index === 0 && rules.page.items[1].index === 1 && rules.page.items[1].enabled === false);
assert(rules.page.items[0].dns.url == 'https://dns.example' && rules.page.items[1].dns.urlRedacted);
no_secret(rules);
const lists = rpcs.objects_get({ section: 'lists', rev: rules.rev });
assert(lists.page.items[0].ports[0] == 443 && lists.page.items[0].domains_file === true);
no_secret(lists);
const outs = rpcs.objects_get();
assert(outs.page.items[0].on_fail == 'direct'); no_secret(outs);
const status = rpcs.status_get({ fast: true });
assert(status.status.outputs[0].id == 'wan' && status.status.outputs[0].up === false); no_secret(status);
assert(adapt({ ctl: () => ({ code: 1 }) }).status_get().code == 'daemon_unavailable');
const diag = rpcs.diag_get();
assert(diag.ok && diag.healthy === false && diag.checks[0].verdict == 'fail' && diag.checks[0].why=='Проверьте подключение'); no_secret(diag);
for (let target in ['-x', 'abc;ls', '$(pwd)', 'a\nb', 'a b', '']) assert(rpcs.explain({ target }).code == 'invalid_args');
const answer = rpcs.explain({ target: '2001:db8::1' });
assert(answer.ok && answer.answer.output == 'wan' && answer.answer.result == 'matched'); no_secret(answer);
const devices = rpcs.devices_get();
assert(devices.devices[0].id == 'br-lan' && devices.devices[0].up === true); no_secret(devices);
assert(adapt({ devices: () => null }).devices_get().code == 'devices_unavailable');
for (let i = 0; i < 40; i++) push(spec.rules, { to: 'all', out: 'wan' });
const first = rpcs.spec_get();
assert(first.page.next == 32 && length(first.page.items) == 32);
const second = rpcs.spec_get({ cursor: first.page.next, rev: first.rev });
assert(second.page.next == null && second.page.items[0].index == 32 && length(second.page.items) == 10);
print('ucode RPC contract: OK\n');
