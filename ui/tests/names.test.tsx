import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, expect, test, vi } from 'vitest'
import { bridge } from '../src/dev/mock'
import { setBridge } from '../src/rpc'
import { discard, getStore, load } from '../src/store'
import { outTitle, setUiNames } from '../src/model'
import ConnEditor from '../src/sections/ConnEditor'
import Devices from '../src/sections/Devices'

afterEach(() => { cleanup(); discard(); sessionStorage.clear(); setUiNames() })

test('Русское название подключения показывается вместо имени из спеки и меняется потом', async () => {
  const set = vi.fn(bridge.names_set); setBridge({ ...bridge, names_set: set }); await load()
  render(<ConnEditor name={null} onBack={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: /Группа/ }))
  fireEvent.input(screen.getByLabelText(/^Название/), { target: { value: 'Финка ВПС' } })
  fireEvent.click(screen.getByRole('button', { name: 'Добавить подключение' }))
  await screen.findByRole('heading', { name: 'Финка ВПС' }, { timeout: 4000 })
  expect(set.mock.calls[0][0]).toMatchObject({ kind: 'outputs', id: 'finka_vps', title: 'Финка ВПС' })
  expect(getStore().draft?.outputs?.finka_vps).toMatchObject({ kind: 'group' })
  const f = screen.getByLabelText(/^Название/) as HTMLInputElement; expect(f.value).toBe('Финка ВПС')
  fireEvent.input(f, { target: { value: 'Хельсинки' } }); fireEvent.focusOut(f)
  await screen.findByRole('heading', { name: 'Хельсинки' }); expect(outTitle('finka_vps', { kind: 'interface', device: 'wg0' })).toBe('Хельсинки')
})

test('Группа устройств сохраняет название, имя в правилах не меняется', async () => {
  const set = vi.fn(bridge.names_set); setBridge({ ...bridge, names_set: set }); await load()
  render(<Devices />); fireEvent.click(screen.getByRole('button', { name: 'Добавить группу устройств' }))
  fireEvent.input(screen.getByLabelText(/^Название/), { target: { value: 'Детские' } })
  fireEvent.input(screen.getByLabelText(/MAC-адреса/), { target: { value: 'aa:bb:cc:dd:ee:01' } })
  fireEvent.click(screen.getByRole('button', { name: 'Готово' }))
  await waitFor(() => expect(screen.getByText('Детские')).toBeTruthy())
  const id = String(set.mock.calls[0][0]!.id); expect(getStore().draft?.clients?.[id]).toEqual({ mac: ['aa:bb:cc:dd:ee:01'] }); expect(id).toMatch(/^[a-z_]+$/)
})
