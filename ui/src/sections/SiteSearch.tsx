import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon } from '../icons'
import { canWrite, loadCatalogIndex, setFlash, useStore } from '../store'
import { arr, brand, catalogServices, ruleOn, serviceOfList, str, type Svc } from '../model'
import { addService, addSite, ruleName, siteRules, takesService, takesSite } from '../ruleServices'
import { buildCatalogSearch, siteOf } from '../search'
import { errText, rpc, type Obj } from '../rpc'
import { allowsService } from '../xsServices'
import { Btn, IconBtn, Spin, SvcIco, useDismiss } from '../ui/kit'
import { Select } from '../ui/Select'

const NEW = 'new'

/** Строка над правилами: куда пойдёт сайт сейчас, в каких списках каталога он есть и в какое правило их добавить. */
export function SiteSearch({ onNewRule }: { onNewRule: (s: Svc | string) => void }) {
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
  const put = async (s: Svc | string, to: string) => {
    if (to === NEW) { onNewRule(s); return }
    const i = Number(to), r = rules[i]
    if (!r) return
    if (!await allowsService(spec, str(r.out), typeof s === 'string' ? null : s, st.catalog)) { setFlash(`Подключение правила «${ruleName(r, i)}» не пропускает «${typeof s === 'string' ? s : s.name}»`, 'warn'); return }
    if (typeof s !== 'string') { addService(i, s); return }
    try { await addSite(i, s) } catch (e) { setFlash(`Сайт не добавлен: ${errText(e)}`, 'bad') }
  }

  const isIp = /^[\d.]+(\/\d+)?$/.test(q.trim()) || q.includes('::')
  const lists = !isIp && site.length > 2
  // Сайта нет ни в одном списке — предлагаем его самого. www не нужен: домен включает поддомены.
  const own = search?.hasDetails && !hits.length && /^([a-z0-9-]+\.)+[a-z0-9-]{2,}$/.test(site) ? site.replace(/^www\./, '') : ''
  const quoted = (i: number) => `«${ruleName(rules[i], i)}»${ruleOn(rules[i]) ? '' : ' (выключено)'}`
  const row = (s: Svc | string, inside: number[], fits: (r: Obj) => boolean) => {
    const name = typeof s === 'string' ? s : s.name, ico = typeof s === 'string' ? brand(s) : s
    return (
      <div key={typeof s === 'string' ? s : s.id} class="sr-found-row">
        <SvcIco color={ico.color} mark={ico.mark} sm />
        <div class="sr-found-name">{name}{typeof s !== 'string' && s.qual && <span class="sr-muted"> · {s.qual}</span>}
          {inside.length > 0 && <small>уже в {inside.map(quoted).join(', ')}</small>}</div>
        {!inside.length && w && spec && <Select aria-label={`Добавить «${name}» в правило`} value="" onChange={(e) => void put(s, (e.target as HTMLSelectElement).value)}>
          <option value="" disabled>Добавить в…</option>
          {rules.map((r, i) => (fits(r) ? <option key={i} value={String(i)}>{i + 1}. {ruleName(r, i)}</option> : null))}
          <option value={NEW}>Новое правило</option>
        </Select>}
      </div>
    )
  }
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
              : search.hasDetails ? own ? 'В списках каталога этого сайта нет, можно добавить его сам' : 'В списках каталога не нашлось' : 'Индекс каталога не загрузился, ищу только по названию'}</div>
            {hits.map((s) => row(s, rules.flatMap((r, i) => (arr(r.to).some((t) => t !== 'all' && serviceOfList(t, spec?.lists?.[t], svcs)?.id === s.id) ? [i] : [])), (r) => takesService(spec!, r, s)))}
            {own && row(own, siteRules(spec, st.files, own), (r) => takesSite(spec!, r))}
          </div>}
        </div>
      )}
    </div>
  )
}
