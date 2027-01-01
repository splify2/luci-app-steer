import { listIcon, logoOf } from './icon-data'
import type { Catalog, CatalogEntry, Channel, Json, Live, Obj, OutStatus, Spec, Names } from './rpc'

export const arr = (v: Json | undefined): string[] => (Array.isArray(v) ? v.map(String) : v == null || v === '' ? [] : [String(v)])
export const str = (v: Json | undefined) => (typeof v === 'string' ? v : v == null ? '' : String(v))

/* ── Выходы ──────────────────────────────────────────────────────────────── */
const PROTO: Record<string, string> = { vless: 'VLESS', hysteria2: 'Hysteria2', trojan: 'Trojan', shadowsocks: 'Shadowsocks', socks: 'SOCKS', http: 'HTTP', vmess: 'VMess' }
export function kindLabel(o: Obj): string {
  const k = str(o.kind)
  if (k === 'tunnel') return PROTO[str(o.protocol)] || 'Туннель'
  return ({ interface: 'Интерфейс', awg: 'AmneziaWG', xsteer: 'xsteer', group: 'Группа', direct: 'Напрямую', block: 'Блок' } as Record<string, string>)[k] || k
}
/** Выходы, которые человек считает «подключениями» (VPN): всё, кроме «напрямую» и «блок». */
export const isConnection = (o: Obj) => !['direct', 'block'].includes(str(o.kind))
/* Группы, которые панель заводит сама для «Куда» правила (route.ts): auto_…, fast_…, bal_…, man_… */
export const isGenerated = (name: string) => /^(auto|fast|bal|man|loc)_[0-9a-z]{6}$/.test(name)
/** Туннель WARP (suwarp1..3, suwarp-own), уже входящий в группу: в списке подключений его показывает группа. */
export const isGroupedWarp = (name: string, outs: Record<string, { kind?: unknown; members?: unknown }>) =>
  /^suwarp(\d+|-own)$/.test(name) && Object.values(outs).some((o) => o?.kind === 'group' && Array.isArray(o.members) && o.members.includes(name))
/** Вариант подписки, который панель завела для правил: та же подписка, один узел (`nodes: [узел]`). */
export const isLocation = (name: string) => /^loc_[0-9a-z]{6}$/.test(name)
/** Узел варианта подписки — имя или номер; у локации xsteer — страна или имя ноды (`node`). */
export const locNode = (o: Obj) => {
  if (str(o.kind) === 'xsteer') return str(o.node)
  const n = (Array.isArray(o.nodes) ? o.nodes : [])[0]; return n === undefined ? '' : String(n)
}

