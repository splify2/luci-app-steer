import { useEffect, useMemo, useState } from 'preact/hooks'
import { Icon } from '../icons'
import { canWrite, useStore } from '../store'
import { draftEdit, isIpEntry, putListEdit } from '../ruleServices'
import { catalogServices, editPaths, isEdited, listContent, listLabel, plural } from '../model'
import { rpc, errText, type ListView } from '../rpc'
import { Btn, IconBtn, Modal, Spin, SvcIco } from '../ui/kit'

const entryOk = (s: string) => s.length <= 253 && (isIpEntry(s) || /^[a-z0-9*_.-]+$/.test(s))
const SHOW = 300

/** Состав списка и правка: что добавить к исходнику и что из него убрать. Исходник (каталог, ссылка,
 *  свой файл) не меняется — при обновлении списков панель пересобирает список с теми же правками. */
export function ListEditor({ name, onClose }: { name: string; onClose: () => void }) {
  const st = useStore()
  const w = canWrite()
  const l = st.draft?.lists?.[name]
  const paths = editPaths(name)
  const file = st.files[paths.json]
  const drafted = useMemo(() => draftEdit(file), [file])
  const label = listLabel(name, st.draft, catalogServices(st.catalog))
  const [view, setView] = useState<ListView | null>(null)
  const [err, setErr] = useState('')
  const [add, setAdd] = useState<string[]>([])
  const [remove, setRemove] = useState<string[]>([])
  const [q, setQ] = useState('')
  const [found, setFound] = useState<ListView | null>(null)
  const [text, setText] = useState('')
  const [bad, setBad] = useState<string[]>([])
  const [more, setMore] = useState(false)

  useEffect(() => {
    if (!l) return
    rpc.listView(name, drafted ? drafted.base : listContent(l)).then((v) => {
      const e = drafted ?? v.edit
      setView(v); setAdd(e?.add ?? []); setRemove(e?.remove ?? [])
    }, (e) => setErr(errText(e)))
  }, [name])
  // Большой список приходит обрезанным: тогда ищет роутер, иначе — здесь.
  useEffect(() => {
    if (!view?.truncated || !q.trim()) { setFound(null); return }
    const t = window.setTimeout(() => { rpc.listView(name, view.base, q.trim()).then(setFound, (e) => setErr(errText(e))) }, 350)
    return () => clearTimeout(t)
  }, [q, view])

  if (!l) return null
  const gone = new Set(remove)
  const needle = q.trim().toLowerCase()
  const src = found ?? view
  const baseRows = src ? [...src.domains, ...src.prefixes].filter((s) => !gone.has(s) && (!needle || s.toLowerCase().includes(needle))) : []
  const addRows = add.filter((s) => !needle || s.includes(needle))
  const shown = more ? baseRows : baseRows.slice(0, SHOW)
  const missing = (view?.missing.length ?? 0) > 0
  const can = w && !!view && !missing
  const changed = JSON.stringify([add, remove]) !== JSON.stringify([(drafted ?? view?.edit)?.add ?? [], (drafted ?? view?.edit)?.remove ?? []])

  const addText = () => {
    const items = [...new Set(text.split(/[\s,]+/).map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '')).filter(Boolean))]
    const wrong = items.filter((s) => !entryOk(s))
    setBad(wrong)
    const ok = items.filter(entryOk)
    if (!ok.length) return
    // Убранное раньше возвращается, новое — в добавленные.
    setRemove(remove.filter((s) => !ok.includes(s)))
    setAdd([...add, ...ok.filter((s) => !add.includes(s) && !remove.includes(s))])
    setText(wrong.join('\n'))
  }
  const drop = (s: string) => {
    if (add.includes(s)) setAdd(add.filter((x) => x !== s))
    else setRemove([...remove, s])
  }
  const save = () => {
    if (!view) return
    putListEdit(name, view, add, remove)
    onClose()
  }

  const edited = isEdited(name, l) || !!drafted
  const total = view ? view.total.domains + view.total.prefixes : 0
  return (
    <Modal wide title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}><SvcIco color={label.color} mark={label.mark} />{label.label}</span>} onClose={onClose}>
      {err ? <p class="sr-callout bad">{err}</p> : !view ? <Spin /> : <div class="sr-form">
        <div class="sr-small sr-sec">
          {view.total.domains} {plural(view.total.domains, 'домен', 'домена', 'доменов')} · {view.total.prefixes} {plural(view.total.prefixes, 'адрес', 'адреса', 'адресов')} в исходнике
          {(add.length > 0 || remove.length > 0) && <> · добавлено {add.length}, убрано {remove.length}</>}
        </div>
        {missing && <p class="sr-callout sr-small">Файла {view.missing.join(', ')} ещё нет на роутере: он скачается при применении. Потом список можно будет посмотреть и поправить.</p>}
        {!missing && <>
          <div class="sr-search"><Icon name="search" size={16} /><input aria-label="Найти в списке" value={q} placeholder={`Найти — ${total} в списке`} onInput={(e) => { setQ((e.target as HTMLInputElement).value); setMore(false) }} /></div>
          <div class="sr-list-entries" role="list" aria-label="Состав списка">
            {addRows.map((s) => <div role="listitem" class="sr-list-entry add" key={'+' + s}><span class="sr-mono">{s}</span><span class="sr-small">добавлено</span>
              {can && <IconBtn icon="x" label={`Убрать ${s}`} onClick={() => drop(s)} />}</div>)}
            {shown.map((s) => <div role="listitem" class="sr-list-entry" key={s}><span class="sr-mono">{s}</span>
              {can && <IconBtn icon="x" label={`Убрать ${s}`} onClick={() => drop(s)} />}</div>)}
            {!addRows.length && !shown.length && <div class="sr-list-entry sr-muted">{needle ? 'Ничего не нашлось' : 'Список пуст'}</div>}
          </div>
          {!more && baseRows.length > SHOW && <div><Btn sm kind="ghost" onClick={() => setMore(true)}>Показать все {baseRows.length}</Btn></div>}
          {(found ?? view).truncated && <p class="sr-small sr-muted">Показана часть списка — {needle ? 'уточните поиск' : 'найдите нужное поиском'}.</p>}
          {remove.length > 0 && <div>
            <div class="sr-small sr-sec" style={{ marginBottom: 6 }}>Убрано</div>
            <div class="sr-chips">{remove.map((s) => <span class="sr-chip sr-mono" key={s}><span class="sr-chip-text" style={{ textDecoration: 'line-through' }}>{s}</span>
              {can && <button type="button" aria-label={`Вернуть ${s}`} title="Вернуть" onClick={() => setRemove(remove.filter((x) => x !== s))}><Icon name="back" size={12} /></button>}</span>)}</div>
          </div>}
          {can && <>
            <textarea aria-label="Добавить в список" rows={3} value={text} placeholder={'example.com\n203.0.113.0/24'} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
            {bad.length > 0 && <p role="alert" class="sr-small sr-callout bad">Не домен и не адрес: {bad.join(', ')}</p>}
            <div><Btn sm disabled={!text.trim()} onClick={addText}>Добавить</Btn></div>
            <p class="sr-small sr-muted">Правки переживают обновление списков: добавленное останется, убранное не вернётся. Домены — вместе с поддоменами.</p>
          </>}
        </>}
        {can && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Btn kind="primary" disabled={!changed} onClick={save}>Готово</Btn>
          {edited && (add.length > 0 || remove.length > 0) && <Btn kind="ghost" onClick={() => { setAdd([]); setRemove([]) }}>Вернуть исходный</Btn>}
          <Btn kind="ghost" onClick={onClose}>Отмена</Btn>
        </div>}
        {Object.keys(listContent(view.base)).length > 0 && <details class="sr-details">
          <summary><Icon name="chevron" size={16} />Откуда список</summary>
          <div class="sr-mono sr-small sr-muted" style={{ marginTop: 8, wordBreak: 'break-all' }}>{Object.entries(listContent(view.base)).map(([k, v]) => <div key={k}>{k}: {['domains', 'prefixes'].includes(k) && Array.isArray(v) ? `${v.length} в настройке` : Array.isArray(v) ? v.join(', ') : String(v)}</div>)}</div>
        </details>}
      </div>}
    </Modal>
  )
}
