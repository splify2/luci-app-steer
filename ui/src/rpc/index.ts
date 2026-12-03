export type Section = 'rules' | 'clients' | 'lists' | 'outputs' | 'dns' | 'lan' | 'dns_settings'
export type Rule = {
  index: number; name?: string; enabled?: boolean; for?: string | string[]; to?: string | string[];
  out?: string; scope?: string; resolve?: string; family?: number | string;
  on_family_unavailable?: string; quic?: string; torrent?: string;
  dns?: string | Dns | null;
}
export type Dns = { url?: string; urlRedacted?: boolean; out?: string; ips?: string[]; bootstrap?: string[];
  fragment?: boolean; servers?: string[]; mode?: string }
export type DnsSettings = {mode?:string; upstream?:string; other?:string; bootstrap?:string[]; cache?:number; cache_ttl?:{min?:number;max?:number;negative?:number}; traceroute_hops?:boolean;mesh_clients?:boolean}
export type Item = Dns & { device?:string; id: string; name?: string; label?: string; catalogIds?: string[]; kind?: string; on_fail?: string; proto?: string; ports?: (string | number)[];
  override_port?: number; domains_file?: boolean; prefixes_file?: boolean; srs?: boolean }
export type RuntimeOutput = { id: string; kind?: string; up: boolean | null; failed: boolean; unavailable: boolean }
export type Mode = 'readonly_splify2' | 'readonly_unverified' | 'preview'
export type Coexist = { mode: Mode; reasons: string[]; present: boolean | null }
export type Caps = Coexist & { core: { available: boolean; version: string | null };
  daemon: { available: boolean; customSource: boolean }; features?: { write: boolean; draft: boolean; specSource: string } }
export type Snapshot = { rev: string; editable?: boolean; reason?: string | null; sourceFormat: string; rules: Rule[]; clients: Item[]; lists: Item[]; outputs: Item[]; dns: Item[]; dnsSettings?:DnsSettings }
export type Device = { id: string; name?: string; selectable?: boolean; up: boolean; present: boolean }
export type Diag = { checks: { id: string; verdict: string;what?:string;why?:string }[]; healthy: boolean }
export type Answer = { target: string; result: 'matched' | 'direct' | 'unresolved'; output?: string }
export type Page<T> = { rev: string; editable?: boolean; reason?: string | null; sourceFormat: string; page: { items: T[]; next: number | null } }
export type Request = (args?: Record<string, unknown>) => Promise<unknown>
export type Transport = Record<'capabilities' | 'spec_get' | 'objects_get' | 'status_get' | 'diag_get' | 'explain' | 'devices_get' | 'splify2_present', Request> & Partial<Record<'apply' | 'write_access' | 'dns_status', Request>>
export class RpcError extends Error { constructor(readonly code: string, message: string) { super(message) } }

export function createRpc(transport: Transport) {
  async function call<T>(method: keyof Transport, args?: Record<string, unknown>): Promise<T> {
    let answer: unknown
    try { answer = await transport[method]?.(args) }
    catch { throw new RpcError('transport', 'Нет ответа LuCI или недостаточно прав.') }
    if (!answer || typeof answer !== 'object' || !('ok' in answer)) throw new RpcError('protocol', 'Некорректный ответ Steer UI.')
    if (answer.ok !== true) {
      const failure = answer as { code?: string; message?: string }
      throw new RpcError(failure.code || 'unknown', failure.message || 'Запрос не выполнен.')
    }
    return answer as T
  }
  async function read<T>(section: Section, signal: AbortSignal, rev?: string): Promise<{ items: T[]; rev: string; sourceFormat: string; editable?: boolean; reason?: string | null }> {
    let cursor = 0
    const items: T[] = []
    for (let i = 0; i < 128; i++) {
      signal.throwIfAborted()
      const res = await call<Page<T>>(section === 'rules' ? 'spec_get' : 'objects_get', { section, cursor, ...(rev ? { rev } : {}) })
      signal.throwIfAborted()
      if ((rev && res.rev !== rev) || !Array.isArray(res.page?.items)) throw new RpcError('stale', 'Конфигурация изменилась: перечитайте её с начала.')
      rev = res.rev
      items.push(...res.page.items)
      if (res.page.next === null) return { items, rev, sourceFormat: res.sourceFormat, editable: res.editable, reason: res.reason }
      if (!Number.isInteger(res.page.next) || res.page.next <= cursor) break
      cursor = res.page.next
    }
    throw new RpcError('oversized', 'Не удалось дочитать конфигурацию целиком.')
  }
  return {
    writeAccess: async () => {
      try { return (await transport.write_access?.() as {access?: boolean} | undefined)?.access } catch { return false }
    },
    apply: (draft_ops: DraftOp[], rev: string) => call<ApplyResult>('apply', { draft_ops, rev }),
    capabilities: () => call<Caps>('capabilities'),
    coexist: () => call<Coexist>('splify2_present'),
    status: (fast = true) => call<{ status: { outputs: RuntimeOutput[] } }>('status_get', { fast }).then(x => x.status.outputs),
    dnsStatus: () => call<{servers:{name:string;state:string;ok:number}[]}>('dns_status').then(r=>r.servers),
    diag: () => call<Diag>('diag_get'),
    devices: () => call<{ devices: Device[] }>('devices_get').then(x => x.devices),
    explain: (target: string) => call<{ answer: Answer }>('explain', { target }).then(x => x.answer),
    async snapshot(signal: AbortSignal): Promise<Snapshot> {
      const rules = await read<Rule>('rules', signal)
      // All sections must belong to one revision. Never merge partial results from different sources.
      const sections = ['clients', 'lists', 'outputs', 'dns', 'dns_settings'] as const
      const result = await Promise.all(sections.map(s => read<Item>(s, signal, rules.rev)))
      return { rev: rules.rev, sourceFormat: rules.sourceFormat, editable:rules.editable, reason:rules.reason, rules: rules.items,
        clients: result[0].items, lists: result[1].items, outputs: result[2].items, dns: result[3].items, dnsSettings:result[4].items[0] as DnsSettings??{} }
    },
  }
}
export type SteerRpc = ReturnType<typeof createRpc>

export type DraftOp = {op:'dns_server'|'dns_settings'|'dns_ttl'; id?:string; set:Record<string,unknown>; unset:string[]} | {op:'dns_remove';id:string} | { op: 'enable'; id: number; enabled: boolean }
  | { op: 'set' | 'add'; id: number; set: Record<string, unknown>; unset?: string[]; dnsPatch?: {set: Record<string,unknown>; unset: string[]} }
  | { op: 'remove'; id: number }
  | { op: 'reorder'; order: number[] }
  | { op: 'add_list'; id: string; kind: 'manual' | 'catalog'; text?: string; catalog?: string; options?: Record<string, unknown> }
  | { op: 'add_client'; id: string; device: string }
export type ApplyResult = { saved: boolean; applied: boolean; unchanged?: boolean; rev: string }
