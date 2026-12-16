/* Транспорт к объекту ubus `steer-ui` (контракт — docs/rpc-v2.md). Мост даёт LuCI-загрузчик
 * (view/steer/index.js): метод → функция с объектом параметров. Вне LuCI — dev-заглушка. */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
export type Obj = { [k: string]: Json }
export type Spec = Obj & { version?: number; rules?: Obj[]; outputs?: Record<string, Obj>; lists?: Record<string, Obj>; clients?: Record<string, Obj>; dns?: Obj; lan?: Obj }
export type Mode = 'write' | 'readonly_splify2' | 'readonly_unverified' | 'no_core' | 'no_source' | 'migrate_zm'

export interface PluginInfo {
  id: string; version?: string; latest?: string; state?: string; why?: string | null; enabled?: boolean
  pinned?: boolean; pinned_version?: string | null; auto_update?: boolean; update?: string | null; update_security?: boolean
  bad_versions?: Record<string, string>; used_by?: string[]; yanked?: string | null; unsigned?: boolean; prev?: boolean; files_ok?: boolean; files_why?: string
}
export interface State {
  mode: Mode; reasons: string[]; rev: string; spec: Spec | null; spec_error?: string
  core: { version: string | null; running: boolean; enabled: boolean }
  plugins: Record<string, string>; kinds: string[]
  plugins_available?: (PluginInfo & { name?: string; source?: 'seed' | 'repo'; needs_network?: boolean; installed?: boolean })[]
}
export interface OutStatus { up?: boolean; failed?: boolean; unavail?: boolean; reason?: string; kind?: string; device?: string; [k: string]: unknown }
export interface Channel { name: string; out: string; bytes?: number; down_bytes?: number; channels?: string[]; live?: boolean }
export interface Live {
  at: number
  status: { outputs?: Record<string, OutStatus>; channels?: Channel[]; features?: string[] } | null
  diag: { warn: number; fail: number }
  hosts: { mac: string; ip: string; name: string }[]
  ifaces: { name: string; up: boolean; kind?: string }[]
}
export type CorePhase = 'download' | 'install' | 'start' | 'done' | 'failed'
export interface CoreStatus {
  ok: true; installed: boolean; version?: string; arch: string | null; mgr: 'apk' | 'opkg'; latest?: string
  job?: { id: string; state: 'running' | 'done' | 'failed'; phase: CorePhase; message: string }
}
export interface AwgStatus {
  loaded: boolean; installed: { kmod: boolean; tools: boolean; luci: boolean }
  board: { version: string | null; arch: string | null; target: string | null }
  available: boolean | null; reason?: string; url_host: 'github.com'; job?: string | null
}
export interface Check { id: string; verdict: 'ok' | 'note' | 'warn' | 'fail' | string; what?: string; why?: string }
export interface Diag { checks: Check[]; warn: number; fail: number }
export interface CatalogEntry { id: string; name: string; category?: string; file: string; format: 'srs' | 'domains' | 'prefixes'; url?: string; present?: boolean; count?: number; source?: string }
export interface Catalog { version: string; entries: CatalogEntry[] }
export interface DnsUp { name: string; url?: string; proto?: string; via?: string | null; state?: string; ok?: number; fail?: number; last_ms?: number }
export type PatchOp = { op: 'set'; path: (string | number)[]; value: Json } | { op: 'del'; path: (string | number)[] }
  | { op: 'insert'; path: (string | number)[]; value: Json } | { op: 'move'; path: (string | number)[]; to: number }
export type FileOp = { path: string; text: string } | { path: string; url: string } | { path: string; rev: string; patch: PatchOp[] }

export class RpcError extends Error {
  constructor(readonly code: string, message: string, readonly detail?: string, readonly rev?: string) { super(message) }
}

export type Bridge = Record<string, (args?: Record<string, unknown>) => Promise<unknown>>
let bridge: Bridge | null = null
export function setBridge(b: Bridge) { bridge = b }

