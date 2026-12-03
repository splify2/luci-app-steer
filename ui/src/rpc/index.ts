export type Section = 'rules' | 'clients' | 'lists' | 'outputs' | 'dns' | 'lan'
export type Rule = {
  index: number; name?: string; enabled?: boolean; for?: string | string[]; to?: string | string[];
  out?: string; scope?: string; resolve?: string; family?: number | string;
  on_family_unavailable?: string; quic?: string; torrent?: string;
  dns?: string | Dns | null;
}
export type Dns = { url?: string; urlRedacted?: boolean; out?: string; ips?: string[]; bootstrap?: string[];
  fragment?: boolean; servers?: string[]; mode?: string }
export type Item = { id: string; kind?: string; on_fail?: string; proto?: string; ports?: (string | number)[];
  override_port?: number; domains_file?: boolean; prefixes_file?: boolean; srs?: boolean }
export type RuntimeOutput = { id: string; kind?: string; up: boolean | null; failed: boolean; unavailable: boolean }
export type Mode = 'readonly_splify2' | 'readonly_unverified' | 'preview'
export type Coexist = { mode: Mode; reasons: string[]; present: boolean | null }
export type Caps = Coexist & { core: { available: boolean; version: string | null };
  daemon: { available: boolean; customSource: boolean }; features: { write: false; draft: boolean; specSource: string } }
export type Snapshot = { rev: string; sourceFormat: string; rules: Rule[]; clients: Item[]; lists: Item[]; outputs: Item[]; dns: Item[] }
export type Device = { id: string; up: boolean; present: boolean }
export type Diag = { checks: { id: string; verdict: string }[]; healthy: boolean }
export type Answer = { target: string; result: 'matched' | 'direct' | 'unresolved'; output?: string }
export type Page<T> = { rev: string; sourceFormat: string; page: { items: T[]; next: number | null } }
export type Request = (args?: Record<string, unknown>) => Promise<unknown>
export type Transport = Record<'capabilities' | 'spec_get' | 'objects_get' | 'status_get' | 'diag_get' | 'explain' | 'devices_get' | 'splify2_present', Request>
export class RpcError extends Error { constructor(readonly code: string, message: string) { super(message) } }

export function createRpc(transport: Transport) {
  async function call<T>(method: keyof Transport, args?: Record<string, unknown>): Promise<T> {
    let answer: unknown
    try { answer = await transport[method](args) }
    catch { throw new RpcError('transport', 'Нет ответа LuCI или недостаточно прав.') }
    if (!answer || typeof answer !== 'object' || !('ok' in answer)) throw new RpcError('protocol', 'Некорректный ответ Steer UI.')
    if (answer.ok !== true) {
      const failure = answer as { code?: string; message?: string }
      throw new RpcError(failure.code || 'unknown', failure.message || 'Запрос не выполнен.')
    }
    return answer as T
  }
  async function read<T>(section: Section, signal: AbortSignal, rev?: string): Promise<{ items: T[]; rev: string; sourceFormat: string }> {
    let cursor = 0
    const items: T[] = []
    for (let i = 0; i < 128; i++) {
      signal.throwIfAborted()
      const res = await call<Page<T>>(section === 'rules' ? 'spec_get' : 'objects_get', { section, cursor, ...(rev ? { rev } : {}) })
      signal.throwIfAborted()
      if ((rev && res.rev !== rev) || !Array.isArray(res.page?.items)) throw new RpcError('stale', 'Конфигурация изменилась: перечитайте её с начала.')
      rev = res.rev
      items.push(...res.page.items)
      if (res.page.next === null) return { items, rev, sourceFormat: res.sourceFormat }
      if (!Number.isInteger(res.page.next) || res.page.next <= cursor) break
      cursor = res.page.next
    }
    throw new RpcError('oversized', 'Не удалось дочитать конфигурацию целиком.')
  }
  return {
    capabilities: () => call<Caps>('capabilities'),
    coexist: () => call<Coexist>('splify2_present'),
    status: (fast = true) => call<{ status: { outputs: RuntimeOutput[] } }>('status_get', { fast }).then(x => x.status.outputs),
    diag: () => call<Diag>('diag_get'),
    devices: () => call<{ devices: Device[] }>('devices_get').then(x => x.devices),
    explain: (target: string) => call<{ answer: Answer }>('explain', { target }).then(x => x.answer),
    async snapshot(signal: AbortSignal): Promise<Snapshot> {
      const rules = await read<Rule>('rules', signal)
      // All sections must belong to one revision. Never merge partial results from different sources.
      const sections = ['clients', 'lists', 'outputs', 'dns'] as const
      const result = await Promise.all(sections.map(s => read<Item>(s, signal, rules.rev)))
      return { rev: rules.rev, sourceFormat: rules.sourceFormat, rules: rules.items,
        clients: result[0].items, lists: result[1].items, outputs: result[2].items, dns: result[3].items }
    },
  }
}
export type SteerRpc = ReturnType<typeof createRpc>
