'use strict';

const limit = 1024 * 1024;
const page_size = 32;
const output_limit = 48 * 1024;
const names = ['splify2', 'luci-app-splify2'];
const errors = {
    no_core: 'Не найден клиент Steer.', no_spec: 'Файл конфигурации Steer не найден.',
    two_sources: 'Присутствуют spec.yaml и spec.json: источник неоднозначен.',
    invalid_spec: 'Не удалось прочитать конфигурацию Steer.',
    oversized: 'Ответ или конфигурация превышает лимит панели.',
    stale: 'Конфигурация изменилась: перечитайте её с начала.',
    daemon_unavailable: 'Нет доступного ответа демона Steer.',
    command_failed: 'Демон Steer не смог выполнить запрос.',
    invalid_args: 'Проверьте параметры запроса.',
    devices_unavailable: 'Нет ответа netifd.'
};
function fail(code) { return { ok: false, code, message: errors[code] }; }
function obj(v) { return type(v) == 'object'; }
function arr(v) { return type(v) == 'array'; }
function text(v, n) { return type(v) == 'string' && length(v) <= n ? v : null; }
function attempt(fn) { try { return fn(); } catch (_) { return null; } }
function decode(v) { return type(v) == 'string' ? attempt(() => json(v)) : null; }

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
    const db = attempt(p.packages);
    const installed = db && ('opkg' in db ? opkg_state(db.opkg) : db.installed);
    const objects = attempt(p.objects);
    if (installed === true || (arr(objects) && index(objects, 'splify2') >= 0))
        return { present: true, mode: 'readonly_splify2', reasons: ['splify2'] };
    const reasons = [];
    if (installed !== false) push(reasons, 'package_db');
    if (!arr(objects)) push(reasons, 'ubus');
    if ((arr(objects) && filter(objects, v => match(v, /^splify2\.p\./))[0]) || attempt(p.residue) !== false)
        push(reasons, 'residue');
    return length(reasons) ? { present: null, mode: 'readonly_unverified', reasons }
        : { present: false, mode: 'preview', reasons: [] };
};

