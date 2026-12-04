/* Подставной роутер для превью: контракт docs/rpc-v2.md на данных в памяти. Только для разработки. */
import catalogJson from '../../../assets/catalog/index.json'
import type { Bridge, Json, PatchOp, RecheckStatus, Spec } from '../rpc'

const spec: Spec = {
  version: 2,
  dns: { mode: 'fakeip', upstream: 'all', upstreams: { cloudflare: { url: 'https://cloudflare-dns.com/dns-query', ips: ['1.1.1.1', '1.0.0.1'], fragment: true }, adguard_doq: { url: 'quic://dns.adguard-dns.com', ips: ['94.140.14.14'] }, my_dot: { url: 'tls://common.dot.dns.yandex.net', out: 'nl' }, all: { servers: ['adguard_doq', 'cloudflare'], mode: 'failover' } }, bootstrap: ['77.88.8.8'] },
  clients: { tv: { mac: ['3c:22:fb:7a:41:9e'], title: 'Телевизор в зале' } },
  lists: {
    cat_youtube: { srs: ['lists/itdoginfo/domains/youtube.srs'] }, cat_discord: { srs: ['lists/itdoginfo/domains/discord.srs'] },
    cat_meta: { srs: ['lists/itdoginfo/domains/meta.srs'] }, cat_telegram: { srs: ['lists/itdoginfo/domains/telegram.srs'] },
    cat_anthropic: { srs: ['lists/b4geoip/anthropic.srs'] }, my_sites: { domains_file: ['lists/user/my_sites.lst'], title: 'Мои сайты' },
  },
  outputs: {
    nl: { kind: 'tunnel', protocol: 'vless', subscription: 'sub/stresskvn', active: 2, by: 'site', tags: ['Быстрый'] },
    wg0: { kind: 'interface', device: 'wg0', tags: ['LTE', 'Мобильный'] },
    home: { kind: 'awg', conf: 'awg/home.conf' },
    warp: { kind: 'warp', count: 3, transport: 'awg', countries: ['NL', 'DE', 'FI'], exclude_countries: ['RU'] },
    telegram: { kind: 'tgws', domain: 'tg.example.net' },
    direct: { kind: 'direct' }, block: { kind: 'block' },
  },
  rules: [
    { name: 'Телевизор в зале', for: ['tv'], to: ['all'], out: 'wg0', scope: 'device' },
    { name: 'Видео и соцсети', to: ['cat_youtube', 'cat_meta', 'cat_discord'], out: 'nl', torrent: 'direct', x_unknown_field: 'сохраняется' },
    { name: 'Telegram', to: ['cat_telegram'], out: 'telegram' },
    { name: 'ИИ-сервисы', to: ['cat_anthropic'], out: 'warp' },
    { name: 'Мои сайты', to: ['my_sites'], out: 'home', enabled: false },
  ],
}
let rev = 1
const plugins: Record<string, string> = { warpbox: '1.6.0', tgws: '2.3.0', vless: '2.3.0', awg: '2.3.0', net1: '1.5.0' }
let pjob = { id: '', plugin: '', verb: '', polls: 0 }
let warpJob = { id: '', polls: 0 }
const hosts = [
  { mac: '3c:22:fb:7a:41:9e', ip: '192.168.1.20', name: 'LG-TV' }, { mac: 'a4:83:e7:11:22:33', ip: '192.168.1.31', name: 'Pixel-8' },
  { mac: 'f0:18:98:aa:bb:cc', ip: '192.168.1.40', name: 'MacBook-Pro' }, { mac: '00:1a:2b:3c:4d:5e', ip: '192.168.1.55', name: 'PS5' },
]
const t0 = Date.now()
const acc: Record<string, number> = {}
/* Монотонный счётчик: база + средняя скорость × время + накопленный шум (не убывает). */
const ctr = (key: string, base: number, perSec: number, k: number) => { acc[key] = (acc[key] ?? 0) + Math.random() * perSec * 2.5; return base + perSec * k + acc[key] }
/* Группы спеки (в том числе сгенерированные панелью для «Куда»): выбранный член, живые, задержки, закрепление. */
const pins: Record<string, string> = {}
const withGroups = (outs: Record<string, any>) => {
  for (const [n, o] of Object.entries(spec.outputs ?? {})) {
    if ((o as any).kind !== 'group') continue
    const members = ((o as any).members ?? []) as string[]
    const alive = members.filter((m) => outs[m]?.up !== false)
    const latency = Object.fromEntries(alive.map((m) => [m, outs[m]?.rtt_ms ?? 20 + (m.length * 7) % 40]))
    const best = [...alive].sort((a, b) => latency[a] - latency[b])[0] ?? null
    const selected = pins[n] && alive.includes(pins[n]) ? pins[n] : best
    outs[n] = { ...(outs[n] ?? {}), up: !!selected, group: { pick: (o as any).pick, members, alive, latency, selected, pinned: pins[n] ?? null } }
  }
  return outs
}
const live = () => {
  const k = (Date.now() - t0) / 1000
  return {
    ok: true, at: Math.floor(Date.now() / 1000),
    status: {
      features: ['output_tags', 'group_tags', 'group_pin', 'exclude', 'node_only_name', 'node_names'],
      outputs: withGroups({ nl: { up: true, rtt_ms: 38 + Math.round(Math.random() * 9), node: 'nl-ams-3', endpoint: 'ams3.example.net:443', exits: [{ node: 'nl-ams-3', ip: '203.0.113.41', cc: 'NL' }, { node: 'nl-ams-5', ip: '203.0.113.58', cc: 'NL' }] }, wg0: { up: true, rtt_ms: 12, endpoint: '198.51.100.7:51820', exit_ip: '198.51.100.7', exit_cc: 'DE' }, home: { up: false, failed: true, endpoint: 'home.example.org:51820' }, warp: { up: true, rtt_ms: 44, group: { pick: 'latency', selected: 'warp.1' } }, 'warp.1': { up: true, exit_ip: '104.28.40.17', exit_cc: 'NL' }, 'warp.2': { up: true }, telegram: { up: true, rtt_ms: 61 } }),
      channels: [
        { name: 'nl_dom', out: 'nl', bytes: ctr('nu', 4.1e8, 9e5, k), down_bytes: ctr('nd', 6.2e10, 3e7, k), channels: ['Видео и соцсети'] },
        { name: 'wg0_dev', out: 'wg0', bytes: ctr('wu', 2.2e8, 1e5, k), down_bytes: ctr('wd', 3.9e9, 2e6, k), channels: ['Телевизор в зале'] },
        { name: 'tg', out: 'telegram', bytes: ctr('tu', 1.1e7, 2e3, k), down_bytes: ctr('td', 8.3e7, 4e4, k), channels: ['Telegram'] },
        { name: 'warp_dom', out: 'warp', bytes: ctr('au', 3.4e6, 1e3, k), down_bytes: ctr('ad', 2.1e7, 9e3, k), channels: ['ИИ-сервисы'] },
      ],
    },
    diag: { warn: 0, fail: 1 }, hosts, ifaces: [{ name: 'warp.1', up: true, kind: 'wireguard' }, { name: 'warp.2', up: true, kind: 'wireguard' }, { name: 'wg0', up: true, kind: 'wireguard' }, { name: 'eth1', up: true }, { name: 'br-lan', up: true }],
  }
}
const catalog = { ok: true, ...(catalogJson as { version: string; entries: { file: string }[] }), entries: (catalogJson as { entries: { file: string }[] }).entries.map((e, i) => ({ ...e, present: i % 3 !== 0 })) }

