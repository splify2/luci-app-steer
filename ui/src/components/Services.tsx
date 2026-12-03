import { Fragment } from 'preact'
import { useState } from 'preact/hooks'
import { brand, catalog, matches, type Service } from '../catalog'
import { Chip, Dialog } from './ui'

const categoryIds = new Set(['geoblock', 'block', 'news', 'anime', 'porn', 'hodca', 'russia_inside', 'russia_outside', 'ukraine_inside'])
const broad = (entry: Service) => categoryIds.has(entry.id.split(':').at(-1) ?? '')
const services = catalog.entries.filter(entry => entry.kind === 'Домены' && !broad(entry))
const categories = catalog.entries.filter(broad)
const groups = new Map<string, Service[]>()
for (const entry of catalog.entries) {
  if (services.includes(entry) || categories.includes(entry)) continue
  const group = groups.get(entry.source) ?? []
  group.push(entry)
  groups.set(entry.source, group)
}
const groupNames: Record<string, string> = {
  'itdoginfo/allow-domains': 'itdoginfo — наборы SRS',
  'Greeg0ry/b4geoip-forkop': 'b4geoip — подсети сервисов и игр',
}

export type Selection = { selected: string[]; onToggle: (id: string) => void; disabled: boolean }
function Composition({ service }: { service: Service }) {
  return <section class="su-composition" aria-label={`Состав: ${service.name}`}>
    <h4>{service.name} · Состав</h4>
    <p class="su-muted">{service.source} · <code>{service.file}</code>{service.count != null ? ` · записей: ${service.count}` : ''}</p>
    {service.partial && <p>Показана только проиндексированная часть.</p>}
    {service.conditions?.length ? <p>Ограничения набора: {service.conditions.join(', ')}</p> : null}
    {!service.domains?.length && !service.prefixes?.length && <p>Записи этого набора не входят в локальный индекс.</p>}
    {!!service.domains?.length && <div><strong>Домены</strong><ul>{service.domains.map(x => <li key={x}>{x}</li>)}</ul></div>}
    {!!service.prefixes?.length && <div><strong>IP / подсети</strong><ul>{service.prefixes.map(x => <li key={x}>{x}</li>)}</ul></div>}
  </section>
}
function TileGrid({ items, selected, disabled, onToggle }: Selection & { items: Service[] }) {
  const [composition, setComposition] = useState<string>()
  return <div class="su-tiles">{items.map(service => {
    const badge = brand(service)
    const on = selected.includes(service.id)
    const open = composition === service.id
    return <Fragment key={service.id}><div class={`su-tile ${on ? 'su-selected' : ''}`}>
      <span class="su-brand" style={{ backgroundColor: badge.color }} aria-hidden="true">{badge.mark}</span>
      <div class="su-tile-text"><strong>{service.name}</strong><small>{service.kind}</small>
        <button type="button" class="su-subtle" aria-label={`Состав: ${service.name}`} aria-expanded={open}
          onClick={() => setComposition(open ? undefined : service.id)}>Состав</button>
      </div>
      <button type="button" class="su-switch" role="switch" aria-label={service.name} aria-checked={on} disabled={disabled}
        onClick={() => onToggle(service.id)}><span /></button>
    </div>{open && <Composition service={service} />}</Fragment>
  })}</div>
}
export function ServiceSearch({ onClose, ...selection }: Selection & { onClose: () => void }) {
  const [query, setQuery] = useState('')
  const term = query.trim()
  const items = term ? catalog.entries.filter(entry => matches(entry, term)) : []
  return <Dialog title="Найти сайт или IP" className="su-search-dialog" onClose={onClose}>
    <div class="su-dialog-body">
      <label class="su-search">Домен или IP-адрес
        <input type="search" autofocus placeholder="youtube.com или IP-адрес" value={query} onInput={e => setQuery(e.currentTarget.value)} />
      </label>
      <p class="su-muted" role="status">{term && (items.length ? `Совпадений: ${items.length}. ` : 'В локальном индексе совпадений нет. ')}Индекс состава неполный: поиск не проверяет применённый маршрут.</p>
      {items.length > 0 && <TileGrid items={items} {...selection} />}
    </div>
  </Dialog>
}
export function Services({ onSearch, ...selection }: Selection & { onSearch: () => void }) {
  return <section class="su-services">
    <header class="su-section-head"><h4>Сервисы</h4>
      <button type="button" onClick={onSearch}>Найти сайт или IP <kbd>Ctrl+K</kbd></button>
    </header>
    <TileGrid items={services} {...selection} />
    <section class="su-service-section" aria-labelledby="su-categories"><h4 id="su-categories">Категории</h4><TileGrid items={categories} {...selection} /></section>
    <section class="su-service-section" aria-labelledby="su-extra"><header class="su-section-head"><h4 id="su-extra">Дополнительные списки</h4><Chip>splify2-lists · {catalog.version}</Chip></header>
      <p class="su-muted">Готовые наборы каталога по источникам. Недоступный состав не означает, что список пуст.</p>
      {[...groups].map(([source, items]) => {
        const num = items.filter(item => selection.selected.includes(item.id)).length
        return <details class="su-group" key={source}><summary>{groupNames[source] ?? source} <Chip>{num ? `выбрано ${num} из ${items.length}` : items.length}</Chip></summary>
          <TileGrid items={items} {...selection} /></details>
      })}
    </section>
  </section>
}
