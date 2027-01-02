import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import { hasMethod, rpc, RpcError, type Catalog, type FileOp, type Live, type Names, type SearchIndex, type Spec, type State, errText } from './rpc'
import { clone, diff, disjoint, equal, rebase } from './diff'
import { countChanges } from './changes'
import { setRemoteIcons } from './icon-data'
import { ICONS_VERSION } from './logos'
import { syncGenerated } from './route'
import { forgetNodes } from './nodes'
import { xsError } from './xsteer'
import { coreAtLeast, mixedRule, setUiNames, setXsTitles } from './model'

/* Одно хранилище на экран: исходное дерево спеки с роутера (base), дерево на экране (draft), которое
 * правят разделы, файлы к применению и живое состояние.
 *
 * Кнопки «Применить» нет. Правка вне формы (переключатель, порядок, удаление) уходит на роутер сама
 * через AUTO_MS; пока курсор стоит в текстовом поле, отправка ждёт ухода из него или Enter. Форма
 * (правило, подключение, DNS-сервер) запоминает дерево при открытии: «Готово» отправляет правки,
 * уход по стрелке или через меню возвращает запомненное. Отказ роутера возвращает экран к тому, что
 * на нём действует; у формы правки остаются, чтобы их поправить. */

export interface Store {
  loading: boolean
  loadError: string | null
  state: State | null
  base: Spec | null
  draft: Spec | null
  files: Record<string, FileOp>
  live: Live | null
  catalog: Catalog | null
  /** Каталог не загрузился: текст ошибки бэкенда вместо вечного «загружается». */
  catalogError: string | null
  /** Индекс поиска текущего каталога: undefined — ещё не запрошен, null — индекса нет. */
  catalogIndex?: SearchIndex | null
  catalogIndexError?: string | null
  applying: boolean
  applyError: { message: string; detail?: string } | null
  /** Прежние настройки: «Вернуть» рядом с «Применено». */
  undo: Spec | null
  flash: string | null
  /** Тон сообщения: ok — галочка, warn и bad — предупреждение. */
  flashTone?: 'ok' | 'warn' | 'bad'
}

let s: Store = { loading: true, loadError: null, state: null, base: null, draft: null, files: {}, live: null, catalog: null, catalogError: null, catalogIndex: undefined, catalogIndexError: null, applying: false, applyError: null, undo: null, flash: null }
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const set = (p: Partial<Store>) => { s = { ...s, ...p }; emit() }

export function useStore(): Store {
  const [, tick] = useState(0)
  const seen = s
  useEffect(() => {
    const f = () => tick((n) => n + 1)
    subs.add(f)
    if (s !== seen) f()     // пока компонент вставал на экран, состояние успело смениться
    return () => { subs.delete(f) }
  }, [])
  return s
}
export const getStore = () => s
export function onStore(f: () => void) { subs.add(f); return () => { subs.delete(f) } }

const EMPTY: Spec = { version: 2, outputs: {}, lists: {}, rules: [] }

// Persist only random receipt IDs. Save the ID before sending the invitation so
// a lost response or page reload can be cleaned up without knowing a file path.
const receiptPrefix = { xs: 'steer-ui:xs-draft:', az: 'steer-ui:az-draft:' }
type ImportType = keyof typeof receiptPrefix
const imports = new Map<string, { out: string; conf?: string; type: ImportType }>()
export function beginImport(out: string, type: ImportType = 'xs') {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
  imports.set(id, { out, type })
  try { sessionStorage.setItem(receiptPrefix[type] + id, '1') } catch { /* server expiry still works */ }
  return id
}
export function awgDraft(path: string) {
  return [...imports].find(([, v]) => v.type === 'az' && v.conf === path)?.[0]
}
function forgetImport(id: string, type: ImportType = 'xs') {
  imports.delete(id)
  try { sessionStorage.removeItem(receiptPrefix[type] + id) } catch { /* storage disabled */ }
}
async function cleanupImports(ids: string[], type: ImportType = 'xs') {
  const cleanup = type === 'az' ? rpc.amneziaCleanup : rpc.xsCleanup
  for (const id of ids) imports.delete(id)
  try {
    if (!ids.length) await cleanup([])
    for (let i = 0; i < ids.length; i += 128) {
      const batch = ids.slice(i, i + 128)
      await cleanup(batch)
      for (const id of batch) forgetImport(id, type)
    }
  } catch {
    if (ids.length) set({ applyError: { message: 'Не удалось удалить черновик подключения. При открытии страницы панель повторит попытку.' } })
  }
}
export function cancelAmnezia(ids: string[]) { return cleanupImports(ids, 'az') }
export function finishImport(id: string, conf?: string) {
  const entry = imports.get(id)
  if (!conf) { forgetImport(id); return false } // pending enrollment has its own lifecycle
  if (!entry || !s.draft || s.applying || !canWrite()) return false
  entry.conf = conf
  return true
}
export function cancelImport(id: string) { return cleanupImports([id]) }