function applyPatch(root: Json, ops: PatchOp[]) {
  for (const op of ops) {
    const path = op.path.slice(); const last = path.pop()!
    let cur = root as Record<string | number, Json>
    for (const p of path) cur = cur[p] as Record<string | number, Json>
    if (op.op === 'set') cur[last] = op.value
    else if (op.op === 'del') { if (Array.isArray(cur)) cur.splice(last as number, 1); else delete cur[last] }
    else if (op.op === 'insert') (cur as unknown as Json[]).splice(last as number, 0, op.value)
    else if (op.op === 'move') { const a = (cur as Record<string, Json>)[last] as Json[]; void a; const arr2 = cur as unknown as Json[]; const [x] = arr2.splice(last as number, 1); arr2.splice(op.to, 0, x) }
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const rc: RecheckStatus = {
  installed: true, running: true, enabled: true, version: '0.1.0-r2', wan: 'wan', wan_dev: 'eth1', lan_devs: 'br-lan', interfaces: ['lan','wan','wan6'],
  table: true, conflict: false, strict: false, persist: false, watch_active: true, catalog_priors: false, catalog_label: '', resource_count: 2,
  cache_limit: 0, family_limit: 0, predict_limit: 0, queue: 4350, watch_queue: 4351, queued: 15374, watched: 4820, saved: t0,
  sites: ['video.example.net','media.example.org','chat.example.net','static.example.org'].map((host,i) => ({ host, ips: [`192.0.2.${10+i}`],
    transport: i === 1 ? 'QUIC' : 'TCP', mods: [[0], [4,6], [1], []][i], confirmed: i < 2, until: t0 + 1800000 })),
  events: [{time:'12:05:14',kind:'confirmed',host:'video.example.net',ip:'192.0.2.10'}, {time:'12:05:13',kind:'probe-start',host:'video.example.net',ip:'192.0.2.10'},
    {time:'12:05:12',kind:'direct-failed',host:'video.example.net',ip:'192.0.2.10'}],
}
const rcAbsent = () => new URLSearchParams(location.search).get('recheck') === 'absent'
const rcMissing = { ok: false, code: 'not_installed', message: 'ReCheck не установлен на роутере' }
export const bridge: Bridge = {
  write_access: async () => ({ access: true }),
  recheck_status: async () => rcAbsent() ? rcMissing : { ok: true, ...rc, queued: rc.queued += rc.running ? 7 : 0, watched: rc.watched += rc.running ? 2 : 0 },
  recheck_set: async (a = {}) => {
    if (rcAbsent()) return rcMissing
    const { resources, ...patch } = a
    if (Array.isArray(resources)) rc.resource_count = resources.length
    Object.assign(rc, patch); rc.table = rc.running = rc.enabled
    return { ok: true }
  },
  recheck_forget: async () => { if (rcAbsent()) return rcMissing; rc.sites = []; rc.saved = 0; return { ok: true } },
  recheck_catalog: async (a) => rcAbsent() ? rcMissing : { ok: true, scope: a?.scope, provider_hint: a?.label === 'Демо',
    families: a?.scope === 'UDP' ? ['quic-fake'] : ['split', 'disorder'], first_base_recipe: 1, first_base_source: a?.label === 'Демо' ? 'provider' : 'global', revision: 'd2bdf67fec93b57bd726c77da4d6bb64c654ffca' },
  state: async () => ({ ok: true, mode: 'write', reasons: [], rev: `sha256:${rev}`, spec: JSON.parse(JSON.stringify(spec)), core: { version: '2.3.1', running: true, enabled: true },
    plugins: { ...plugins },
    plugins_available: ['vless', 'warpbox', 'tgws', 'awg', 'hysteria2', 'proxy', 'xsteer', 'obfs', 'net1'].map((id) => ({ id, version: '2.3.0', source: id === 'tgws' ? 'repo' : 'seed', needs_network: id === 'awg' || id === 'tgws', installed: id in plugins })), kinds: ['direct', 'block', 'interface', 'awg', 'group', 'tunnel', 'warp', 'tgws', 'xsteer'] }),
  live: async () => live(),
  catalog: async () => catalog,
  diag: async () => ({ ok: true, warn: 1, fail: 1, checks: [
    { id: 'output', verdict: 'fail', what: 'выход home: awg0 не отвечает, трафик канала остановлен', why: 'выход вернётся сам, как только устройство ответит; проверьте туннель и его сервер' },
    { id: 'doh', verdict: 'note', what: 'клиент может обходить DNS роутера', why: 'браузер с DNS-over-HTTPS резолвит сам: выключите DoH в браузере или пользуйтесь адресными списками' },
    ...['правила ядра steer в ядре Linux', 'скачанное считается', 'трафик забирается с br-lan', 'запросы DNS заворачиваются на ядро steer', 'резолвер доменных каналов работает', 'IPv6 наружу работает'].map((what, i) => ({ id: 'ok' + i, verdict: 'ok', what, why: '' })),
  ] }),
  explain: async (a) => { await wait(300); return { ok: true, text: `${String(a?.target)} → правило «Видео и соцсети» → nl (VLESS)\nDNS: all (adg)` } },
  dns_log: async () => ({ ok: true, upstreams: [{ name: 'adguard_doq', url: 'quic://dns.adguard-dns.com', proto: 'doq', state: 'ready', ok: 1840, fail: 2, last_ms: 23 }, { name: 'cloudflare', url: 'https://cloudflare-dns.com/dns-query', proto: 'doh', state: 'idle', ok: 112, fail: 0, last_ms: 31 }] }),
  plugin_get: async () => ({ ok: true, settings: { domains: ['tg2.example.net', 'tg3.example.org'], warp: ['warp.1'] } }),
  plugin_set: async () => ({ ok: true }),
  warp: async (a) => {
    const cmd = a?.cmd
    if (cmd === 'caps') return { ok: true, reply: { actions: ['scan', 'apply_candidate', 'unpin', 'repick', 'restart', 'rotate', 'repair_reset'], transports: ['awg', 'masque'], repair_modes: ['legacy', 'off', 'scheduled'] } }
    if (cmd === 'action') { warpJob = { id: String((a?.args as Record<string, unknown>)?.request_id), polls: 0 }; return { ok: true, reply: { state: 'queued' } } }
    if (cmd === 'job') { warpJob.polls++; return { ok: true, reply: { state: warpJob.polls < 2 ? 'running' : 'done', results: [] } } }
    const n = Number((spec.outputs as Record<string, Record<string, unknown>>).warp?.count ?? 1)
    const geo = [['NL', 'AMS', '162.159.192.7', 2408, 41], ['DE', 'FRA', '188.114.97.3', 4500, 48], ['FI', 'HEL', '162.159.195.12', 500, 57], ['SE', 'ARN', '188.114.98.9', 1701, 63]]
    return { ok: true, reply: { config_rev: 'r' + rev, phase: 'ready', in_use: true, pick: 'latency', selected: 1, active_job: null,
      members: Array.from({ length: n }, (_, i) => { const g = geo[i % geo.length]; return { member: i + 1, out: `warp.${i + 1}`, device: `warp.${i + 1}`, impl: 'wireguard', health: i === 2 ? 'unhealthy' : 'healthy', reason: i === 2 ? 'handshake_stale' : null, endpoint: { ip: g[2], port: g[3] }, pin: i === 1 ? { ip: g[2], port: g[3] } : null, geo: { colo: g[1], colo_country: g[0], seen_country: g[0], ip: `104.28.${40 + i}.${17 + i * 3}` }, metrics: { handshake_age_s: 30, rtt_ms: i === 2 ? null : (g[4] as number) + Math.round(Math.random() * 6), rx_bytes: '51688', tx_bytes: '22596' }, capabilities: ['repick', 'restart', 'rotate', 'repair_reset', 'unpin'] } }) } }
  },
  apply: async (a) => {
    await wait(900)
    if (a?.rev !== `sha256:${rev}`) return { ok: false, code: 'conflict', message: 'conflict', rev: `sha256:${rev}` }
    applyPatch(spec as Json, a.patch as PatchOp[]); rev++
    console.info('[mock apply]', a.patch, a.files)
    return { ok: true, rev: `sha256:${rev}` }
  },
  fetch_lists: async () => { await wait(800); return { ok: true, updated: 3, failed: [] } },
  engine: async () => ({ ok: true, running: true }),
  nodes: async () => ({ ok: true, usable: 6, skipped: 1, nodes: ['🇳🇱 Амстердам', '🇩🇪 Франкфурт', '🇫🇮 Хельсинки', '🇷🇺 📱 Мобильный #4', '🇵🇱 📱 Мобильный #9', '🇳🇱 ⚡️ Быстрые до 1 Гбит'].map((name, index) => ({ index, name, cc: name.slice(0, 4).includes('🇳🇱') ? 'NL' : '', type: 'ws', security: 'tls' })) }),
  select: async (a) => { const g = String(a?.group); if (a?.auto) delete pins[g]; else pins[g] = String(a?.member); return { ok: true } },
  plugin_install: async (a) => { pjob = { id: 'j' + Date.now(), plugin: String(a?.id), verb: 'install', polls: 0 }; return { ok: true, job: pjob.id } },
  plugin_remove: async (a) => { const id = String(a?.id); if (id === 'warpbox' || id === 'tgws') return { ok: false, code: 'in_use', message: 'Плагин нужен выходам текущей спеки.', detail: id === 'warpbox' ? 'warp' : 'telegram' }; pjob = { id: 'j' + Date.now(), plugin: id, verb: 'remove', polls: 0 }; return { ok: true, job: pjob.id } },
  plugin_job: async () => {
    pjob.polls++
    const log = ['распаковываю из пакета ядра…', 'проверяю подпись…', pjob.verb === 'install' ? `ставлю ${pjob.plugin} 2.3.0` : `удаляю ${pjob.plugin}`, 'перечитываю схему видов'].slice(0, pjob.polls).join('\n')
    if (pjob.polls < 4) return { ok: true, state: 'running', log_tail: log }
    if (pjob.verb === 'install') plugins[pjob.plugin] = '2.3.0'; else delete plugins[pjob.plugin]
    return { ok: true, state: 'done', log_tail: log, version: '2.3.0' }
  },
}