/* Названия подписок xsteer из файлов .sub роутера: выход `avb_3` показывается названием подписки. */
let uiNames: Names = { outputs: {}, clients: {} }
export const setUiNames = (n?: Names) => { uiNames = { outputs: n?.outputs ?? {}, clients: n?.clients ?? {} } }
export const clientName = (id: string) => uiNames.clients[id] || id
let xsTitles: Record<string, string> = {}
const xsConfTitle = new Map<string, string>()
/** Файл профиля xsteer относительно /etc/steer, как его понимает панель на роутере. */
export const xsConfOf = (name: string, o: Obj) => (str(o.conf) || 'xsteer/' + name + '.conf').replace(/^\/etc\/steer\//, '').replace(/^\.\//, '')
export function setXsTitles(spec: Spec | null, t: Record<string, string> | undefined) {
  xsTitles = t ?? {}
  xsConfTitle.clear()
  for (const [n, o] of Object.entries(spec?.outputs ?? {})) if (xsTitles[n] && str(o.kind) === 'xsteer') xsConfTitle.set(xsConfOf(n, o), xsTitles[n])
}
const titled = (n: string) => uiNames.outputs[n] ?? xsTitles[n] ?? n
/** Страна по-русски: «NL» → «Нидерланды». */
export function countryName(cc: string): string {
  try { return new Intl.DisplayNames(['ru'], { type: 'region' }).of(cc) ?? cc } catch { return cc }
}
const xsLocTitle = (name: string, o: Obj) => {
  const conf = xsConfOf(name, o), n = str(o.node)
  return `${xsConfTitle.get(conf) ?? conf.replace(/^xsteer\//, '').replace(/\.conf$/, '')} · ${/^[A-Z]{2}$/.test(n) ? countryName(n) : n}`
}
export function routeTitle(name: string, o: Obj): string | null {
  if (!isGenerated(name)) return null
  if (isLocation(name) && str(o.kind) === 'xsteer') return xsLocTitle(name, o)
  if (isLocation(name)) { const n = locNode(o).trim(); return `${str(o.subscription).replace(/^sub\//, '')} · ${/^\d+$/.test(n) ? `узел ${Number(n) + 1}` : n}` }
  const m = arr(o.members)
  if (name.startsWith('auto_')) {
    const f = [...arr(o.only), ...arr(o.exclude).map((c) => '−' + c), ...arr(o.tags ?? o.members_tags).map((t) => '«' + t + '»')]
    return f.length ? `Авто · ${f.join(' ')}` : 'Авто'
  }
  if (name.startsWith('bal_')) return `Балансир · ${m.map(titled).join(' + ')}`
  if (name.startsWith('man_')) return `Вручную · ${m.map(titled).join(', ')}`
  return `Самый быстрый · ${m.map(titled).join(', ')}`
}
export function outTitle(name: string, o?: Obj): string {
  if (!o) return name
  const gen = routeTitle(name, o)
  if (gen) return gen
  if (uiNames.outputs[name]) return uiNames.outputs[name]
  const k = str(o.kind)
  if (k === 'direct') return 'Напрямую'
  if (k === 'block') return 'Блокировать'
  if (k === 'interface' && o.device && str(o.device) !== name) return `${name} (${str(o.device)})`
  if (k === 'xsteer' && xsTitles[name]) return xsTitles[name]
  return name
}

export type Tone = 'ok' | 'bad' | 'warn' | 'idle'
export function outState(name: string, o: Obj | undefined, live: Live | null): { tone: Tone; text: string } {
  const k = str(o?.kind)
  if (k === 'direct') return { tone: 'ok', text: 'мимо туннеля' }
  if (k === 'block') return { tone: 'idle', text: 'не пропускает' }
  const st: OutStatus | undefined = live?.status?.outputs?.[name]
  if (!live || !live.status) return { tone: 'idle', text: 'нет данных' }
  if (!st) return { tone: 'idle', text: 'не применён' }
  if (st.unavail) return { tone: 'warn', text: st.reason ? String(st.reason) : 'недоступен' }
  if (st.failed || st.up === false || (k === 'awg' && st.awg?.live === false)) return { tone: 'bad', text: 'не отвечает' }
  return { tone: 'ok', text: 'работает' }
}
/** Сумма байтов каналов, отобранных hit; null — ни один канал не подошёл. */
export function sumBytes(live: Live | null, hit: (c: Channel) => boolean): { down: number; up: number } | null {
  let down = 0, up = 0, any = false
  for (const c of live?.status?.channels ?? []) if (hit(c)) { any = true; up += c.bytes ?? 0; down += c.down_bytes ?? 0 }
  return any ? { down, up } : null
}
/** Русское множественное число: plural(5, 'узел', 'узла', 'узлов') → «узлов». */
export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 10, b = Math.abs(n) % 100
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many
}
/** Сколько прошло: секунды → «40 с назад», «12 мин назад», «3 ч назад», «2 дн назад». */
export function ago(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return s < 90 ? `${s} с назад` : s < 5400 ? `${Math.round(s / 60)} мин назад` : s < 172800 ? `${Math.round(s / 3600)} ч назад` : `${Math.round(s / 86400)} дн назад`
}
export function bytes(n: number): string {
  if (!n) return '0 Б'
  const u = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ']; let i = 0
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++ }
  return `${n < 10 && i ? n.toFixed(1).replace('.', ',') : Math.round(n)} ${u[i]}`
}

/* ── Списки и сервисы ────────────────────────────────────────────────────── */
export interface Svc { id: string; name: string; color: string; mark: string; category: string; entry?: CatalogEntry; qual?: string; alt?: string[] }

/* Сервис по НАЗВАНИЮ — для своих списков и записей, которых нет среди значков по id. Слова целиком: «Steamboat»,
   «Pineapple» или «X-Ray» не должны получить чужой логотип. */
