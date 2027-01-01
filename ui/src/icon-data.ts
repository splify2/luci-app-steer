import { LIST_ICONS, LOGOS, type Logo } from './logos'

/* Значки списков: скачанные роутером (icons.json из splify2-lists) → вшитые (logos.ts) → буквы.
 * Скачанное недоверенное: роутер его уже проверил, здесь проверяем ещё раз. В разметку попадает только
 * строка пути в атрибуте d, цвет и число — никакого чужого HTML или SVG. */
const KEY = /^[a-z][a-z0-9-]{0,39}$/, PATH = /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 .,eE+-]*$/, COLOR = /^#[0-9a-f]{6}$/, ID = /^[A-Za-z0-9_.:-]{1,128}$/
const own = <T,>(o: Record<string, T>, k: string): T | undefined => Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

let icons = new Map<string, Logo>(), lists = new Map<string, string>()

function logo(v: unknown): Logo | null {
  if (!isObj(v) || typeof v.d !== 'string' || v.d.length > 6000 || !PATH.test(v.d)) return null
  if (typeof v.color !== 'string' || !COLOR.test(v.color)) return null
  if (v.w !== undefined && !(typeof v.w === 'number' && v.w >= 0.5 && v.w <= 4)) return null
  return { d: v.d, color: v.color, ...(v.w === undefined ? {} : { w: v.w as number }), ...(v.evenodd === true ? { evenodd: true } : {}) }
}
/** Принять ответ catalog_icons. null или мусор — остаётся только вшитый набор. */
export function setRemoteIcons(doc: unknown) {
  icons = new Map(); lists = new Map()
  if (!isObj(doc) || doc.schema !== 1 || !isObj(doc.icons) || !isObj(doc.lists)) return
  for (const [k, v] of Object.entries(doc.icons).slice(0, 1024)) { const l = KEY.test(k) && logo(v); if (l) icons.set(k, l) }
  for (const [id, k] of Object.entries(doc.lists).slice(0, 4096)) if (ID.test(id) && typeof k === 'string' && icons.has(k)) lists.set(id, k)
}
/** Значок по метке. Ключи значков — строчная латиница, буквенные метки — прописные, поэтому не путаются. */
export const logoOf = (mark: string): Logo | undefined => icons.get(mark) ?? own(LOGOS, mark)
/** Ключ значка списка каталога. */
export const listIcon = (id: string): string | undefined => lists.get(id) ?? own(LIST_ICONS, id)
