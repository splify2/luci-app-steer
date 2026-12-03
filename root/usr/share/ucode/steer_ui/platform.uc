'use strict';
import * as fs from 'fs';
import * as ubus from 'ubus';

const cli = '/usr/sbin/steer';
const limit = 1024 * 1024;

// Only callers below can build a command. No RPC-supplied path, executable or shell fragment.
function run(cmd) {
    const proc = fs.popen('/usr/bin/timeout -k 1 4 ' + cmd + ' </dev/null 2>/dev/null', 'r');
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

function net() { return ubus.connect(); }

export const platform = {
    core: () => fs.stat(cli)?.type == 'file',
    version: () => run(cli + ' version --json'),
    ctl: (cmd, target) => {
        const args = { version: 'version', status: 'status', fast: 'status --fast', diag: 'diag' };
        if (cmd == 'explain' && type(target) == 'string' && match(target, /^[a-zA-Z0-9:][a-zA-Z0-9.:-]{0,252}$/) && !match(target, /[^a-zA-Z0-9.:-]/))
            return run(cli + ' ctl --socket /etc/steer/steer.sock explain ' + target);
        if (args[cmd]) return run(cli + ' ctl --socket /etc/steer/steer.sock ' + args[cmd]);
        return { code: -1 };
    },
    sources: () => filter(['yaml', 'json'], fmt => fs.lstat('/etc/steer/spec.' + fmt) != null),
    hash: fmt => {
        if (fmt != 'yaml' && fmt != 'json') return null;
        const path = '/etc/steer/spec.' + fmt;
        const stat = fs.lstat(path);
        if (stat?.type != 'file') return null;
        if (stat.size > limit) return 'oversized';
        const result = run('/bin/busybox sha256sum ' + path);
        return result.code == 0 ? match(result.text, /^([0-9a-f]{64}) /)?.[1] : null;
    },
    convert: fmt => {
        if (fmt != 'yaml' && fmt != 'json') return { code: -1 };
        // TODO(Astra/core): use the lossless `steer spec source` command when its contract lands.
        return run(cli + ' spec convert --json --spec /etc/steer/spec.' + fmt);
    },
    packages: () => {
        if (fs.stat('/usr/bin/apk') || fs.stat('/lib/apk/db/installed')) return { installed: apk_state() };
        return { opkg: local_text('/usr/lib/opkg/status') };
    },
    residue: () => fs.lstat('/usr/libexec/rpcd/splify2') != null,
    objects: () => {
        const conn = net();
        if (!conn) return null;
        try { return conn.list(); } finally { conn.disconnect(); }
    },
    devices: () => {
        const conn = net();
        if (!conn) return null;
        try { return conn.call('network.device', 'status', {}); } finally { conn.disconnect(); }
    }
};
