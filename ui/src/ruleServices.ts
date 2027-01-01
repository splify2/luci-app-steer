import { addFile, edit, getStore, removeFile } from './store'
import { arr, editPaths, isEdited, listContent, listNameFor, listNarrow, listObjFor, narrowOf, safeId, str, uniqueKey, type Svc } from './model'
import { rpc, type FileOp, type ListEdit, type ListView, type Obj, type Spec } from './rpc'

const attach = (r: Obj, name: string) => { r.to = [...arr(r.to).filter((t) => t !== 'all' && t !== name), name] }

/** Сервис каталога — в правило: список заводится в настройках, недостающий файл докачивается. */
export function addService(index: number, s: Svc) {
  const e = s.entry!, name = listNameFor(s)
  edit((d) => {
    d.lists ??= {}
    if (!d.lists[name]) d.lists[name] = listObjFor(e)
    attach(d.rules![index], name)
  })
  if (!e.present && e.url) addFile({ path: 'lists/' + e.file, url: e.url })
}

/** Можно ли добавить: правилу на весь трафик список не нужен, а списки с другими портами ядро вместе не примет. */
function takes(spec: Spec, r: Obj, list: Obj | undefined): boolean {
  const to = arr(r.to), mine = narrowOf(list)
  return !to.includes('all') && to.every((t) => narrowOf(spec.lists?.[t]) === mine)
}
export const takesService = (spec: Spec, r: Obj, s: Svc) => takes(spec, r, spec.lists?.[listNameFor(s)])
export const takesSite = (spec: Spec, r: Obj) => takes(spec, r, undefined)

export const ruleName = (r: Obj, i: number) => str(r.name) || `Правило ${i + 1}`

/** Строка списка — адрес или подсеть (как в steer_ui.list_edit), иначе домен. */
export const isIpEntry = (s: string) => /^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/.test(s) || (s.includes(':') && /^[0-9a-f:.]+(\/\d{1,3})?$/i.test(s))

const textOf = (f: FileOp | undefined) => (f && 'text' in f ? f.text : undefined)
/** Ещё не применённая правка списка. */
export function draftEdit(f: FileOp | undefined): ListEdit | null {
  const text = textOf(f)
  if (!text) return null
  try {
    const v = JSON.parse(text) as ListEdit
    return v && typeof v.base === 'object' ? { base: v.base, add: v.add ?? [], remove: v.remove ?? [] } : null
  } catch { return null }
}

/** Правка состава списка в черновик: исходник не меняется, хранится, что добавлено и что убрано. */
export function putListEdit(name: string, view: ListView, add: string[], remove: string[]) {
  const paths = editPaths(name), base = listContent(view.base), clean = !add.length && !remove.length
  edit((d) => {
    const cur = d.lists?.[name]
    if (!cur) return
    if (clean) { d.lists![name] = { ...listNarrow(cur), ...base }; return }
    // Ядро не принимает пустой файл: ссылаемся только на ту часть, где что-то осталось.
    const domains = view.total.domains - remove.filter((s) => !isIpEntry(s)).length + add.filter((s) => !isIpEntry(s)).length
    const prefixes = view.total.prefixes - remove.filter(isIpEntry).length + add.filter(isIpEntry).length
    const next: Obj = listNarrow(cur)
    if (domains > 0 || prefixes <= 0) next.domains_file = [paths.domains]
    if (prefixes > 0) { next.prefixes_file = [paths.prefixes]; delete next.override_port }
    d.lists![name] = next
  })
  if (clean) removeFile(paths.json)
  else addFile({ path: paths.json, text: JSON.stringify({ base, add, remove }) })
}

const userFile = (name: string) => `lists/user/${name}.lst`
const lines = (text: string | undefined) => (text ?? '').split('\n').filter(Boolean)

/** Отдельный сайт — в правило. Свой список у правила один: сайт дописывается в него, а не заводит новый. */
export async function addSite(index: number, site: string): Promise<void> {
  const s = getStore(), rule = s.draft?.rules?.[index]
  if (!rule) return
  const own = arr(rule.to).find((t) => t.startsWith('user_') && s.draft?.lists?.[t])
  if (own) {
    const l = s.draft!.lists![own], fresh = textOf(s.files[userFile(own)])
    if (fresh !== undefined && !isEdited(own, l)) { addFile({ path: userFile(own), text: [...new Set([...lines(fresh), site])].join('\n') + '\n' }); return }
    const drafted = draftEdit(s.files[editPaths(own).json])
    const view = await rpc.listView(own, drafted ? drafted.base : listContent(l))
    // Пока роутер отвечал, правило могли убрать.
    if (!getStore().draft?.rules?.some((r) => arr(r.to).includes(own))) return
    if (!view.missing.length) {
      const e = drafted ?? view.edit
      putListEdit(own, view, [...new Set([...(e?.add ?? []), site])], (e?.remove ?? []).filter((x) => x !== site))
      return
    }
  }
  edit((d) => {
    d.lists ??= {}
    const r = d.rules![index], id = uniqueKey(`user_${safeId(str(r.name) || `rule${index + 1}`, 'r')}`, d.lists)
    d.lists[id] = { domains_file: [userFile(id)] }
    addFile({ path: userFile(id), text: site + '\n' })
    attach(r, id)
  })
}

/** Правила, куда сайт уже дописан в этом черновике. */
export const siteRules = (spec: Spec | null, files: Record<string, FileOp>, site: string) => (spec?.rules ?? []).flatMap((r, i) =>
  (arr(r.to).some((t) => lines(textOf(files[userFile(t)])).includes(site) || draftEdit(files[editPaths(t).json])?.add.includes(site)) ? [i] : []))
