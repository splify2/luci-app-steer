import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon } from '../icons'
import { canWrite, loadCatalogIndex, setFlash, useStore } from '../store'
import { arr, catalogServices, ruleOn, serviceOfList, str, type Svc } from '../model'
import { addService, ruleName, takesService } from '../ruleServices'
import { buildCatalogSearch, siteOf } from '../search'
import { rpc } from '../rpc'
import { allowsService } from '../xsServices'
import { Btn, IconBtn, Spin, SvcIco, useDismiss } from '../ui/kit'
import { Select } from '../ui/Select'

const NEW = 'new'

/** Строка над правилами: куда пойдёт сайт сейчас, в каких списках каталога он есть и в какое правило их добавить. */
export function SiteSearch({ onNewRule }: { onNewRule: (s: Svc) => void }) {
  const st = useStore()
  const [q, setQ] = useState('')
  const [res, setRes] = useState<{ text: string } | { error: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const seq = useRef(0)
  // Меню выбора правила рисуется поверх страницы: щелчок в нём — не щелчок мимо окна.
  useDismiss(open, () => setOpen(false), wrap, '.sr-select-pop')
  // Индекс большой: грузим и разбираем, только когда строкой начали пользоваться.
  useEffect(() => { if (open && st.catalog) void loadCatalogIndex() }, [open, st.catalog, st.catalogIndex])
  const used = useRef(false)
  if (open) used.current = true
  const svcs = useMemo(() => catalogServices(st.catalog), [st.catalog])
  const search = useMemo(() => (used.current && st.catalogIndex !== undefined ? buildCatalogSearch(svcs, st.catalogIndex) : null), [open, svcs, st.catalogIndex])
  const site = siteOf(q)
  const hits = useMemo(() => (search && site.length > 2 ? search.lists(site) : []), [search, site])
  const spec = st.draft
  const rules = spec?.rules ?? []
  const w = canWrite()

  const run = async (e: Event) => {
    e.preventDefault()
    const target = /^[a-z]+:\/\//i.test(q.trim()) ? site : q.trim()
    if (!target) return
    const n = ++seq.current
    setBusy(true); setOpen(true)
    let r: { text: string } | { error: string }
    try { r = await rpc.explain(target) } catch (err) { r = { error: err instanceof Error ? err.message : String(err) } }
    if (n === seq.current) { setRes(r); setBusy(false) }
  }
  const type = (v: string) => { seq.current++; setBusy(false); setQ(v); setRes(null); setOpen(!!v.trim()) }
  const put = async (s: Svc, to: string) => {
    if (to === NEW) { onNewRule(s); return }
    const i = Number(to), r = rules[i]
    if (!r) return
    if (!await allowsService(spec, str(r.out), s, st.catalog)) { setFlash(`Подключение правила «${ruleName(r, i)}» не пропускает «${s.name}»`, 'warn'); return }
    addService(i, s)
  }

  const isIp = /^[\d.]+(\/\d+)?$/.test(q.trim()) || q.includes('::')
  const lists = !isIp && site.length > 2
  return (
    <div ref={wrap} class="sr-explain-wrap">
      <form class="sr-explain" onSubmit={run} title="Куда пойдёт сайт или IP и в каких списках каталога он есть">
        <div class="sr-search"><Icon name="search" size={16} /><input value={q} onFocus={() => { if (q.trim()) setOpen(true) }} onInput={(e) => type((e.target as HTMLInputElement).value)} placeholder="Сайт или IP" aria-label="Куда пойдёт сайт или IP" /></div>
        <Btn type="submit" disabled={busy || !q.trim()}>Проверить</Btn>
      </form>
      {open && (res || lists) && (
        <div class="sr-explain-pop">
          <IconBtn icon="x" label="Закрыть" onClick={() => setOpen(false)} />
          {res && <pre role={'error' in res ? 'alert' : 'status'} class="sr-mono sr-explain-res" style={{ color: 'error' in res ? 'var(--an-danger-ink)' : undefined }}>{'error' in res ? res.error : res.text}</pre>}
          {lists && <div class="sr-found">
            <div class="sr-found-head">{!search ? <><Spin size={13} decorative /> Ищу в списках каталога…</>
              : hits.length ? 'Есть в списках каталога'
              : search.hasDetails ? 'В списках каталога не нашлось' : 'Индекс каталога не загрузился, ищу только по названию'}</div>
            {hits.map((s) => {
              const inside = rules.flatMap((r, i) => (arr(r.to).some((t) => t !== 'all' && serviceOfList(t, spec?.lists?.[t], svcs)?.id === s.id) ? [`«${ruleName(r, i)}»${ruleOn(r) ? '' : ' (выключено)'}`] : []))
              return (
                <div key={s.id} class="sr-found-row">
                  <SvcIco color={s.color} mark={s.mark} sm />
                  <div class="sr-found-name">{s.name}{s.qual && <span class="sr-muted"> · {s.qual}</span>}
                    {inside.length > 0 && <small>уже в {inside.join(', ')}</small>}</div>
                  {!inside.length && w && spec && <Select aria-label={`Добавить «${s.name}» в правило`} value="" onChange={(e) => void put(s, (e.target as HTMLSelectElement).value)}>
                    <option value="" disabled>Добавить в…</option>
                    {rules.map((r, i) => (takesService(spec, r, s) ? <option key={i} value={String(i)}>{i + 1}. {ruleName(r, i)}</option> : null))}
                    <option value={NEW}>Новое правило</option>
                  </Select>}
                </div>
              )
            })}
          </div>}
        </div>
      )}
    </div>
  )
}
