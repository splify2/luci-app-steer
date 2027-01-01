import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, expect, test, vi } from 'vitest'
import { bridge } from '../src/dev/mock'
import { setBridge } from '../src/rpc'
import App from '../src/App'

afterEach(() => { cleanup(); sessionStorage.clear() })
const base = { ok: true, on: true, writable: true, reason: null, supported: true, level: 'pro', tif: false, auto: true, allow: 'a.ru', allow_default: 'a.ru', block: '', count: 241774, at: 1000, now: 4600, error: null, job: null }
function open(status: object = {}, overrides: typeof bridge = {}) {
  setBridge({ ...bridge, adblock_status: async () => ({ ...base, ...status }), ...overrides }); sessionStorage.setItem('steer-ui:section', 'adblock'); render(<App />)
}
const ready = async (name: string, role = 'button') => { const b = await screen.findByRole(role, { name }); await waitFor(() => expect(b.hasAttribute('disabled')).toBe(false)); return b }

test('Включённая блокировка показывает число доменов и возраст списков', async () => {
  open(); await screen.findByText(/241.774 домена, списки обновлены 60 мин назад/)
})

test('Переключатель и уровень уходят на роутер сразу, задание дожидается конца', async () => {
  const set = vi.fn(async () => ({ ok: true, job: 'x' })), poll = vi.fn(async () => ({ ok: true, state: 'done' }))
  open({ on: false, count: 0 }, { adblock_set: set, plugin_job: poll })
  fireEvent.click(await ready('Блокировка рекламы', 'switch')); await waitFor(() => expect(set).toHaveBeenCalledWith({ on: true }))
  await waitFor(() => expect(poll).toHaveBeenCalled())
  fireEvent.click(await ready('Light')); await waitFor(() => expect(set).toHaveBeenLastCalledWith({ level: 'light' }))
})

test('Неудача задания видна, прежние списки названы рабочими', async () => {
  open({}, { adblock_update: async () => ({ ok: true, job: 'x' }), plugin_job: async () => ({ ok: true, state: 'failed', message: 'Список Pro не скачался.' }) })
  fireEvent.click(await ready('Обновить списки'))
  expect((await screen.findByRole('alert')).textContent).toBe('Список Pro не скачался. Прежние списки продолжают работать.')
})

test('Найденный сайт разрешается одной кнопкой: дописывается к своему списку', async () => {
  const set = vi.fn(async () => ({ ok: true })); open({}, { adblock_set: set, adblock_check: async () => ({ ok: true, domain: 'x.ads.ru', state: 'blocked', by: 'ads.ru', source: 'pro' }) })
  fireEvent.input(await screen.findByLabelText('Домен или ссылка'), { target: { value: 'x.ads.ru' } }); fireEvent.click(await ready('Проверить'))
  await screen.findByText('Блокируется'); fireEvent.click(await ready('Разрешить'))
  await waitFor(() => expect(set).toHaveBeenCalledWith({ allow: 'a.ru\nx.ads.ru' }))
})

test('Старое ядро и просмотр: всё выключено, причина названа', async () => {
  open({ supported: false }); await screen.findByText(/Обновите ядро/)
  const block = screen.getByRole('heading', { name: 'Блокировка' }).closest('section') as HTMLElement
  expect(within(block).getAllByRole('switch').every((b) => b.hasAttribute('disabled'))).toBe(true)
})
