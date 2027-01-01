import type { SearchIndex } from './rpc'
import type { Svc } from './model'

/* Быстрый поиск по каталогу: один раз собираем карты из словаря индекса schema 2
 * (или inline-поля domains манифеста), а запрос не перебирает все домены.
 * Словарь индекса хранит домены с перевёрнутыми метками (`com.google.adservice`):
 * так общие суффиксы становятся общим префиксом и лучше сжимаются фронт-кодированием.
 * При сборке карт метки разворачиваются обратно. Ищем по названию сервиса и домену:
 * точное совпадение, суффикс, подстрока, включая шаблоны .ru. IP-адреса в индекс
 * не входят. */

/** Фронт-кодированный словарь `<hex общий префикс> <остаток>` → значения. */
export function decodeFrontCoded(text: string): string[] {
  if (!text) return []
  const out: string[] = []
  let prev = ''
  for (const line of text.split('\n')) {
    const sp = line.indexOf(' ')
    if (sp <= 0) throw new Error('bad front-coded value')
    const n = parseInt(line.slice(0, sp), 16)
    if (!Number.isInteger(n) || n < 0 || n > prev.length) throw new Error('bad front-coded prefix')
    prev = prev.slice(0, n) + line.slice(sp + 1)
    out.push(prev)
  }
  return out
}

/** Перевёрнутые метки домена (`com.google.adservice` → `adservice.google.com`). */
function unreverseLabels(value: string): string {
  const lead = value.startsWith('.')
  const core = lead ? value.slice(1) : value
  const out = core.split('.').reverse().join('.')
  return lead ? '.' + out : out
}

/** Словарь доменов индекса: фронт-декодирование + разворот меток. */
export function decodeDomainDictionary(text: string): string[] {
  return decodeFrontCoded(text).map(unreverseLabels)
}

/** base64 с отсортированными дельта-varint номерами → индексы значений. */
function decodeVarintIndices(b64: string, max: number): number[] {
  if (!b64) return []
  const bin = atob(b64)
  const out: number[] = []
  let prev = -1, val = 0, shift = 0
  for (let i = 0; i < bin.length; i++) {
    const b = bin.charCodeAt(i)
    val += (b & 0x7f) * 2 ** shift
    if (b & 0x80) {
      shift += 7
      if (shift > 35) throw new Error('bad varint')
      continue
    }
    const idx = prev + 1 + val
    if (!Number.isInteger(idx) || idx < 0 || idx >= max) throw new Error('index out of range')
    out.push(idx)
    prev = idx; val = 0; shift = 0
  }
  if (shift) throw new Error('truncated varint')
  return out
}

/** Сайт из того, что вставили: ссылка целиком, домен, домен с портом; кириллица — в punycode, как в индексе. */
export function siteOf(text: string): string {
  const t = text.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '')
  if (!t.includes('.') || !/[^\x00-\x7f]/.test(t)) return t
  try { return new URL('http://' + t).hostname } catch { return t }
}

export interface CatalogSearch {
  hit(needle: string): Svc[]
  /** Списки, где этот сайт действительно есть (сам или его родительский домен); чем уже список, тем выше. */
  lists(site: string): Svc[]
  isPartial(s: Svc): boolean
  /** Есть ли домены для поиска (иначе только название). */
  hasDetails: boolean
}

interface Source {
  domains: string[]
  domainOwners: number[][]
  partials: Set<number>
}

function addOwners(map: Map<string, number[]>, key: string, owners: number[]) {
  let list = map.get(key)
  if (!list) { list = []; map.set(key, list) }
  for (const i of owners) list.push(i)
}

