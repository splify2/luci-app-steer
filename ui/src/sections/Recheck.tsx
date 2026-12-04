import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { rpc, RpcError, type RecheckPreview, type RecheckScope, type RecheckSettings, type RecheckStatus } from '../rpc'
import { canWrite } from '../store'
import type { Tone } from '../model'
import { Block, Btn, Field, Modal, Page, Row, State, Switch, Spin } from '../ui/kit'
import { Select } from '../ui/Select'

const sub = 'ReCheck подбирает и запоминает способ обхода DPI для сайтов, к которым устройства подключаются напрямую через WAN.'
const msg = (e: unknown) => e instanceof Error ? e.message : 'Не удалось выполнить запрос'
const date = (ms: number) => new Date(ms).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const mods = ['Разрез', 'Перестановка', 'Ложный TLS', 'Ложный хост', 'Ложный QUIC', 'Фрагменты IP', 'Разрез QUIC', 'Перестановка QUIC', 'Ложный STUN']
const events: Record<string, [string, Tone]> = {
  'catalog-provider-hint': ['Подсказка для провайдера', 'idle'], 'catalog-global-hint': ['Подсказка из общего каталога', 'idle'],
  'direct-ok': ['Открывается напрямую', 'ok'], 'direct-failed': ['Напрямую не открывается', 'bad'], 'probe-start': ['Подбор обхода', 'idle'],
  'switch-provisional': ['Обход найден', 'ok'], 'switch-confirmed': ['Обход подтверждён', 'ok'], confirmed: ['Обход подтверждён', 'ok'],
  'no-bypass': ['Обход не найден', 'bad'], 'learning-exhausted': ['Подходящего обхода нет', 'bad'],
  'udp-learning-exhausted': ['Подходящего обхода нет', 'bad'], rollback: ['Возврат к прежнему обходу', 'warn'],
}

// One shared snapshot for the rail and page. A late poll must not undo a post-write refresh.
export function useRecheck(active: boolean) {
  const [status, setStatus] = useState<RecheckStatus | null>(null)
  const [error, setError] = useState(''), [missing, setMissing] = useState(false)
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const id = ++generation.current
    try {
      const st = await rpc.recheckStatus()
      if (id === generation.current) { setStatus(st); setMissing(false); setError('') }
    } catch (e) {
      if (id !== generation.current) return
      const absent = e instanceof RpcError && e.code === 'not_installed'
      setMissing(absent); setError(absent ? '' : msg(e)); if (absent) setStatus(null)
    }
  }, [])
  useEffect(() => {
    let stop = false, timer = 0
    const tick = async () => { await refresh(); if (!stop) timer = window.setTimeout(tick, active && !document.hidden ? 5000 : 60000) }
    void tick(); return () => { stop = true; ++generation.current; clearTimeout(timer) }
  }, [active, refresh])
  return { status, error, missing, refresh }
}

export default function Recheck({ data }: { data: ReturnType<typeof useRecheck> }) {
  const { status, missing, error, refresh } = data
  return <Page title="ReCheck" sub={sub}>
    {error && <div class="sr-callout bad" role="alert">{error} <Btn sm onClick={refresh}>Повторить</Btn></div>}
    {missing ? <Block title="ReCheck не установлен на роутере"><p class="sr-block-note">Это отдельный приватный пакет. В состав SteerUI он не входит.</p></Block>
      : status ? <Installed st={status} refresh={refresh} stale={!!error} /> : !error && <Spin />}
  </Page>
}

