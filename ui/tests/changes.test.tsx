import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, expect, test } from 'vitest'
import App from '../src/App'
import { countChanges } from '../src/changes'
import { bridge } from '../src/dev/mock'
import { setBridge, type FileOp, type Spec } from '../src/rpc'
import { discard, getStore } from '../src/store'

afterEach(() => { cleanup(); discard(); sessionStorage.clear() })
const spec = (o: object) => ({ version: 2, outputs: { nl: { kind: 'interface', device: 'wg0' } }, lists: { old: { domains: ['a.ru'] } }, rules: [{ name: 'A', to: ['old'], out: 'nl' }, { name: 'B', to: ['all'], out: 'direct' }], ...o }) as unknown as Spec
const base = spec({}), A = base.rules![0], B = base.rules![1]
const n = (o: object, files: Record<string, FileOp> = {}) => countChanges(base, spec(o), files)

test('Новое правило с полусотней сервисов, группой и устройством — одно изменение', () => {
  const svc = Array.from({ length: 50 }, (_, i) => `cat_${i}`)
  const lists = { ...base.lists, ...Object.fromEntries(svc.map((s) => [s, { srs: [`lists/${s}.srs`] }])) }
  const outputs = { ...base.outputs, fast_abc123: { kind: 'group', members: ['nl', 'loc_abc123'] }, loc_abc123: { kind: 'tunnel' } }
  const rule = { name: 'Новое', to: svc, out: 'fast_abc123', for: ['tv'] }
  expect(n({ lists, outputs, clients: { tv: { mac: ['aa:bb:cc:dd:ee:01'] } }, rules: [A, B, rule] })).toBe(1)
  expect(n({ lists, outputs, clients: { tv: { mac: ['aa:bb:cc:dd:ee:01'] } }, rules: [rule, A, B] })).toBe(1)
})
test('Счёт по готовым вещам: правила, порядок, подключения, разделы', () => {
  expect(n({})).toBe(0)
  expect(n({ rules: [B] })).toBe(1)
  expect(n({ rules: [B, A] })).toBe(1)
  expect(n({ rules: [{ ...A, enabled: false }, { ...B, out: 'nl' }] })).toBe(2)
  expect(n({ lists: { old: { domains: ['b.ru'] } } })).toBe(1)
  expect(n({ lists: { ...base.lists, spare: { domains: ['c.ru'] } } })).toBe(1)
  expect(n({ dns: { cache: 1 }, outputs: { ...base.outputs, home: { kind: 'awg', conf: 'awg/home.conf' } } }, { 'awg/home.conf': { path: 'awg/home.conf', text: '' } })).toBe(2)
  // Список уже был в настройках, но файла на роутере нет: докачка — часть правила.
  expect(countChanges(spec({ lists: { old: { srs: ['lists/a.srs'] } } }), spec({ lists: { old: { srs: ['lists/a.srs'] } }, rules: [A, B, { ...A, name: 'C' }] }), { 'lists/a.srs': { path: 'lists/a.srs', url: 'https://x/a.srs' } })).toBe(1)
  // Правка есть всегда, когда черновик отличается: по этому числу панель решает, предупреждать ли об уходе.
  expect(n({ outputs: { ...base.outputs, auto_abc123: { kind: 'group', members: [] } } })).toBe(1)
})
test('Пока правило открыто, ничего не применяется; «Готово» применяет всё разом', async () => {
  setBridge(bridge); render(<App />)
  fireEvent.click((await screen.findAllByRole('button', { name: /^Добавить/ }))[1])
  const what = await screen.findByLabelText('Название правила')
  fireEvent.input(what, { target: { value: 'Проверка' } })
  const off = () => screen.getAllByRole('checkbox').filter((b) => b.classList.contains('sr-svc') && b.getAttribute('aria-checked') === 'false')
  await waitFor(() => expect(off().length).toBeGreaterThan(5))
  for (let i = 0; i < 5; i++) fireEvent.click(off()[0])
  fireEvent.click(screen.getByRole('button', { name: 'Готово' }))
  await screen.findByText('Применено', {}, { timeout: 4000 })
  expect(getStore().base!.rules!.at(-1)).toMatchObject({ name: 'Проверка', to: { length: 5 } })
})