function buildSource(svcs: Svc[], index: SearchIndex | null): Source | null {
  if (index) {
    try {
      if (index.schema !== 2) throw new Error('unsupported index schema')
      const domains = decodeDomainDictionary(index.domains).map((d) => d.toLowerCase())
      const byId = new Map<string, number>()
      svcs.forEach((s, i) => { if (s.entry?.id) byId.set(s.entry.id, i) })
      const domainOwners: number[][] = domains.map(() => [])
      const partials = new Set<number>()
      for (const [id, rec] of Object.entries(index.entries ?? {})) {
        const si = byId.get(id)
        if (si === undefined || !Array.isArray(rec) || rec.length !== 2) continue
        if (rec[1]) partials.add(si)
        try {
          for (const i of decodeVarintIndices(rec[0], domains.length)) domainOwners[i].push(si)
        } catch { /* повреждённая запись не ломает поиск остальных */ }
      }
      return { domains, domainOwners, partials }
    } catch { /* битый индекс — ищем по названию и inline-полям */ }
  }
  const domains: string[] = []
  const domainOwners: number[][] = []
  const dmap = new Map<string, number>(), partials = new Set<number>()
  svcs.forEach((s, si) => {
    for (const raw of s.entry?.domains ?? []) {
      const d = String(raw).toLowerCase()
      if (!d) continue
      let i = dmap.get(d)
      if (i === undefined) { i = domains.length; dmap.set(d, i); domains.push(d); domainOwners.push([]) }
      domainOwners[i].push(si)
    }
    if (s.entry?.partial) partials.add(si)
  })
  return { domains, domainOwners, partials }
}

export function buildCatalogSearch(svcs: Svc[], index: SearchIndex | null): CatalogSearch {
  const source = buildSource(svcs, index)
  const domValues = source?.domains ?? []
  const domOwners = source?.domainOwners ?? []
  const partials = source?.partials ?? new Set<number>()

  const suffixMap = new Map<string, number[]>()
  for (let i = 0; i < domValues.length; i++) {
    const d = domValues[i]
    const key = d.startsWith('.') ? d.slice(1) : d
    if (key) addOwners(suffixMap, key, domOwners[i])
  }

  const offsets = new Uint32Array(domValues.length + 1)
  let off = 0
  for (let i = 0; i < domValues.length; i++) { offsets[i] = off; off += domValues[i].length + 1 }
  offsets[domValues.length] = off
  const blob = domValues.join('\n')

  const names = svcs.map((s) => s.name.toLowerCase())
  const svcIndex = new Map<Svc, number>()
  svcs.forEach((s, i) => svcIndex.set(s, i))

  const domainAt = (pos: number): number => {
    let lo = 0, hi = domValues.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (offsets[mid] <= pos) lo = mid; else hi = mid - 1
    }
    return lo
  }

  const hit = (needle: string): Svc[] => {
    const q = needle.toLowerCase()
    if (!q) return []
    const out = new Set<number>()

    for (let i = 0; i < names.length; i++) if (names[i].includes(q)) out.add(i)

    // Точный домен и суффикс: проверяем только окончания запроса по точкам.
    let cand = q
    while (cand) {
      const owners = suffixMap.get(cand)
      if (owners) for (const i of owners) out.add(i)
      const dot = cand.indexOf('.')
      if (dot < 0) break
      cand = cand.slice(dot + 1)
    }

    // Подстрока домена: один нативный indexOf по плоскому словарю.
    if (!q.includes('\n')) {
      let pos = 0
      while ((pos = blob.indexOf(q, pos)) !== -1) {
        const idx = domainAt(pos)
        for (const i of domOwners[idx]) out.add(i)
        pos = offsets[idx + 1]
      }
    }

    return svcs.filter((_, i) => out.has(i))
  }

  const sizes = svcs.map(() => 0)
  for (const owners of domOwners) for (const i of owners) sizes[i]++
  const lists = (site: string): Svc[] => {
    // Без точки это ещё не домен, а название или его начало.
    if (!site.includes('.')) return hit(site).sort((a, b) => Number(b.name.toLowerCase().includes(site)) - Number(a.name.toLowerCase().includes(site)) || sizes[svcIndex.get(a)!] - sizes[svcIndex.get(b)!])
    const out = new Set<number>()
    for (let d = site; d; d = d.includes('.') ? d.slice(d.indexOf('.') + 1) : '') for (const i of suffixMap.get(d) ?? []) out.add(i)
    return [...out].sort((a, b) => sizes[a] - sizes[b]).map((i) => svcs[i])
  }

  return {
    hit,
    lists,
    isPartial: (s) => { const i = svcIndex.get(s); return i !== undefined && partials.has(i) },
    hasDetails: domValues.length > 0,
  }
}
