import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useState } from 'preact/hooks'
import { catalog } from '../catalog'
import { type Dns, type Rule, type Snapshot } from '../rpc'
import { Chip, Dialog, SegmentedControl } from './ui'
import { Services, ServiceSearch } from './Services'

export const refs = (x?: string | string[]) => Array.isArray(x) ? x : x ? [x] : []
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
  const srs = lists.some(x => x?.srs) || draft.services.some(id => catalogueById.get(id)?.file.includes('.srs.'))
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
      <Choice label="Выход DNS" value={dns.out} options={linkOptions(snapshot.outputs)} onChange={out => changeDns({ out })} />
      <Tokens label="IP сервера (ips)" values={dns.ips ?? []} onChange={ips => changeDns({ ips })} />
      <Tokens label="Bootstrap" values={dns.bootstrap ?? []} onChange={bootstrap => changeDns({ bootstrap })} />
      <label class="su-check"><input type="checkbox" checked={!!dns.fragment} onChange={e => changeDns({ fragment: e.currentTarget.checked })} /> Фрагментация TLS</label>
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

export function Editor({ initial, snapshot, readonly, position, onClose, onDone }: {
  initial: Draft; snapshot: Snapshot; readonly: boolean; position: number; onClose: () => void; onDone: (d: Draft) => void;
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
  const selection = { selected: draft.services, disabled: readonly, onToggle: (id: string) => {
    if (!readonly) setDraft(d => ({ ...d, services: d.services.includes(id) ? d.services.filter(x => x !== id) : [...d.services, id] }))
  } }
  const { rule } = draft
  const patch = (p: Partial<Rule>) => setDraft(d => ({ ...d, rule: { ...d.rule, ...p } }))
  function updateUrl(id: number, patch: Partial<Draft['urls'][number]>) {
    setDraft(d => ({ ...d, urls: d.urls.map(x => x.id === id ? { ...x, ...patch } : x) }))
  }
  return <><Dialog title={rule.index < 0 ? 'Новое правило' : `Правило №${position}`} onClose={onClose}>
    <div class="su-dialog-body">
      <p class="su-muted">{readonly ? 'Только просмотр.' : 'Изменения живут только в этой вкладке. На роутер ничего не записывается.'}</p>
      <fieldset disabled={readonly} class="su-fields">
        <Text label="Название" value={rule.name} onChange={name => patch({ name })} />
        <label class="su-check"><input type="checkbox" checked={rule.enabled !== false} onChange={e => patch({ enabled: e.currentTarget.checked })} /> Включено</label>
      </fieldset>
      <section class="su-step" aria-labelledby="su-what">
        <h3 id="su-what">1. Что</h3>
        <fieldset disabled={readonly}><Tokens label="Списки назначения (to): имена через запятую или all" values={refs(rule.to)} onChange={v => patch({ to: v })} /></fieldset>
        {!!snapshot.lists.length && <p class="su-muted">Списки из конфигурации: {snapshot.lists.map(x => x.id).join(', ')}. Плитки добавляют сервисы к черновику, не заменяя эти ссылки.</p>}
        {!!draft.services.length && <p class="su-muted">Плитки в черновике: {draft.services.map(id => catalogueById.get(id)?.name ?? id).join(', ')}</p>}
        <Services {...selection} onSearch={() => setSearch(true)} />
        <details class="su-source"><summary>Свой список {draft.manual.trim() && <Chip>Есть записи</Chip>}</summary>
          <fieldset disabled={readonly}><Field label="Домены или сети, по записи на строку">
            <textarea rows={5} value={draft.manual} onInput={e => { const manual = e.currentTarget.value; setDraft(d => ({ ...d, manual })) }} />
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
      </section>
      <section class="su-step" aria-labelledby="su-where"><h3 id="su-where">2. Куда</h3>
        <fieldset disabled={readonly}><Choice label="Выход (out)" empty="Выберите выход" value={rule.out} options={snapshot.outputs.map(x => x.id)} onChange={out => patch({ out })} /></fieldset>
      </section>
      <section class="su-step" aria-labelledby="su-who"><h3 id="su-who">3. Для кого</h3>
        <fieldset disabled={readonly}><Tokens label="Группы клиентов (for) через запятую; пусто — LAN" values={refs(rule.for)} onChange={v => patch({ for: v.length ? v : undefined })} /></fieldset>
        {!!snapshot.clients.length && <p class="su-muted">Группы клиентов: {snapshot.clients.map(x => x.id).join(', ')}</p>}
      </section>
      <fieldset disabled={readonly}><Advanced draft={draft} patch={patch} setDraft={setDraft} snapshot={snapshot} /></fieldset>
    </div>
    <footer class="su-dialog-foot"><button type="button" onClick={onClose}>{readonly ? 'Закрыть' : 'Отмена'}</button>
      {!readonly && <button class="su-primary" type="button" onClick={() => onDone(draft)}>Готово · в черновик</button>}</footer>
  </Dialog>{search && <ServiceSearch {...selection} onClose={() => setSearch(false)} />}</>
}
