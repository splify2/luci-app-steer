'use strict';
import * as fs from 'fs';
import * as ubus from 'ubus';

const cli = '/usr/sbin/steer';
const base = '/etc/steer';
const active = base + '/spec.yaml';
const backup = base + '/.steer-ui-backup';
const pending = base + '/.steer-ui-pending';
const limit = 1024 * 1024;

// Only callers below can build a command. No RPC-supplied path, executable or shell fragment.
function run(cmd, stdin, seconds) {
    const proc = fs.popen('/usr/bin/timeout -k 1 ' + (seconds ?? 4) + ' ' + cmd + ' <' + (stdin ?? '/dev/null') + ' 2>/dev/null', 'r');
    if (!proc) return { code: -1 };
    const text = proc.read(limit + 1);
    const code = proc.close();
    if (text == null) return { code: -1 };
    if (length(text) > limit) return { code, oversized: true };
    return { code, text };
}

function local_text(path) {
    if (fs.lstat(path)?.type != 'file') return null;
    return fs.readfile(path, limit + 1);
}

function apk_state() {
    // apk 3 checks local installed providers too. First check the database can be opened;
    // the packages are queried individually so code 1 means that one package is absent.
    if (fs.stat('/lib/apk/db/installed')?.type != 'file') return null;
    // A successful installed-only listing, which must not be empty on a router, is stronger.
    const installed = run('/usr/bin/apk --no-network --repositories-file /dev/null info');
    if (installed.code != 0 || !installed.text) return null;
    let uncertain = false;
    for (let name in ['splify2', 'luci-app-splify2']) {
        const result = run('/usr/bin/apk --no-network --repositories-file /dev/null info --installed ' + name);
        if (result.code == 0 && result.text) return true;
        if (result.code != 1 || result.text != '') uncertain = true;
    }
    return uncertain ? null : false;
}

function net_call(fn) {
    const conn = ubus.connect();
    if (!conn) return null;
    let result;
    try { result = fn(conn); } catch (_) { result = null; }
    conn.disconnect();
    return result;
}

function decode(text) { try { return json(text); } catch (_) { return null; } }
const catalogue = decode(local_text('/usr/share/steer-ui/catalog.json'))?.entries ?? [];
function own_directory(path) {
    const info = fs.lstat(path);
    return info?.type == 'directory' && info.uid === 0 && !(info.mode & 18);
}
function path_hash(path) {
    const stat = fs.lstat(path);
    if (stat?.type != 'file') return null;
    if (stat.size > limit) return 'oversized';
    const result = run('/bin/busybox sha256sum ' + path);
    return result.code == 0 ? match(result.text, /^([0-9a-f]{64}) /)?.[1] : null;
}
function private_file(path, body) {
    const fp = fs.open(path, 'wxe', 384); // 0600, exclusive creation
    if (!fp) return false;
    const ok = fp.write(body) === length(body);
    return fp.close() && ok;
}
function safe_rel(file) {
    return type(file)=='string' && length(file)<=255 && match(file,/^[A-Za-z0-9_-][A-Za-z0-9_.\/-]*$/) && !match(file,/(^|\/)\.\.?($|\/)|\/\/|[[:cntrl:]]/);
}
function hosts() {
    const result = [], seen = {};
    const content = fs.readfile('/tmp/dhcp.leases', 131072) ?? '';
    for (let line in split(content, '\n')) {
        const parts = split(line, /[ \t]+/), expiry = parts[0], mac = parts[1], ip = parts[2], name = parts[3];
        if (!mac || !match(mac, /^[a-fA-F0-9]{2}(:[a-fA-F0-9]{2}){5}$/) || match(mac, /[^a-fA-F0-9:]/)) continue;
        if (int(expiry) && int(expiry) < time()) continue;
        const id = 'host_' + replace(lc(mac), /:/g, '');
        if (seen[id]) continue;
        seen[id] = true;
        push(result, { id, mac, name: name && name != '*' ? substr(name, 0, 80) : ip });
    }
    return result;
}

export const platform = {
    core: () => fs.stat(cli)?.type == 'file',
    version: () => run(cli + ' version --json'),
    ctl: (cmd, target) => {
        const args = { version: 'version', status: 'status', fast: 'status fast', diag: 'diag', 'dns-log':'dns-log' };
        if (cmd == 'explain' && type(target) == 'string' && match(target, /^[a-zA-Z0-9:][a-zA-Z0-9.:-]{0,252}$/) && !match(target, /[^a-zA-Z0-9.:-]/))
            return run(cli + ' ctl --socket /etc/steer/steer.sock explain ' + target);
        if (args[cmd]) return run(cli + ' ctl --socket /etc/steer/steer.sock ' + args[cmd]);
        return { code: -1 };
    },
    sources: () => filter(['yaml', 'json'], fmt => fs.lstat('/etc/steer/spec.' + fmt) != null),
    hash: fmt => (fmt == 'yaml' || fmt == 'json') ? path_hash(base + '/spec.' + fmt) : null,
    source: fmt => (fmt == 'yaml' || fmt == 'json') ? run(cli + ' spec source --json --spec ' + base + '/spec.' + fmt) : null,
    convert: fmt => (fmt == 'yaml' || fmt == 'json') ? run(cli + ' spec convert --json --spec ' + base + '/spec.' + fmt) : null,
    catalog: () => catalogue,
    hosts,
    packages: () => {
        if (fs.stat('/usr/bin/apk') || fs.stat('/lib/apk/db/installed')) return { installed: apk_state() };
        return { opkg: local_text('/usr/lib/opkg/status') };
    },
    residue: () => fs.lstat('/usr/libexec/rpcd/splify2') != null,
    objects: () => net_call(conn => conn.list()),
    devices: () => net_call(conn => {
        const devices = conn.call('network.device','status',{});
        const names = {lan:'Домашняя сеть',wan:'Интернет (WAN)',wan6:'Интернет (IPv6)'};
        for (let net in (conn.call('network.interface','dump',{})?.interface ?? [])) {
            const dev = devices?.[net.l3_device ?? net.device];
            if (dev && !dev.display_name) dev.display_name = names[net.interface] ?? net.interface;
        }
        return devices;
    })
};

