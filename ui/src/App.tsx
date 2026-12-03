import { useEffect, useRef, useState } from 'preact/hooks'
import { type Answer, type Caps, type Coexist, type Device, type Diag, type RuntimeOutput, type Snapshot, type SteerRpc } from './rpc'
import { catalog } from './catalog'
import { Editor, newDraft, refs, type Draft } from './components/Editor'
import { Card, Chip, Dialog, ListRow, StatusDot } from './components/ui'

const empty: Snapshot = { rev: '', sourceFormat: '', rules: [], clients: [], lists: [], outputs: [], dns: [] }
const problem = (e: unknown) => e instanceof Error ? e.message : 'Запрос не выполнен.'
// IDs are stable source indices (or negative draft IDs), not the displayed positions.
export function moveRule(order: number[], id: number, to: number) {
  const from = order.indexOf(id)
  if (from < 0 || from === to || to < 0 || to >= order.length) return order
  const next = [...order]
  next.splice(from, 1)
  next.splice(to, 0, id)
  return next
}

function Exit({ output, configured }: { output?: RuntimeOutput; configured?: string }) {
  if (!output) return <StatusDot>Нет данных</StatusDot>
  if (output.unavailable || output.failed || output.up === false) return <StatusDot tone="bad">Недоступен</StatusDot>
  if (output.kind === 'block') return <StatusDot tone="warn">Блокирует</StatusDot>
  if (output.up === true) return <StatusDot tone="good">Работает</StatusDot>
  if (output.kind === 'direct' && configured) return <StatusDot tone="good">Напрямую</StatusDot>
  return <StatusDot>Без оценки</StatusDot>
}
function Diagnosis({ rpc, onClose }: { rpc: SteerRpc; onClose: () => void }) {
  const [diag, setDiag] = useState<Diag>()
  const [devices, setDevices] = useState<Device[]>()
  const [errors, setErrors] = useState<string[]>([])
  const [target, setTarget] = useState('')
  const [answer, setAnswer] = useState<Answer>()
  const [explainError, setExplainError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void rpc.diag().then(x => { if (live) setDiag(x) }, e => { if (live) setErrors(xs => [...xs, `Диагностика: ${problem(e)}`]) })
    void rpc.devices().then(x => { if (live) setDevices(x) }, e => { if (live) setErrors(xs => [...xs, `Устройства: ${problem(e)}`]) })
    return () => { live = false }
  }, [rpc])
  async function submit(e: Event) {
    e.preventDefault()
    if (!target.trim() || busy) return
    setAnswer(undefined); setExplainError(''); setBusy(true)
    try { setAnswer(await rpc.explain(target.trim())) } catch (e) { setExplainError(problem(e)) }
    finally { setBusy(false) }
  }
  return <Dialog title="Диагностика" onClose={onClose}><div class="su-dialog-body">
    {errors.map(error => <p role="alert" key={error}>{error}</p>)}
    {!!diag && <><StatusDot tone={diag.healthy ? 'good' : 'bad'}>{diag.healthy ? 'Проверки пройдены' : 'Проверки нашли ошибки'}</StatusDot>
      <ul>{diag.checks.map((c, i) => <li key={i}>{c.id}: {c.verdict}</li>)}</ul></>}
    {!!devices && <p>Устройства: {devices.map(d => `${d.id} (${d.up ? 'активно' : 'неактивно'})`).join(', ') || 'нет'}</p>}
    <form onSubmit={submit} class="su-fields">
      <label class="su-field">Домен или IP в применённых правилах<input value={target} onInput={e => setTarget(e.currentTarget.value)} /></label>
      <button type="submit" disabled={busy || !target.trim()}>{busy ? 'Выполняется…' : 'Объяснить маршрут'}</button>
    </form>
    {!!explainError && <p role="alert">{explainError}</p>}
    {!!answer && <p role="status">{answer.target}: {answer.result === 'matched' ? `выход «${answer.output}»` : answer.result === 'direct' ? 'нет совпадения, напрямую' : 'ядро не указало путь'}</p>}
  </div></Dialog>
}