function releaseImports(draft: Spec | null, saved = false) {
  if (!imports.size) return
  const outputs = draft?.outputs ?? {}
  const used = new Set(Object.entries(outputs).map(([out, o]) => {
    const path = o.conf ?? o.subscription ?? (o.kind === 'xsteer' ? 'xsteer/' + out + '.conf' : '')
    return String(path).replace(/^\/etc\/steer\//, '').replace(/^\.\//, '')
  }))
  const imported = new Set([...imports.values()].map(i => i.conf))
  const remove: Record<ImportType, string[]> = { xs: [], az: [] }
  for (const [id, { out, conf, type }] of imports) {
    if (conf && used.has(conf)) {
      if (saved) forgetImport(id, type)
      continue
    }
    if (draft && !saved) {
      if (!conf) continue // request in flight
      const o = outputs[out]
      // Allow intermediate edits to the path until replacement, deletion or revert.
      if (o?.kind === 'xsteer' && !imported.has(String(o.conf)) && !equal(o, s.base?.outputs?.[out])) continue
    }
    remove[type].push(id)
  }
  if (remove.xs.length) void cleanupImports(remove.xs)
  if (remove.az.length) void cleanupImports(remove.az, 'az')
}

export async function openPanel() {
  await load()
  if (s.loadError || !canWrite()) return
  for (const type of ['xs', 'az'] as const) {
    if (type === 'az' && !coreAtLeast(s.state?.core.version, '2.7.0')) continue
    if (!hasMethod(type === 'az' ? 'amnezia_cleanup' : 'xsteer_cleanup')) continue
    const prefix = receiptPrefix[type]
    const stale = (() => { try { return Object.keys(sessionStorage) } catch { return [] } })()
      .filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length))
      .filter(id => /^[0-9a-f]{32}$/.test(id) && !imports.has(id))
    const allowed = await (type === 'az' ? rpc.amneziaAccess('amnezia_cleanup') : rpc.xsAccess('xsteer_cleanup')).catch(() => null)
    if (!allowed?.access) continue
    if (stale.length) await cleanupImports(stale, type)
    await cleanupImports([], type)
  }
}

/** Перечитать состояние с роутера. Неотправленные правки и открытая форма переносятся на свежее дерево. */
export async function load() {
  set({ loading: !s.state, loadError: null })
  try {
    settle(await readState(), s.base)
    set({ loading: false })
  } catch (e) {
    set({ loading: false, loadError: errText(e) })
  }
  if (!s.catalog) void reloadCatalog()
}

async function readState() {
  const st = await rpc.state()
  return { st, base: st.spec ? clone(st.spec) : (st.mode === 'write' ? clone(EMPTY) : null) }
}