async function call<T>(method: string, args?: Record<string, unknown>, keep?: (r: Record<string, unknown>) => boolean): Promise<T> {
  const fn = bridge?.[method]
  if (!fn) throw new RpcError('transport', `Метод ${method} недоступен`)
  let r: unknown
  try { r = await fn(args) } catch (e) {
    // -32002: сессия LuCI не знает метод. Так бывает сразу после обновления панели: права сессии выдаются при входе.
    if (/-32002|Access denied/i.test(String(e))) throw new RpcError('denied', 'Сессия LuCI не пускает к этому действию: скорее всего, панель обновилась после входа. Выйдите из LuCI и войдите снова.', String(e))
    // Первая строка ошибки LuCI (код ubus или таймаут) нужна, чтобы отличить падение метода от медленной сети.
    const why = String(e).split('\n')[0].replace(/^Error:\s*/, '').slice(0, 120)
    throw new RpcError('transport', `Роутер не ответил на «${method}»: ${why}. Обновите страницу; если повторится, пришлите этот текст.`, String(e))
  }
  const a = r as { ok?: boolean; code?: string; message?: string; detail?: string; rev?: string }
  if (!a || typeof a !== 'object') throw new RpcError('protocol', 'Непонятный ответ роутера')
  if (a.ok === false && !keep?.(a as Record<string, unknown>)) throw new RpcError(a.code || 'error', a.message || 'Не получилось', a.detail, a.rev)
  return r as T
}

export const hasMethod = (m: string) => !!bridge?.[m]

export const rpc = {
  state: () => call<State>('state'),
  live: () => call<Live>('live'),
  diag: () => call<Diag>('diag'),
  explain: (target: string) => call<{ text: string; rule?: string; output?: string; dns?: string }>('explain', { target }),
  recheckStatus: () => call<RecheckStatus>('recheck_status'),
  recheckSet: (args: Partial<RecheckSettings> & { resources?: string[] }) => call<{}>('recheck_set', args),
  recheckForget: (output?: string) => call<{}>('recheck_forget', output === undefined ? undefined : { output }),
  recheckCatalog: (scope: RecheckScope, label: string) => call<RecheckPreview>('recheck_catalog', { scope, label }),
  recheckAccess: (method: 'apply' | 'recheck_set' | 'recheck_forget') => call<{ access: boolean }>('write_access', { method }),
  dnsLog: () => call<{ upstreams?: DnsUp[]; names?: { name: string; dns?: string; rule?: string; at?: number }[] }>('dns_log'),
  catalog: () => call<Catalog>('catalog'),
  coreStatus: () => call<CoreStatus>('core_status'),
  coreInstall: () => call<{ job: string }>('core_install'),
  updateStatus: (force?: boolean) => call<UpdateStatus>('update_status', force ? { force: true } : {}),
  updateRun: (target: 'core' | 'ui') => call<{ job: string }>('update_run', { target }),
  coreAccess: () => call<{ access: boolean }>('write_access', { method: 'core_install' }),
  awgStatus: () => call<AwgStatus>('awg_status'),
  awgInstall: () => call<{ job: string } | { unchanged: true }>('awg_install'),
  awgAccess: () => call<{ access: boolean }>('write_access', { method: 'awg_install' }),
  pluginGet: (id: string) => call<{ settings: Obj; schema?: Obj }>('plugin_get', { id }),
  pluginSet: (id: string, settings: Obj) => call<{}>('plugin_set', { id, settings }),
  warp: (cmd: 'caps' | 'status' | 'job' | 'action', args?: Obj) => call<{ reply: any }>('warp', { cmd, args: args ?? {} }),
  apply: (rev: string, patch: PatchOp[], files: FileOp[]) => call<{ rev: string; warn?: string }>('apply', { rev, patch, files }),
  zmMigrateScan: () => call<ZmMigrateScan>('zm_migrate_scan'),
  zmMigratePreview: () => call<ZmMigratePreview>('zm_migrate_preview'),
  zmMigrateApply: (plan: string, confirm: boolean) => call<{ backup: string; rev: string; running: boolean }>('zm_migrate_apply', { plan, confirm }),
  zmMigrateUndo: (backup: string, confirm: boolean) => call<{ backup: string; running: boolean }>('zm_migrate_undo', { backup, confirm }),
  zmMigrateAccess: (method: 'zm_migrate_apply' | 'zm_migrate_undo') => call<{ access: boolean }>('write_access', { method }),
  fetchLists: () => call<{ updated: number; failed: string[] }>('fetch_lists'),
  engine: (action: 'start' | 'stop' | 'restart') => call<{ running: boolean }>('engine', { action }),
  nodeSettings: (out: string) => call<{ editable: false } | { editable: true; format: 'xray' | 'uri'; path: string; rev: string; profiles: Obj[] }>('node_settings', { out }),
  /* Узлы подписки выхода-туннеля (бэкенд nodes): без адресов серверов. */
  nodes: (out: string) => call<NodeList>('nodes', { out }, () => true),
  /* Автообновление подписок (бэкенд astra-subs): ссылка наружу не отдаётся — только хост. */
  subs: () => call<{ items: SubInfo[] }>('subs'),
  subSet: (path: string, every: number) => call<{}>('sub_set', { path, every }),
  subRefresh: (path: string) => call<{ changed?: boolean; nodes?: number; rejected?: number; reason?: string }>('sub_refresh', { path }, () => true),
  /* Закрепить член группы (как Clash) или вернуть автовыбор: бэкенд astra-fw-zone, ctl select. */
  select: (group: string, member: string | null) => call<{}>('select', member ? { group, member } : { group, auto: true }),
  pluginStatus: () => call<{ plugins: PluginInfo[]; busy?: boolean; auto?: { window?: string; last_check?: string | null; next?: string | null } }>('plugin_status'),
  pluginUpdate: (id?: string) => call<{ job: string }>('plugin_update', id === undefined ? {} : { id }),
  pluginMigrate: () => call<{ job: string }>('plugin_migrate'),
  pluginInstall: (id: string) => call<{ job: string }>('plugin_install', { id }),
  pluginRemove: (id: string) => call<{ job?: string }>('plugin_remove', { id }),
  /* Провал задания приходит как {ok:false, state:"failed", code, message, log_tail} — это ответ, а не исключение: журнал нужен человеку. */
  pluginJob: (job: string) => call<{ state: 'running' | 'done' | 'failed'; phase?: CorePhase; log_tail?: string; version?: string; plugin_code?: 'plugin.lib_abi_breaks'; action?: 'plugin_migrate'; updated?: { id: string; version: string; old: string | null }[]; code?: string; message?: string; detail?: string }>('plugin_job', { job }, (r) => r.state === 'failed'),
}

