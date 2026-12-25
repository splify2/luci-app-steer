import { expect, test } from 'vitest'
import { buildCatalogSearch, decodeDomainDictionary } from '../src/search'
import type { CatalogEntry, SearchIndex } from '../src/rpc'
import type { Svc } from '../src/model'

const entry = (x: Partial<CatalogEntry> = {}): CatalogEntry =>
  ({ id: 'm:youtube', name: 'YouTube', file: 'itdoginfo/domains/youtube.srs', format: 'srs', ...x })

const svc = (id: string, name: string, e: CatalogEntry): Svc =>
  ({ id, name, color: '#000', mark: '?', category: 'other', entry: e })

function revLabels(v: string): string {
  const lead = v.startsWith('.')
  const core = lead ? v.slice(1) : v
  const out = core.split('.').reverse().join('.')
  return lead ? '.' + out : out
}

function front(values: string[]): string {
  const sorted = [...new Set(values)].sort()
  const out: string[] = []
  let prev = ''
  for (const v of sorted) {
    let i = 0
    while (i < prev.length && i < v.length && prev[i] === v[i]) i++
    out.push(`${i.toString(16)} ${v.slice(i)}`)
    prev = v
  }
  return out.join('\n')
}

function packed(indices: number[]): string {
  const bytes: number[] = []
  let prev = -1
  for (const idx of [...new Set(indices)].sort((a, b) => a - b)) {
    let d = idx - prev - 1
    prev = idx
    while (d >= 0x80) { bytes.push((d & 0x7f) | 0x80); d >>= 7 }
    bytes.push(d)
  }
  return btoa(String.fromCharCode(...bytes))
}

function makeIndex(items: Record<string, { domains?: string[]; partial?: boolean }>): SearchIndex {
  const domains = [...new Set(Object.values(items).flatMap((x) => (x.domains ?? []).map((d) => d.toLowerCase())))].sort()
  const stored = domains.map(revLabels).sort()
  const ordered = stored.map(revLabels)
  const dpos = new Map(ordered.map((d, i) => [d, i]))
  const entries: SearchIndex['entries'] = {}
  for (const [id, x] of Object.entries(items)) {
    entries[id] = [
      packed((x.domains ?? []).map((d) => dpos.get(d.toLowerCase())!)),
      x.partial ? 1 : 0,
    ]
  }
  return { schema: 2, version: 'v1', domains: front(stored), entries }
}

test('schema 2: название, домен, суффикс, шаблон и общий словарь', () => {
  const yt = svc('cat_youtube', 'YouTube', entry({ id: 'm:youtube', domains: ['youtube.com', 'googlevideo.com'] }))
  const ru = svc('cat_ru', 'Россия', entry({ id: 'm:ru', name: 'Россия', domains: ['.ru'] }))
  const shared = svc('cat_shared', 'Общий', entry({ id: 'm:shared', name: 'Общий', domains: ['youtube.com'] }))
  const index = makeIndex({
    'm:youtube': { domains: ['youtube.com', 'googlevideo.com'] },
    'm:ru': { domains: ['.ru'] },
    'm:shared': { domains: ['youtube.com'] },
  })
  const search = buildCatalogSearch([yt, ru, shared], index)
  expect(search.hasDetails).toBe(true)
  expect(search.hit('youtube').map((s) => s.id)).toEqual(['cat_youtube', 'cat_shared'])
  expect(search.hit('youtube.com').map((s) => s.id)).toEqual(['cat_youtube', 'cat_shared'])
  expect(search.hit('www.youtube.com').map((s) => s.id)).toEqual(['cat_youtube', 'cat_shared'])
  expect(search.hit('music.googlevideo.com').map((s) => s.id)).toEqual(['cat_youtube'])
  expect(search.hit('example.org')).toEqual([])
  expect(search.hit('foo.ru').map((s) => s.id)).toEqual(['cat_ru'])
  expect(search.hit('.ru').map((s) => s.id)).toEqual(['cat_ru'])
  expect(search.hit('ru').map((s) => s.id)).toEqual(['cat_ru'])
  expect(search.hit('YOUTUBE').map((s) => s.id)).toEqual(['cat_youtube', 'cat_shared'])
})

test('schema 2: IP-адреса не индексируются, partial работает', () => {
  const cf = svc('cat_cf', 'Cloudflare', entry({ id: 'm:cf', name: 'Cloudflare', domains: ['cloudflare.com'], partial: true }))
  const index = makeIndex({ 'm:cf': { domains: ['cloudflare.com'], partial: true } })
  const search = buildCatalogSearch([cf], index)
  expect(search.hit('cloudflare.com').map((s) => s.id)).toEqual(['cat_cf'])
  expect(search.hit('104.16.5.5')).toEqual([])
  expect(search.hit('2001:db8:1::1')).toEqual([])
  expect(search.isPartial(cf)).toBe(true)
})

test('inline-поля манифеста работают без отдельного индекса', () => {
  const e = svc('cat_yt', 'YouTube', entry({ domains: ['YouTube.com'], partial: true }))
  const search = buildCatalogSearch([e], null)
  expect(search.hasDetails).toBe(true)
  expect(search.hit('www.youtube.com').map((s) => s.id)).toEqual(['cat_yt'])
  expect(search.hit('192.0.2.7')).toEqual([])
  expect(search.isPartial(e)).toBe(true)
})

test('без индекса и без inline-полей ищет только по названию', () => {
  const e = svc('cat_yt', 'YouTube', entry({ domains: undefined }))
  const search = buildCatalogSearch([e], null)
  expect(search.hasDetails).toBe(false)
  expect(search.hit('youtube').map((s) => s.id)).toEqual(['cat_yt'])
  expect(search.hit('youtube.com')).toEqual([])
})

test('битый индекс не ломает поиск по названию', () => {
  const e = svc('cat_yt', 'YouTube', entry({ domains: undefined }))
  const broken = { schema: 2, version: 'v1', domains: 'oops', entries: {} } as SearchIndex
  const search = buildCatalogSearch([e], broken)
  expect(search.hasDetails).toBe(false)
  expect(search.hit('youtube').map((s) => s.id)).toEqual(['cat_yt'])
})

test('decodeDomainDictionary разворачивает перевёрнутые метки', () => {
  expect(decodeDomainDictionary('0 be.youtu\n0 com.googlevideo\n4 youtube')).toEqual(['youtu.be', 'googlevideo.com', 'youtube.com'])
})