// Без lookbehind: его нет в Safari до 16.4, и регулярка уронила бы всю панель.
const B = '(?:^|[^a-zа-яё0-9])', E = '(?![a-zа-яё0-9])'
const w = (s: string) => new RegExp(`${B}(?:${s})${E}`, 'i')
const BRANDS: [RegExp, string][] = [
  [w('h\\.o\\.d\\.c\\.a|hodca'), 'hosting'],
  [w('youtube'), 'youtube'], [w('discord'), 'discord'], [w('telegram'), 'telegram'], [/^meta(?=$| \()/i, 'meta'],
  [w('whatsapp'), 'whatsapp'], [w('instagram'), 'instagram'], [w('facebook'), 'facebook'], [/^x$|^x(?= \()|\(x\)|(?:^|[^a-z0-9])twitter(?![a-z0-9])/i, 'x'],
  [w('tiktok'), 'tiktok'], [w('google play'), 'google-play'], [w('google ai|gemini'), 'gemini'], [w('openai|chatgpt'), 'openai'],
  [w('anthropic|claude'), 'claude'], [w('github'), 'github'], [w('google meet'), 'google-meet'], [w('google'), 'google'],
  [w('roblox'), 'roblox'], [w('spotify'), 'spotify'], [w('twitch'), 'twitch'], [w('netflix'), 'netflix'],
  [w('steam|valve'), 'steam'], [w('cloudflare'), 'cloudflare'], [w('amazon|aws|cloudfront'), 'aws'], [w('hetzner'), 'hetzner'],
  [w('ovh(?:cloud)?'), 'ovh'], [w('digitalocean'), 'digitalocean'], [w('apple'), 'apple'],
  [w('epic ?games'), 'epic-games'], [w('xbox'), 'xbox'], [w('playstation|sony'), 'playstation'], [w('nintendo'), 'nintendo'],
  [w('blizzard'), 'blizzard'], [w('riot ?games|riot'), 'riot-games'], [w('ubisoft'), 'ubisoft'], [w('electronic ?arts|battlefield ?[0-9]*'), 'ea'], [w('vrchat'), 'vrchat'], [w('bungie|destiny'), 'bungie'],
  [w('take-two|rockstar'), 'rockstar'], [w('call ?of ?duty|activision'), 'activision'], [w('photon(?: ?engine)?'), 'photon'],
  [w('slack'), 'slack'], [w('adobe'), 'adobe'], [w('wargaming'), 'wargaming'], [w('minecraft'), 'minecraft'], [w('warframe'), 'warframe'], [w('dyson|mydyson'), 'dyson'], [w('dpi'), 'dpi'],
  [/украин/i, 'shield-ban'], [/заблокирован/i, 'blocked'], [/геоблок/i, 'geoblock'], [/новост/i, 'news'], [/аниме/i, 'anime'], [/взросл|18\+/i, 'adult'],
  [/изнутри/i, 'inside'], [/снаружи/i, 'abroad'],
]
const PALETTE = ['#6366f1', '#0ea5e9', '#14b8a6', '#10b981', '#84cc16', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#8b5cf6', '#64748b', '#0891b2']
/** Цвет и метка: ключ значка (строчными) или буквы из названия (прописными). */
export function brand(name: string, key = ''): { color: string; mark: string } {
  for (const [re, mark] of BRANDS) if (re.test(name)) return { color: logoOf(mark)!.color, mark }
  let h = 0; for (const ch of key || name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const parts = name.replace(/^[^A-Za-zА-Яа-яЁё0-9]+/, '').split(/[\s._\-·(),]+/).filter(Boolean)
  const mark = (parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || '?').slice(0, 2)).toUpperCase()
  return { color: PALETTE[h % PALETTE.length], mark }
}
/** Значок списка каталога: по id (скачанный → вшитый), иначе по названию, иначе буквы. */
function iconFor(id: string, name: string): { color: string; mark: string } {
  const key = listIcon(id), l = key ? logoOf(key) : undefined
  return key && l ? { color: l.color, mark: key } : brand(name, id)
}

export const CATEGORIES: { id: string; label: string; re: RegExp }[] = [
  { id: 'video', label: 'Видео', re: /youtube|tiktok|twitch|netflix|rezka|аниме|vrchat/i },
  { id: 'social', label: 'Соцсети', re: /meta|instagram|facebook|twitter|\(x\)/i },
  { id: 'msg', label: 'Мессенджеры', re: /telegram|discord|whatsapp|slack|meet/i },
  { id: 'ai', label: 'ИИ', re: /openai|chatgpt|anthropic|claude|google ai|gemini/i },
  { id: 'games', label: 'Игры', re: /roblox|steam|valve|epic|xbox|playstation|sony|nintendo|blizzard|riot|ubisoft|electronic arts|wargaming|warframe|minecraft|callofduty|battlefield|mortal|apex|bungie|take-two|play2go|photon|street|outlast|darktide|deadby|arknights|arma|bluearchive|ccp|company|gears|goose|magic|wardogs|wuthering|fallout/i },
  { id: 'block', label: 'Блокировки', re: /заблокирован|геоблок|россия|украин|новост|взросл|dpi/i },
  { id: 'cloud', label: 'Облака', re: /cloudflare|amazon|cloudfront|digitalocean|hetzner|ovh|h\.o\.d\.c\.a|google$|apple|adobe|github/i },
]
export const categoryOf = (name: string) => CATEGORIES.find((c) => c.re.test(name))?.id || 'other'

export function catalogServices(cat: Catalog | null): Svc[] {
  if (!cat) return []
  /* Манифест кладёт один и тот же файл (тот же url) в разные разделы — например, itdoginfo telegram.srs и в
     «домены», и в «категории». Это одна плитка; файлы-двойники помним в alt, чтобы узнавать старые правила. */
  const byUrl = new Map<string, Svc>()
  const out: Svc[] = []
  for (const e of cat.entries) {
    const key = e.url || e.file
    const prev = byUrl.get(key)
    if (prev) {
      prev.alt = [...(prev.alt ?? []), e.file]
      // оставляем запись с более полным образцом (домены + подсети)
      if (((e as unknown as { prefixes?: unknown[] }).prefixes?.length ?? 0) > ((prev.entry as unknown as { prefixes?: unknown[] })?.prefixes?.length ?? 0)) {
        prev.alt = [...prev.alt.filter((f) => f !== e.file), prev.entry!.file]
        prev.entry = e
      }
      continue
    }
    const b = iconFor(e.id, e.name)
    const svc: Svc = { id: e.id, name: e.name, ...b, category: e.category || categoryOf(e.name), entry: e }
    byUrl.set(key, svc); out.push(svc)
  }
  /* Разные файлы с одинаковым названием — различаем подписью. */
  const by = new Map<string, Svc[]>()
  for (const x of out) by.set(x.name.toLowerCase(), [...(by.get(x.name.toLowerCase()) ?? []), x])
  for (const g of by.values()) if (g.length > 1) for (const x of g) {
    const e = x.entry as unknown as { kind?: string; format?: string; source?: string; file: string }
    x.qual = e.format === 'prefixes_file' ? 'IP-адреса' : e.format === 'domains_file' ? 'домены' : (e.source || e.file).split('/')[0]
  }
  return out
}

/** Путь файла списка в спеке относительно /etc/steer. */
const listFiles = (l: Obj) => [...arr(l.srs), ...arr(l.domains_file), ...arr(l.prefixes_file)].map((p) => p.replace(/^\/etc\/steer\//, ''))

/** Правленый список: исходник не трогается, спека ссылается на собранные панелью файлы (steer_ui.list_edit). */
export const editPaths = (name: string) => ({ json: `lists/ui-edit/${name}.json`, domains: `lists/ui-edit/${name}.lst`, prefixes: `lists/ui-edit/${name}.ip.lst` })
export const isEdited = (name: string, l: Obj | undefined) => !!l && listFiles(l).some((f) => f === editPaths(name).domains || f === editPaths(name).prefixes)
const CONTENT = ['srs', 'domains_file', 'prefixes_file', 'domains', 'prefixes']
/** Чем список наполнен (файлы и строки) и чем сужен (протокол, порты, all) — правка меняет только первое. */
export const listContent = (l: Obj): Obj => Object.fromEntries(Object.entries(l).filter(([k]) => CONTENT.includes(k)))
export const listNarrow = (l: Obj): Obj => Object.fromEntries(Object.entries(l).filter(([k]) => !CONTENT.includes(k)))
export const hasContent = (l: Obj | undefined) => !!l && Object.keys(listContent(l)).length > 0

/** Какой сервис каталога стоит за списком спеки: по файлу (lists/<file>), иначе по имени. */
export function serviceOfList(name: string, list: Obj | undefined, svcs: Svc[]): Svc | undefined {
  if (list) {
    const files = listFiles(list)
    const hit = svcs.find((s) => s.entry && [s.entry.file, ...(s.alt ?? [])].some((f) =>
      files.includes('lists/' + f) || files.includes(`lists/ui-catalog/${f}.domains.lst`)))
    if (hit) return hit
  }
  const plain = name.replace(/^(ui_cat_|cat_|svc_)/, '').toLowerCase()
  // Правленый список каталога ссылается на собранные файлы, а не на файл каталога: узнаём по имени.
  return svcs.find((s) => s.id.split(':').pop()?.toLowerCase() === plain || listNameFor(s) === name)
}

/** Подпись своего списка — из содержимого: у ядра нет ключа для названия (неизвестный ключ — отказ). */
export function ownListLabel(name: string, l: Obj | undefined): string {
  if (!l) return name
  const narrow = [l.proto ? str(l.proto).toUpperCase() : '', arr(l.ports).length ? `порты ${arr(l.ports).join(', ')}` : ''].filter(Boolean).join(' ')
  if (l.all === true) return narrow || 'весь трафик'
  const file = listFiles(l)[0] ?? ''
  const base = name.startsWith('url_') ? file.split('/').pop()!.replace(/\.(srs|lst|txt)$/, '') : name.startsWith('user_') ? 'свой список' : name
  return narrow ? `${base} · ${narrow}` : base
}
const TR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' }
/** Латиница для имени в спеке: ядро принимает только латинские буквы, цифры, «_-.». */
export const translit = (s: string) => s.toLowerCase().replace(/[а-яё]/g, (c) => TR[c] ?? '')

/** Сужение списка: у ядра в одном `to` все списки должны сужать одинаково (иначе «разнесите по правилам»). */
export const narrowOf = (l: Obj | undefined) => JSON.stringify([l?.all === true, str(l?.proto) === 'both' ? '' : str(l?.proto), arr(l?.ports).slice().sort()])
/** Правило, где смешаны списки с разными proto/ports/all, — ядро его не примет. */
export function mixedRule(d: Spec): string {
  for (const r of d.rules ?? []) {
    const to = arr(r.to).filter((t) => t !== 'all')
    if (new Set(to.map((t) => narrowOf(d.lists?.[t]))).size > 1) return str(r.name) || 'без имени'
  }
  return ''
}

export function listLabel(name: string, spec: Spec | null, svcs: Svc[]): { label: string; color: string; mark: string } {
  if (name === 'all') return { label: 'весь трафик', color: '#64748b', mark: '∗' }
  const svc = serviceOfList(name, spec?.lists?.[name], svcs)
  if (svc) return { label: svc.name, color: svc.color, mark: svc.mark }
  const lbl = ownListLabel(name, spec?.lists?.[name])
  return { label: lbl, ...brand(lbl, name) }
}

/** Имя списка спеки для сервиса каталога — стабильное и допустимое для steer. */
export const listNameFor = (s: Svc) => 'cat_' + s.id.split(':').pop()!.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')

export function listObjFor(e: CatalogEntry): Obj {
  const p = 'lists/' + e.file
  return e.format === 'srs' ? { srs: [p] } : e.format === 'prefixes' ? { prefixes_file: [p] } : { domains_file: [p] }
}

/* ── Правила ─────────────────────────────────────────────────────────────── */
export const ruleOn = (r: Obj) => r.enabled !== false
export function forLabel(r: Obj, spec: Spec | null, live: Live | null): string {
  const f = arr(r.for)
  if (!f.length || (f.length === 1 && f[0] === 'lan')) return 'все устройства'
  return f.map((c) => clientLabel(c, spec, live)).join(', ')
}
export function clientLabel(c: string, spec: Spec | null, live: Live | null): string {
  if (uiNames.clients[c]) return uiNames.clients[c]
  const cl = spec?.clients?.[c]
  const mac = arr(cl?.mac)[0]?.toLowerCase()
  const host = mac && live?.hosts.find((h) => h.mac.toLowerCase() === mac)
  return (host && host.name) || c
}
export const safeId = (s: string, prefix = 'x') => {
  const t = translit(s).normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24)
  return /^[a-z]/.test(t) ? t : `${prefix}_${t || Math.random().toString(36).slice(2, 7)}`
}
export function uniqueKey(base: string, taken: Record<string, unknown> | undefined) {
  let k = base, i = 2
  while (taken && k in taken) k = `${base}${i++}`
  return k
}

/** Версия ядра не ниже заданной: «2.5.0» ≤ «2.5.1-r2». Неизвестная версия считается старой. */
export function coreAtLeast(version: string | null | undefined, want: string): boolean {
  if (!version || !/^\d+\.\d+\.\d+([-+].*)?$/.test(version)) return false
  const a = version.split(/[.-]/).map((x) => parseInt(x, 10) || 0), b = want.split('.').map(Number)
  for (let i = 0; i < b.length; i++) { if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) > b[i] }
  return true
}

/** Как проверен выход: через сам туннель или только доступность его сервера (тогда работа туннеля не доказана). */
export const pingHow = (method?: string) =>
  method === 'tun' || method === 'icmp' ? 'Проверено через сам выход' :
  method === 'server' ? 'Только доступность сервера: работа туннеля не проверена' :
  method === 'down' ? 'Выход не поднят' : method ? `Проверка: ${method.toUpperCase()}` : undefined
