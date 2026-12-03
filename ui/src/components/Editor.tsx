import {eligible} from '../dns'
import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import { catalog, serviceFor } from '../catalog'
import { type Device, type RuntimeOutput, type Dns, type Rule, type Snapshot } from '../rpc'
import { Card, Chip, SegmentedControl, StatusDot, Toggle } from './ui'
import { Services, ServiceSearch } from './Services'

import { refs, label, outputKind, outputState, selectedDestinations, who } from '../presentation'
export { refs } from '../presentation'
const split = (x: string) => x.split(/[\s,]+/).filter(Boolean)
export type Draft = { rule: Rule; services: string[]; listFields: { proto: string; ports: string; override_port: string }; manual: string; urls: { id: number; label: string; url: string; enabled: boolean }[] }
export function newDraft(rule: Rule): Draft {
  return { rule, services: [], listFields: { proto: '', ports: '', override_port: '' }, manual: '', urls: [] }
}
function Field({ label, children }: { label: string; children: ComponentChildren }) { return <label class="su-field">{label}{children}</label> }
function Choice({ label, value, options, onChange, empty = 'По умолчанию' }: {
  label: string; value?: string | number; options: (string | [string, string])[]; onChange: (v: string) => void; empty?: string;
}) {
  const pairs = options.map(x => typeof x === 'string' ? [x, x] : x)
  if (value != null && !pairs.some(([id]) => id === String(value))) pairs.unshift([String(value), String(value)])
  return <Field label={label}><select value={value == null ? '' : String(value)} onChange={e => onChange(e.currentTarget.value)}>
    <option value="">{empty}</option>{pairs.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
  </select></Field>
}
function Text({ label, value = '', onChange }: { label: string; value?: string; onChange: (v: string) => void }) {
  return <Field label={label}><input value={value} onInput={e => onChange(e.currentTarget.value)} /></Field>
}
function Tokens({ label, values, onChange }: { label: string; values: string[]; onChange: (x: string[]) => void }) {
  // Keep the text as typed while also exposing parsed tokens to the draft.
  const [raw, setRaw] = useState(values.join(', '))
  const canonical = values.join(', ')
  useEffect(() => { setRaw(previous => split(previous).join(', ') === canonical ? previous : canonical) }, [canonical])
  return <Field label={label}><input value={raw} onInput={e => { setRaw(e.currentTarget.value); onChange(split(e.currentTarget.value)) }} /></Field>
}
function portsContain443(ports: (string | number)[]) {
  return ports.some(port => {
    const [lo, hi = lo] = String(port).split('-').map(Number)
    return lo <= 443 && hi >= 443
  })
}
export function ruleWarnings(draft: Draft, snapshot: Snapshot) {
  const { rule } = draft
  const lists = refs(rule.to).map(id => snapshot.lists.find(item => item.id === id))
  const srs = lists.some(x => x?.srs) || draft.services.some(id => catalogueById.get(id)?.file.endsWith('.srs'))
    || draft.urls.some(source => source.enabled && /\.srs(?:[?#]|$)/i.test(source.url))
  const output = snapshot.outputs.find(item => item.id === rule.out)
  const warnings: string[] = []
  if (srs && String(rule.family) === '6') warnings.push('IPv6-only (family: 6) не поддерживается со списками SRS.')
  if (srs && rule.quic === 'block') warnings.push('QUIC: блокировка не поддерживается со списками SRS.')
  if (srs && (rule.torrent === 'block' || rule.torrent === 'direct')) warnings.push('Политики торрент-трафика не поддерживаются со списками SRS.')
  if (rule.on_family_unavailable === 'block' && String(rule.family) !== '6') warnings.push('Блокировать при недоступности семейства можно только при family: 6.')
  if (rule.quic === 'block' && lists.some(x => x?.proto === 'tcp' || (x?.ports?.length && !portsContain443(x.ports))))
    warnings.push('Для блокировки QUIC список должен разрешать UDP и порт 443.')
  if (rule.quic === 'block' && (draft.listFields.proto === 'tcp' || (draft.listFields.ports.trim() && !portsContain443(split(draft.listFields.ports)))))
    warnings.push('Ограничения нового списка не пропускают UDP/443.')
  if ((rule.torrent === 'block' || rule.torrent === 'direct') && (output?.kind === 'block' || (rule.torrent === 'direct' && output?.kind === 'direct')))
    warnings.push('Выбранная политика торрентов несовместима с видом выхода.')
  if (draft.listFields.override_port && (rule.resolve === 'realip' || srs))
    warnings.push('Подмена порта поддерживается только для обычного списка доменов в режиме fakeip.')
  const dns = rule.dns
  if (dns && typeof dns !== 'string' && dns.fragment && dns.url && !/^(tls|https):\/\//i.test(dns.url)) warnings.push('Фрагментация TLS допустима только для DoT и DoH по HTTPS.')
  return warnings
}
const catalogueById = new Map(catalog.entries.map(service => [service.id, service]))

function Advanced({ draft, patch, setDraft, snapshot }: {
  draft: Draft; patch: (p: Partial<Rule>) => void; setDraft: (d: Draft) => void; snapshot: Snapshot;
}) {
  const rule = draft.rule
  const dns = rule.dns && typeof rule.dns === 'object' ? rule.dns : {}
  const dnsKind = typeof rule.dns === 'string' ? 'ref' : rule.dns ? ('servers' in dns ? 'group' : 'inline') : 'inherit'
  const warnings = ruleWarnings(draft, snapshot)
  const changeDns = (p: Partial<Dns>) => patch({ dns: { ...dns, ...p } })
  const linkOptions = (items: { id: string }[]) => items.map(x => x.id)
  return <details class="su-advanced"><summary>Расширенное</summary>
    <div class="su-fields">
      <Tokens label="Идентификаторы списков (to)" values={refs(rule.to)} onChange={v=>patch({to:v})} />
      <Tokens label="Идентификаторы клиентов (for)" values={refs(rule.for)} onChange={v=>patch({for:v})} />
      <Text label="Идентификатор выхода (out)" value={rule.out} onChange={out=>patch({out})} />
      <Choice label="Область (scope)" value={rule.scope} options={ [['global','Глобальное'],['device','Устройство']] } onChange={v => patch({ scope: v || undefined })} />
      <Choice label="Резолвинг (resolve)" value={rule.resolve} options={['fakeip', 'realip']} onChange={v => patch({ resolve: v || undefined })} />
      <Choice label="Семейство IP (family)" value={rule.family} options={ [['both','IPv4 и IPv6'],['4','IPv4'],['6','IPv6']] }
        onChange={v => patch({ family: v === '4' || v === '6' ? Number(v) : v || undefined })} />
      <Choice label="Если семейство недоступно (on_family_unavailable)" value={rule.on_family_unavailable} options={ [['fallback','Запасной путь'],['block','Блокировать']] }
        onChange={v => patch({ on_family_unavailable: v || undefined })} />
      <Choice label="QUIC" value={rule.quic} options={ [['allow','Разрешить'],['block','Блокировать']] } onChange={v => patch({ quic: v || undefined })} />
      <Choice label="Торренты (torrent)" value={rule.torrent} options={ [['allow','По правилу'],['direct','Напрямую'],['block','Блокировать']] }
        onChange={v => patch({ torrent: v || undefined })} />
    </div>
    <p class="su-muted">Область «Устройство» имеет приоритет над глобальной. Если режим резолвинга не задан, он наследуется из общего DNS.</p>
    <p class="su-muted">Со списками SRS ядро не поддерживает IPv6-only, блокировку QUIC и отдельную обработку торрентов. QUIC здесь — только UDP/443. Политика недоступного семейства относится к IPv6-only.</p>
    {warnings.length > 0 && <ul class="su-warnings" aria-label="Несовместимые настройки">{warnings.map(w => <li key={w}>{w}</li>)}</ul>}
    <h4>DNS для правила</h4>
    <SegmentedControl label="Вариант DNS" value={dnsKind} options={ [['inherit','Наследовать'],['ref','Именованный сервер / группа'],['inline','Свой сервер'],['group','Своя группа']] }
      onChange={v => { if (v !== dnsKind) patch({ dns: v === 'ref' ? (snapshot.dns[0]?.id ?? '') : v === 'inline' ? {} : v === 'group' ? { servers: [] } : undefined }) }} />
    {dnsKind === 'ref' && (snapshot.dns.length > 0
      ? <Choice label="Имя апстрима" value={rule.dns as string} options={linkOptions(snapshot.dns)} onChange={v => patch({ dns: v })} />
      : <Text label="Имя апстрима" value={rule.dns as string} onChange={v => patch({ dns: v })} />)}
    {dnsKind === 'inline' && <div class="su-fields">
      <Text label={dns.urlRedacted ? 'URL (часть адреса скрыта)' : 'URL'} value={dns.url} onChange={v => changeDns({ url: v, urlRedacted: undefined })} />
      <Choice label="Выход DNS" value={dns.out} options={linkOptions(snapshot.outputs.filter(eligible))} onChange={out => changeDns({ out })} />
      <Tokens label="IP сервера (ips)" values={dns.ips ?? []} onChange={ips => changeDns({ ips })} />
      <Tokens label="Bootstrap" values={dns.bootstrap ?? []} onChange={bootstrap => changeDns({ bootstrap })} />
      <label class="su-check"><input type="checkbox" disabled={!dns.fragment && !/^(tls|https):/.test(dns.url??'')} checked={!!dns.fragment} onChange={e => changeDns({ fragment: e.currentTarget.checked })} /> Фрагментация TLS</label>
    </div>}
    {dnsKind === 'group' && <div class="su-fields">
      <Tokens label="Серверы (в порядке выбора)" values={dns.servers ?? []} onChange={servers => changeDns({ servers })} />
      <Choice label="Режим группы DNS" value={dns.mode} options={['failover','race']} onChange={mode => changeDns({ mode })} />
    </div>}
    <h4>Ограничения списка назначения</h4>
    <p class="su-muted">Порты и подмена порта относятся к списку, а не к правилу. Общие списки не меняются.</p>
    {refs(rule.to).map(id => {
      const x = snapshot.lists.find(item => item.id === id)
      return x && (x.proto || x.ports || x.override_port) ? <p key={id}><strong>{id}</strong> · {x.proto || 'both'} · порты: {x.ports?.join(', ') || 'все'}
        {x.override_port != null && ` · подмена: ${x.override_port}`}</p> : null
    })}
    <div class="su-fields">
      <Choice label="Протокол нового списка (proto)" value={draft.listFields.proto} options={['tcp','udp','both']}
        onChange={proto => setDraft({ ...draft, listFields: { ...draft.listFields, proto } })} />
      <Text label="Порты нового списка (ports)" value={draft.listFields.ports}
        onChange={ports => setDraft({ ...draft, listFields: { ...draft.listFields, ports } })} />
      <Text label="Подмена порта нового списка (override_port)" value={draft.listFields.override_port}
        onChange={override_port => setDraft({ ...draft, listFields: { ...draft.listFields, override_port } })} />
    </div>
    {snapshot.outputs.find(x => x.id === rule.out)?.on_fail && <p class="su-muted">При отказе выхода (on_fail): {snapshot.outputs.find(x => x.id === rule.out)?.on_fail}. Это настройка выхода.</p>}
  </details>
}

export function Editor({ initial, snapshot, devices, runtime, readonly, position, onClose, onDone }: {
  initial: Draft; snapshot: Snapshot; devices: Device[]; runtime: RuntimeOutput[]; readonly: boolean; position: number; onClose: () => void; onDone: (d: Draft) => void;
}) {
  const [draft, setDraft] = useState(initial)
  const [search, setSearch] = useState(false)
  useLayoutEffect(() => {
    const listen = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearch(true)
      }
    }
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [])
  const { rule } = draft
  const patch = (p: Partial<Rule>) => setDraft(d => ({ ...d, rule: { ...d.rule, ...p } }))
  const destinations = selectedDestinations(rule, draft.services, snapshot)
  const selected = [...new Set(destinations.flatMap(d => d.service ? [d.service] : []))]
  const selection = { selected, disabled: readonly, onToggle: (id: string) => {
    if (readonly) return
    setDraft(d => {
      const to = refs(d.rule.to), linked = to.filter(ref=>serviceFor(ref,snapshot.lists)?.id===id)
      if (linked.length) return { ...d, rule:{ ...d.rule, to:to.filter(ref=>!linked.includes(ref)) }, services:d.services.filter(x=>x!==id) }
      if (d.services.includes(id)) return { ...d, services:d.services.filter(x=>x!==id) }
      const configured = snapshot.lists.find(x=>serviceFor(x.id,snapshot.lists)?.id===id)
      const remaining = to.filter(x=>x!=='all')
      return { ...d, rule:{ ...d.rule, to:configured ? [...remaining,configured.id] : remaining }, services:configured ? d.services : [...d.services,id] }
    })
  } }
  const [peopleMode,setPeopleMode] = useState<'all'|'pick'>(refs(initial.rule.for).some(x=>x!=='lan')?'pick':'all')
  const whoText = who(rule,snapshot.clients,devices)
  const needsPeople = peopleMode === 'pick' && !refs(rule.for).some(x => x !== 'lan')
  const needsTarget = !refs(rule.to).length && !draft.services.length && !draft.manual.trim() && !draft.urls.some(x=>x.enabled&&x.url.trim())
  const nameTooLong = rule.name !== initial.rule.name && new TextEncoder().encode(rule.name ?? '').length > 31
  const nameHasQuote = rule.name !== initial.rule.name && rule.name?.includes('"')
  const cannotFinish = needsPeople || needsTarget || !rule.out || nameTooLong || nameHasQuote
  const outText = label(rule.out,snapshot.outputs.find(x=>x.id===rule.out))
  const selectedNames = [...destinations.map(x=>x.name), ...(draft.manual.trim()?['Свой список']:[]), ...draft.urls.filter(x=>x.enabled&&x.url).map(x=>x.label||'Список по URL')]
  function updateUrl(id: number, patch: Partial<Draft['urls'][number]>) {
    setDraft(d => {
      const urls = d.urls.map(x => x.id === id ? { ...x, ...patch } : x)
      return { ...d, urls, rule: urls.some(x=>x.enabled&&x.url.trim()) && refs(d.rule.to).includes('all') ? { ...d.rule, to:undefined } : d.rule }
    })
  }
  const displayTitle = rule.index < 0 ? 'Новое правило' : `Правило №${position}`
  return <><section aria-label={displayTitle} class="su-editor-page"><button onClick={onClose}>← К правилам</button><h1>{displayTitle}</h1><Card><div class="su-editor-title">
    <input aria-label="Название" placeholder={displayTitle} value={rule.name ?? ''} disabled={readonly} onInput={e=>patch({name:e.currentTarget.value})} />
    <div class="su-editor-toggle"><span>Включено</span><Toggle checked={rule.enabled!==false} label="Правило включено" disabled={readonly} onToggle={()=>patch({enabled:rule.enabled===false})} /></div>
  </div></Card>
    <div class="su-dialog-body">
      <div class="su-summary"><strong>{selectedNames.join(', ') || 'Нет назначений'}</strong> → <strong>{outText}</strong> {needsPeople?'· выберите устройства':whoText==='Все устройства'?'для всех устройств':`для: ${whoText}`}</div>
      <Card className="su-step">
        <h3 id="su-what">1. Что</h3>
        <div class="su-pills" aria-label="Выбранные назначения">{destinations.map(d=><span class="su-pill" key={d.key}>
          {d.mark && <b style={{background:d.color}}>{d.mark}</b>}{d.name}{!readonly&&<button type="button" aria-label={`Убрать: ${d.name}`} onClick={()=>{
            if (draft.services.includes(d.key)) setDraft(x=>({...x,services:x.services.filter(y=>y!==d.key)}))
            else patch({to:refs(rule.to).filter(x=>x!==d.key)})
          }}>×</button>}</span>)}
          {draft.manual.trim() && <span class="su-pill">Свой список{!readonly&&<button type="button" aria-label="Убрать свой список" onClick={()=>setDraft(d=>({...d,manual:''}))}>×</button>}</span>}
          {draft.urls.filter(x=>x.enabled&&x.url).map(x=><span class="su-pill" key={x.id}>{x.label||'Список по URL'}{!readonly&&<button type="button" aria-label={`Убрать: ${x.label||'Список по URL'}`} onClick={()=>updateUrl(x.id,{enabled:false})}>×</button>}</span>)}
        </div>
        <div class="su-filter"><button type="button" disabled={readonly} aria-pressed={refs(rule.to).includes('all')} onClick={()=>setDraft(x=>({...x,rule:{...x.rule,to:refs(x.rule.to).includes('all')?[]:'all'},services:[],manual:'',urls:x.urls.map(u=>({...u,enabled:false}))}))}>Весь трафик</button>
          {snapshot.lists.filter(x=>!serviceFor(x.id,snapshot.lists)&&!refs(rule.to).includes(x.id)).slice(0,12).map(x=><button type="button" key={x.id} disabled={readonly} onClick={()=>patch({to:[...refs(rule.to).filter(x=>x!=='all'),x.id]})}>+ {label(x.id,x)}</button>)}
        </div>
        <Services {...selection} onSearch={() => setSearch(true)} />
        <details class="su-source"><summary>Свой список {draft.manual.trim() && <Chip>Есть записи</Chip>}</summary>
          <fieldset disabled={readonly}><Field label="Домены или сети, по записи на строку">
            <textarea rows={5} value={draft.manual} onInput={e => { const manual = e.currentTarget.value; setDraft(d => ({ ...d, manual, rule: manual.trim() && refs(d.rule.to).includes('all') ? {...d.rule,to:undefined} : d.rule })) }} />
          </Field></fieldset>
          <p class="su-muted">Это записи черновика. Steer принимает такие записи из файлов, а не как domains/prefixes внутри правила.</p>
        </details>
        <details class="su-source"><summary>Свои списки по URL {draft.urls.length > 0 && <Chip>{draft.urls.length}</Chip>}</summary>
          <fieldset disabled={readonly}>
            {draft.urls.map((source, i) => <div class="su-source-row" key={source.id}>
              <Text label={`Название списка ${i + 1}`} value={source.label} onChange={label => updateUrl(source.id, { label })} />
              <Field label={`HTTPS-адрес списка ${i + 1}`}><input type="url" value={source.url} onInput={e => updateUrl(source.id, { url: e.currentTarget.value })} /></Field>
              <label class="su-check"><input type="checkbox" checked={source.enabled} onChange={e => updateUrl(source.id, { enabled: e.currentTarget.checked })} /> Включён</label>
              <button type="button" aria-label={`Удалить URL ${i + 1}`} onClick={() => setDraft(d => ({ ...d, urls: d.urls.filter(x => x.id !== source.id) }))}>Удалить</button>
            </div>)}
            <button type="button" onClick={() => setDraft(d => ({ ...d,
              urls: [...d.urls, { id: Math.max(0, ...d.urls.map(x => x.id)) + 1, label: '', url: '', enabled: true }] }))}>Добавить URL</button>
          </fieldset>
          <p class="su-muted">URL сохраняются только в черновике. Панель не скачивает и не проверяет эти адреса.</p>
        </details>
      </Card>
      <Card className="su-step"><h3 id="su-where">2. Куда</h3>
        <div class="su-outputs" role="group" aria-label="Выходы">{snapshot.outputs.map(x=>{
          const state = outputState(runtime.find(r=>r.id===x.id))
          return <button class="su-output" type="button" title={x.id} aria-pressed={rule.out===x.id} disabled={readonly} key={x.id} onClick={()=>patch({out:x.id})}>
            <strong>{label(x.id,x)}</strong><small>{outputKind(x.kind)}</small><StatusDot tone={state.tone}>{state.text}</StatusDot>
          </button>
        })}</div>
        {rule.out && outputState(runtime.find(x=>x.id===rule.out)).tone==='bad' && <p class="su-warning">Этот выход недоступен. Его можно выбрать, но маршрут может не работать.</p>}
      </Card>
      <Card className="su-step"><h3 id="su-who">3. Для кого</h3>
        <SegmentedControl label="Для кого" value={peopleMode} options={ [['all','Все устройства'],['pick','Выбрать']] } disabled={readonly}
          onChange={mode=>{setPeopleMode(mode);if(mode==='all') patch({for:undefined})}} />
        {peopleMode==='pick' && <div class="su-filter" aria-label="Группы и устройства">{[...snapshot.clients.filter(c=>c.id!=='lan'),...devices.filter(d=>d.selectable&&!snapshot.clients.some(c=>c.id===d.id))].map(x=>{
          const active=refs(rule.for).includes(x.id)
          return <button type="button" key={x.id} title={x.id} aria-pressed={active} disabled={readonly} onClick={()=>patch({for:active?refs(rule.for).filter(i=>i!==x.id):[...refs(rule.for).filter(i=>i!=='lan'),x.id]})}>{label(x.id,x)}</button>
        })}{!snapshot.clients.length&&!devices.some(d=>d.selectable)&&<p class="su-muted">Групп и отдельных устройств пока нет.</p>}</div>}
      </Card>
      <fieldset disabled={readonly}><Advanced draft={draft} patch={patch} setDraft={setDraft} snapshot={snapshot} /></fieldset>
    </div>
    <footer class="su-dialog-foot">{!readonly && cannotFinish && <small class="su-warning">{nameHasQuote?'Уберите двойные кавычки из названия.':nameTooLong?'Сократите название (не больше 31 байта).':needsTarget?'Выберите, какой трафик обрабатывает правило.':!rule.out?'Выберите выход.':'Выберите группу или устройство.'}</small>}<button type="button" onClick={onClose}>{readonly ? 'Закрыть' : 'Отмена'}</button>
      {!readonly && <button class="su-primary" type="button" disabled={cannotFinish} onClick={() => onDone(draft)}>Готово</button>}</footer>
  </section>{search && <ServiceSearch {...selection} onClose={() => setSearch(false)} />}</>
}
