import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, expect, test } from 'vitest'
import App from '../src/App'
import { bridge } from '../src/dev/mock'
import { setBridge, type State } from '../src/rpc'
import { AUTO_MS, commitForm, discard, edit, getStore, load } from '../src/store'
import { router } from './router'

let r: ReturnType<typeof router>
beforeEach(async () => {
  const state = structuredClone(await bridge.state()) as State
  state.spec = { version: 2, outputs: { nl: { kind: 'interface', device: 'wg0' } }, lists: { a: { domains: ['a.ru'] }, b: { domains: ['b.ru'] } },
    rules: [{ name: 'Первое', to: ['a'], out: 'nl' }, { name: 'Второе', to: ['b'], out: 'nl' }], dns: { cache: 100 } }
  r = router(state)
  setBridge({ ...bridge, ...r.bridge })
  sessionStorage.setItem('steer-ui:section', 'rules')
})
afterEach(() => { cleanup(); discard(); sessionStorage.clear() })
const btn = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms))
const rules = () => r.now.spec!.rules!
const open = async () => { render(<App />); await screen.findByText('Первое') }

test('Переключатель применяется сам, частые нажатия — одним применением, «Вернуть» возвращает', async () => {
  await open()
  const sw = () => screen.getAllByRole('switch', { name: 'Правило включено' })
  fireEvent.click(sw()[0]); fireEvent.click(sw()[1])
  expect(screen.queryByRole('button', { name: /применить/i })).toBeNull()
  await waitFor(() => expect(rules().map((x) => x.enabled)).toEqual([false, false]), { timeout: AUTO_MS * 3 })
  expect(r.sent).toHaveLength(1)
  await screen.findByText('Применено')
  fireEvent.click(btn('Вернуть'))
  await waitFor(() => expect(rules().map((x) => x.enabled)).toEqual([undefined, undefined]))
})
test('Отказ: экран возвращается к тому, что действует на роутере', async () => {
  await open(); r.deny = { ok: false, code: 'check', message: 'нет', detail: 'строка 5' }
  fireEvent.click(screen.getAllByRole('switch', { name: 'Правило включено' })[0])
  expect(getStore().draft!.rules![0].enabled).toBe(false)
  await screen.findByText(/строка 5/, {}, { timeout: AUTO_MS * 3 })
  expect(getStore().draft!.rules![0].enabled).toBeUndefined()
  fireEvent.click(btn('Закрыть')); expect(screen.queryByText(/строка 5/)).toBeNull()
})
test('В форме ничего не уходит до «Готово», стрелка отменяет', async () => {
  await open()
  fireEvent.click(btn('Открыть правило: Первое'))
  fireEvent.input(await screen.findByLabelText('Название правила'), { target: { value: 'Иное' } })
  await pause(AUTO_MS * 1.5); expect(r.sent).toHaveLength(0)
  fireEvent.click(btn('Назад к правилам'))
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить изменения' }))
  await screen.findByText('Первое'); expect(getStore().draft).toEqual(getStore().base)
  fireEvent.click(btn('Открыть правило: Первое'))
  fireEvent.input(await screen.findByLabelText('Название правила'), { target: { value: 'Иное' } })
  fireEvent.click(btn('Готово'))
  await screen.findByText('Иное'); expect(rules()[0].name).toBe('Иное'); expect(r.sent).toHaveLength(1)
})
test('Отказ на «Готово» оставляет форму с правками; меню разделов спрашивает об отмене', async () => {
  await open()
  fireEvent.click(btn('Открыть правило: Первое'))
  fireEvent.input(await screen.findByLabelText('Название правила'), { target: { value: 'Иное' } })
  r.deny = { ok: false, code: 'check', message: 'нет' }
  fireEvent.click(btn('Готово'))
  await screen.findByText(/Steer не принял настройки/)
  expect((screen.getByLabelText('Название правила') as HTMLInputElement).value).toBe('Иное')
  fireEvent.click(screen.getAllByRole('button', { name: 'DNS' })[0])
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Остаться' }))
  r.deny = null; fireEvent.click(btn('Готово'))
  await waitFor(() => expect(rules()[0].name).toBe('Иное'))
})
test('Пустое новое правило: «Готово» недоступно, уход не спрашивает и следа не оставляет', async () => {
  await open()
  fireEvent.click(btn('Добавить правило'))
  await screen.findByLabelText('Название правила'); expect(btn('Готово').disabled).toBe(true)
  fireEvent.click(btn('Назад к правилам'))
  await screen.findByText('Первое'); expect(getStore().draft!.rules).toHaveLength(2)
})
test('Переключатель перед открытием формы уходит один, правка формы ждёт', async () => {
  await open()
  fireEvent.click(screen.getAllByRole('switch', { name: 'Правило включено' })[1])
  fireEvent.click(btn('Открыть правило: Первое'))
  fireEvent.input(await screen.findByLabelText('Название правила'), { target: { value: 'Иное' } })
  await waitFor(() => expect(r.sent).toHaveLength(1), { timeout: AUTO_MS * 3 })
  await waitFor(() => expect(getStore().applying).toBe(false))
  expect(rules()[1].enabled).toBe(false); expect(rules()[0].name).toBe('Первое')
  expect((screen.getByLabelText('Название правила') as HTMLInputElement).value).toBe('Иное')
  expect(await commitForm()).toBe(true); expect(rules()[0].name).toBe('Иное'); expect(rules()[1].enabled).toBe(false)
})
test('Чужая правка в другом месте не мешает, в том же — новые настройки и просьба повторить', async () => {
  await load()
  r.touch((x) => { x.spec!.dns!.cache = 500 })
  edit((d) => { d.rules![0].enabled = false })
  await waitFor(() => expect(rules()[0].enabled).toBe(false), { timeout: AUTO_MS * 3 }); expect(r.now.spec!.dns!.cache).toBe(500)
  await waitFor(() => expect(getStore().applying).toBe(false))
  r.touch((x) => { x.spec!.rules!.shift() })
  edit((d) => { d.rules![0].enabled = true })
  await waitFor(() => expect(getStore().applyError?.message).toMatch(/кто-то ещё/), { timeout: AUTO_MS * 3 })
  expect(getStore().draft!.rules!.map((x) => x.name)).toEqual(['Второе'])
})
test('Ответ потерялся, а роутер применил: это успех, а не ошибка', async () => {
  await load()
  const real = r.bridge.apply
  setBridge({ ...bridge, ...r.bridge, apply: async (a) => { await real(a); throw Error('timeout') } })
  edit((d) => { d.rules![0].enabled = false })
  await waitFor(() => expect(getStore().flash).toBe('Применено'), { timeout: AUTO_MS * 3 })
  expect(getStore().applyError).toBeNull(); expect(getStore().base!.rules![0].enabled).toBe(false)
})
test('Пока курсор в поле, недописанное не уходит; уход из поля отправляет', async () => {
  await load()
  const i = document.body.appendChild(document.createElement('input')); i.focus()
  edit((d) => { d.dns!.cache = 20 }); await pause(AUTO_MS * 1.5)
  edit((d) => { d.dns!.cache = 2048 }); expect(r.sent).toHaveLength(0)
  i.blur(); i.remove()
  await waitFor(() => expect(r.now.spec!.dns!.cache).toBe(2048)); expect(r.sent).toHaveLength(1)
})
test('Правка, сделанная во время применения, уходит следующей', async () => {
  await load()
  const real = r.bridge.apply; let go!: () => void
  const gate = new Promise<void>((ok) => { go = ok })
  setBridge({ ...bridge, ...r.bridge, apply: async (a) => { await gate; return real(a) } })
  edit((d) => { d.rules![0].enabled = false }); await pause(AUTO_MS * 1.2); expect(getStore().applying).toBe(true)
  edit((d) => { d.rules![1].enabled = false }); go()
  await waitFor(() => expect(rules().map((x) => x.enabled)).toEqual([false, false]), { timeout: AUTO_MS * 4 })
  expect(r.sent).toHaveLength(2)
})
