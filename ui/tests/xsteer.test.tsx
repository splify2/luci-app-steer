import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, expect, test, vi } from 'vitest'
import { bridge } from '../src/dev/mock'
import { router } from './router'
import { rpc, setBridge, type Bridge, type Spec, type State } from '../src/rpc'
import { discard, edit, getStore, load, openPanel } from '../src/store'
import { connections, routeOf, rulesUsing, setRoute } from '../src/route'
import { xsError, xsMasked, xsRestore } from '../src/xsteer'
import ConnEditor from '../src/sections/ConnEditor'
import RuleEditor from '../src/sections/RuleEditor'

afterEach(() => { cleanup(); discard(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const draftId = expect.stringMatching(/^[0-9a-f]{32}$/)
const draft = () => getStore().draft!.outputs!.xs
async function open(create: boolean, extra: Bridge = {}, version = '2.6.0') {
  const state = await bridge.state() as State
  const spec = structuredClone(state.spec!)
  if (!create) spec.outputs!.xs = { kind: 'xsteer', conf: 'xsteer/xs.conf', transport: 'auto', future: true }
  state.plugins.xsteer = '2.6.0'
  setBridge({ ...bridge, ...router({ ...state, spec, core: { ...state.core, version } }).bridge, ...extra })
  await load()
  render(<ConnEditor name={create ? null : 'xs'} onBack={() => {}} />)
  if (create) fireEvent.click(screen.getByRole('button', { name: /xsteer/ }))
  return state
}
const input = (label: RegExp, value: string) => fireEvent.input(screen.getByLabelText(label), { target: { value } })
const button = (label: string) => screen.getByRole('button', { name: label }) as HTMLButtonElement

test('Приглашение и PIN не попадают в черновик, проверка продолжает прежнюю заявку', async () => {
  const start = vi.fn(async () => ({ pending: true }))
  const enroll = vi.fn().mockResolvedValueOnce({ pending: true }).mockResolvedValueOnce({ pending: false, protocol: 2, conf: 'xsteer/new.conf' })
  await open(true, { xsteer_import: start, xsteer_enroll: enroll })
  input(/приглашение или профиль/, 'xs2://2/NEVER')
  input(/^PIN/, '1234')
  expect(screen.getByLabelText(/^PIN/).getAttribute('type')).toBe('password')
  await waitFor(() => expect(button('Импортировать').disabled).toBe(false))
  fireEvent.click(button('Импортировать'))
  await screen.findByText(/Ждём одобрения/)
  expect(start).toHaveBeenCalledWith({ out: 'xs', data: 'xs2://2/NEVER', pin: '1234', draft: draftId })
  expect(draft()).toBeUndefined()
  fireEvent.click(button('Проверить одобрение'))
  await screen.findByText(/ещё не одобрена/)
  fireEvent.click(button('Проверить одобрение'))
  await waitFor(() => expect(draft()).toEqual({ kind: 'xsteer', conf: 'xsteer/new.conf', transport: 'auto' }))
  expect(enroll).toHaveBeenCalledWith({ out: 'xs', draft: draftId })
  expect(start).toHaveBeenCalledTimes(1)
  expect(getStore().files).toEqual({})
  expect(document.body.textContent).not.toContain('NEVER')
})

test('Продолжение после перезагрузки доступно без исходного приглашения', async () => {
  const enroll = vi.fn(async () => ({ pending: false, protocol: 2, conf: 'xsteer/saved.conf' }))
  await open(true, { xsteer_pending: async () => ({ outputs: ['saved'] }), xsteer_enroll: enroll })
  fireEvent.click(await screen.findByText(/Продолжить заявку/))
  fireEvent.click(button('Проверить одобрение'))
  await waitFor(() => expect(getStore().draft?.outputs?.saved?.conf).toBe('xsteer/saved.conf'))
  expect(enroll).toHaveBeenCalledWith({ out: 'saved', draft: draftId })
})

test('Steer 2.5 принимает xs://, но не xs2 и не параметры новой версии', async () => {
  const start = vi.fn(async () => ({ pending: false, protocol: 1, conf: 'xsteer/xs.conf' }))
  await open(true, { xsteer_import: start }, '2.5.1')
  expect(screen.getByText(/обновите Steer/)).toBeTruthy()
  input(/Ссылка или профиль/, 'xs2://2/NEVER')
  expect(button('Импортировать').disabled).toBe(true)
  expect(screen.queryByLabelText(/^PIN/)).toBeNull()
  input(/Ссылка или профиль/, 'xs://NEVER')
  await waitFor(() => expect(button('Импортировать').disabled).toBe(false))
  fireEvent.click(button('Импортировать'))
  await waitFor(() => expect(draft()).toEqual({ kind: 'xsteer', conf: 'xsteer/xs.conf' }))
  expect(await screen.findByRole('switch', { name: 'Поток поверх TCP' })).toBeTruthy()
  expect(screen.queryByText('QUIC')).toBeNull()
})

test('Файл с приглашением, импорт без PIN и непрозрачная ошибка транспорта', async () => {
  const start = vi.fn().mockRejectedValue(Error('xs2://2/NEVER'))
  const remove = vi.fn(async () => ({}))
  await open(true, { xsteer_import: start, xsteer_cleanup: remove })
  const upload = document.querySelector('input[type=file]')!
  Object.defineProperty(upload, 'files', { value: [new File(['xs2://2/NEVER\n'], 'invite.txt')] })
  fireEvent.input(upload)
  await screen.findByLabelText(/^PIN/)
  await waitFor(() => expect(button('Импортировать').disabled).toBe(false))
  fireEvent.click(button('Импортировать'))
  expect((await screen.findByRole('alert')).textContent).not.toContain('NEVER')
  expect(start).toHaveBeenCalledWith({ out: 'xs', data: 'xs2://2/NEVER', pin: '', draft: draftId })
  expect(remove).toHaveBeenCalledWith({ drafts: [start.mock.calls[0][0].draft] })
  await expect(rpc.xsImport('xs', 'xs2://2/NEVER', '', '0'.repeat(32))).rejects.toMatchObject({ code: 'transport', detail: undefined })
})

test('Для клиента xsteer 1 видны хаб и режим, каталог не запрашивается', async () => {
  const nodes = vi.fn()
  await open(false, {
    xsteer_status: async () => ({ protocol: 1, up: true, hub: 'vpn.example:9443', stream: true }),
    xsteer_nodes: nodes,
  }, '2.5.0')
  expect(await screen.findByText('vpn.example:9443')).toBeTruthy()
  expect(screen.getByText('Поток TCP')).toBeTruthy()
  expect(nodes).not.toHaveBeenCalled()
})

async function importLink(conf: string) {
  input(/приглашение или профиль/, 'xs://NEVER')
  await waitFor(() => expect(button('Импортировать').disabled).toBe(false))
  fireEvent.click(button('Импортировать'))
  await waitFor(() => expect(draft()?.conf).toBe(conf))
}

test('Повторный импорт и отмена удаляют только черновики по их номерам', async () => {
  const start = vi.fn().mockResolvedValueOnce({ pending: false, protocol: 1, conf: 'xsteer/one.conf' })
    .mockResolvedValueOnce({ pending: false, protocol: 1, conf: 'xsteer/two.conf' })
  const remove = vi.fn(async () => ({}))
  await open(false, { xsteer_import: start, xsteer_cleanup: remove })
  await importLink('xsteer/one.conf')
  expect(remove).not.toHaveBeenCalled()
  await importLink('xsteer/two.conf')
  const [first, second] = start.mock.calls.map(([a]) => a.draft)
  expect(first).not.toBe(second)
  expect(remove).toHaveBeenNthCalledWith(1, { drafts: [first] })
  discard()
  expect(remove).toHaveBeenNthCalledWith(2, { drafts: [second] })
  expect(draft().conf).toBe('xsteer/xs.conf')
})

const deny = { apply: async () => ({ ok: false, code: 'check' }) }
test('Удаление непринятого выхода чистит профиль, успешное применение сохраняет его', async () => {
  const start = vi.fn().mockResolvedValue({ pending: false, protocol: 1, conf: 'xsteer/new.conf' })
  const remove = vi.fn(async () => ({}))
  await open(true, { xsteer_import: start, xsteer_cleanup: remove, ...deny })
  await importLink('xsteer/new.conf')
  await waitFor(() => expect(getStore().applyError).toBeTruthy())
  await screen.findByRole('button', { name: 'Готово' })
  edit(s => { delete s.outputs!.xs })
  expect(remove).toHaveBeenCalledWith({ drafts: [start.mock.calls[0][0].draft] })
  cleanup()
  await open(true, { xsteer_import: start, xsteer_cleanup: remove })
  await importLink('xsteer/new.conf')
  await waitFor(() => expect([getStore().applyError, getStore().applying, getStore().base?.outputs?.xs]).toEqual([null, false, expect.anything()]))
  discard()
  expect(remove).toHaveBeenCalledTimes(1)
})

test('Отказ ядра оставляет профиль для исправления до явной отмены', async () => {
  const start = vi.fn().mockResolvedValue({ pending: false, protocol: 1, conf: 'xsteer/new.conf' })
  const remove = vi.fn(async () => ({}))
  await open(true, { xsteer_import: start, xsteer_cleanup: remove, apply: async () => ({ ok: false, code: 'check' }) })
  await importLink('xsteer/new.conf')
  await waitFor(() => expect(getStore().applyError).toBeTruthy())
  expect(draft().conf).toBe('xsteer/new.conf')
  expect(remove).not.toHaveBeenCalled()
  discard()
  expect(remove).toHaveBeenCalledWith({ drafts: [start.mock.calls[0][0].draft] })
})

test('Уход из формы во время импорта не оставляет файл и не создаёт выход', async () => {
  let finish!: (value: unknown) => void
  const start = vi.fn().mockReturnValue(new Promise(resolve => { finish = resolve }))
  const remove = vi.fn(async () => ({}))
  await open(true, { xsteer_import: start, xsteer_cleanup: remove })
  input(/приглашение или профиль/, 'xs://NEVER')
  await waitFor(() => expect(button('Импортировать').disabled).toBe(false))
  fireEvent.click(button('Импортировать'))
  cleanup()
  finish({ pending: false, protocol: 1, conf: 'xsteer/new.conf' })
  await waitFor(() => expect(remove).toHaveBeenCalledWith({ drafts: [start.mock.calls[0][0].draft] }))
  expect(draft()).toBeUndefined()
})

test('Открытие панели повторяет неудачную отмену и запускает сбор сирот только с правом записи', async () => {
  const start = vi.fn().mockResolvedValue({ pending: false, protocol: 1, conf: 'xsteer/new.conf' })
  const remove = vi.fn().mockRejectedValueOnce(Error('lost')).mockResolvedValue({})
  await open(true, { xsteer_import: start, xsteer_cleanup: remove, ...deny })
  await importLink('xsteer/new.conf')
  expect(JSON.stringify(sessionStorage)).not.toContain('NEVER')
  discard()
  await waitFor(() => expect(getStore().applyError?.message).toContain('удалить черновик'))
  await openPanel()
  expect(remove).toHaveBeenNthCalledWith(2, { drafts: [start.mock.calls[0][0].draft] })
  expect(remove).toHaveBeenNthCalledWith(3, { drafts: [] })
  setBridge({ ...bridge, write_access: async () => ({ access: false }), xsteer_cleanup: remove })
  await openPanel()
  expect(remove).toHaveBeenCalledTimes(3)
})

test('Ошибка перестроения не приводит к перезапуску Steer', async () => {
  const engine = vi.fn()
  await open(false, { engine, xsteer_status: async () => ({ protocol: 2, up: true }),
    xsteer_rebuild: async () => ({ ok: false, code: 'helper', message: 'Выход недоступен' }) })
  vi.stubGlobal('confirm', vi.fn(() => true))
  fireEvent.click(await screen.findByText('Перестроить путь'))
  expect(await screen.findByText('Выход недоступен')).toBeTruthy()
  expect(engine).not.toHaveBeenCalled()
})

test('Параметры, общие ключи выхода и правила со списками сохраняются вместе', async () => {
  await open(false)
  fireEvent.click(button('QUIC'))
  input(/^Локация/, 'DE')
  fireEvent.click(screen.getByRole('switch', { name: 'Закрепить ноду' }))
  input(/Приём, кбит/, '0')
  input(/Файл приглашения на роутере/, 'xsteer/xs.invite')
  input(/Файл профиля/, 'xsteer/home.conf')
  fireEvent.click(button('Напрямую'))
  expect(draft()).toMatchObject({ transport: 'quic', node: 'DE', fixed_endpoint: true, receive_kbps: 0,
    on_fail: 'direct', conf: 'xsteer/home.conf', bootstrap_file: 'xsteer/xs.invite', future: true })
  const s = structuredClone(getStore().draft!)
  expect(connections(s).some(([n]) => n === 'xs')).toBe(true)
  const lists = s.rules![1].to
  setRoute(s, 1, { ...routeOf(s, 'xs'), members: ['xs'] }, false)
  expect(s.rules![1]).toMatchObject({ to: lists, out: 'xs' })
  expect(rulesUsing(s, 'xs')).toHaveLength(1)
})

test('Ручное доверие проверяется и скрыто в полном редакторе', async () => {
  await open(false)
  const root = 'A'.repeat(43) + '=', cert = 'ab'.repeat(128)
  input(/Корневой ключ/, root)
  expect(xsError(draft())).toMatch(/сертификат/)
  input(/Сертификат устройства/, cert)
  expect(xsError(draft())).toMatch(/TLS/)
  input(/Имя TLS/, 'test.example')
  input(/Файл CA/, 'xsteer/ca.pem')
  expect(xsError(draft())).toBe('')
  const d = getStore().draft!, masked = xsMasked(d) as Spec
  expect(JSON.stringify(masked)).not.toContain(root)
  expect(JSON.stringify(masked)).not.toContain(cert)
  xsRestore(masked, d)
  expect(masked).toEqual(d)
  fireEvent.click(button('Режим TLS По умолчанию'))
  fireEvent.click(screen.getByRole('option', { name: 'Legacy' }))
  expect(draft().tls_name).toBeUndefined()
  expect(draft().tls_ca_file).toBeUndefined()
  expect(draft().tls_mode).toBe('legacy')
})

test('Состояние, замер, выбор страны с ревизией и подтверждение перестроения', async () => {
  const select = vi.fn(async () => ({ ok: true })), engine = vi.fn(async () => ({ running: true }))
  const rebuild = vi.fn(async () => ({ ok: true }))
  const state = await open(false, { xsteer_status: async () => ({ protocol: 2, up: true, node: 'berlin.example.xst', token_label: 'Дом' }), xsteer_select: select, xsteer_rebuild: rebuild, engine })
  await screen.findByText(/Берлин · berlin.example.xst · DE/)
  fireEvent.click(button('Измерить путь'))
  await screen.findByText('Замер по файлу профиля')
  vi.stubGlobal('confirm', vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true))
  fireEvent.click(button('Перестроить путь'))
  expect(rebuild).not.toHaveBeenCalled()
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('выход «xs»'))
  fireEvent.click(button('Перестроить путь'))
  await waitFor(() => expect(rebuild).toHaveBeenCalledWith({ out: 'xs', rev: state.rev }))
  expect(engine).not.toHaveBeenCalled()
  await screen.findByText(/Берлин · berlin.example.xst · DE/)
  fireEvent.click((await screen.findByRole('group', { name: 'Каталог нод' })).querySelector('button')!)
  fireEvent.click(screen.getByRole('option', { name: 'Страна · FR' }))
  fireEvent.click(button('Закрепить и применить'))
  expect(select).toHaveBeenCalledWith({ out: 'xs', choice: 'FR', rev: state.rev })
})

test('Сеанс LuCI без записи видит каталог без команд управления', async () => {
  await open(false, {
    write_access: async () => ({ access: false }),
    xsteer_status: async () => ({ protocol: 2, up: true, node: 'berlin.example.xst' }),
  })
  await screen.findByText(/Берлин · berlin.example.xst · DE/)
  expect(screen.queryByText('Измерить путь')).toBeNull()
  expect(screen.queryByText('Перестроить путь')).toBeNull()
  expect(button('Импортировать').disabled).toBe(true)
  fireEvent.click(screen.getByRole('group', { name: 'Каталог нод' }).querySelector('button')!)
  expect(await screen.findByRole('option', { name: /Париж/ })).toBeTruthy()
})

test('Steer 2.7 меняет путь в памяти, показывает подтверждённую ноду и не перезапускает выход', async () => {
  const result = { ok: true, out: 'xs', accepted: true, country: 'FR', node: 'paris.example.xst', transport: 'tcp', rtt_us: 28400 }
  const select = vi.fn(async () => result), rebuild = vi.fn(async () => ({ ...result, country: '', node: 'new.test.xst' }))
  const engine = vi.fn(), save = vi.fn()
  vi.stubGlobal('confirm', vi.fn())
  const state = await open(false, { engine, apply: save,
    xsteer_status: async () => ({ protocol: 2, up: true, node: 'berlin.example.xst' }), xsteer_select: select, xsteer_rebuild: rebuild }, '2.7.0-r1')
  const before = structuredClone(draft())
  await screen.findByText(/Берлин · berlin.example.xst · DE/)
  fireEvent.click(screen.getByRole('group', { name: 'Каталог нод' }).querySelector('button')!)
  fireEvent.click(screen.getByRole('option', { name: 'Страна · FR' }))
  fireEvent.click(button('Выбрать ноду'))
  expect(select).toHaveBeenCalledWith({ out: 'xs', choice: 'FR', rev: state.rev })
  await screen.findByText(/Париж · paris.example.xst · FR/)
  expect(screen.getByText('28,4 мс')).toBeTruthy()
  fireEvent.click(button('Перестроить путь'))
  await screen.findByText('new.test.xst')
  expect(rebuild).toHaveBeenCalledWith({ out: 'xs', rev: state.rev })
  expect(confirm).not.toHaveBeenCalled()
  expect(engine).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  expect(draft()).toEqual(before)
})

test('Ссылка подписки импортируется без PIN и не попадает в черновик или текст страницы', async () => {
  const url = 'https://panel.test:8443/sub/3b58fb4aa28b/NEVERNEVERNEVERNEVERNEVERNEVERNEVERNEVWXYZ'
  const sub = vi.fn(async () => ({ pending: false, protocol: 2, conf: 'xsteer/xs.conf', title: 'Стенд', tail: 'WXYZ' }))
  const start = vi.fn()
  await open(true, { xsteer_import: start, xsteer_sub_import: sub, xsteer_cleanup: async () => ({}) })
  input(/приглашение или профиль/, url)
  expect(screen.queryByLabelText(/^PIN/)).toBeNull()
  expect(screen.getByText(/Подписка Steer · …WXYZ/)).toBeTruthy()
  await waitFor(() => expect(button('Импортировать').disabled).toBe(false))
  fireEvent.click(button('Импортировать'))
  await waitFor(() => expect(draft()).toEqual({ kind: 'xsteer', conf: 'xsteer/xs.conf', transport: 'auto' }))
  expect(sub).toHaveBeenCalledWith({ out: 'xs', url, draft: draftId })
  expect(start).not.toHaveBeenCalled()
  expect(JSON.stringify(getStore().draft)).not.toContain('NEVER')
  expect(document.body.textContent).not.toContain('NEVER')
})

test('Карточка подписки: статус, трафик, устройства, повторная регистрация через применение', async () => {
  const status = vi.fn(async () => ({ tail: 'WXYZ', checked: 1, profile: true, title: 'Стенд', status: 'throttled', reason: 'лимит',
    expire: 0, traffic: { used: 51e9, limit: 50e9, reset: 'month', reset_at: 1767225600 }, speed: { down_mbps: 5, up_mbps: 5 },
    devices: { used: 1, limit: 3 }, nodes: [{ name: 'NL 1', country: 'NL', city: '', role: 'exit' }], support: 'https://t.me/ssplify' }))
  const reenroll = vi.fn(async () => ({ rev: 'sha256:2' }))
  await open(false, { xsteer_status: async () => ({ protocol: 2, up: true }), xsteer_sub_status: status, xsteer_sub_reenroll: reenroll,
    write_access: async () => ({ access: true }) })
  expect(await screen.findByText('Подписка · Стенд')).toBeTruthy()
  expect(screen.getByText(/скорость снижена · лимит/)).toBeTruthy()
  expect(screen.getByText('51 из 50 ГБ')).toBeTruthy()
  expect(screen.getByText('1 из 3')).toBeTruthy()
  expect(screen.getByText('бессрочно')).toBeTruthy()
  expect((screen.getByText('Поддержка') as HTMLAnchorElement).href).toBe('https://t.me/ssplify')
  fireEvent.click(screen.getAllByRole('button', { name: 'Обновить' })[0])
  await waitFor(() => expect(status).toHaveBeenLastCalledWith({ out: 'xs', refresh: true }))
  vi.stubGlobal('confirm', vi.fn(() => true))
  fireEvent.click(await screen.findByRole('button', { name: 'Зарегистрировать заново' }))
  await waitFor(() => expect(reenroll).toHaveBeenCalledWith({ out: 'xs', rev: expect.any(String) }))
})

const subBlock = () => screen.getByRole('heading', { name: 'Подписка · Стенд' }).closest('section') as HTMLElement
async function choose(scope: HTMLElement, current: string, option: string) {
  const btn = await waitFor(() => { const b = within(scope).getAllByRole('button').find((x) => x.getAttribute('aria-haspopup') === 'listbox' && x.textContent === current); expect(b).toBeTruthy(); return b! })
  await waitFor(() => expect(btn.hasAttribute('disabled')).toBe(false))
  fireEvent.click(btn)
  fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: option }))
}
const subWithServices = async () => ({ tail: 'WXYZ', checked: 1, profile: true, title: 'Стенд', status: 'active', expire: 0,
  nodes: [{ name: 'Амстердам', country: 'NL', city: '', role: 'exit' }],
  services: [{ id: 'discord', name: 'Discord', lists: ['svc_itdoginfo_discord', 'itdoginfo:discord'] }, { id: 'youtube', name: 'YouTube', lists: ['itdoginfo:youtube'] }] })
