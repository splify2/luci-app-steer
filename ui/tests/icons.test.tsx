import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/preact'
import index from '../../assets/catalog/index.json'
import snapshot from '../../assets/catalog/icons.json'
import { brand, catalogServices } from '../src/model'
import { listIcon, logoOf, setRemoteIcons } from '../src/icon-data'
import { ICONS_VERSION, LIST_ICONS, LOGOS, NO_ICON } from '../src/logos'
import type { Catalog, CatalogEntry } from '../src/rpc'
import { setBridge } from '../src/rpc'
import { getStore, reloadCatalog } from '../src/store'
import { SvcIco } from '../src/ui/kit'

const cat = (...e: { id: string; name: string }[]) => ({ version: 'v', entries: e.map((x) => ({ format: 'srs', file: `${x.id}.srs`, ...x })) }) as unknown as Catalog
const svc = (id: string, name: string) => catalogServices(cat({ id, name }))[0]
const remote = (icons: Record<string, unknown>, lists: Record<string, string>) => ({ schema: 1, version: 'r', icons, lists })
const good = { d: 'M1 1h2z', color: '#112233' }

afterEach(() => { cleanup(); setRemoteIcons(null) })

/* ── Полнота вшитого набора ── */
it('у каждого списка вшитого каталога есть значок, кроме явного перечня', () => {
  const all = (index.entries as { id: string; name: string }[])
  const bare = all.filter((e) => { const s = svc(e.id, e.name); return !logoOf(s.mark) }).map((e) => e.id)
  expect(bare.sort()).toEqual(['b4geoip:darktide', 'b4geoip:gearsofwar', 'b4geoip:outlasttrials', 'b4geoip:play2go', 'b4geoip:wardogs', 'itdoginfo:hdrezka'])
  expect([...NO_ICON].sort()).toEqual(bare)
})
it('logos.ts собран из снимка icons.json', () => {
  expect(ICONS_VERSION).toBe(snapshot.version)
  expect(LIST_ICONS).toEqual(snapshot.lists)
  expect(Object.keys(LOGOS)).toEqual(Object.keys(snapshot.icons))
  for (const [k, i] of Object.entries(snapshot.icons)) { expect(LOGOS[k].d, k).toBe(i.d); expect(i.source && i.license, k).toBeTruthy() }
})
it('вшитый набор проходит ту же проверку, что скачанный; белый знак различим на плашке', () => {
  setRemoteIcons(snapshot)
  for (const k of Object.keys(LOGOS)) expect(logoOf(k), k).toEqual(LOGOS[k])
  const lum = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((x) => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4).reduce((a, x, i) => a + x * [0.2126, 0.7152, 0.0722][i], 0)
  for (const k of new Set(Object.values(LIST_ICONS))) expect(1.05 / (lum(LOGOS[k].color) + 0.05), k).toBeGreaterThan(2.6)
})

/* ── Чужие имена ── */
it('бренд не цепляется к чужому имени', () => {
  for (const n of ['X-Ray', 'x-ui', 'Xiaomi', 'Linux', 'Metacritic', 'Metadata', 'Meta-analysis', 'Steamboat', 'Upstream', 'Pineapple', 'Applebee', 'Patriot', 'Epicentr', 'Slackware', 'Lawson', 'Paws', 'Sonya', 'Destinyland', 'Googler', 'Photonics', 'wan', 'Wargame', 'constructor', 'toString'])
    expect(logoOf(brand(n).mark), n).toBeUndefined()
})
it('своё имя узнаётся', () => {
  const want: Record<string, string> = { X: 'x', 'X (Twitter)': 'x', 'Twitter (X)': 'x', Meta: 'meta', 'Meta (Facebook, Instagram)': 'meta', Steam: 'steam', 'Valve (Steam)': 'steam', 'Apple Music': 'apple', 'Google Meet': 'google-meet', 'Google AI': 'gemini', Google: 'google', callofduty: 'activision', battlefield6: 'ea', 'мой YouTube': 'youtube', 'Украина: заблокированное': 'shield-ban', 'Заблокированное в РФ': 'blocked' }
  for (const [n, k] of Object.entries(want)) expect(brand(n).mark, n).toBe(k)
})
it('сборный список Fallout76 Aws — по id, а не по слову AWS', () => expect(svc('b4geoip:fallout76_aws', 'Fallout76 Aws').mark).toBe('fallout'))