export type RecheckScope = 'TCP' | 'GV' | 'UDP' | 'RKN'
export interface RecheckSettings {
  enabled: boolean; wan: string; strict: boolean; persist: boolean; watch_active: boolean
  cache_limit: number; family_limit: number; predict_limit: number; catalog_priors: boolean; catalog_label: string
}
/** Обновления: ядро steer и сама панель (update_status). */
export interface UpdateStatus {
  core?: { installed?: boolean; version?: string; latest?: string; available?: boolean }
  ui?: { version?: string; latest?: string; available?: boolean }
  job?: { id: string; target?: 'core' | 'ui'; state: 'running' | 'done' | 'failed'; step?: string; message?: string; plugin_code?: 'plugin.lib_abi_breaks'; action?: 'plugin_migrate' } | null
}
export interface RecheckProbe { recipe_id?: number; recipe_name?: string; stage?: string; reason_text?: string; http_status?: number; body_bytes?: number }
/** Фоновый подбор пресетов (ReCheck 0.3.3+). name: null — ничего не помогло или ещё не проверялось (at = 0). */
export interface RecheckPresetScore { name: string | null; ok: number; total: number; at: number; direct?: number | null; dead?: number | null; hosts?: number | null; no_bypass?: boolean; freeze_checked?: boolean | null }
export interface RecheckPresets {
  phase: 'disabled' | 'idle' | 'dns' | 'sites' | 'cdn' | 'youtube' | 'quic-sites' | 'quic-youtube'; running: boolean
  sites: RecheckPresetScore | null; cdn?: RecheckPresetScore | null; youtube: RecheckPresetScore | null; quic: { sites: RecheckPresetScore | null; youtube: RecheckPresetScore | null } | null
}
export interface RecheckOutput {
  up?: boolean; pid?: number; ready?: boolean; epoch?: number; interface?: string; queue?: number; watch_queue?: number
  counters?: Partial<Record<'prefix_packets' | 'watch_packets' | 'verdicts' | 'probes', number>>
  sites?: { target: string; proto: string; addresses: number | string[]; recipe: string | number | number[]; state: 'confirmed' | 'trial' | 'none'; until: number | string
    /* ReCheck 0.3.0 (DPI9): стадия доказательства, рецепт, последняя проверка. */
    stage?: 'confirmed' | 'provisional' | 'handshake_only' | 'unfit_test' | 'none'; recipe_id?: number; recipe_name?: string
    active_until?: number; retained_until?: number
    saved_probe?: RecheckProbe | null; live_probe?: (RecheckProbe & { at?: number }) | null }[]
  events?: { at: number | string; target: string; kind: string; text: string }[]; saved_at?: number | string; info_error?: 'not_running' | 'unavailable'
  presets?: RecheckPresets
}
export interface RecheckPlugin { mode: 'plugin'; outputs: Record<string, RecheckOutput> }
export type RecheckStatus = RecheckStandalone | RecheckPlugin
export interface RecheckStandalone extends RecheckSettings {
  mode: 'standalone'
  installed: true; running: boolean; version: string; table: boolean; conflict: boolean
  interfaces: string[]; resource_count: number; wan_dev: string; lan_devs: string
  queue: number; watch_queue: number; queued: number; watched: number; saved: number
  sites: { host: string; transport: string; ips: string[]; mods: number[]; confirmed: boolean; until: number }[]
  events: { time: string; kind: string; host: string; ip: string }[]
}
export interface RecheckPreview {
  scope: RecheckScope; families: string[]; revision: string; provider_hint: boolean; first_base_recipe: number; first_base_source: 'none' | 'global' | 'provider'
}
/** Подписка и её автообновление: every — секунды (0 — выключено), at — последнее скачивание (unix). */
export interface SubInfo { path: string; outputs: string[]; known: boolean; host?: string; every: number; at?: number; ok?: boolean; code?: string; message?: string; nodes?: number | null; skipped?: number; foreign?: number; rejected?: number; reason?: string }
export interface NodeInfo { index: number; name: string; cc?: string; type?: string; security?: string; excluded?: boolean; hop?: boolean; obfs?: '' | 'gecko' | 'salamander'; pinned?: boolean; insecure?: boolean }
export interface NodeList { ok?: boolean; code?: string; message?: string; out?: string; usable?: number; skipped?: number; foreign?: number; skipped_other?: number; skipped_reasons?: { reason: string; count: number; example?: string }[]; nodes?: NodeInfo[] }

