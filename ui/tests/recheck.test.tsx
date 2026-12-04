import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, expect, test, vi } from 'vitest'
import { bridge } from '../src/dev/mock'
import { setBridge } from '../src/rpc'
import App from '../src/App'

afterEach(() => { cleanup(); sessionStorage.clear() })
function open(overrides: typeof bridge = {}) {
  setBridge({ ...bridge, ...overrides }); sessionStorage.setItem('steer-ui:section','recheck'); render(<App />)
}
test('Раздел под DNS доступен и без пакета, без кнопки установки', async () => {
  open({ recheck_status: async () => ({ ok:false,code:'not_installed' }) })
  await screen.findByText('ReCheck не установлен на роутере')
  const rail = screen.getAllByRole('navigation')[0]; const buttons = within(rail).getAllByRole('button')
  expect(buttons.map(b => b.textContent).slice(1,3)).toEqual(['DNS','ReCheck'])
  expect(within(screen.getByRole('main')).queryByRole('button')).toBeNull()
})
test('Частичное сохранение не стирает адреса; очищение памяти требует подтверждения', async () => {
  const save = vi.fn(async () => ({ok:true})), forget = vi.fn(async () => ({ok:true}))
  open({ recheck_set: save, recheck_forget: forget })
  const strict = await screen.findByRole('switch', {name:'Строгий режим'}); await waitFor(() => expect(strict.hasAttribute('disabled')).toBe(false))
  fireEvent.click(strict); fireEvent.click(screen.getByText('Сохранить настройки'))
  await waitFor(() => expect(save).toHaveBeenCalledWith({strict:true})); await screen.findByText('Настройки ReCheck сохранены')
  const clear=screen.getByRole('button',{name:'Забыть изученное'}); await waitFor(() => expect(clear.hasAttribute('disabled')).toBe(false))
  fireEvent.click(clear); fireEvent.click(screen.getByText('Отмена')); expect(forget).not.toHaveBeenCalled()
  fireEvent.click(clear); fireEvent.click(within(screen.getByRole('dialog')).getByText('Забыть изученное')); await waitFor(() => expect(forget).toHaveBeenCalledTimes(1))
})
test('При праве только на чтение доступны события и каталог, но не запись', async () => {
  const get = vi.fn(bridge.recheck_catalog); open({ write_access: async () => ({access:false}), recheck_catalog: get })
  await screen.findByText('Обход подтверждён'); expect(screen.getByRole('switch',{name:'Включить ReCheck'}).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByText('Посмотреть')); await screen.findByText('Рекомендации · TCP'); expect(get).toHaveBeenCalledWith({scope:'TCP',label:''})
})
