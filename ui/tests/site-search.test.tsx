import { afterEach, beforeEach, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import App from '../src/App'
import { bridge } from '../src/dev/mock'
import { router } from './router'
import { setBridge, type State } from '../src/rpc'
import { buildCatalogSearch, siteOf } from '../src/search'
import type { Svc } from '../src/model'
import { discard, getStore } from '../src/store'

beforeEach(() => { sessionStorage.setItem('steer-ui:section', 'rules') })
afterEach(() => { cleanup(); discard(); sessionStorage.clear() })
const fresh = async () => setBridge({ ...bridge, ...router(await bridge.state() as State).bridge })
const svc = (id: string, domains: string[]) => ({ id, name: id, color: '', mark: '', category: '', entry: { id, file: id, domains } }) as unknown as Svc

test('Сайт ищется целиком, а не куском чужого домена; узкий список выше', () => {
  const s = buildCatalogSearch([svc('big', ['netflix.com', 'x.com', 'a.ru', 'b.ru']), svc('tw', ['x.com']), svc('nf', ['netflix.com'])], null)
  const ids = (q: string) => s.lists(q).map((x) => x.id)
  expect(ids('x.com')).toEqual(['tw', 'big'])
  expect(ids('api.x.com')).toEqual(['tw', 'big'])
  expect(ids('www.netflix.com')).toEqual(['nf', 'big'])
  expect(ids('flix.com')).toEqual([])
  expect(ids('netfl')).toEqual(['nf', 'big'])
})
test('Из вставленной ссылки берётся домен', () => {
  expect(siteOf(' https://www.YouTube.com/watch?v=1 ')).toBe('www.youtube.com')
  expect(siteOf('example.com:8443')).toBe('example.com')
  expect(siteOf('кино.рф')).toMatch(/^xn--.*\.xn--p1ai$/)
})
const row = async (site: string, name: RegExp) => {
  fireEvent.input(await screen.findByLabelText('Куда пойдёт сайт или IP'), { target: { value: site } })
  return waitFor(() => { const r = [...document.querySelectorAll<HTMLElement>('.sr-found-row')].find((x) => name.test(x.textContent!)); expect(r).toBeTruthy(); return r! })
}
test('Список из подсказки добавляется в выбранное правило одной правкой', async () => {
  await fresh(); render(<App />)
  const r = await row('https://www.tiktok.com/@x', /TikTok/)
  fireEvent.click(within(r).getByRole('button', { name: /в правило/ }))
  const menu = await screen.findByRole('listbox')
  const opt = within(menu).getAllByRole('option').find((o) => /^\d+\. /.test(o.textContent!))!
  const i = Number(opt.textContent!.split('.')[0]) - 1
  fireEvent.pointerDown(opt); fireEvent.click(opt)
  await waitFor(() => expect(r.textContent).toMatch(/уже в «/))
  expect(getStore().draft!.rules![i].to).toContain('cat_tiktok')
  await screen.findByText('Применено', {}, { timeout: 4000 })
  expect(getStore().base!.rules![i].to).toContain('cat_tiktok')
})
test('«Новое правило» открывает редактор с этим списком', async () => {
  await fresh(); render(<App />)
  const r = await row('tiktok.com', /TikTok/), before = getStore().draft!.rules!.length
  fireEvent.click(within(r).getByRole('button', { name: /в правило/ }))
  fireEvent.click(within(await screen.findByRole('listbox')).getByText('Новое правило'))
  expect((await screen.findByLabelText('Название правила') as HTMLInputElement).value).toBe('TikTok')
  expect(getStore().draft!.rules![before].to).toEqual(['cat_tiktok'])
})
test('Сайта нет в списках: он сам добавляется в правило, второй дописывается в тот же список', async () => {
  await fresh(); render(<App />)
  const pick = async (site: string) => {
    const r = await row(site, new RegExp(site.replace('www.', '')))
    fireEvent.click(within(r).getByRole('button', { name: /в правило/ }))
    fireEvent.click(within(await screen.findByRole('listbox')).getAllByRole('option').find((o) => o.textContent!.startsWith('3. '))!)
    await waitFor(() => expect(r.textContent).toMatch(/уже в «/))
  }
  await screen.findByLabelText('Куда пойдёт сайт или IP')
  const before = arrTo()
  await pick('www.my-odd-site.org'); await pick('second-odd-site.org')
  const added = arrTo().filter((t) => !before.includes(t))
  expect(added.length).toBeLessThanOrEqual(1)
  const texts = Object.values(getStore().files).map((f) => ('text' in f ? f.text : '')).join()
  expect(texts).toContain('my-odd-site.org'); expect(texts).not.toContain('www.my'); expect(texts).toContain('second-odd-site.org')
  await screen.findByText('Применено', {}, { timeout: 4000 })
})
const arrTo = () => (getStore().draft?.rules?.[2]?.to ?? []) as string[]