/** The migration RPCs never return config text, client addresses, or subscription URLs. */
export interface ZmMigrateScan {
  source: 'zm' | 'none' | 'foreign_json' | 'yaml' | 'unverified'; detected: boolean
  spec_version: number | null; zm_version: string | null; core_version: string | null
  blocked: string | null; undo: string | null
  outputs: { id: string; kind: 'interface' | 'tunnel' | 'group' | 'direct' | 'other'; device: string | null; warp: boolean; protocol: string | null; subscription: 'url' | 'manual' | null; members: number; on_fail: 'direct' | 'drop' | null }[]
  sections: { id: string; kind: 'warp' | 'vpn' | 'iface' | 'none' | null; selected: number; devices: number; effective_rules: number; scoped_rules: number; all_rules: number; inventory_only: number }[]
  rules: { total: number; scoped: number; all: number; direct: number }; clients: number
  lists: Partial<Record<'service' | 'exclude' | 'custom' | 'tachyon', number>>
  lan: { devices: number; extra: number }
  policies: { dns_rules: number; realip_rules: number; ttl_min: number | null; torrent: Record<string, number>; quic: Record<string, number> }
  jobs: Record<'autorestart' | 'warp_repair' | 'subscriptions' | 'ping' | 'lists' | 'hotplug', boolean>
}
export interface ZmMigratePreview {
  check: 'passed' | 'failed' | 'blocked'; plan: string | null; running_before: boolean
  items: { kind: 'configuration' | 'output' | 'list' | 'rule'; id: string; status: 'kept' | 'changed' | 'skipped'; code: string }[]
  warnings: string[]
}