function pick(v, keys_list) {
    const out = {};
    if (!obj(v)) return out;
    for (let k in keys_list) if (k in v) out[k] = v[k];
    return out;
}
function dns(v) {
    if (!obj(v)) return text(v, 255);
    const out = pick(v, ['out', 'ips', 'bootstrap', 'fragment', 'servers', 'mode']);
    if ('url' in v) {
        // Upstream URLs can contain private paths, query tokens or userinfo.
        const m = type(v.url) == 'string' && match(v.url, /^([a-z0-9]+:\/\/(\[[a-fA-F0-9:]+\]|[a-zA-Z0-9.-]+)(:[0-9]{1,5})?)([\/?#]|$)/);
        if (m) out.url = m[1];
        if (!m || out.url != v.url) out.urlRedacted = true;
    }
    return out;
}
function entries(v, project) {
    return obj(v) ? map(keys(v), id => ({ id, ...project(v[id]) })) : [];
}
// Compare known catalogue names only; never return filenames or URLs taken from the spec.
export function catalogue_ids(list, catalogue) {
    const values = [];
    for (let key in ['srs','domains_file','prefixes_file','url']) {
        const v = list[key];
        for (let path in (arr(v) ? v : [v])) if (type(path) == 'string') push(values, path);
    }
    const ids = [];
    for (let item in catalogue) {
        const alternate = replace(item.file, /\.srs\.lst$/, '.srs');
        const hit = filter(values, val => {
            for (let root in ['/etc/steer/lists/', 'lists/', './lists/'])
                if (val == root + item.file || val == root + alternate || (item.manifestFile && val==root+item.manifestFile)) return true;
            if (item.url && val==item.url) return true;
            const url = match(val, /^https:\/\/(raw\.githubusercontent\.com|github\.com)\/([^/]+\/[^/]+)\/[^?#]+/);
            if (!url || (url[2] != item.source && url[2] != 'splify2/splify2-lists')) return false;
            const path = split(url[0], '/');
            // Exact manifest path is strongest; publisher release URLs only supply the filename.
            for (let rel in [item.file, alternate])
                if (substr(url[0], -length(rel) - 1) == '/' + rel) return true;
            if (url[2] == 'splify2/splify2-lists') return false;
            return path[-1] == split(alternate, '/')[-1];
        });
        if (length(hit)) push(ids, item.id);
    }
    return ids;
};

const sections = {
    rules: s => arr(s.rules) ? map(s.rules, (r, index) => {
        const out = pick(r, ['name','enabled','for','to','out','scope','resolve','family','on_family_unavailable','quic','torrent']);
        if (obj(r) && 'dns' in r) out.dns = dns(r.dns);
        return { index, ...out };
    }) : [],
    lan: s => obj(s.lan) ? [pick(s.lan, ['devices', 'addr'])] : [],
    clients: (s,p) => {
        const hosts=p.hosts?p.hosts():[];
        return entries(s.clients,v=>{
            const row=pick(v,['name','label']);
            const mac=arr(v?.mac)&&length(v.mac)==1?v.mac[0]:v?.mac;
            if (!row.name && type(mac)=='string') row.name=filter(hosts,h=>lc(h.mac)==lc(mac))[0]?.name;
            return row;
        });
    },
    lists: (s, p) => entries(s.lists, v => {
        const out = pick(v, ['name','label','all','proto','ports','override_port']);
        if (p.catalog && obj(v)) out.catalogIds = catalogue_ids(v, p.catalog());
        // File paths stay server-side; this is never an endpoint for reading a list file.
        for (let k in ['srs', 'prefixes_file', 'domains_file']) if (obj(v) && k in v) out[k] = true;
        return out;
    }),
    outputs: s => entries(s.outputs, v => pick(v, ['name','label','kind', 'device', 'on_fail'])),
    dns_settings: s => { const out = pick(s.dns, ['mode','upstream','other','bootstrap','cache','traceroute_hops','mesh_clients']); if (obj(s.dns?.cache_ttl)) out.cache_ttl = pick(s.dns.cache_ttl,['min','max','negative']); return [out]; },
    dns: s => entries(s.dns?.upstreams, dns)
};

function page(items, cursor) {
    if (cursor > length(items)) return null;
    const out = [];
    let bytes = 0;
    while (cursor < length(items) && length(out) < page_size) {
        const item = items[cursor];
        const size = length(sprintf('%J', item)) + 8;
        if (bytes + size > output_limit) {
            if (!length(out)) return null;
            break;
        }
        bytes += size;
        push(out, item);
        cursor++;
    }
    return { items: out, next: cursor < length(items) ? cursor : null };
}

function ctl(p, cmd, target) {
    const r = p.ctl(cmd, target);
    if (r?.oversized) return fail('oversized');
    const reply = decode(r?.text);
    if (!obj(reply) || reply.v != 1 || reply.cmd != (cmd == 'fast' ? 'status' : cmd))
        return fail('daemon_unavailable');
    if (reply.code != 0 && !(cmd == 'diag' && reply.code === 1)) return fail('command_failed');
    if (reply.error || reply.code !== r.code || type(reply.stdout) != 'string') return fail('command_failed');
    return { ok: true, code: reply.code, stdout: reply.stdout, spec_path: reply.spec_path };
}

export function api(p) {
    function spec(arg, defaults, allowed) {
        const section = arg?.section ?? defaults;
        const cursor = arg?.cursor ?? 0;
        if (index(allowed, section) < 0 || type(cursor) != 'int' || cursor < 0 ||
            (arg?.rev != null && !match(arg.rev, /^(yaml|json):[0-9a-f]{64}$/)) || (cursor > 0 && !arg?.rev))
            return fail('invalid_args');
        if (!p.core()) return fail('no_core');
        const found = p.sources();
        if (!length(found)) return fail('no_spec');
        if (length(found) > 1) return fail('two_sources');
        const fmt = found[0];
        const hash = p.hash(fmt);
        if (hash == 'oversized') return fail('oversized');
        if (!hash) return fail('invalid_spec');
        const rev = fmt + ':' + hash;
        if (arg?.rev && arg.rev != rev) return fail('stale');
        let r = p.source ? p.source(fmt) : null;
        if (r?.oversized) return fail('oversized');
        const lossless = r?.code === 0;
        if (!lossless) r = p.convert(fmt);
        if (r?.oversized) return fail('oversized');
        const data = decode(r?.text);
        if (r?.code != 0 || !obj(data) || data.version != 2 || ('rules' in data && !arr(data.rules))) return fail('invalid_spec');
        const after = p.sources();
        if (length(after) != 1 || after[0] != fmt || p.hash(fmt) != hash) return fail('stale');
        const chunk = page(sections[section](data, p), cursor);
        if (!chunk) return fail('oversized');
        return { ok: true, rev, sourceFormat: fmt, page: chunk, editable: lossless, reason: lossless ? (fmt == 'yaml' ? null : 'legacy_json') : 'lossy_convert' };
    }
    return {
        splify2_present: () => ({ ok: true, ...coexist(p) }),
        capabilities: () => {
            const base = coexist(p);
            const core = p.core();
            const r = core ? p.version() : null;
            const version = r?.code == 0 ? text(decode(r.text)?.core, 64) : null;
            const daemon = core ? ctl(p, 'version') : null;
            const customSource = daemon?.ok && daemon.spec_path != '/etc/steer/spec.yaml' && daemon.spec_path != '/etc/steer/spec.json';
            return { ok: true, ...base, core: { available: core, version }, daemon: { available: daemon?.ok === true, customSource: !!customSource },
                features: { write: base.present === false && daemon?.ok === true && !customSource && !!p.source, draft: base.present === false, specSource: 'source_or_convert' }, limits: { pageSize: page_size } };
        },
        spec_get: arg => spec(arg, 'rules', keys(sections)),
        objects_get: arg => spec(arg, 'outputs', ['lan','clients','lists','outputs','dns','dns_settings']),
        status_get: arg => {
            if (!p.core()) return fail('no_core');
            const r = ctl(p, arg?.fast === true ? 'fast' : 'status');
            if (!r.ok) return r;
            const snapshot = decode(r.stdout);
            if (!obj(snapshot?.outputs)) return fail('command_failed');
            const outputs = entries(snapshot.outputs, v => ({ kind: text(v?.kind, 48),
                up: type(v?.up) == 'bool' ? v.up : (type(v?.group?.up) == 'bool' ? v.group.up : null),
                failed: v?.failed === true, unavailable: obj(v?.unavail) }));
            if (length(sprintf('%J', outputs)) > output_limit) return fail('oversized');
            // --fast may fall back to a live response; do not claim a cached result without evidence.
            return { ok: true, status: { outputs } };
        },
        dns_status: () => {
            const r = ctl(p,'dns-log'); if (!r.ok) return r;
            const log = decode(r.stdout); if (!obj(log)) return fail('command_failed');
            const servers = map(log.upstreams ?? [], u => pick(u,['name','state','ok']));
            return length(sprintf('%J',servers)) > output_limit ? fail('oversized') : {ok:true,servers};
        },
        diag_get: () => {
            if (!p.core()) return fail('no_core');
            const r = ctl(p, 'diag');
            if (!r.ok) return r;
            const snapshot = decode(r.stdout);
            if (!arr(snapshot?.checks)) return fail('command_failed');
            const checks = map(snapshot.checks, v => ({ id: text(v?.id, 64), verdict: text(v?.verdict, 16), what: text(v?.what, 2048), why: text(v?.why, 4096) }));
            if (length(sprintf('%J', checks)) > output_limit) return fail('oversized');
            return { ok: true, checks, healthy: r.code == 0 };
        },
        explain: arg => {
            const target = text(arg?.target, 253);
            if (!target || !match(target, /^[a-zA-Z0-9:][a-zA-Z0-9.:-]*$/) || match(target, /[^a-zA-Z0-9.:-]/))
                return fail('invalid_args');
            if (!p.core()) return fail('no_core');
            const r = ctl(p, 'explain', target);
            if (!r.ok) return r;
            // Only project the built-in matcher line; never send raw diagnostics or DNS URLs.
            const m = match(r.stdout, / -> output "([A-Za-z0-9_.-]{1,63})"/);
            const result = m ? 'matched' : (index(r.stdout, ' -> no channel matches -> direct') >= 0 ? 'direct' : 'unresolved');
            return { ok: true, answer: { target, result, output: m?.[1] } };
        },
        devices_get: () => {
            const devices = attempt(p.devices);
            if (!obj(devices)) return fail('devices_unavailable');
            const items = filter(entries(devices, v => ({ name: text(v?.display_name,120), up: v?.up === true, present: v?.present === true, selectable: false })), d => d.id != 'lo');
            for (let h in (p.hosts ? p.hosts() : [])) push(items, { id: h.id, name: h.name, up: true, present: true, selectable: true });
            return length(sprintf('%J', items)) > output_limit ? fail('oversized') : { ok: true, devices: items };
        }
    };
};
