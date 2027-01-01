import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, expect, test, vi } from 'vitest'
import { bridge } from '../src/dev/mock'
import { setBridge } from '../src/rpc'
import App from '../src/App'

afterEach(() => { cleanup(); sessionStorage.clear() })
function open(section: string, overrides: typeof bridge = {}) { setBridge({ ...bridge, ...overrides }); sessionStorage.setItem('steer-ui:section', section); render(<App />) }

test('Имена: видно выход или «вне правил», поиск сужает список', async () => {
  const conns = vi.fn(bridge.conns); open('diagnostics', { conns }); fireEvent.click(await screen.findByRole('button', { name: 'Запросы' }))
  await screen.findByText('rr3.googlevideo.com'); screen.getByText('вне правил')
  expect(conns).not.toHaveBeenCalled()
  fireEvent.input(screen.getByLabelText('Найти'), { target: { value: 'example' } })
  await waitFor(() => expect(screen.queryByText('rr3.googlevideo.com')).toBeNull()); screen.getByText('example.org')
})

test('Соединения запрашиваются при открытии вкладки, сказано, сколько всего', async () => {
  open('diagnostics'); fireEvent.click(await screen.findByRole('button', { name: 'Соединения' }))
  await screen.findByText('142.250.74.110:443'); screen.getByText(/3 из 412/); screen.getByText('выход убран')
})

test('Ошибка чтения показана, пауза останавливает опрос', async () => {
  open('diagnostics', { dns_log: async () => ({ ok: false, code: 'dns-log', message: 'Не удалось прочитать журнал DNS.' }) })
  fireEvent.click(await screen.findByRole('button', { name: 'Запросы' }))
  expect((await screen.findByRole('alert')).textContent).toContain('журнал DNS')
  fireEvent.click(screen.getByRole('button', { name: 'Пауза' })); await screen.findByRole('button', { name: 'Продолжить' })
})

test('Проверки открываются первыми, журнал читается только на своей вкладке', async () => {
  const journal = vi.fn(bridge.journal); open('diagnostics', { journal })
  await screen.findByText(/home: awg0 не отвечает/); expect(journal).not.toHaveBeenCalled()
  const h = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(900)
  fireEvent.click(screen.getByRole('button', { name: 'Журнал' })); const log = await screen.findByLabelText('Журнал ядра')
  expect(log.textContent).toContain('spec applied'); expect(log.scrollTop).toBe(900); h.mockRestore()
})

test('Переключатель «Не давать обходить блокировку» уходит на роутер', async () => {
  const set = vi.fn(async () => ({ ok: true })); open('adblock', { adblock_set: set })
  const b = await screen.findByRole('switch', { name: 'Не давать обходить блокировку' }); await waitFor(() => expect(b.hasAttribute('disabled')).toBe(false))
  fireEvent.click(b); await waitFor(() => expect(set).toHaveBeenCalledWith({ strict: true }))
})
