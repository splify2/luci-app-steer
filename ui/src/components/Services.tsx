import { useEffect, useRef, useState } from 'preact/hooks'
import { brand, catalog, matches, type Service } from '../catalog'
import { Chip } from './ui'

export function Services({ selected, onToggle, disabled }: { selected: string[]; onToggle: (id: string) => void; disabled: boolean }) {
  const [query, setQuery] = useState('')
  const [composition, setComposition] = useState<Service | null>(null)
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        search.current?.focus()
      }
    }
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [])
  const term = query.trim()
  const items = term ? catalog.entries.filter(entry => matches(entry, term)) : catalog.entries
  return <section class="su-services">
    <header class="su-section-head"><h3>Плитки сервисов</h3><Chip>splify2-lists · {catalog.version}</Chip></header>
    <label class="su-search">Найти сайт или IP <kbd>Ctrl+K</kbd>
      <input type="search" ref={search} placeholder="youtube.com или IP-адрес" value={query} onInput={e => setQuery(e.currentTarget.value)} />
    </label>
    {term && <p class="su-muted" role="status">{items.length ? `Совпадений: ${items.length}.` : 'В локальном индексе совпадений нет.'} Индекс неполный: это не результат маршрутизации.</p>}
    <div class="su-tiles">{items.map(service => {
      const badge = brand(service)
      const on = selected.includes(service.id)
      return <div key={service.id} class={`su-tile ${on ? 'su-selected' : ''}`}>
        <span class="su-brand" style={{ backgroundColor: badge.color }} aria-hidden="true">{badge.mark}</span>
        <div class="su-tile-text"><strong>{service.name}</strong><small>{service.kind}</small>
          <button type="button" class="su-subtle" aria-label={`Состав: ${service.name}`} aria-pressed={composition?.id === service.id}
            onClick={() => setComposition(composition?.id === service.id ? null : service)}>Состав</button>
        </div>
        <button type="button" class="su-switch" role="switch" aria-label={service.name} aria-checked={on} disabled={disabled}
          onClick={() => onToggle(service.id)}><span /></button>
      </div>
    })}</div>
    {composition && <section class="su-composition" aria-label={`Состав: ${composition.name}`}>
      <header class="su-section-head"><h4>{composition.name} · Состав</h4><button type="button" onClick={() => setComposition(null)}>Закрыть состав</button></header>
      <p class="su-muted">{composition.source} · <code>{composition.file}</code>{composition.count != null ? ` · записей: ${composition.count}` : ''}</p>
      {composition.partial && <p>Показана только проиндексированная часть.</p>}
      {composition.conditions?.length ? <p>Ограничения набора: {composition.conditions.join(', ')}</p> : null}
      {!composition.domains?.length && !composition.prefixes?.length && <p>Записи этого набора не входят в локальный индекс.</p>}
      {!!composition.domains?.length && <div><strong>Домены</strong><ul>{composition.domains.map(x => <li key={x}>{x}</li>)}</ul></div>}
      {!!composition.prefixes?.length && <div><strong>IP / подсети</strong><ul>{composition.prefixes.map(x => <li key={x}>{x}</li>)}</ul></div>}
    </section>}
  </section>
}
