import type { Json, PatchOp } from './rpc'

const isObj = (v: unknown): v is Record<string, Json> => !!v && typeof v === 'object' && !Array.isArray(v)

export function equal(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]))
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a), kb = Object.keys(b)
    return ka.length === kb.length && ka.every((k) => k in b && equal(a[k], b[k]))
  }
  return false
}

/** Точечный патч от исходного дерева к черновику. Объекты — по ключам (неизвестные ключи не
 *  трогаются, раз панель их не меняла), массивы одной длины — по элементам, иначе целиком.
 *  Массив правил, где изменился только порядок, — `move`, чтобы чужие правки правил на роутере
 *  не перетирались целыми объектами. */
export function diff(a: Json | undefined, b: Json | undefined, path: (string | number)[] = [], out: PatchOp[] = []): PatchOp[] {
  if (equal(a, b)) return out
  if (b === undefined) { out.push({ op: 'del', path }); return out }
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a)) if (!(k in b)) out.push({ op: 'del', path: [...path, k] })
    for (const k of Object.keys(b)) diff(a[k], b[k], [...path, k], out)
    return out
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const moves = reorder(a, b)
    if (moves) { for (const m of moves) out.push({ op: 'move', path: [...path, m.from], to: m.to }); return out }
    if (a.length === b.length) { a.forEach((x, i) => diff(x, b[i], [...path, i], out)); return out }
  }
  out.push({ op: 'set', path, value: b })
  return out
}

/** Если b — перестановка элементов a (поэлементно равных), последовательность move, приводящая a к b. */
function reorder(a: Json[], b: Json[]): { from: number; to: number }[] | null {
  if (a.length !== b.length || a.length < 2) return null
  const work = a.slice(), moves: { from: number; to: number }[] = []
  for (let i = 0; i < b.length; i++) {
    if (equal(work[i], b[i])) continue
    const j = work.findIndex((x, k) => k > i && equal(x, b[i]))
    if (j < 0) return null
    const [x] = work.splice(j, 1); work.splice(i, 0, x)
    moves.push({ from: j, to: i })
  }
  return moves.length ? moves : null
}

export const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)))

/** Применить патч к дереву (оно меняется). false — пути уже нет: правку наложить не на что. */
export function patch(root: Json, ops: PatchOp[]): boolean {
  for (const op of ops) {
    let at: Json | undefined = root
    for (const k of op.path.slice(0, -1)) at = (at as Record<string | number, Json> | undefined)?.[k]
    const k = op.path[op.path.length - 1]
    if (!at || typeof at !== 'object' || k === undefined) return false
    if (Array.isArray(at)) {
      const i = Number(k)
      if (!(i >= 0 && i < at.length)) return false
      if (op.op === 'move') { const [x] = at.splice(i, 1); at.splice(op.to, 0, x) }
      else if (op.op === 'del') at.splice(i, 1)
      else if (op.op === 'insert') at.splice(i, 0, clone(op.value)); else at[i] = clone(op.value)
    } else if (op.op === 'move') return false
    else if (op.op === 'del') delete (at as Record<string, Json>)[k]
    else (at as Record<string, Json>)[k] = clone(op.value)
  }
  return true
}

/** Правка from → to, перенесённая на другое дерево. null — не переносится. */
export function rebase(from: Json, to: Json, onto: Json): Json | null {
  const out = clone(onto)
  return patch(out, diff(from, to)) ? out : null
}

/** Две правки одного дерева задевают разное (раздел и имя в нём; порядок и состав правил — целиком). */
export function disjoint(a: PatchOp[], b: PatchOp[]): boolean {
  const keys = (v: PatchOp[]) => v.map((o) => o.path.slice(0, o.path[0] === 'rules' ? 1 : 2).join('\0'))
  const x = keys(a), y = keys(b)
  return !x.some((p) => y.some((q) => p === q || p.startsWith(q + '\0') || q.startsWith(p + '\0')))
}