const catalogNodes = async () => ({ nodes: [
  { selected: true, name: 'aa.test.xst', country: 'NL', display: 'Амстердам', transports: ['quic'], load: 3, rtt_us: 0 },
  { selected: false, name: 'ad.test.xst', country: 'RU', display: 'Москва', transports: ['tcp', 'quic'], load: 0, rtt_us: 0 }] })

test('Подписка: сервисы, выход по названию ноды применяется сразу, правило для сервисов, без IP входа', async () => {
  const applied = vi.fn(async () => ({ rev: 'sha256:9' }))
  await open(false, { xsteer_status: async () => ({ protocol: 2, up: true, node: 'aa.test.xst', entry: '192.0.2.7:8443' }),
    xsteer_sub_status: subWithServices, xsteer_nodes: catalogNodes, apply: applied, write_access: async () => ({ access: true }) }, '2.7.4')
  expect(await screen.findByText('Discord, YouTube')).toBeTruthy()
  expect(document.body.textContent).not.toContain('192.0.2.7')
  await choose(subBlock(), 'Авто', 'Москва · RU')
  await waitFor(() => expect(applied).toHaveBeenCalled())
  const patch = JSON.stringify((applied.mock.calls[0] as unknown as [{ patch: unknown }])[0].patch)
  expect(patch).toContain('"node"')
  expect(patch).toContain('ad.test.xst')
  expect(patch).toContain('"fixed_endpoint"')
  await waitFor(() => expect(getStore().applying).toBe(false))
  await waitFor(() => expect(getStore().catalog).toBeTruthy())
  fireEvent.click(await screen.findByRole('button', { name: 'Правило для сервисов' }))
  const rule = getStore().draft!.rules!.at(-1)!
  expect(rule.out).toBe('xs')
  const lists = (rule.to as string[]).map((t) => JSON.stringify(getStore().draft!.lists![t]))
  expect(lists.some((l) => l.includes('discord.srs'))).toBe(true)
  expect(lists.some((l) => l.includes('youtube.srs'))).toBe(true)
  expect(lists.some((l) => l.includes('telegram'))).toBe(false)
})