/* ── Скачанные значки ── */
it('новый список получает скачанный значок, скачанное важнее вшитого, без файла — вшитое', () => {
  setRemoteIcons(remote({ fresh: { ...good, w: 2 }, youtube: good }, { 'new:list': 'fresh', 'itdoginfo:youtube': 'youtube' }))
  expect(svc('new:list', 'Новый')).toMatchObject({ mark: 'fresh', color: '#112233' })
  expect(svc('itdoginfo:youtube', 'YouTube').color).toBe('#112233')
  expect(svc('itdoginfo:tiktok', 'TikTok').mark).toBe('tiktok')
  const p = render(<SvcIco color="#112233" mark="fresh" />).container.querySelector('path')!
  expect([p.getAttribute('d'), p.getAttribute('fill'), p.getAttribute('stroke-width')]).toEqual(['M1 1h2z', 'none', '2'])
  setRemoteIcons(null)
  expect(svc('new:list', 'Новый').mark).toBe('НО')
  expect(svc('itdoginfo:youtube', 'YouTube').color).toBe('#ff0033')
})
it('плохие данные — буквы, разметка не проходит', () => {
  const bad: unknown[] = [{ ...good, d: 'M0 0"/><script>alert(1)</script>' }, { ...good, d: 'M0 0<' }, { ...good, d: 'L1 1' }, { ...good, d: 'M' + '1'.repeat(6000) }, { ...good, d: 5 }, { ...good, color: 'red' }, { ...good, color: 'url(//x)' }, { ...good, w: 99 }, { ...good, w: '2' }, 'M0 0', null, []]
  for (const v of bad) {
    setRemoteIcons(remote({ evil: v }, { 'new:list': 'evil' }))
    expect(svc('new:list', 'Новый').mark, JSON.stringify(v)).toBe('НО')
  }
  for (const doc of [undefined, null, 1, 'x', [], {}, { schema: 2, icons: { a: good }, lists: { z: 'a' } }, remote({ Bad: good }, { z: 'Bad' }), remote({}, { z: 'constructor', __proto__: 'x' })]) {
    setRemoteIcons(doc); expect(listIcon('z')).toBeUndefined()
  }
  expect(listIcon('constructor')).toBeUndefined()
  const { container } = render(<SvcIco color="#000000" mark="<b>" />)
  expect(container.querySelector('b,svg')).toBeNull()
})
it('ответ роутера: значки приходят с каталогом, ошибка значков каталог не ломает', async () => {
  const entry = { id: 'new:list', name: 'Новый', file: 'n.srs', format: 'srs' } as CatalogEntry
  const catalog = async () => ({ ok: true, version: 'v', entries: [entry] })
  const icons = vi.fn(async (_: unknown) => ({ ok: true, icons: remote({ fresh: good }, { 'new:list': 'fresh' }) }))
  setBridge({ catalog, catalog_icons: icons } as never)
  await reloadCatalog()
  expect(icons.mock.calls[0][0]).toEqual({ have: ICONS_VERSION })
  expect(catalogServices(getStore().catalog)[0].mark).toBe('fresh')
  for (const b of [{ catalog, catalog_icons: async () => { throw new Error('нет метода') } }, { catalog }]) {
    setBridge(b as never); await reloadCatalog()
    expect(getStore().catalogError).toBeNull()
    expect(catalogServices(getStore().catalog)[0].mark).toBe('НО')
  }
})
