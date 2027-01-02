import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, expect, test } from 'vitest'
import App from '../src/App'
import { bridge } from '../src/dev/mock'
import { setBridge, type Live, type State } from '../src/rpc'
import { AUTO_MS, discard } from '../src/store'
import { router } from './router'

async function open(mode: string | undefined, knows: boolean) {
  const state = structuredClone(await bridge.state()) as State
  state.spec = { ...state.spec, dns: mode ? { mode } : {} }
  const r = router(state)
  const live = async () => {
    const l = structuredClone(await bridge.live()) as Live
    if (!knows) l.status!.features = l.status!.features!.filter((x) => x !== 'fakebgp')
    return l
  }
  setBridge({ ...bridge, ...r.bridge, live })
  sessionStorage.setItem('steer-ui:section', 'dns')
  render(<App />)
  await screen.findByText('Как отвечать устройствам')
  return r
}
afterEach(() => { cleanup(); discard(); sessionStorage.clear() })

test('Fake-BGP включается, узел в трассировке убирается и возвращается', async () => {
  const r = await open(undefined, true)
  fireEvent.click(await screen.findByText('Fake-BGP'))
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Сменить' }))
  await waitFor(() => expect(r.now.spec!.dns!.mode).toBe('fakebgp'), { timeout: AUTO_MS * 3 })
  const hop = () => screen.getByRole('switch', { name: 'Steer в трассировке' })
  fireEvent.click(hop())
  await waitFor(() => expect(r.now.spec!.dns!.fakebgp).toEqual({ hop: false }), { timeout: AUTO_MS * 3 })
  fireEvent.click(hop())
  await waitFor(() => expect(r.now.spec!.dns).toEqual({ mode: 'fakebgp' }), { timeout: AUTO_MS * 3 })
  fireEvent.click(screen.getByRole('switch', { name: 'Не менять выход начатых соединений' }))
  fireEvent.input(screen.getByLabelText(/Устройство помнит адрес/), { target: { value: '30' } })
  fireEvent.change(screen.getByLabelText(/Устройство помнит адрес/), { target: { value: '30' } })
  fireEvent.blur(screen.getByLabelText(/Устройство помнит адрес/))
  await waitFor(() => expect(r.now.spec!.dns!.fakebgp).toEqual({ pin: false, ttl: 30 }), { timeout: AUTO_MS * 4 })
})
test('Ядро без fakebgp: режим не предлагается', async () => {
  await open('realip', false)
  await screen.findByText('Настоящие адреса')
  expect(screen.queryByText('Fake-BGP')).toBeNull()
})
