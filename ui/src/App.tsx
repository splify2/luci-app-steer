import {NavItem} from '../vendor/andromeda/components/navigation/NavItem'
import { useEffect, useRef, useState } from 'preact/hooks'
import { RpcError, type Answer, type Caps, type Coexist, type Device, type Diag, type RuntimeOutput, type Snapshot, type SteerRpc } from './rpc'
import { label, who, outputState, selectedDestinations } from './presentation'
import {DnsPage} from './components/DnsPage'
import {dnsModel,dnsOps,dnsProblem,type DnsDraft} from './dns'
import { draftOps } from './draft'
import { Editor, newDraft, type Draft } from './components/Editor'
import { Card, Dialog, ListRow, StatusDot, Toggle } from './components/ui'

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

export function CheckReport({checks}:{checks:Diag['checks']}) {
  const ok=checks.filter(c=>c.verdict==='ok'), notes=checks.filter(c=>c.verdict==='note')
  const issues=checks.filter(c=>c.verdict!=='ok'&&c.verdict!=='note')
  function details(c:Diag['checks'][number],i:number){return <div class="su-check-info" key={i}><strong>{c.what||'Подробности проверки не переданы'}</strong>{c.why&&<p>{c.why}</p>}</div>}
  return <>{!checks.length?<p>Ядро не передало результаты проверок.</p>:issues.length?<section><h3>Требует внимания</h3>{issues.map(details)}</section>:<StatusDot tone="good">Проблем не обнаружено</StatusDot>}
    {!!notes.length&&<section><h3>Советы</h3>{notes.map(details)}</section>}
    {!!ok.length&&<details class="su-advanced"><summary>Всё остальное в порядке ({ok.length})</summary>{ok.map(details)}</details>}</>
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
    {!diag&&!errors.length&&<p role="status">Проверяем подключения…</p>}
    {diag&&<CheckReport checks={diag.checks}/>}
    {devices&&<details class="su-advanced"><summary>Устройства и подключения</summary><ul>{devices.filter(d=>d.id!=='lo').map(d=><li key={d.id}>{d.name||`Интерфейс ${d.id}`} {d.name&&!d.selectable&&<small>({d.id})</small>} · {d.up?'активно':'неактивно'}</li>)}</ul></details>}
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
  const [devices, setDevices] = useState<Device[]>([])
  const [access, setAccess] = useState<boolean>()
  const [removed, setRemoved] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [errorSaving, setErrorSaving] = useState(false)
  const [uncertain,setUncertain] = useState(false)
  const [errors, setErrors] = useState({ snapshot: '', status: '', caps: '' })
  const [dnsDraft,setDnsDraft]=useState<DnsDraft>()
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [order, setOrder] = useState<number[]>()
  const dragged = useRef<number | null>(null)
  const [dropTarget, setDropTarget] = useState<number>()
  const [announcement, announce] = useState('')
  const [editing, setEditing] = useState<Draft>()
  const [filter,setFilter]=useState('')
  const [section, setSection] = useState('Правила')
  const [expanded,setExpanded] = useState(false)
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
    void rpc.devices().then(d=>{if(live())setDevices(d)},()=>{})
    if(rpc.writeAccess) void rpc.writeAccess().then(a=>{if(live())setAccess(a)})
    void rpc.snapshot(ctrl.signal).then(result => { if (live()) { setSnapshot(result); error('snapshot', '') } }, e => error('snapshot', problem(e)))
    return () => { ctrl.abort(); clearTimeout(timer) }
  }, [rpc, generation])

  const reason = coexist?.mode==='readonly_splify2' ? 'установлен splify2 — меняйте правила в нём.'
    : coexist?.mode==='readonly_unverified' ? 'не удалось проверить, установлен ли splify2.'
    : access===false ? 'у вашей учётной записи нет права менять правила.'
    : snapshot?.reason==='legacy_json' ? 'для редактирования нужен файл spec.yaml.'
    : snapshot?.editable===false ? 'версия Steer не поддерживает безопасное редактирование.'
    : caps?.daemon.customSource ? 'Steer использует другой файл конфигурации.'
    : caps?.daemon.available===false ? 'Steer сейчас недоступен.' : ''
  const preview = coexist?.mode==='preview' && snapshot!=null && !reason && !errors.caps
  const writable = preview && snapshot.editable===true && caps?.features?.write===true && access===true
  const editable = preview && !busy
  const rules = snapshot?.rules ?? []
  const original = [...rules.filter(r=>!preview||!removed.includes(r.index)).map(rule=>
    (preview?drafts.find(d=>d.rule.index===rule.index):undefined)??newDraft(rule)), ...(preview?drafts.filter(d=>d.rule.index<0):[])]
  const byId = new Map(original.map(row=>[row.rule.index,row]))
  const ids = [...byId.keys()]
  const current = preview && order ? [...order.filter(id=>byId.has(id)),...ids.filter(id=>!order.includes(id))] : ids
  const dnsChanges=snapshot&&dnsDraft?dnsOps(snapshot,dnsDraft):[]
  const dnsError=dnsDraft&&dnsChanges.length?dnsProblem(dnsDraft,snapshot?.outputs??[]):''
  const dirty =dnsChanges.length+ new Set([...removed,...drafts.map(d=>d.rule.index),...current.filter((id,i)=>id!==ids[i])]).size
  function move(id:number,position:number) {
    if(!editable)return
    const next=moveRule(current,id,position)
    if(next===current)return
    setOrder(next); announce(`${byId.get(id)?.rule.name || 'Правило'}: позиция ${position+1} из ${next.length}.`)
  }
  function endDrag() { dragged.current=null; setDropTarget(undefined) }
  function resetDrafts() { setDnsDraft(undefined); setDrafts([]); setRemoved([]); setOrder(undefined); announce(''); endDrag() }
  function update() {
    setSnapshot(undefined); setCoexist(undefined); setCaps(undefined); setStatus(undefined); setAccess(undefined)
    setEditing(undefined); resetDrafts(); setErrors({snapshot:'',status:'',caps:''}); refresh(i=>i+1)
  }
  function save(d:Draft) {
    if(!editable)return
    const before=rules.find(r=>r.index===d.rule.index)
    if (before?.enabled===undefined && before && d.rule.enabled===true) {
      const rule={...d.rule}; delete rule.enabled; d={...d,rule}
    }
    const isChanged=!before||JSON.stringify(newDraft(before))!==JSON.stringify(d)
    setDrafts(items=>[...items.filter(x=>x.rule.index!==d.rule.index),...(isChanged?[d]:[])])
    setEditing(undefined)
  }
  async function apply() {
    if(!writable||!snapshot||busy||uncertain)return
    setNotice('');setErrorSaving(false);setBusy(true)
    try {
      if(dnsError)throw Error(dnsError)
      const ops=[...dnsChanges,...draftOps(snapshot,drafts,removed,current,devices)]
      if(!ops.length){resetDrafts();return}
      if(new TextEncoder().encode(JSON.stringify(ops)).length>48*1024) throw Error('Черновик слишком большой. Примените изменения несколькими частями.')
      let res
      try { res=await rpc.apply(ops,snapshot.rev) } catch(e) {
        if(e instanceof RpcError && ['unknown','transport','protocol'].includes(e.code)) {
          setUncertain(true); throw Error('Панель не получила подтверждения. Не повторяйте применение до проверки Steer и резервной копии.')
        }
        throw e
      }
      update();setNotice(res.unchanged?'Изменений нет.':res.applied?dnsChanges.length?'Настройки применены.':'Правила применены.':'Правила сохранены, но Steer их пока не применил.')
    } catch(e) {setNotice(problem(e));setErrorSaving(true)} finally {setBusy(false)}
  }
  return <main class={`steer-ui an-root an-backdrop ${preview&&dirty?'su-has-draft':''}`}>
    <button class="su-mobile-nav" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>☰　{section}</button>
    <nav aria-label="Разделы Steer" class={`su-rail an-glass-chrome ${expanded?'expanded':''}`}><b>Steer</b>{['Правила','Выходы','DNS','Диагностика','Настройки'].map((name,i)=><NavItem key={name} active={section===name} label={name} icon={<span aria-hidden="true">{['☷','⇥','◎','◴','⚙'][i]}</span>} count={[current.length,snapshot?.outputs.length,snapshot?.dns.length][i]} onClick={()=>{setExpanded(false);if(name==='Диагностика')setDiagnosing(true);else {setSection(name);setEditing(undefined)}}}/>)}<footer>Ядро steer · {caps?.core.version??'…'}</footer></nav>
    <div class="su-content">{!editing&&<><header class="su-hero">
      <div><p class="su-kicker">STEER / OPENWRT</p><h1>{section}</h1>{section==='Правила'&&<p class="su-muted">Кто, куда и через какое подключение выходит в интернет</p>}</div>
      <div class="su-actions">
        <button type="button" disabled={busy} onClick={()=>{if(!dirty||window.confirm('Отменить несохранённые изменения и обновить правила?')) update()}}>Обновить</button>
        {section==='Правила'&&preview&&<button class="su-primary" type="button" disabled={busy} onClick={()=>setEditing(newDraft({index:Math.min(0,...drafts.map(d=>d.rule.index))-1}))}>+ Правило</button>}
      </div>
    </header>
    {reason&&<aside class="su-banner" role="status">Только просмотр: {reason}</aside>}
    {!!errors.caps&&<p role="alert" class="su-banner">Режим работы не подтверждён: {errors.caps}</p>}
    {notice&&<p class="su-banner" role={errorSaving?'alert':'status'}>{notice}</p>}
    {section==='Настройки'&&<Card><h2>Панель Steer</h2><p>Ядро: {caps?.core.version??'нет данных'}</p><p>{writable?'Изменения применяются только после сохранения черновика.':reason}</p></Card>}
    {section==='Выходы'&&<div class="su-object-grid">{snapshot?.outputs.map(o=>{const state=outputState(status?.find(x=>x.id===o.id));return <Card key={o.id}><h2>{label(o.id,o)}</h2><p><StatusDot tone={state.tone}>{state.text}</StatusDot></p></Card>})}</div>}
    {section==='DNS'&&snapshot&&<DnsPage rpc={rpc} outputs={snapshot.outputs} disabled={!editable} model={preview&&dnsDraft||dnsModel(snapshot)} change={setDnsDraft}/>}
    {section==='Правила'&&<Card>
      <header class="su-section-head"><h2>Порядок правил</h2><StatusDot tone={status?'good':'idle'}>{status?'Steer работает':errors.status?'Нет данных о подключениях':'Проверяем подключения'}</StatusDot></header>
      {!!errors.snapshot&&<p role="alert">{errors.snapshot}</p>}
      {!snapshot&&!errors.snapshot&&<p role="status">Читаем правила…</p>}
      {snapshot&&<label class="su-search"><input type="search" aria-label="Поиск правил" placeholder="Поиск по названию, устройству или выходу" value={filter} onInput={e=>setFilter(e.currentTarget.value)} /></label>}
      {snapshot&&!current.length&&<p>Правил пока нет.</p>}
      {snapshot&&!!current.length&&<>
        <div class="su-row su-columns" aria-hidden="true"><span>№</span><span>Включено</span><span>Правило · кто → что → куда</span><span>Подключение</span><span /></div>
        <ol class="su-rule-list">{current.map((id,position)=>{
          const d=byId.get(id)!, r=d.rule, name=r.name || `Правило №${position+1}`
          const targets=selectedDestinations(r,d.services,snapshot)
          if(d.manual.trim())targets.push({key:'manual',name:'Свой список'})
          for(const u of d.urls.filter(u=>u.enabled&&u.url))targets.push({key:`url:${u.id}`,name:u.label||'Список по URL'})
          const state=outputState(status?.find(x=>x.id===r.out))
          const whoText=who(r,snapshot.clients,devices)
          if(![name,whoText,r.out,label(r.out,snapshot.outputs.find(o=>o.id===r.out)),...targets.map(t=>t.name)].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))return null
          const changed=drafts.includes(d)
          return <ListRow key={id} className={dropTarget===id?'su-drop-target':''} onClick={()=>{if(!busy)setEditing(d)}}
            onDragOver={e=>{if(!editable||dragged.current==null||dragged.current===id)return;e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='move';setDropTarget(id)}}
            onDrop={e=>{if(!editable||dragged.current==null)return;e.preventDefault();move(dragged.current,position);endDrag()}}>
            <div class="su-row-position">{preview&&<span class="su-handle" draggable={editable&&current.length>1} aria-hidden="true" title="Перетащите для изменения порядка"
              onDragStart={e=>{dragged.current=id;e.dataTransfer?.setData('text/plain',name);if(e.dataTransfer)e.dataTransfer.effectAllowed='move'}} onDragEnd={endDrag}>⠿</span>}{position+1}</div>
            <div class="su-row-toggle"><Toggle checked={r.enabled!==false} label={`Включено: ${name}`} disabled={!editable} onToggle={()=>save({...d,rule:{...r,enabled:r.enabled===false}})} /></div>
            <div class="su-rule-name"><button class="su-row-open" type="button" disabled={busy} aria-label={`${preview?'Открыть редактор':'Просмотреть'}: ${name}`} onClick={e=>{e.stopPropagation();setEditing(d)}}>{name}</button>{changed&&<span class="su-dirty-dot" title="Изменено в черновике" />}
              <div class="su-flow"><span title={Array.isArray(r.for)?r.for.join(', '):r.for}>{whoText}</span><span class="su-flow-arrow">→</span>
                <span class="su-flow-targets">{targets.slice(0,5).map(x=>x.mark?<b key={x.key} title={`${x.name} (${x.key})`} aria-label={x.name} style={{background:x.color}}>{x.mark}</b>:<small title={x.key} key={x.key}>{x.name}</small>)}
                  {targets.length>5&&<small title={targets.slice(5).map(x=>x.name).join(', ')}>+{targets.length-5}</small>}{!targets.length&&<small>Нет назначений</small>}</span>
              </div></div>
            <div class="su-row-out">{r.enabled===false?<StatusDot>Выключено</StatusDot>:<><strong title={r.out}>{label(r.out,snapshot.outputs.find(x=>x.id===r.out))}</strong><StatusDot tone={state.tone}>{state.text}</StatusDot></>}</div>
            {preview&&<div class="su-order" onClick={e=>e.stopPropagation()}><div class="su-order-arrows">
              <button type="button" aria-label={`Выше: ${name}`} disabled={!editable||position===0} onClick={()=>move(id,position-1)}>↑</button>
              <button type="button" aria-label={`Ниже: ${name}`} disabled={!editable||position===current.length-1} onClick={()=>move(id,position+1)}>↓</button>
            </div><div class="su-edit-actions"><button aria-label={`Изменить: ${name}`} disabled={!editable} onClick={()=>setEditing(d)}>✎</button><button aria-label={`Удалить: ${name}`} disabled={!editable} onClick={()=>{if(window.confirm(`Удалить «${name}» из черновика?`)){if(id>=0)setRemoved(x=>[...x,id]);setDrafts(x=>x.filter(y=>y.rule.index!==id))}}}>×</button></div><details class="su-order-menu" onClick={e=>e.stopPropagation()}><summary aria-label={`Действия: ${name}`}>⋮</summary><div>
              <button type="button" aria-label={`Переместить выше: ${name}`} disabled={!editable||position===0} onClick={()=>move(id,position-1)}>↑ <span>Выше</span></button>
              <button type="button" aria-label={`Переместить ниже: ${name}`} disabled={!editable||position===current.length-1} onClick={()=>move(id,position+1)}>↓ <span>Ниже</span></button>
              <button type="button" disabled={!editable} onClick={()=>{if(id>=0)setRemoved(x=>[...x,id]);setDrafts(x=>x.filter(y=>y.rule.index!==id))}}>Удалить</button>
            </div></details></div>}
          </ListRow>
        })}</ol>
        {!!filter.trim()&&<p class="su-no-matches">Нет правил по этому запросу. <button onClick={()=>setFilter('')}>Очистить поиск</button></p>}
        <p class="su-muted su-order-hint">Выше — важнее. Правила для конкретного устройства идут перед общими.</p>
      </>}
      <p class="su-sr-only" aria-live="polite">{announcement}</p>
    </Card>}
    {preview&&dirty>0&&<footer class="su-drafts"><div><strong>{dnsChanges.length?'Изменений в черновике':'Изменено правил'}: {dirty}</strong>{!writable&&<p class="su-muted">Сейчас доступен только черновик.</p>}{dnsError&&<p class="su-warning">{dnsError}</p>}{errorSaving&&notice&&<p class="su-warning">{notice}</p>}</div>
      <button type="button" disabled={busy} onClick={()=>{resetDrafts();setNotice('')}}>Отменить</button>
      <button type="button" class="su-primary" disabled={!writable||busy||uncertain||!!dnsError} onClick={()=>void apply()}>{busy?'Применяем…':'Сохранить и применить'}</button>
    </footer>}
    </>}{editing&&<Editor key={editing.rule.index} initial={editing} position={current.indexOf(editing.rule.index)+1} snapshot={snapshot&&dnsDraft&&preview?{...snapshot,dns:dnsDraft.servers}:snapshot??empty} devices={devices} runtime={status??[]} readonly={!editable} onClose={()=>setEditing(undefined)} onDone={save} />}
    {diagnosing&&<Diagnosis rpc={rpc} onClose={()=>setDiagnosing(false)} />}
    </div>
  </main>
}