const toggles = [
  ['strict', 'Строгий режим', 'Если движок недоступен, пакеты в основной очереди не пойдут напрямую'],
  ['persist', 'Хранить изученное на флеше', 'Иначе память очищается при перезагрузке роутера'],
  ['watch_active', 'Проверять загрузки', 'Для проверки нужен хотя бы один адрес'],
  ['catalog_priors', 'Стартовые рекомендации', 'Меняют порядок первых проб, если для сайта ещё нет своего опыта'],
] as const
const limits = [['cache_limit', 'Предел сайтов'], ['family_limit', 'Предел семейств'], ['predict_limit', 'Предел предсказаний']] as const
function Installed({ st, stale, refresh }: { st: RecheckStatus; stale: boolean; refresh: () => Promise<void> }) {
  const [allow, setAllow] = useState({ set: false, forget: false })
  useEffect(() => {
    let stop = false
    const access = (m: 'recheck_set' | 'recheck_forget') => rpc.recheckAccess(m).then(r => r.access === true, () => false)
    Promise.all([access('recheck_set'), access('recheck_forget')]).then(([set, forget]) => { if (!stop) setAllow({ set, forget }) })
    return () => { stop = true }
  }, [])
  const [draft, setDraft] = useState<Partial<RecheckSettings>>({}), [resources, setResources] = useState<string | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [confirm, setConfirm] = useState(false)
  const view = { ...st, ...draft }, dirty = !!Object.keys(draft).length || resources !== null
  const writable = canWrite() && !stale && !busy, disabled = !writable || !allow.set
  function change<K extends keyof RecheckSettings>(key: K, value: RecheckSettings[K]) { setDraft(d => ({ ...d, [key]: value })); setNotice('') }
  async function act(run: () => Promise<unknown>, success: string, reset = false) {
    setBusy(true); setError(''); setNotice('')
    try { await run(); if (reset) { setDraft({}); setResources(null) }; setNotice(success); await refresh() }
    catch (e) { setError(msg(e)); await refresh() } finally { setBusy(false) }
  }
  function save() {
    const list = resources?.split('\n').map(s => s.trim()).filter(Boolean)
    if (limits.some(([k]) => !Number.isInteger(view[k]) || view[k] !== 0 && (view[k] < 16 || view[k] > 2147483647))) { setError('Укажите 0 или целое число от 16 до 2147483647'); return }
    if (list && (list.length > 4 || list.some(x => !/^https:\/\/[A-Za-z0-9:/._~%?=&+@!$'()*,;#-]+$/.test(x) || x.length > 500))) { setError('Допустимо до четырёх HTTPS-адресов длиной до 500 знаков каждый'); return }
    void act(() => rpc.recheckSet({ ...draft, ...(list ? { resources: list } : {}) }), 'Настройки ReCheck сохранены', true)
  }
  const sites = [...st.sites].sort((a,b) => Number(!!b.mods.length)-Number(!!a.mods.length) || Number(b.confirmed)-Number(a.confirmed) || (a.host || a.ips[0]).localeCompare(b.host || b.ips[0]))
  const recent = st.events.filter(e => Object.prototype.hasOwnProperty.call(events, e.kind))
  return <>
    {st.conflict && <p class="sr-callout">Перехват уже включён в splify2. Одновременно может работать только одна служба ReCheck.</p>}
    {error && <p role="alert" class="sr-callout bad">{error}</p>}{notice && <p role="status" class="sr-callout">{notice}</p>}
    <Block title="Служба" note={st.version && `Версия ${st.version}`} actions={<Switch label="Включить ReCheck" on={st.enabled} disabled={disabled || st.conflict && !st.enabled} onChange={enabled => void act(() => rpc.recheckSet({ enabled }), enabled ? 'ReCheck включён' : 'ReCheck выключен')} />}>
      <State tone={st.running ? 'ok' : st.enabled ? 'bad' : 'idle'} text={st.running ? 'Работает' : st.enabled ? 'Включён, но не работает' : 'Выключен'} />
      <Row label="Путь в интернет" hint={`Устройства LAN: ${st.lan_devs || '—'}`}>{[st.wan, st.wan_dev].filter(Boolean).join(' · ') || '—'}</Row>
      <Row label={`Очереди ${st.queue} и ${st.watch_queue}`} hint={st.table ? 'Таблица перехвата активна' : 'Таблица перехвата не активна'}>{st.strict ? 'Строгий режим' : 'Пропуск при сбое'}</Row>
      <div class="sr-rc-metrics">{[[sites.length, 'Изучено целей'], [sites.filter(s => s.mods.length).length, 'С обходом'], [st.queued, 'Первых пакетов проверено'], [st.watched, 'Пакетов под наблюдением']].map(([n, label]) => <div key={label}><b>{n.toLocaleString('ru-RU')}</b><small>{label}</small></div>)}</div>
    </Block>
    <Block title="Изученные цели" count={sites.length} note={st.saved ? `Сохранено ${date(st.saved)}` : undefined}>
      <div class="sr-rc-list">{sites.map(s => <Row key={`${s.host || s.ips[0]}|${s.transport}`} label={s.host || s.ips[0]} hint={`${s.transport} · ${s.ips.join(', ')}${s.until ? ` · помнит до ${date(s.until)}` : ''}`}>
        <span class="sr-small">{s.mods.length ? s.mods.map(k => mods[k] ?? `Вид ${k}`).join(', ') : 'Без обхода'}</span>
        {s.mods.length > 0 && <small><State tone={s.confirmed ? 'ok' : 'warn'} text={s.confirmed ? 'Подтверждён' : 'Пробный обход'} /></small>}
      </Row>)}</div>
      {!sites.length && <p class="sr-block-note">Пока нет изученных целей</p>}
      {(sites.length > 0 || st.saved > 0) && <Btn sm kind="danger" disabled={!writable || !allow.forget} onClick={() => setConfirm(true)}>Забыть изученное</Btn>}
    </Block>
    <Block title="Последние события"><div class="sr-rc-list">{recent.map((e,i) => <Row key={i} label={e.host || e.ip} hint={e.time}><State tone={events[e.kind][1]} text={events[e.kind][0]} /></Row>)}</div>
      {!recent.length && <p class="sr-block-note">Пока нет событий</p>}</Block>
    <Block title="Настройки" note="Сохранение применяет изменения сразу и перезапускает включённую службу">
      <div class="sr-stack"><Field label="Интерфейс WAN"><Select value={view.wan} disabled={disabled} onChange={e => change('wan', e.target.value)}>{[...new Set([view.wan, ...st.interfaces])].map(i => <option key={i} value={i}>{i}</option>)}</Select></Field>
      <div>{toggles.map(([k,label,hint]) => <Row key={k} label={label} hint={hint}><Switch on={view[k]} label={label} disabled={disabled} onChange={v => change(k,v)} /></Row>)}</div>
      <Field label="Метка провайдера" hint="Точная строка из каталога. Пустая метка задаёт общий порядок."><input disabled={disabled} maxLength={256} value={view.catalog_label} onInput={e => change('catalog_label', e.currentTarget.value)} /></Field>
      <Row label="Заменить адреса проверки" hint={`Сохранено: ${st.resource_count} из 4. Адреса скрыты и без замены останутся прежними.`}><Switch label="Заменить адреса проверки" disabled={disabled} on={resources !== null} onChange={on => setResources(on ? '' : null)} /></Row>
      {resources !== null && <Field label="Новые адреса проверки" hint="По одному HTTPS-адресу в строке. Пустое поле при сохранении удалит все адреса."><textarea disabled={disabled} rows={3} value={resources} onInput={e => setResources(e.currentTarget.value)} /></Field>}
      <div class="sr-grid sr-grid-3">{limits.map(([k,label]) => <Field key={k} label={label} hint="0 — без предела, иначе от 16"><input disabled={disabled} type="number" min="0" step="1" value={Number.isNaN(view[k]) ? '' : view[k]} onInput={e => change(k,e.currentTarget.valueAsNumber)} /></Field>)}</div>
      <Btn kind="primary" disabled={disabled || !dirty} onClick={save}>Сохранить настройки</Btn></div>
    </Block>
    <Catalog label={view.catalog_label} />
    {confirm && <Modal title="Забыть изученное?" onClose={() => setConfirm(false)}><p>Все сохранённые результаты будут удалены. Вернуть их нельзя. Включённая служба начнёт обучение заново.</p>
      <div class="sr-modal-actions"><Btn onClick={() => setConfirm(false)}>Отмена</Btn><Btn kind="danger" disabled={!writable || !allow.forget} onClick={() => { setConfirm(false); void act(rpc.recheckForget, 'Изученные цели удалены') }}>Забыть изученное</Btn></div></Modal>}
  </>
}

function Catalog({ label }: { label: string }) {
  const [scope,setScope] = useState<RecheckScope>('TCP'), [query,setQuery] = useState<string | null>(null)
  const [result,setResult] = useState<RecheckPreview | null>(null), [error,setError] = useState(''), [busy,setBusy] = useState(false)
  const preview = async () => {
    setBusy(true); setError('')
    try { setResult(await rpc.recheckCatalog(scope, (query ?? label).trim())) } catch (e) { setError(msg(e)) } finally { setBusy(false) }
  }
  return <Block title="Предпросмотр каталога" note="Без сетевых проверок, запуска службы и сохранения настроек"><div class="sr-stack">
    <Field label="Группа"><Select value={scope} disabled={busy} onChange={e => setScope(e.target.value as RecheckScope)}>{[['TCP','YouTube · интерфейс'],['GV','Google Video · TCP'],['UDP','YouTube · QUIC'],['RKN','Список RKN · только просмотр']].map(([v,n]) => <option key={v} value={v}>{n}</option>)}</Select></Field>
    <Field label="Метка для просмотра"><input disabled={busy} maxLength={256} value={query ?? label} onInput={e => setQuery(e.currentTarget.value)} /></Field>
    <Btn sm disabled={busy} onClick={preview}>Посмотреть</Btn>{error && <p role="alert" class="sr-callout bad">{error}</p>}</div>
    {result && <Modal title={`Рекомендации · ${result.scope}`} onClose={() => setResult(null)}><div class="sr-stack">
      <p>{result.provider_hint ? 'Сначала подсказки для метки провайдера, затем общий порядок' : 'Общий порядок — для этой метки нет подсказки'}</p>
      <p>{result.families.join(' → ') || 'Нет подходящих семейств'}</p>
      <p>Первый базовый рецепт: {result.first_base_recipe ? `${result.first_base_recipe} (${result.first_base_source === 'provider' ? 'по метке провайдера' : 'из общего порядка'})` : 'нет'}. Это подсказка, а не результат проверки.</p>
      <small>Версия источника: {result.revision.slice(0,12)}</small></div></Modal>}
  </Block>
}
