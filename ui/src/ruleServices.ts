import { addFile, edit } from './store'
import { arr, listNameFor, listObjFor, narrowOf, str, type Svc } from './model'
import type { Obj, Spec } from './rpc'

/** Сервис каталога — в правило: список заводится в настройках, недостающий файл докачивается. */
export function addService(index: number, s: Svc) {
  const e = s.entry!, name = listNameFor(s)
  edit((d) => {
    d.lists ??= {}
    if (!d.lists[name]) d.lists[name] = listObjFor(e)
    const r = d.rules![index]
    r.to = [...arr(r.to).filter((t) => t !== 'all' && t !== name), name]
  })
  if (!e.present && e.url) addFile({ path: 'lists/' + e.file, url: e.url })
}

/** Можно ли добавить: правилу на весь трафик список не нужен, а списки с другими портами ядро вместе не примет. */
export function takesService(spec: Spec, r: Obj, s: Svc): boolean {
  const to = arr(r.to)
  if (to.includes('all')) return false
  const mine = narrowOf(spec.lists?.[listNameFor(s)])
  return to.every((t) => narrowOf(spec.lists?.[t]) === mine)
}

export const ruleName = (r: Obj, i: number) => str(r.name) || `Правило ${i + 1}`