/** Новое исходное дерево; правки, сделанные поверх from, ложатся на него. */
function settle({ st, base }: { st: State | null; base: Spec | null }, from: Spec | null, sent: Record<string, FileOp> = {}) {
  const move = (a: Spec | null, b: Spec | null, onto: Spec | null) =>
    !onto || !a || !b ? clone(onto) : (rebase(a as never, b as never, onto as never) as Spec | null) ?? clone(onto)
  const rest = (files: Record<string, FileOp>) => Object.fromEntries(Object.entries(files).filter(([k, f]) => sent[k] !== f))
  let draft: Spec | null
  if (form) {
    const at = move(from, form.draft, base)
    draft = move(form.draft, s.draft, at)
    form = { draft: at, files: rest(form.files) }
  } else draft = move(from, s.draft, base)
  if (st) { setXsTitles(st.spec, st.xs_titles); setUiNames(st.names) }
  set({ ...(st ? { state: st } : {}), base, draft, files: rest(s.files) })
  releaseImports(draft)
}
/** Название подключения или группы. Лежит отдельно от спеки и действует сразу. */
export async function rename(kind: keyof Names, id: string, title: string) {
  const t = title.trim(), old = s.state?.names?.[kind]?.[id] ?? ''
  if (!hasMethod('names_set') || (t === id ? '' : t) === old) return
  try {
    const { names } = await rpc.namesSet(kind, id, t)
    setUiNames(names)
    if (s.state) set({ state: { ...s.state, names } })
  } catch (e) { setFlash(`Название не сохранено: ${errText(e)}`, 'bad') }
}
export function reloadCatalog() {
  // Значки идут вместе с каталогом; не пришли — остаются вшитые, каталог из-за них не ждёт ошибки.
  const icons = hasMethod('catalog_icons') ? rpc.catalogIcons(ICONS_VERSION).then((r) => r.icons, () => null) : Promise.resolve(null)
  return Promise.all([rpc.catalog(), icons]).then(([c, i]) => { setRemoteIcons(i); set({ catalog: c, catalogError: null, catalogIndex: undefined, catalogIndexError: null }) }).catch((e) => set({ catalogError: errText(e) }))
}
let indexRequest: { cat: Catalog; promise: Promise<void> } | null = null
/** Ленивая загрузка индекса поиска: только когда открыт поиск, один раз на каталог. */
export function loadCatalogIndex(): Promise<void> {
  const cat = s.catalog
  if (!cat || s.catalogIndex !== undefined) return Promise.resolve()
  if (indexRequest && indexRequest.cat === cat) return indexRequest.promise
  const promise = rpc.catalogIndex().then(
    (r) => { if (s.catalog === cat) set({ catalogIndex: r.index ?? null, catalogIndexError: null }) },
    (e) => { if (s.catalog === cat) set({ catalogIndex: null, catalogIndexError: errText(e) }) },
  )
  indexRequest = { cat, promise }
  return promise.finally(() => { if (indexRequest && indexRequest.promise === promise) indexRequest = null })
}

let timer: ReturnType<typeof setTimeout> | undefined
export function startLive() {
  let stop = false
  const tickLive = async () => {
    try { const l = await rpc.live(); if (!stop) set({ live: l }) } catch { /* следующий опрос */ }
    if (!stop) timer = setTimeout(tickLive, document.hidden ? 15000 : 3000)
  }
  void tickLive()
  return () => { stop = true; clearTimeout(timer) }
}

export const canWrite = () => s.state?.mode === 'write'

