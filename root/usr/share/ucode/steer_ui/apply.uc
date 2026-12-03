'use strict';
import { coexist } from 'steer_ui.read';

const limit = 1024 * 1024;
const fields = ['name','enabled','for','to','out','scope','resolve','family','on_family_unavailable','quic','torrent','dns'];
const dns_fields = ['url','out','ips','bootstrap','fragment','servers','mode'];
const choices = { scope: ['global','device'], resolve: ['realip','fakeip'], family: [4,6,'4','6','both'],
    on_family_unavailable: ['fallback','block'], quic: ['allow','block'], torrent: ['allow','direct','block'] };
const errors = {
    invalid_ops: 'Проверьте заполнение правила и списков.', list_missing: 'Список сервиса ещё не установлен на роутере.',
    download: 'Не удалось получить список сервиса по HTTPS. Проверьте доступ роутера к издателю; предел одного файла — 1 МиБ.',
    device_missing: 'Устройство больше не видно в локальной сети. Выберите его заново.',
    duplicate: 'Имя нового списка или клиента уже занято. Обновите страницу.',
    legacy_json: 'Для записи нужен единственный активный файл spec.yaml. Перенос spec.json выполняется отдельно.',
    readonly: 'Запись недоступна: обнаружен splify2 или не удалось проверить его отсутствие.',
    auth: 'Нет права на изменение правил Steer.', stale: 'Правила уже изменились. Обновите страницу перед повтором.',
    busy: 'Другая операция уже меняет правила или закрыт доступ к файлу.',
    no_source: 'Эта версия Steer не умеет безопасно читать исходные правила.',
    daemon: 'Нет ответа от Steer с подтверждённым путём к spec.yaml.',
    io: 'Не удалось подготовить или сохранить файлы на роутере.', too_large: 'Черновик слишком большой.',
    check: 'Steer отклонил проверку правил. Действующая конфигурация не изменена.',
    rejected: 'Steer не применил правила. Исходный файл восстановлен; проверьте состояние демона.',
    unknown: 'Исход применения неизвестен. Не повторяйте команду до проверки Steer и резервной копии.',
};
function fail(code) { return { ok:false, code, message: errors[code] }; }
function obj(x) { return type(x) == 'object'; }
function arr(x) { return type(x) == 'array'; }
function decode(x) { try { return json(x); } catch (_) { return null; } }
function str(x, n) { return type(x) == 'string' && length(x) <= n && !match(x, /[[:cntrl:]]/); }
function id(x) { return str(x, 31) && match(x, /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/) && !match(x, /[^a-zA-Z0-9_.-]/); }
function strings(x, n, predicate) {
    if (!arr(x) || length(x) > n) return false;
    for (let s in x) if (!predicate(s)) return false;
    return true;
}
function dns_value(key, value) {
    if (key == 'url') return str(value, 1024) && match(value, /^(https|tls|udp|tcp|quic|h3):\/\//);
    if (key == 'fragment') return type(value) == 'bool';
    if (key == 'out') return id(value);
    if (key == 'mode') return value == 'race' || value == 'failover';
    return (key == 'ips' || key == 'bootstrap' || key == 'servers') && strings(value, 32, x => str(x, 255));
}
function valid(key, value) {
    if (key == 'name') return str(value, 31) && !match(value, /"/);
    if (key == 'enabled') return type(value) == 'bool';
    if (key == 'to' || key == 'for') return id(value) || (strings(value, 64, id) && length(value));
    if (key == 'out') return id(value);
    if (key == 'dns') {
        if (id(value)) return true;
        if (!obj(value) || !length(keys(value))) return false;
        for (let k in keys(value)) if (!dns_value(k, value[k])) return false;
        return true;
    }
    return arr(choices[key]) && index(choices[key], value) >= 0;
}
function patch(target, set, unset, allowed, validate) {
    if (!obj(set) || !strings(unset, length(allowed), k => index(allowed,k) >= 0)) die('invalid_ops');
    for (let k in keys(set)) {
        if (index(allowed,k) < 0 || !validate(k,set[k]) || index(unset,k) >= 0) die('invalid_ops');
        target[k] = set[k];
    }
    for (let k in unset) delete target[k];
}

// ucode's JSON VM represents decimals as doubles. Mask number tokens from the
// original JSON before parsing, then restore their exact spelling on emission.
const token = /"([^"\\]|\\.)*"|-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/g;
function source_tree(raw, ops) {
    const decoded = decode(raw);
    if (!obj(decoded) || decoded.version !== 2 || ('rules' in decoded && !arr(decoded.rules))) die('no_source');
    const existing = sprintf('%J', decoded) + sprintf('%J', ops);
    let tag = 'STEER_UI_NUM_';
    while (index(existing, tag) >= 0) tag += '_';
    const nums = [];
    const masked = replace(raw, token, value => {
        if (substr(value, 0, 1) == '"') return value;
        push(nums, value);
        return '"' + tag + (length(nums)-1) + '"';
    });
    return { data: decode(masked), encode: data => replace(sprintf('%J', data), token, value => {
        if (index(value, '"' + tag) !== 0) return value;
        return nums[int(substr(value, length(tag)+1, length(value)-length(tag)-2))];
    }) + '\n' };
}