test('Правило в подписку с сервисами: в каталоге только разрешённые, лишнее помечено', async () => {
  await open(false, { xsteer_sub_status: subWithServices })
  cleanup()
  await waitFor(() => expect(getStore().catalog).toBeTruthy())
  const tg = getStore().catalog!.entries.find((e) => e.id === 'svc_itdoginfo_telegram')!
  edit((d) => { d.lists ??= {}; d.lists.tg = { srs: ['lists/' + tg.file] }; d.rules ??= []; d.rules.push({ name: 'Сервисы', to: ['tg'], out: 'xs' }) })
  render(<RuleEditor index={getStore().draft!.rules!.length - 1} onBack={() => {}} onIndex={() => {}} />)
  expect(await screen.findByText(/выходит только к сервисам: Discord, YouTube/)).toBeTruthy()
  expect(screen.getByText(/нода не пропустит/)).toBeTruthy()
  const grid = document.querySelector('.sr-svc-grid') as HTMLElement
  expect(within(grid).queryByText('Telegram')).toBeNull()
  expect(within(grid).getAllByText(/Discord|YouTube/).length).toBeGreaterThan(0)
})

test('Чистая конфигурация: двухшаговое подтверждение, сброс и перечитывание состояния', async () => {
  const { ResetClean } = await import('../src/sections/Takeover')
  const reset = vi.fn(async () => ({ ok: true, mode: 'write', backup: '/etc/steer-ui/reset-1', log: ['Удаляю /etc/steer и создаю заново…'] }))
  await open(false, { takeover_reset: reset })
  cleanup()
  render(<ResetClean block />)
  fireEvent.click(screen.getByRole('button', { name: 'Начать с чистой конфигурации' }))
  expect(reset).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Да, удалить и начать заново' }))
  await waitFor(() => expect(reset).toHaveBeenCalledWith({ confirm: true }))
})

