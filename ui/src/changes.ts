import { diff, equal } from './diff'
import { arr, editPaths, isGenerated, str } from './model'
import type { FileOp, Obj, Spec } from './rpc'

/* Сколько готовых изменений в черновике. Человек сделал одно правило — это одно изменение, хотя в спеке
 * появились само правило, список на каждый сервис, служебная группа «Куда» и новое устройство. */
export function countChanges(base: Spec, draft: Spec, files: Record<string, FileOp>): number {
  const ops = diff(base, draft), paths = Object.keys(files)
  if (!ops.length && !paths.length) return 0
  const units = new Set<string>()
  const was = base.rules ?? [], now = draft.rules ?? []

  // Правила, которые не изменились сами, — по содержимому: вставка в начало не «меняет» остальные.
  const left = was.map((r, i) => ({ r, i })), kept: number[] = [], fresh: number[] = []
  now.forEach((r, i) => {
    const k = left.findIndex((x) => equal(x.r, r))
    if (k < 0) fresh.push(i); else kept.push(left.splice(k, 1)[0].i)
  })
  fresh.forEach((i) => units.add(`rule:${i}`))
  for (let i = fresh.length; i < left.length; i++) units.add(`gone:${left[i].i}`)
  if (kept.some((x, i) => i > 0 && x < kept[i - 1])) units.add('order')

  const touched = [...fresh.map((i) => now[i]), ...left.map((x) => x.r)]
  const keys = (part: 'outputs' | 'lists' | 'clients') => [...new Set(ops.filter((o) => o.path[0] === part)
    .flatMap((o) => o.path.length > 1 ? [String(o.path[1])] : [...Object.keys(base[part] ?? {}), ...Object.keys(draft[part] ?? {})]))]
  const uses = (r: Obj, key: 'to' | 'for', name: string) => arr(r[key]).includes(name)
  /** Своё у правила: изменённое правило уже посчитано, иначе правка относится к первому, кто этим пользуется. */
  const owned = (hit: (r: Obj) => boolean, other: string | null) => {
    if (touched.some(hit)) return
    const i = now.findIndex(hit)
    if (i >= 0) units.add(`rule:${i}`); else if (other) units.add(other)
  }

  const outs = keys('outputs'), conns = outs.filter((n) => !isGenerated(n))
  conns.forEach((n) => units.add(`out:${n}`))
  // Группы панели следуют за подключениями сами; отдельная правка — только когда подключения не трогали.
  if (!conns.length) for (const n of outs) owned((r) => reaches(draft, str(r.out), n) || reaches(base, str(r.out), n), null)
  for (const n of keys('lists')) owned((r) => uses(r, 'to', n), `list:${n}`)
  for (const n of keys('clients')) if (base.clients?.[n] || !touched.some((r) => uses(r, 'for', n))) units.add(`client:${n}`)
  for (const o of ops) if (!['rules', 'outputs', 'lists', 'clients'].includes(String(o.path[0]))) units.add(o.path.slice(0, 2).join('/'))

  // Файл — часть своего подключения или списка: докачка и правка содержимого относятся к правилу, где он работает.
  const confs = JSON.stringify(conns.map((n) => draft.outputs?.[n]))
  for (const p of paths) {
    if (confs.includes(p) || conns.some((n) => p === `awg/${n}.conf`)) continue
    // Один файл бывает в нескольких списках (старый и новый того же сервиса).
    const lists = Object.entries(draft.lists ?? {}).filter(([n, l]) => JSON.stringify(l).includes(`"${p}"`) || p === editPaths(n).json).map(([n]) => n)
    if (lists.length) owned((r) => lists.some((n) => uses(r, 'to', n)), `list:${lists[0]}`); else units.add(`file:${p}`)
  }
  return units.size || 1
}

function reaches(d: Spec, from: string, name: string, depth = 0): boolean {
  return from === name || (depth < 4 && isGenerated(from) && arr(d.outputs?.[from]?.members).some((m) => reaches(d, m, name, depth + 1)))
}
