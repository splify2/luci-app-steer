import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, expect, test } from 'vitest'
import { bridge } from '../src/dev/mock'
import { setBridge, type State } from '../src/rpc'
import { discard, getStore, load } from '../src/store'
import { CoreExtras } from '../src/sections/DnsGuard'

afterEach(() => { cleanup(); discard(); sessionStorage.clear() })
async function open(version: string) {
  const state = await bridge.state() as State
  setBridge({ ...bridge, state: async () => ({ ...state, core: { ...state.core, version } }) })
  await load(); render(<CoreExtras />)
}
const guard = () => (getStore().draft?.dns as Record<string, unknown> | undefined)?.guard

test('Ядро до 2.8.5 этих настроек не знает — их и не видно', async () => {
  await open('2.8.4'); expect(screen.queryByText('DNS Guard')).toBeNull(); expect(screen.queryByText('Ускорение туннелей')).toBeNull()
})

test('DNS Guard пишет в спеку только отличия от умолчаний и убирает за собой', async () => {
  await open('2.8.5'); const before = JSON.stringify(getStore().draft?.dns)
  const sw = screen.getByRole('switch', { name: 'DNS Guard' })
  fireEvent.click(sw); expect(guard()).toEqual({ enabled: true })
  fireEvent.click(screen.getByRole('button', { name: 'Завернуть' }))
  fireEvent.input(screen.getByLabelText(/Свой DNS в сети/), { target: { value: '192.168.1.2' } })
  fireEvent.click(screen.getByRole('switch', { name: 'Закрыть порт 853' }))
  expect(guard()).toEqual({ enabled: true, other: 'redirect', main: '192.168.1.2', block_dot: true }); screen.getByText(/получает 192\.168\.1\.2/)
  fireEvent.click(screen.getByRole('button', { name: 'Отвергнуть' })); fireEvent.click(screen.getByRole('switch', { name: 'Закрыть порт 853' }))
  fireEvent.input(screen.getByLabelText(/Свой DNS в сети/), { target: { value: '' } }); fireEvent.click(sw)
  expect(JSON.stringify(getStore().draft?.dns)).toBe(before)
})

test('Короткий путь включается и выключается без следа', async () => {
  await open('2.8.5'); const before = JSON.stringify(getStore().draft?.lan), sw = screen.getByRole('switch', { name: 'Короткий путь в ядре' })
  fireEvent.click(sw); expect(getStore().draft?.lan).toMatchObject({ offload: true })
  fireEvent.click(sw); expect(JSON.stringify(getStore().draft?.lan)).toBe(before)
})
