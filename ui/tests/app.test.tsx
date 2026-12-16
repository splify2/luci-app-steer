import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, expect, it, vi } from 'vitest'
import { App, moveRule } from '../src/App'
import { type Caps, type Mode, type Snapshot, type SteerRpc } from '../src/rpc'

afterEach(cleanup)
const snapshot: Snapshot = { rev: 'sample', sourceFormat: 'yaml', clients: [{ id: 'guests' }], lists: [{ id: 'sites', ports: [443] }],
  outputs: [{ id: 'vpn', on_fail: 'direct' }], dns: [{ id: 'safe' }],
  rules: [{ index: 0, name: 'Тестовое правило', for: 'guests', to: 'sites', out: 'vpn', enabled: false, torrent: 'direct',
    dns: { url: 'https://dns.example', urlRedacted: true } }, { index: 1, name: 'Второе правило', to: 'all', out: 'vpn' }] }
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
  expect(await screen.findAllByText('Недоступен')).toHaveLength(2)
  fireEvent.click(await screen.findByRole('button', { name: 'Открыть редактор: Тестовое правило' }))
  const editor = screen.getByRole('dialog', { name: 'Правило №1' })
  const picker = within(editor)
  expect(picker.getByRole('heading', { name: 'Категории' })).toBeTruthy()
  expect(picker.getByText('b4geoip — подсети сервисов и игр', { exact: false })).toBeTruthy()
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
  const searchDialog = screen.getByRole('dialog', { name: 'Найти сайт или IP' })
  const found = within(searchDialog)
  const search = found.getByRole('searchbox')
  expect(document.activeElement).toBe(search)
  fireEvent.input(search, { target: { value: '104.16.0.1' } })
  expect(found.getByRole('switch', { name: 'Cloudflare' })).toBeTruthy()
  fireEvent.input(search, { target: { value: 'example.invalid' } })
  expect(found.getByText(/В локальном индексе совпадений нет/)).toBeTruthy()
  fireEvent.input(search, { target: { value: 'youtube.com' } })
  const tile = found.getByRole('switch', { name: 'YouTube' })
  fireEvent.click(found.getByRole('button', { name: 'Состав: YouTube' }))
  expect(found.getByText('youtube.com')).toBeTruthy()
  fireEvent.click(tile)
  expect(tile.getAttribute('aria-checked')).toBe('true')
  fireEvent(searchDialog, new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('dialog', { name: 'Найти сайт или IP' })).toBeNull()
  expect(picker.getByRole('switch', { name: 'YouTube' }).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(picker.getByText('Расширенное'))
  expect((picker.getByLabelText('Торренты (torrent)') as HTMLSelectElement).value).toBe('direct')
  expect(picker.getByLabelText('URL (часть адреса скрыта)')).toBeTruthy()
  expect(picker.getByText('Политики торрент-трафика не поддерживаются со списками SRS.')).toBeTruthy()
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
  expect(screen.queryByRole('button', { name: 'Ниже: Тестовое правило' })).toBeNull()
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


it('reorders the whole list with both arrows and drag without changing stable source IDs', async () => {
  const rpc = mock()
  render(<App rpc={rpc} />)
  const lower = await screen.findByRole('button', { name: 'Ниже: Тестовое правило' })
  const rows = () => within(screen.getByRole('list')).getAllByRole('listitem')
  expect((screen.getByRole('button', { name: 'Выше: Тестовое правило' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(lower)
  expect(within(rows()[0]).getByText('Второе правило')).toBeTruthy()
  expect(within(rows()[1]).getByText('2', { exact: true })).toBeTruthy()
  expect(screen.getByText(/Порядок изменён/)).toBeTruthy()
  const transfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' }
  fireEvent.dragStart(rows()[1].querySelector('.su-handle')!, { dataTransfer: transfer })
  fireEvent.dragOver(rows()[0], { dataTransfer: transfer })
  fireEvent.drop(rows()[0], { dataTransfer: transfer })
  expect(within(rows()[0]).getByText('Тестовое правило')).toBeTruthy()
  expect(screen.queryByText(/Порядок изменён/)).toBeNull()
  expect(moveRule([1, 2, 3], 1, 2)).toEqual([2, 3, 1])
  expect(snapshot.rules.map(r => r.index)).toEqual([0, 1])
})

it('keeps manual entries, multiple URLs, and DNS group values in the tab draft', async () => {
  const rpc = mock()
  render(<App rpc={rpc} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Открыть редактор: Тестовое правило' }))
  const editor = within(screen.getByRole('dialog'))
  expect(editor.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['1. Что', '2. Куда', '3. Для кого'])
  const manual = editor.getByLabelText('Домены или сети, по записи на строку') as HTMLTextAreaElement
  fireEvent.input(manual, { target: { value: 'example.net\n2001:db8::/32' } })
  fireEvent.click(editor.getByRole('button', { name: 'Добавить URL' }))
  fireEvent.click(editor.getByRole('button', { name: 'Добавить URL' }))
  fireEvent.input(editor.getByLabelText('HTTPS-адрес списка 2'), { target: { value: 'https://example.net/set.srs' } })
  fireEvent.click(editor.getByRole('button', { name: 'Удалить URL 1' }))
  fireEvent.click(editor.getByRole('button', { name: 'Своя группа' }))
  fireEvent.input(editor.getByLabelText('Серверы (в порядке выбора)'), { target: { value: 'safe, another' } })
  fireEvent.change(editor.getByLabelText('Режим группы DNS'), { target: { value: 'race' } })
  fireEvent.click(editor.getByText('Готово · в черновик'))
  expect(screen.getByText(/Свой список, Список по URL/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Открыть редактор: Тестовое правило' }))
  const reopened = within(screen.getByRole('dialog'))
  expect((reopened.getByLabelText('Домены или сети, по записи на строку') as HTMLTextAreaElement).value).toBe('example.net\n2001:db8::/32')
  expect((reopened.getByLabelText('HTTPS-адрес списка 1') as HTMLInputElement).value).toBe('https://example.net/set.srs')
  expect((reopened.getByLabelText('Режим группы DNS') as HTMLSelectElement).value).toBe('race')
  expect(rpc.snapshot).toHaveBeenCalledTimes(1)
})
