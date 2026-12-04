/* Транспорт к объекту ubus `steer-ui` (контракт — docs/rpc-v2.md). Мост даёт LuCI-загрузчик
 * (view/steer/index.js): метод → функция с объектом параметров. Вне LuCI — dev-заглушка. */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
export type Obj = { [k: string]: Json }
export type Spec = Obj & { version?: number; rules?: Obj[]; outputs?: Record<string, Obj>; lists?: Record<string, Obj>; clients?: Record<string, Obj>; dns?: Obj }
export type Mode = 'write' | 'readonly_splify2' | 'readonly_unverified' | 'no_core' | 'no_source'

export interface State {
  mode: Mode; reasons: string[]; rev: string; spec: Spec | null; spec_error?: string
  core: { version: string | null; running: boolean; enabled: boolean }
  plugins: Record<string, string>; kinds: string[]
  plugins_available?: { id: string; name?: string; version?: string; source?: 'seed' | 'repo'; needs_network?: boolean; installed?: boolean }[]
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
export interface Check { id: string; verdict: 'ok' | 'note' | 'warn' | 'fail' | string; what?: string; why?: string }
export interface Diag { checks: Check[]; warn: number; fail: number }
export interface CatalogEntry { id: string; name: string; category?: string; file: string; format: 'srs' | 'domains' | 'prefixes'; url?: string; present?: boolean; count?: number; source?: string }
export interface Catalog { version: string; entries: CatalogEntry[] }
export interface DnsUp { name: string; url?: string; proto?: string; via?: string | null; state?: string; ok?: number; fail?: number; last_ms?: number }
export type PatchOp = { op: 'set'; path: (string | number)[]; value: Json } | { op: 'del'; path: (string | number)[] }
  | { op: 'insert'; path: (string | number)[]; value: Json } | { op: 'move'; path: (string | number)[]; to: number }
export type FileOp = { path: string; text: string } | { path: string; url: string }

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
  try { r = await fn(args) } catch (e) { throw new RpcError('transport', 'Роутер не ответил. Проверьте вход в LuCI и права.', String(e)) }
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
  recheckForget: () => call<{}>('recheck_forget'),
  recheckCatalog: (scope: RecheckScope, label: string) => call<RecheckPreview>('recheck_catalog', { scope, label }),
  recheckAccess: (method: 'recheck_set' | 'recheck_forget') => call<{ access: boolean }>('write_access', { method }),
  dnsLog: () => call<{ upstreams?: DnsUp[]; names?: { name: string; dns?: string; rule?: string; at?: number }[] }>('dns_log'),
  catalog: () => call<Catalog>('catalog'),
  pluginGet: (id: string) => call<{ settings: Obj; schema?: Obj }>('plugin_get', { id }),
  pluginSet: (id: string, settings: Obj) => call<{}>('plugin_set', { id, settings }),
  warp: (cmd: 'caps' | 'status' | 'job' | 'action', args?: Obj) => call<{ reply: any }>('warp', { cmd, args: args ?? {} }),
  apply: (rev: string, patch: PatchOp[], files: FileOp[]) => call<{ rev: string; warn?: string }>('apply', { rev, patch, files }),
  fetchLists: () => call<{ updated: number; failed: string[] }>('fetch_lists'),
  engine: (action: 'start' | 'stop' | 'restart') => call<{ running: boolean }>('engine', { action }),
  /* Узлы подписки выхода-туннеля (бэкенд nodes): без адресов серверов. */
  nodes: (out: string) => call<NodeList>('nodes', { out }, () => true),
  /* Закрепить член группы (как Clash) или вернуть автовыбор: бэкенд astra-fw-zone, ctl select. */
  select: (group: string, member: string | null) => call<{}>('select', member ? { group, member } : { group, auto: true }),
  pluginInstall: (id: string) => call<{ job: string }>('plugin_install', { id }),
  pluginRemove: (id: string) => call<{ job?: string }>('plugin_remove', { id }),
  /* Провал задания приходит как {ok:false, state:"failed", code, message, log_tail} — это ответ, а не исключение: журнал нужен человеку. */
  pluginJob: (job: string) => call<{ state: 'running' | 'done' | 'failed'; log_tail?: string; version?: string; code?: string; message?: string; detail?: string }>('plugin_job', { job }, (r) => r.state === 'failed'),
}

export type RecheckScope = 'TCP' | 'GV' | 'UDP' | 'RKN'
export interface RecheckSettings {
  enabled: boolean; wan: string; strict: boolean; persist: boolean; watch_active: boolean
  cache_limit: number; family_limit: number; predict_limit: number; catalog_priors: boolean; catalog_label: string
}
export interface RecheckStatus extends RecheckSettings {
  installed: true; running: boolean; version: string; table: boolean; conflict: boolean
  interfaces: string[]; resource_count: number; wan_dev: string; lan_devs: string
  queue: number; watch_queue: number; queued: number; watched: number; saved: number
  sites: { host: string; transport: string; ips: string[]; mods: number[]; confirmed: boolean; until: number }[]
  events: { time: string; kind: string; host: string; ip: string }[]
}
export interface RecheckPreview {
  scope: RecheckScope; families: string[]; revision: string; provider_hint: boolean; first_base_recipe: number; first_base_source: 'none' | 'global' | 'provider'
}
export interface NodeInfo { index: number; name: string; cc?: string; type?: string; security?: string; excluded?: boolean }
export interface NodeList { ok?: boolean; code?: string; message?: string; out?: string; usable?: number; skipped?: number; foreign?: number; skipped_reasons?: { reason: string; count: number; example?: string }[]; nodes?: NodeInfo[] }