test('Метод, которого rpcd ещё не знает: понятная подсказка перезапустить rpcd', async () => {
  await open(false, { takeover_reset: async () => { throw new Error('RPCError: RPC call to steer-ui/takeover_reset failed with ubus code 3: Method not found') } })
  await expect(rpc.takeoverReset()).rejects.toThrow(/rpcd reload/)
})

test('Название подписки вместо имени выхода; локаций xsteer в правиле пока нет', async () => {
  const { outTitle } = await import('../src/model')
  const state = await bridge.state() as State
  const spec = structuredClone(state.spec!)
  spec.outputs!.xs = { kind: 'xsteer', conf: 'xsteer/xs.conf', transport: 'auto' }
  spec.rules = [...(spec.rules ?? []), { name: 'Видео', to: [], out: 'xs' }]
  setBridge({ ...bridge, state: async () => ({ ...state, spec, xs_titles: { xs: 'Стенд · Максим' } }), xsteer_sub_status: async () => ({ none: true }) })
  await load()
  expect(outTitle('xs', getStore().draft!.outputs!.xs)).toBe('Стенд · Максим')
  render(<RuleEditor index={getStore().draft!.rules!.length - 1} onBack={() => {}} onIndex={() => {}} />)
  await screen.findAllByText(/Стенд · Максим/)
  expect(screen.queryByRole('heading', { name: /Локации/ })).toBeNull()
})

test('Локация выхода выбирается из каталога нод и сохраняется в спеке', async () => {
  await open(false, { xsteer_nodes: async () => ({ ok: true, nodes: [
    { name: 'ab.xsteer.xst', country: 'NL', display: '', selected: true, transports: ['quic'], load: 3, rtt_us: 41000 },
    { name: 'ac.xsteer.xst', country: 'SE', display: '', selected: false, transports: ['quic', 'tcp'], load: 1, rtt_us: 52000 },
  ] }) })
  const loc = await screen.findByRole('group', { name: /^Локация/ })
  fireEvent.click(loc.querySelector('button')!)
  fireEvent.click(await screen.findByRole('option', { name: /Швеция · лучшая нода/ }))
  expect(draft()).toMatchObject({ node: 'SE' })
  fireEvent.click(loc.querySelector('button')!)
  fireEvent.click(await screen.findByRole('option', { name: /ab\.xsteer\.xst/ }))
  expect(draft()).toMatchObject({ node: 'ab.xsteer.xst' })
  fireEvent.click(loc.querySelector('button')!)
  fireEvent.click(await screen.findByRole('option', { name: 'Авто' }))
  expect(draft()!.node).toBeUndefined()
})