function manual_lists(body, suffix, files, id) {
    if (type(body) != 'string' || length(body) > 32768) die('invalid_ops');
    const domains = [], prefixes = [];
    for (let line in split(body, '\n')) {
        const v = trim(line);
        if (!v || substr(v,0,1) == '#') continue;
        if (match(v, /^([0-9]{1,3}\.){3}[0-9]{1,3}(\/[0-9]{1,2})?$/) ||
            (index(v, ':') >= 0 && match(v, /^[A-Fa-f0-9:.]+(\/[0-9]{1,3})?$/))) push(prefixes,v);
        else if (length(v) <= 253 && match(v, /^=?([a-zA-Z0-9-]+\.)+[a-zA-Z0-9-]+\.?$/)) push(domains,v);
        else die('invalid_ops');
    }
    const list = {};
    const domain_file = id + '-domains.lst', prefix_file = id + '-prefixes.lst';
    if (length(domains)) { files[domain_file] = join('\n', domains) + '\n'; list.domains_file = ['steer-ui-lists/' + suffix + '/' + domain_file]; }
    if (length(prefixes)) { files[prefix_file] = join('\n', prefixes) + '\n'; list.prefixes_file = ['steer-ui-lists/' + suffix + '/' + prefix_file]; }
    if (!length(keys(list))) die('invalid_ops');
    return list;
}

