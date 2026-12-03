import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from '../src/App'
import { type Caps, type Mode, type Snapshot, type SteerRpc } from '../src/rpc'

afterEach(cleanup)
const snapshot: Snapshot = { rev: 'sample', sourceFormat: 'yaml', clients: [{ id: 'guests' }], lists: [{ id: 'sites', ports: [443] }],
  outputs: [{ id: 'vpn', on_fail: 'direct' }], dns: [{ id: 'safe' }],
  rules: [{ index: 0, name: 'Тестовое правило', for: 'guests', to: 'sites', out: 'vpn', enabled: false, torrent: 'direct',
    dns: { url: 'https://dns.example', urlRedacted: true } }] }
function mock(mode: Mode = 'preview'): SteerRpc {
  const caps: Caps = { mode, present: mode === 'readonly_splify2', reasons: ['package_db'], core: { available: true, version: '2.3.0' },
    daemon: { available: true, customSource: false }, features: { write: false, draft: mode === 'preview', specSource: 'lossy_convert' } }
  return { capabilities: vi.fn(async () => caps), coexist: vi.fn(async () => caps),
    status: vi.fn(async () => [{ id: 'vpn', up: false, failed: true, unavailable: false }]),
    snapshot: vi.fn(async () => snapshot), diag: vi.fn(async () => ({ healthy: false, checks: [{ id: 'table', verdict: 'fail' }] })),
    devices: vi.fn(async () => [{ id: 'br-lan', up: true, present: true }]),
    explain: vi.fn(async (target: string) => ({ target, result: 'matched' as const, output: 'vpn' })) }
}
it('renders the live rule order and builds a tab-only draft from a service', async () => {
  const rpc = mock()
  render(<App rpc={rpc} />)
  expect(await screen.findByText('Тестовое правило')).toBeTruthy()
  expect(await screen.findByText('Недоступен')).toBeTruthy()
  fireEvent.click(await screen.findByRole('button', { name: 'Открыть редактор: Тестовое правило' }))
  const dialog = screen.getByRole('dialog')
  const picker = within(dialog)
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
  const search = picker.getByRole('searchbox')
  expect(document.activeElement).toBe(search)
  fireEvent.input(search, { target: { value: 'youtube.com' } })
  const tile = picker.getByRole('switch', { name: 'YouTube' })
  fireEvent.click(picker.getByRole('button', { name: 'Состав: YouTube' }))
  expect(picker.getByText('youtube.com')).toBeTruthy()
  fireEvent.click(tile)
  expect(tile.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(picker.getByText('Расширенное'))
  expect((picker.getByLabelText('Торренты (torrent)') as HTMLSelectElement).value).toBe('direct')
  expect(picker.getByLabelText('URL (часть адреса скрыта)')).toBeTruthy()
  fireEvent.click(picker.getByText('Готово · в черновик'))
  expect(await screen.findByText('Черновик')).toBeTruthy()
  expect(screen.getByText('Не применён')).toBeTruthy()
  expect((screen.getByText('Сохранить и применить') as HTMLButtonElement).disabled).toBe(true)
  expect(snapshot.rules[0].to).toBe('sites')
})
it('keeps composition available but disables editing when splify2 is installed', async () => {
  render(<App rpc={mock('readonly_splify2')} />)
  expect(await screen.findByText('Установлен splify2.')).toBeTruthy()
  fireEvent.click(await screen.findByRole('button', { name: 'Просмотреть: Тестовое правило' }))
  expect((screen.getByRole('switch', { name: 'YouTube' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.queryByText('Готово · в черновик')).toBeNull()
  expect(screen.queryByText('+ Правило')).toBeNull()
})
it('shows daemon errors without hiding the file snapshot; diagnostics can explain a target', async () => {
  const rpc = mock()
  vi.mocked(rpc.status).mockRejectedValue(new Error('Демон недоступен'))
  render(<App rpc={rpc} />)
  expect(await screen.findByText('Тестовое правило')).toBeTruthy()
  expect(await screen.findByText('Демон недоступен')).toBeTruthy()
  fireEvent.click(screen.getByText('Диагностика'))
  expect(await screen.findByText('Проверки нашли ошибки')).toBeTruthy()
  fireEvent.input(screen.getByLabelText('Домен или IP в применённых правилах'), { target: { value: '192.0.2.4' } })
  fireEvent.submit(screen.getByText('Объяснить маршрут').closest('form')!)
  expect(await screen.findByText('192.0.2.4: выход «vpn»')).toBeTruthy()
})
it('disposes the fallback poll timer on unmount', async () => {
  const rpc = mock()
  const { unmount } = render(<App rpc={rpc} />)
  await waitFor(() => expect(rpc.status).toHaveBeenCalledWith(false))
  const calls = vi.spyOn(globalThis, 'clearTimeout')
  try { unmount(); expect(calls).toHaveBeenCalled() } finally { calls.mockRestore() }
})