/** Правка: функция получает изменяемую копию дерева. Вне формы уходит на роутер сама. */
export function edit(fn: (d: Spec) => void) {
  if (!s.draft) return
  const d = clone(s.draft)
  fn(d)
  syncGenerated(d)
  const files = { ...s.files }
  for (const f of Object.values(files)) {
    if ('awg' in f && !Object.entries(d.outputs ?? {}).some(([name, o]) => o.kind === 'awg' &&
      String(o.conf ?? 'awg/' + name + '.conf').replace(/^\/etc\/steer\//, '').replace(/^\.\//, '') === f.path)) delete files[f.path]
  }
  set({ draft: d, files, applyError: null, undo: null })
  releaseImports(d)
  schedule()
}
export function removeFile(path: string) {
  const files = { ...s.files }
  delete files[path]
  set({ files, applyError: null })
  schedule()
}
export function addFile(f: FileOp) { set({ files: { ...s.files, [f.path]: f } }); schedule() }

export function changes(): number {
  if (!s.base || !s.draft) return 0
  return countChanges(s.base, s.draft, s.files)
}

/* ── Форма: правки копятся до «Готово» ───────────────────────────────────────── */
let form: { draft: Spec | null; files: Record<string, FileOp> } | null = null
/** Идёт «Готово»: сюда отложено то, к чему вернёт отмена, если роутер откажет. */
let before: { draft: Spec | null; files: Record<string, FileOp> } | null = null
/** Настройки на роутере сменились под открытой формой: после её закрытия перечитать. */
let stale = false

export function beginForm() { if (!form) form = { draft: s.draft, files: s.files } }
export function cancelForm() {
  if (!form || before) return
  const { draft, files } = form
  form = null
  set({ draft, files, applyError: null })
  releaseImports(draft)
  if (stale) { stale = false; void load() }
}
/** Форма на время жизни компонента. */
export function useForm() { useLayoutEffect(() => { beginForm(); return cancelForm }, []) }
export const inForm = () => !!form
/** Панель закрывается: неотправленное и открытая форма забываются. */
export function discard() {
  clearTimeout(auto)
  form = null; before = null; stale = false
  set({ draft: clone(s.base), files: {}, applyError: null, undo: null, flash: null })
  releaseImports(null)
}
/** Есть ли в форме что терять. Новое правило, в которое ничего не выбрано, — не правка. */
export function formDirty(): boolean {
  if (!form?.draft || !s.draft) return false
  const had = form.draft.rules?.length ?? 0
  const rules = s.draft.rules?.filter((r, i) => i < had || (Array.isArray(r.to) && r.to.length > 0))
  const draft = { ...s.draft, ...(rules && (rules.length || form.draft.rules) ? { rules } : {}) }
  if (!rules?.length && !form.draft.rules) delete draft.rules
  return !equal(form.draft as never, draft as never) || Object.keys(s.files).some((k) => s.files[k] !== form!.files[k])
}
/** «Готово»: отправить правки формы. false — роутер отказал, форма остаётся открытой. */
export async function commitForm(): Promise<boolean> {
  if (!form) return apply()
  if (before || !(await apply()) || !form) return false
  before = form
  form = { draft: s.draft, files: s.files }
  const ok = await apply()
  before = null
  if (!ok || !form) return false
  const { draft, files } = form
  form = null
  set({ draft, files })
  return true
}
/** Правка по кнопке: отправить сейчас и сказать, принял ли роутер. */
export function submit(fn: () => void): Promise<boolean> { fn(); return apply() }
/** Новое подключение: применяется сразу, а при отказе остаётся открытой формой — одноразовое приглашение и
 *  введённое не пропадают. Внутри уже открытой формы — просто правка. */
export async function create(fn: () => void): Promise<void> {
  if (form) { fn(); return }
  beginForm()
  fn()
  await commitForm()
}
/** Правка, которая применяется сразу, даже когда открыта форма: остальное в форме ждёт «Готово». */
export async function editNow(fn: (d: Spec) => void, files: FileOp[] = []): Promise<boolean> {
  if (form?.draft) {
    const d = clone(form.draft)
    fn(d)
    syncGenerated(d)
    form = { draft: d, files: { ...form.files, ...Object.fromEntries(files.map((f) => [f.path, f])) } }
  }
  edit(fn)
  files.forEach(addFile)
  return apply()
}

/* ── Отправка ────────────────────────────────────────────────────────────────── */
export const AUTO_MS = 400
let auto: ReturnType<typeof setTimeout> | undefined
let running: Promise<boolean> | null = null
let waiting = false

/** Курсор в поле, где набирают текст: половину числа или адреса отправлять рано. */
function typing(): boolean {
  const el = document.activeElement
  return el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement && !/^(checkbox|radio|range|button|submit|file)$/.test(el.type))
}
function schedule() {
  if (form) return
  clearTimeout(auto)
  auto = setTimeout(() => {
    if (form || !typing()) { void apply(); return }
    if (waiting) return
    waiting = true
    const go = (e: Event) => {
      if (e instanceof KeyboardEvent && (e.key !== 'Enter' || e.target instanceof HTMLTextAreaElement)) return
      document.removeEventListener('focusout', go); document.removeEventListener('keydown', go)
      waiting = false
      // Поле дописывает своё по blur — дать ему закончить.
      setTimeout(() => void apply(), 0)
    }
    document.addEventListener('focusout', go); document.addEventListener('keydown', go)
  }, AUTO_MS)
}

/** Отправить правки на роутер сейчас. Одновременно идёт одно применение, следующее ждёт своей очереди. */
export function apply(): Promise<boolean> {
  clearTimeout(auto)
  if (running) return running.then(() => apply())
  const p = push().finally(() => { running = null })
  running = p
  return p
}

function refusal(base: Spec, draft: Spec): string {
  const mixed = mixedRule(draft)
  if (mixed) return `Правило «${mixed}»: списки с портами или протоколом нельзя смешивать с обычными — вынесите их в отдельное правило.`
  for (const [name, o] of Object.entries(draft.outputs ?? {})) {
    if (o.kind !== 'xsteer' || !diff(base.outputs?.[name], o).length) continue
    const err = xsError(o)
    if (err) return 'xsteer · ' + name + '. ' + err
  }
  return ''
}

async function push(): Promise<boolean> {
  for (let again = true; ; again = false) {
    if (!s.state || !s.base) return true
    const base = s.base, target = form ? form.draft : s.draft, sent = form ? form.files : s.files
    if (!target) return true
    const ops = diff(base, target), files = Object.values(sent)
    if (!ops.length && !files.length) return true
    /* Отказ: правки формы остаются в ней, остальное возвращается к тому, что действует на роутере. */
    const refuse = (message: string, detail?: string) => {
      if (before) { form = before; before = null } else settle({ st: null, base: s.base }, target, sent)
      set({ applying: false, applyError: { message, detail } })
      return false
    }
    const no = refusal(base, target)
    if (no) return refuse(no)
    set({ applying: true, applyError: null, undo: null })
    const done = async (warn?: string) => {
      releaseImports(target, true)
      forgetNodes()
      try { settle(await readState(), target, sent) } catch (e) {
        settle({ st: null, base: target }, target, sent)
        set({ loadError: errText(e) })
      }
      const back = !files.length && !warn && ops.every((o) => o.path[0] !== 'outputs')
      setFlash(warn || 'Применено', warn ? 'warn' : 'ok', back ? 6000 : 3500)
      set({ applying: false, undo: back ? base : null })
      return true
    }
    try {
      return await done((await rpc.apply(s.state.rev, ops, files)).warn)
    } catch (e) {
      const err = e instanceof RpcError ? e : new RpcError('error', String(e))
      if (err.code === 'check') return refuse('Steer не принял настройки — ничего не изменено.', err.detail)
      /* Ответ потерялся или настройки на роутере другие: что там на самом деле, знает только он. */
      const now = await readState().catch(() => null)
      if (!now?.base) return refuse(err.message, err.detail)
      if (err.code !== 'conflict' && !files.length && equal(now.base as never, target as never)) return done()
      if (err.code === 'conflict') {
        const free = disjoint(ops, diff(base, now.base))
        if (free && again) { settle(now, base); continue }
        if (before) {
          stale = true
          return refuse('Настройки на роутере изменились, пока форма была открыта. Правки не применены: закройте форму и откройте её заново.')
        }
      }
      if (before) return refuse(err.message, err.detail)
      settle(now, target, sent)
      set({ applying: false, applyError: err.code === 'conflict'
        ? { message: 'Настройки на роутере изменил кто-то ещё. Показаны новые, ваша правка не применена — повторите её.' }
        : { message: err.message, detail: err.detail } })
      return false
    }
  }
}

/** «Вернуть»: прежние настройки отдельным применением. */
export function undo() {
  const was = s.undo
  if (!was) return
  edit((d) => { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, clone(was)) })
  void apply()
}
export const closeError = () => set({ applyError: null })

// Переход в другой раздел из глубины экрана. App подставляет свой обработчик.
let nav: ((section: string) => void) | null = null
export function setNavigator(f: ((section: string) => void) | null) { nav = f }
export function navigate(section: string) { nav?.(section) }

// Одно сообщение за раз: новое отменяет таймер прежнего, иначе старый таймер прятал бы новое раньше срока.
let flashTimer: ReturnType<typeof setTimeout> | undefined
export function setFlash(t: string, tone: 'ok' | 'warn' | 'bad' = 'ok', ms = tone === 'ok' ? 3000 : 6000) {
  clearTimeout(flashTimer)
  set({ flash: t, flashTone: tone })
  flashTimer = setTimeout(() => set({ flash: null }), ms)
}