export const writer = {
    lock: () => {
        if (!own_directory(base)) return null;
        const path = base + '/.steer-ui-lock';
        const entry = fs.lstat(path);
        if (entry && (entry.type != 'file' || entry.uid !== 0 || entry.nlink !== 1)) return null;
        const fp = fs.open(path, 'ae', 384);
        if (!fp?.lock('xn')) { fp?.close(); return null; }
        return fp;
    },
    pending: () => fs.lstat(pending) != null,
    original: () => local_text(active),
    lookup: file => {
        if (!safe_rel(file)) return null;
        const path = base + '/lists/' + file;
        const st = fs.lstat(path);
        return st?.type == 'file' && st.size > 0 && fs.realpath(path) == path ? 'lists/' + file : null;
    },
    fetch_list: (dir, item, seconds) => {
        // Both path and URL come from the packaged index, never the draft or spec.
        if (!safe_rel(item.file) || type(item.url) != 'string' || !match(item.url,/^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._\/%+-]+$/) || match(item.url, /[[:cntrl:]]/)) return false;
        const parent = split(item.file,'/'); pop(parent);
        let folder = base;
        for (let part in ['lists', ...parent]) {
            folder += '/' + part;
            if (!fs.lstat(folder)) fs.mkdir(folder,493);
            if (!own_directory(folder)) return false;
        }
        const target = base + '/lists/' + item.file, tmp = dir + '/download';
        const r = run("/bin/sh -c 'ulimit -f 1024 || exit 1; exec /usr/bin/curl -q --fail --silent --location --proto =https --proto-redir =https --max-redirs 4 --max-filesize 1048576 --max-time " + seconds + ' --output ' + tmp + ' -- ' + item.url + "'", null, seconds+1);
        const st = fs.lstat(tmp);
        let ok = r.code === 0 && st?.type == 'file' && st.size > 0 && st.size <= 1048576;
        if (ok) {
            const header=fs.readfile(tmp,128);
            ok = item.format == 'srs' ? substr(header,0,3)=='SRS' : !!header && !match(header,/^[[:space:]]*</);
        }
        // Same filesystem, atomic no-clobber publication of a complete cached file.
        if (ok) ok = run('/bin/busybox ln ' + tmp + ' ' + target).code === 0;
        fs.unlink(tmp); return ok;
    },
    stage: () => {
        const r = run('/bin/busybox mktemp -d ' + base + '/.steer-ui.XXXXXXXX');
        const dir = trim(r?.text ?? '');
        if (r?.code != 0 || !match(dir, /^\/etc\/steer\/\.steer-ui\.[A-Za-z0-9]{8}$/)) return null;
        return dir;
    },
    write: (dir, body, original) => private_file(dir + '/spec.yaml', body) && private_file(dir + '/original', original),
    materialize: (dir, files) => {
        if (!length(keys(files))) return true;
        const listdir = base + '/steer-ui-lists';
        if (!own_directory(listdir)) fs.mkdir(listdir, 448);
        if (!own_directory(listdir)) return false;
        const target = listdir + '/' + split(dir, '.')[-1];
        if (!fs.mkdir(target, 448)) return false;
        for (let key in keys(files)) if (!private_file(target + '/' + key, files[key])) return false;
        return true;
    },
    ctl: (cmd, dir, published) => {
        if (cmd != 'check' && cmd != 'apply') return null;
        return decode(run(cli + ' ctl --socket /etc/steer/steer.sock ' + cmd,
            published ? dir + '/candidate' : dir + '/spec.yaml', cmd == 'check' ? 8 : 14)?.text);
    },
    publish: dir => {
        const content = local_text(dir + '/spec.yaml');
        // Keep a private copy for stdin: opening the live path could read an external edit.
        if (!content || !private_file(dir + '/candidate', content) || !fs.rename(dir + '/original', backup) ||
            !private_file(pending, split(dir, '/')[-1] + '\n')) return false;
        if (!fs.rename(dir + '/spec.yaml', active)) { fs.unlink(pending); return false; }
        return true;
    },
    live_matches: dir => {
        const sha = path_hash(dir + '/candidate');
        return sha && sha != 'oversized' && sha === path_hash(active) && !fs.lstat(base + '/spec.json');
    },
    restore: () => fs.rename(backup, active),
    finish: () => !!fs.unlink(pending),
    clean: (dir, keepFiles, files) => {
        for (let file in ['spec.yaml','original','candidate','download']) fs.unlink(dir + '/' + file);
        fs.rmdir(dir);
        if (!keepFiles && length(keys(files))) {
            const target = base + '/steer-ui-lists/' + split(dir, '.')[-1];
            if (!own_directory(target)) return;
            for (let file in keys(files)) fs.unlink(target + '/' + file);
            fs.rmdir(target);
        }
    }
};