export function update_tree(raw, ops, p, w, suffix) {
    if (!arr(ops) || !length(ops) || length(ops) > 256 || length(sprintf('%J',ops)) > 131072) die('invalid_ops');
    const tree = source_tree(raw, ops), data = tree.data, encode = tree.encode;
    const original = encode(data);
    const rules = {}, files = {}, downloads = {};
    let order = [], reorder = null;
    for (let i=0; i < length(data.rules ?? []); i++) { rules['' + i] = data.rules[i]; push(order,i); }
    for (let op in ops) {
        if (!obj(op)) die('invalid_ops');
        const i = op.id;
        const key = '' + i;
        switch (op.op) {
        case 'enable':
        case 'set':
        case 'add':
        case 'remove':
            if (type(i) != 'int' || i < -10000 || i > 10000) die('invalid_ops');
            if (op.op == 'add') {
                if (i >= 0 || key in rules) die('invalid_ops');
                rules[key] = {}; push(order, i);
            }
            if (!obj(rules[key])) die('invalid_ops');
            if (op.op == 'remove') { delete rules[key]; order = filter(order, x => x !== i); }
            else if (op.op == 'enable') patch(rules[key], { enabled: op.enabled }, [], fields, valid);
            else {
                patch(rules[key], op.set ?? {}, op.unset ?? [], fields, valid);
                if (op.dnsPatch) {
                    if (!obj(rules[key].dns) || ('dns' in (op.set ?? {})) || index(op.unset ?? [], 'dns') >= 0) die('invalid_ops');
                    patch(rules[key].dns, op.dnsPatch.set ?? {}, op.dnsPatch.unset ?? [], dns_fields, dns_value);
                }
            }
            break;
        case 'dns_settings':
        case 'dns_ttl':
        case 'dns_server':
        case 'dns_remove':
            data.dns ??= {};
            if (!obj(data.dns)) die('invalid_ops');
            if (op.op == 'dns_settings') {
                patch(data.dns, op.set, op.unset, ['mode','upstream','other','bootstrap','cache','traceroute_hops','mesh_clients'], (k,v) =>
                    k == 'mode' ? index(['realip','fakeip'],v)>=0 : k=='upstream'||k=='other' ? id(v) : k=='bootstrap' ? strings(v,128,x=>str(x,64)) :
                    k=='cache' ? type(v)=='int' && v>=0 && v<=100000 : type(v)=='bool');
            } else if (op.op == 'dns_ttl') {
                data.dns.cache_ttl ??= {}; if (!obj(data.dns.cache_ttl)) die('invalid_ops');
                patch(data.dns.cache_ttl,op.set,op.unset,['min','max','negative'],(k,v)=>type(v)=='int' && (k=='max' ? v>=1 && v<=604800 : v>=0 && v<=86400));
            } else {
                if (!id(i)) die('invalid_ops');
                data.dns.upstreams ??= {}; if (!obj(data.dns.upstreams)) die('invalid_ops');
                if (op.op=='dns_remove') delete data.dns.upstreams[i];
                else { data.dns.upstreams[i] ??= {}; if (!obj(data.dns.upstreams[i])) die('invalid_ops'); patch(data.dns.upstreams[i],op.set,op.unset,dns_fields,dns_value); }
            }
            break;
        case 'reorder':
            if (reorder || !arr(op.order)) die('invalid_ops');
            reorder = op.order;
            break;
        case 'add_list':
            if (!id(i) || i == 'all') die('invalid_ops');
            data.lists ??= {};
            if (!obj(data.lists) || i in data.lists) die('duplicate');
            let list;
            if (op.kind == 'catalog') {
                const item = filter(p.catalog(), x => x.id == op.catalog)[0];
                if (!item) die('list_missing');
                let file = w.lookup(item.file), format = item.format ?? (match(item.file,/\.srs(\.lst)?$/) ? 'srs' : item.kind=='Домены' ? 'domains_file' : 'prefixes_file');
                if (!file && item.manifestFile && item.manifestFile != item.file) {
                    file = w.lookup(item.manifestFile);
                    if (file) format = item.kind=='Домены' ? 'domains_file' : 'prefixes_file';
                }
                if (!file) {
                    if (!item.url || !w.fetch_list) die('list_missing');
                    downloads[item.file] = item;
                    if (length(keys(downloads))>8) die('too_large');
                    file = 'lists/'+item.file;
                }
                list = { [format]: [file] };
            } else if (op.kind == 'manual') list = manual_lists(op.text, suffix, files, i);
            else die('invalid_ops');
            patch(list, op.options ?? {}, [], ['proto','ports','override_port'], (k,v) =>
                k == 'proto' ? index(['tcp','udp','both'],v) >= 0 : k == 'override_port' ? type(v) == 'int' && v > 0 && v <= 65535 :
                strings(v, 16, x => (type(x) == 'int' && x > 0 && x <= 65535) || (str(x,11) && match(x,/^[0-9]{1,5}-[0-9]{1,5}$/))));
            data.lists[i] = list;
            break;
        case 'add_client':
            if (!id(i) || i == 'lan') die('invalid_ops');
            const device = filter(p.hosts(), h => h.id == op.device)[0];
            if (!device) die('device_missing');
            data.clients ??= {};
            if (!obj(data.clients) || i in data.clients) die('duplicate');
            data.clients[i] = { mac: [device.mac] };
            break;
        default: die('invalid_ops');
        }
    }
    if (reorder) {
        if (length(reorder) != length(order)) die('invalid_ops');
        const seen = {};
        for (let i in reorder) {
            if (type(i) != 'int' || !((''+i) in rules) || seen[''+i]) die('invalid_ops');
            seen[''+i] = true;
        }
        order = reorder;
    }
    if ('rules' in data || length(order)) data.rules = map(order, i => rules[''+i]);
    const body = encode(data);
    return { body, files, downloads, changed: body !== original };
};

