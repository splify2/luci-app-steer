import { useEffect, useState } from 'preact/hooks'
import { hasMethod, rpc, RpcError, type Catalog, type FileOp, type Live, type Names, type SearchIndex, type Spec, type State, errText } from './rpc'
import { clone, diff, equal } from './diff'
import { setRemoteIcons } from './icon-data'
import { ICONS_VERSION } from './logos'
import { syncGenerated } from './route'
import { forgetNodes } from './nodes'
import { xsError } from './xsteer'
import { coreAtLeast, mixedRule, setUiNames, setXsTitles } from './model'

/* Одно хранилище на экран: исходное дерево спеки с роутера (base), черновик (draft), который
 * правят разделы, файлы к применению и живое состояние. Изменения копятся в черновике и уходят
 * на роутер одной кнопкой «Сохранить и применить» — как в Zapret Manager. */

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
  flash: string | null
  /** Тон сообщения: ok — галочка, warn и bad — предупреждение. */
  flashTone?: 'ok' | 'warn' | 'bad'
}

let s: Store = { loading: true, loadError: null, state: null, base: null, draft: null, files: {}, live: null, catalog: null, catalogError: null, catalogIndex: undefined, catalogIndexError: null, applying: false, applyError: null, flash: null }
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const set = (p: Partial<Store>) => { s = { ...s, ...p }; emit() }

export function useStore(): Store {
  const [, tick] = useState(0)
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); return () => { subs.delete(f) } }, [])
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

export async function load(keepDraft = false) {
  set({ loading: !s.state, loadError: null })
  try {
    const st = await rpc.state()
    const base = st.spec ? clone(st.spec) : (st.mode === 'write' ? clone(EMPTY) : null)
    if (!keepDraft) releaseImports(null)
    setXsTitles(st.spec, st.xs_titles)
    setUiNames(st.names)
    set({ state: st, base, draft: keepDraft && s.draft ? s.draft : clone(base), loading: false, files: keepDraft ? s.files : {} })
  } catch (e) {
    set({ loading: false, loadError: errText(e) })
  }
  if (!s.catalog) void reloadCatalog()
}
/** Название подключения или группы. Лежит отдельно от спеки и действует сразу, без «Сохранить и применить». */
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

/** Правка черновика: функция получает изменяемую копию. */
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
  set({ draft: d, files, applyError: null })
  releaseImports(d)
}
export function removeFile(path: string) {
  const files = { ...s.files }
  delete files[path]
  set({ files, applyError: null })
}
export function addFile(f: FileOp) { set({ files: { ...s.files, [f.path]: f } }) }

export function changes(): number {
  if (!s.base || !s.draft) return 0
  const ops = diff(s.base, s.draft)
  const keys = new Set(ops.map((o) => o.path.slice(0, 2).join('/')))
  return keys.size + Object.keys(s.files).length
}

export function discard() {
  set({ draft: clone(s.base), files: {}, applyError: null })
  releaseImports(null)
}

export async function apply() {
  if (!s.state || !s.base || !s.draft) return
  const mixed = mixedRule(s.draft)
  const message = mixed ? `Правило «${mixed}»: списки с портами или протоколом нельзя смешивать с обычными — вынесите их в отдельное правило.` : ''
  if (message) { set({ applyError: { message } }); return }
  for (const [name, o] of Object.entries(s.draft.outputs ?? {})) {
    if (o.kind !== 'xsteer' || !diff(s.base.outputs?.[name], o).length) continue
    const err = xsError(o)
    if (err) { set({ applyError: { message: 'xsteer · ' + name + '. ' + err } }); return }
  }
  const patch = diff(s.base, s.draft)
  const files = Object.values(s.files)
  if (!patch.length && !files.length) return
  set({ applying: true, applyError: null })
  try {
    const r = await rpc.apply(s.state.rev, patch, files)
    releaseImports(s.draft, true)
    forgetNodes()
    setFlash(r.warn || 'Применено', r.warn ? 'warn' : 'ok', 3500)
    set({ applying: false, files: {} })
    await load()
  } catch (e) {
    const err = e instanceof RpcError ? e : new RpcError('error', String(e))
    const message = err.code === 'conflict'
      ? 'Настройки на роутере изменились, пока вы редактировали. Обновите страницу — ваши правки не применены.'
      : err.code === 'check' ? 'Steer не принял настройки — ничего не изменено.' : err.message
    set({ applying: false, applyError: { message, detail: err.detail } })
  }
}

// Переход в другой раздел из глубины экрана. App подставляет свой обработчик: черновик остаётся в памяти.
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