export function App({ rpc }: { rpc: SteerRpc }) {
  const [generation, refresh] = useState(0)
  const [caps, setCaps] = useState<Caps>()
  const [coexist, setCoexist] = useState<Coexist>()
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [status, setStatus] = useState<RuntimeOutput[]>()
  const [errors, setErrors] = useState({ snapshot: '', status: '', caps: '' })
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [order, setOrder] = useState<number[]>()
  const dragged = useRef<number | null>(null)
  const [dropTarget, setDropTarget] = useState<number>()
  const [announcement, announce] = useState('')
  const [editing, setEditing] = useState<Draft>()
  const [diagnosing, setDiagnosing] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    const live = () => !ctrl.signal.aborted
    const error = (key: 'snapshot' | 'status' | 'caps', text: string) => {
      if (live()) setErrors(old => ({ ...old, [key]: text }))
    }
    let timer: ReturnType<typeof setTimeout>
    const tick = async (first: boolean) => {
      if (first) {
        try {
          const result = await rpc.capabilities()
          if (live()) { setCaps(result); setCoexist(result); error('caps', '') }
        } catch (e) { error('caps', problem(e)) }
      } else {
        try {
          const result = await rpc.coexist()
          if (live()) { setCoexist(result); error('caps', '') }
        } catch (e) { if (live()) setCoexist(undefined); error('caps', problem(e)) }
      }
      if (!live()) return
      try {
        const result = await rpc.status(!first)
        if (live()) { setStatus(result); error('status', '') }
      } catch (e) { if (live()) setStatus(undefined); error('status', problem(e)) }
      if (live()) timer = setTimeout(() => { void tick(false) }, 20_000)
    }
    void tick(true)
    void rpc.snapshot(ctrl.signal).then(result => { if (live()) { setSnapshot(result); error('snapshot', '') } }, e => error('snapshot', problem(e)))
    return () => { ctrl.abort(); clearTimeout(timer) }
  }, [rpc, generation])

  const preview = coexist?.mode === 'preview' && snapshot != null
  const rules = snapshot?.rules ?? []
  const original = [...rules.map(rule => (preview ? drafts.find(d => d.rule.index === rule.index) : undefined) ?? newDraft(rule)), ...(preview ? drafts.filter(d => d.rule.index < 0) : [])]
  const byId = new Map(original.map(row => [row.rule.index, row]))
  const ids = [...byId.keys()]
  const current = preview && order ? [...order.filter(id => byId.has(id)), ...ids.filter(id => !order.includes(id))] : ids
  const rows = current.map(id => byId.get(id)!)
  const reordered = current.some((id, i) => id !== ids[i])
  function move(id: number, position: number) {
    if (!preview) return
    const next = moveRule(current, id, position)
    if (next === current) return
    setOrder(next)
    announce(`${byId.get(id)?.rule.name || 'Правило'}: позиция ${position + 1} из ${next.length}.`)
  }
  function endDrag() { dragged.current = null; setDropTarget(undefined) }
  function resetDrafts() { setDrafts([]); setOrder(undefined); announce(''); endDrag() }
  function update() {
    setSnapshot(undefined); setCoexist(undefined); setCaps(undefined); setStatus(undefined)
    setEditing(undefined); resetDrafts(); setErrors({ snapshot: '', status: '', caps: '' }); refresh(i => i + 1)
  }
  function save(d: Draft) {
    if (!preview) return
    setDrafts(items => [...items.filter(x => x.rule.index !== d.rule.index), d])
    setEditing(undefined)
  }
  return <main class="steer-ui">
    <header class="su-hero">
      <div><p class="su-kicker">STEER / OPENWRT</p><h1>Правила</h1><p class="su-muted">Маршрутизация: кто → что → куда</p></div>
      <div class="su-actions"><button type="button" onClick={() => setDiagnosing(true)}>Диагностика</button>
        <button type="button" onClick={update}>Обновить</button>
        {preview && <button class="su-primary" type="button" onClick={() => setEditing(newDraft({ index: Math.min(0, ...drafts.map(d => d.rule.index)) - 1 }))}>+ Правило</button>}
      </div>
    </header>
    {coexist?.mode === 'readonly_splify2' && <aside class="su-banner" role="status"><strong>Установлен splify2.</strong> Здесь доступен просмотр; для изменений откройте splify2.</aside>}
    {coexist?.mode === 'readonly_unverified' && <aside class="su-banner" role="status"><strong>Только чтение.</strong> Наличие splify2 не удалось проверить: {coexist.reasons.map(reason => ({ package_db: 'база пакетов', ubus: 'ubus', residue: 'остатки установки' })[reason] ?? reason).join(', ')}. <button type="button" onClick={update}>Проверить снова</button></aside>}
    {preview && <aside class="su-banner su-note" role="status">Предпросмотр из <code>spec convert</code>. Преобразование не сохраняет все исходные поля; запись и применение отключены.</aside>}
    {!!caps?.daemon.customSource && <aside class="su-banner">Демон использует нестандартный источник: список с диска и состояние демона могут различаться.</aside>}
    {!!errors.caps && <p role="alert" class="su-banner">Режим работы не подтверждён: {errors.caps}</p>}
    <Card>
      <header class="su-section-head"><h2>Порядок правил <Chip>{rules.length}</Chip></h2>
        <div class="su-chips">{snapshot && <Chip>{snapshot.sourceFormat.toUpperCase()} · предпросмотр</Chip>}
          {caps?.core.version && <Chip>Steer {caps.core.version}</Chip>}
          <StatusDot tone={status ? 'good' : 'idle'}>{status ? 'Демон отвечает' : errors.status ? 'Нет состояния демона' : 'Проверяем демон'}</StatusDot></div></header>
      {!!errors.status && <p class="su-muted">{errors.status}</p>}
      {!!errors.snapshot && <p role="alert">{errors.snapshot}</p>}
      {!snapshot && !errors.snapshot && <p role="status">Читаем конфигурацию…</p>}
      {snapshot && !rows.length && <p>В конфигурации пока нет правил.</p>}
      {!!rows.length && <><div class="su-row su-columns" aria-hidden="true"><span>№</span><span>Включено</span><span>Кто → что → куда</span><span>Выход</span><span /></div>
        <ol class="su-rule-list">{rows.map((d, position) => {
          const rule = d.rule
          const changed = preview && drafts.includes(d)
          const to = [...refs(rule.to), ...d.services.map(id => catalog.entries.find(s => s.id === id)?.name ?? id),
            ...(d.manual.trim() ? ['Свой список'] : []), ...d.urls.filter(source => source.enabled && source.url.trim()).map(source => source.label || 'Список по URL')]
          const rowName = rule.name || (rule.index < 0 ? 'Новое правило' : `Правило №${position + 1}`)
          return <ListRow key={rule.index} className={dropTarget === rule.index ? 'su-drop-target' : ''}
            onDragOver={e => {
              if (!preview || dragged.current == null || dragged.current === rule.index) return
              e.preventDefault()
              if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
              setDropTarget(rule.index)
            }} onDrop={e => {
              if (!preview || dragged.current == null) return
              e.preventDefault(); move(dragged.current, position); endDrag()
            }}>
            <span class="su-index">{position + 1}</span>
            <StatusDot tone={rule.enabled === false ? 'idle' : 'good'}>{rule.enabled === false ? 'Выкл.' : 'Вкл.'}</StatusDot>
            <div class="su-rule-name"><strong>{rowName}</strong> {changed && <Chip>Черновик</Chip>}
              <div>{refs(rule.for).join(', ') || 'LAN'} <span>→</span> {to.join(', ') || '—'} <span>→</span> {rule.out || '—'}</div></div>
            {changed ? <StatusDot>Не применён</StatusDot> : <Exit output={status?.find(x => x.id === rule.out)} configured={rule.out} />}
            <div class="su-rule-actions">
              {preview && <div class="su-reorder" role="group" aria-label={`Приоритет: ${rowName}`}>
                <button type="button" title="Переместить выше" aria-label={`Выше: ${rowName}`} disabled={position === 0} onClick={() => move(rule.index, position - 1)}>↑</button>
                <button type="button" title="Переместить ниже" aria-label={`Ниже: ${rowName}`} disabled={position === rows.length - 1} onClick={() => move(rule.index, position + 1)}>↓</button>
                <span class="su-handle" draggable={rows.length > 1} aria-hidden="true" title="Перетащите для изменения порядка"
                  onDragStart={e => { dragged.current = rule.index; e.dataTransfer?.setData('text/plain', rowName); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move' }}
                  onDragEnd={endDrag}>⋮⋮</span>
              </div>}
              <button type="button" aria-label={`${preview ? 'Открыть редактор' : 'Просмотреть'}: ${rowName}`} onClick={() => setEditing(d)}>{preview ? 'Редактор' : 'Просмотр'}</button>
            </div>
          </ListRow>
        })}</ol></>}
      {preview && <p class="su-order-hint su-muted">Правила выше имеют приоритет; правила на устройство идут перед глобальными. Стрелки или перетаскивание меняют порядок только в черновике.</p>}
      <p class="su-sr-only" aria-live="polite">{announcement}</p>
      {preview && <footer class="su-drafts">
        <div><p>{drafts.length > 0 ? `Черновики правил: ${drafts.length}. ` : ''}{reordered ? 'Порядок изменён. ' : ''}На роутере ничего не изменилось.</p>
          <p id="su-apply-reason" class="su-muted">Применение недоступно: панель ждёт команду ядра для чтения исходной конфигурации без потерь.</p></div>
        {(drafts.length > 0 || reordered) && <button type="button" onClick={resetDrafts}>Сбросить черновики</button>}
        <button type="button" disabled aria-describedby="su-apply-reason">Сохранить и применить</button>
      </footer>}
    </Card>
    {editing && <Editor key={editing.rule.index} initial={editing} position={current.indexOf(editing.rule.index) + 1} snapshot={snapshot ?? empty} readonly={!preview} onClose={() => setEditing(undefined)} onDone={save} />}
    {diagnosing && <Diagnosis rpc={rpc} onClose={() => setDiagnosing(false)} />}
  </main>
}