export function apply(p, w, arg, authorized) {
    if (!authorized) return fail('auth');
    const rev = arg?.rev;
    if (type(rev) != 'string' || !match(rev, /^yaml:[0-9a-f]{64}$/) || match(rev, /[^a-f0-9ylm:]/))
        return fail(type(rev) == 'string' && index(rev, 'json:') == 0 ? 'legacy_json' : 'stale');
    if (coexist(p).present !== false) return fail('readonly');
    const lock = w.lock();
    if (!lock) return fail('busy');
    let result, dir, files = {}, keepFiles = false, published = false;
    function still_current() {
        const found = p.sources();
        return length(found) == 1 && found[0] == 'yaml' && 'yaml:' + p.hash('yaml') == rev;
    }
    try {
        if (w.pending()) die('unknown');
        if (!still_current()) die('stale');
        const backend = decode(p.ctl('version')?.text);
        if (backend?.v !== 1 || backend.cmd != 'version' || backend.code !== 0 || backend.error || backend.spec_path != '/etc/steer/spec.yaml') die('daemon');
        const original = w.original();
        const raw = p.source('yaml');
        if (raw?.code !== 0 || !raw.text) die('no_source');
        if (!original || length(original) > limit || !still_current()) die('stale');
        dir = w.stage();
        if (!dir) die('io');
        const candidate = update_tree(raw.text, arg.draft_ops, p, w, split(dir,'.')[-1]);
        files = candidate.files;
        if (!candidate.changed) result = { ok:true, saved:false, applied:false, unchanged:true, rev };
        else {
            if (length(candidate.body) > limit) die('too_large');
            const deadline=time()+15;
            for (let file in keys(candidate.downloads)) {
                if (!still_current()) die('stale');
                if (coexist(p).present !== false) die('readonly');
                const remaining=deadline-time();
                if (remaining<=0 || !w.fetch_list(dir,candidate.downloads[file],remaining)) die('download');
            }
            if (!w.write(dir, candidate.body, original) || !w.materialize(dir, candidate.files)) die('io');
            const check = w.ctl('check', dir, false);
            if (check?.v !== 1 || check.cmd != 'check' || check.code !== 0 || check.error) die('check');
            if (!still_current()) die('stale');
            if (coexist(p).present !== false) die('readonly');
            if (!w.publish(dir)) die('io');
            published = true; keepFiles = true;
            if (coexist(p).present !== false || !w.live_matches(dir)) die('unknown');
            const applied = w.ctl('apply', dir, true);
            if (applied?.v !== 1 || applied.cmd != 'apply' || !w.live_matches(dir)) die('unknown');
            if (applied.code === 0 && !applied.error && applied.saved === true && type(applied.applied) == 'bool') {
                if (!w.finish()) die('unknown');
                result = { ok:true, saved:true, applied:applied.applied, rev:'yaml:' + p.hash('yaml') };
            } else if (applied.saved === false && applied.applied === false && coexist(p).present === false && w.restore() && w.finish()) {
                published = false; keepFiles = false; die('rejected');
            } else die('unknown');
        }
    } catch (e) {
        const reason = type(e) == 'object' ? e.message : e;
        result = fail(published ? 'unknown' : (reason in errors ? reason : 'io'));
    }
    if (dir && !(published && result.code == 'unknown')) w.clean(dir, keepFiles, files);
    lock.close();
    return result;
};
