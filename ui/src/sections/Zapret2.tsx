import type { ComponentChildren } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { rpc, type Z2AutoMode, type Z2Group, type Z2Item, type Z2Key, type Z2LogEntry, type Z2Mode, type Z2Progress, type Z2Results, type Z2GameVariant, type Z2Status, type Z2Why, RpcError, errText } from '../rpc'
import { Icon } from '../icons'
import { Block, Btn, Field, Page, Row, Spin, State, Switch, askConfirm } from '../ui/kit'
import { Select } from '../ui/Select'
import { feed, startTask, taskFor, taskOpen } from '../ui/tasks'

/* Тест стратегий и автоподбор для zapret2. Режимы, порядок перебора, сайты, сортировка и правила автоподбора —
 * как в Zapret Manager (StressOzz, Apache-2.0). Тест изолирован: каждая стратегия идёт в отдельном nfqws2,
 * в который попадают только соединения проверки с выделенных портов роутера; боевой zapret2 не трогается. */
const sub = 'Роутер сам перебирает стратегии zapret2 на заблокированных сайтах и показывает, какая открывает больше всего у вашего провайдера.'
export const ISOLATION = 'Тест не трогает устройства сети: проверка идёт своим трафиком роутера'
const msg = (e: unknown) => errText(e, 'Не удалось выполнить запрос')
const date = (s: number) => new Date(s * 1000).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const MODES: { v: Z2Mode; label: string }[] = [
  { v: 'v', label: 'Основные стратегии (v)' }, { v: 'flowseal', label: 'Flowseal' }, { v: 'v_flowseal', label: 'Основные + Flowseal' },
  { v: 'youtube', label: 'YouTube' }, { v: 'gvonly', label: 'Только gVideo' }, { v: 'domain', label: 'Ваши сайты' },
  { v: 'custom', label: 'Свои стратегии' }, { v: 'custom_dom', label: 'Свои стратегии на ваших сайтах' }, { v: 'custom_yt', label: 'Свои стратегии на YouTube' },
  { v: 'current', label: 'Текущая настройка' },
]
const MODE_LABEL = Object.fromEntries(MODES.map((m) => [m.v, m.label])) as Record<Z2Mode, string>
const KEY_ORDER: string[] = MODES.map((m) => m.v)
/** Подпись результата: режим и дополнения YouTube — как в списке результатов ZM. */
export function keyLabel(k: Z2Key) {
  const m = /^(youtube|custom_yt)(_ipid)?(?:_gv(\d+))?$/.exec(k)
  if (!m) return MODE_LABEL[k as Z2Mode] ?? k
  return [MODE_LABEL[m[1] as Z2Mode], m[2] ? 'ip_id' : '', m[3] ? `gVideo${m[3]}` : ''].filter(Boolean).join(' · ')
}
const keyRank = (k: string) => { const b = /^(youtube|custom_yt)/.exec(k)?.[1] ?? k; const i = KEY_ORDER.indexOf(b); return i < 0 ? 99 : i }
const YT_MODES: Z2Mode[] = ['youtube', 'custom_yt']
const AUTO_MODES: { v: Z2AutoMode; label: string }[] = [
  { v: 'v_flowseal', label: 'Основные + Flowseal' }, { v: 'v', label: 'Основные (v)' }, { v: 'flowseal', label: 'Flowseal' }, { v: 'youtube', label: 'Только YouTube' },
]
const TIMES = ['01:00', '02:00', '03:00', '04:00', '05:00', '06:00']
const RESULT: Record<string, (e: Z2LogEntry) => string> = {
  applied: (e) => `применена ${e.best}: ${e.best_ok} из ${e.total}, было ${e.cur_ok}`,
  kept: (e) => e.best === e.cur ? `${e.cur} и так лучшая: ${e.best_ok} из ${e.total}` : `оставлена ${e.cur || 'текущая'}: ${e.best ?? 'другие'} не лучше (${e.best_ok} из ${e.total} против ${e.cur_ok})`,
  close: (e) => `${e.best} лучше всего на ${e.best_ok - e.cur_ok} — в пределах погрешности, оставлена ${e.cur || 'текущая'}`,
  ctrl: () => 'сайты открываются и без zapret2, стратегию не меняли',
  nochange: () => 'включено «Не менять стратегию»',
  none: () => 'лучшую определить не удалось, оставлена текущая',
  rollback: (e) => `после применения ${e.best} открылось меньше — вернули ${e.cur || 'прежнюю'}`,
  error: (e) => e.message || 'подбор не удался',
}
const toneOf = (r: string) => r === 'applied' ? 'ok' : r === 'error' || r === 'rollback' ? 'bad' : 'idle'

const Z2_TITLE = { install: 'Установка zapret2', test: 'Тест стратегий zapret2', auto: 'Автоподбор zapret2' } as const
const z2Title = (p: Z2Progress) => p.kind === 'install' && p.update ? 'Обновление zapret2' : Z2_TITLE[p.kind]
/** Ход задания zapret2 → окно задания. Окно открывается только для задания, которое застали идущим. */
function z2Task(p: Z2Progress | null) {
  if (!p?.started) return
  const key = `z2:${p.kind}:${p.started}`
  if (!p.running && !taskOpen(key)) return
  const h = taskFor(key, z2Title(p))
  const log = p.log.filter((l) => !l.startsWith('!! '))
  // Шаг окна — строка ZM «[n/N] имя»; полный журнал («в стратегии», «результат: x из y») — в выводе задания.
  feed(h, log.join('\n'), p.running && p.phase === 'strategy' && p.total ? `${p.outer ? `${p.outer} · ` : ''}[${p.n ?? 0}/${p.total}] ${p.name ?? ''}`
    : p.running ? log.filter((l) => l.startsWith('==> ')).at(-1) : undefined)
  if (p.running) return
  if (p.state === 'failed') h.fail(p.message || 'Не получилось.', p.log.join('\n'))
  else h.done(p.kind === 'install' ? p.message : undefined)
}

export function useZapret2(active: boolean) {
  const [status, setStatus] = useState<Z2Status | null>(null)
  const [error, setError] = useState('')
  const gen = useRef(0)
  const refresh = useCallback(async () => {
    const id = ++gen.current
    try { const s = await rpc.z2Status(); if (id === gen.current) { setStatus(s); setError(''); z2Task(s.progress) } }
    catch (e) { if (id === gen.current) setError(msg(e)) }
  }, [])
  const running = !!status?.progress?.running
  useEffect(() => {
    if (!active) return
    let stop = false, timer = 0
    const tick = async () => { await refresh(); if (!stop) timer = window.setTimeout(tick, document.hidden ? 30000 : running ? 2500 : 15000) }
    void tick(); return () => { stop = true; ++gen.current; clearTimeout(timer) }
  }, [active, running, refresh])
  return { status, error, refresh }
}

export default function Zapret2() {
  const { status: st, error, refresh } = useZapret2(true)
  const [allow, setAllow] = useState(false)
  useEffect(() => { rpc.z2Access().then((r) => setAllow(r.access === true), () => setAllow(false)) }, [])
  return <Page title="Zapret2" sub={sub}>
    {error && <div class="sr-callout bad" role="alert">{error} <Btn sm onClick={refresh}>Повторить</Btn></div>}
    {!st ? !error && <div class="sr-empty"><Spin /></div> : !st.installed ? <Install st={st} allow={allow} refresh={refresh} />
      : st.format !== 'sections' ? <Legacy />
      : <Installed st={st} allow={allow} refresh={refresh} />}
  </Page>
}

function Legacy() {
  return <Block title="Эта сборка zapret2 не подходит">
    <p class="sr-small sr-sec">Здесь zapret2 настраивается одной строкой NFQWS2_OPT (сборка remittor/zapret-openwrt). Подбор работает со сборкой, где каждая стратегия — отдельная секция <span class="sr-mono">config strategy</span>: alex0310/zapret2-openwrt, её же ставит Zapret Manager.</p>
  </Block>
}

function Install({ st, allow, refresh }: { st: Z2Status; allow: boolean; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const p = st.progress?.kind === 'install' ? st.progress : null
  const start = async () => {
    setBusy(true); setErr('')
    try { await rpc.z2Install(); await refresh() } catch (e) { startTask('Установка zapret2').fail(msg(e)); setErr(msg(e)) } finally { setBusy(false) }
  }
  const running = !!p?.running
  return <Block title="Zapret2 не установлен" note="Подбор стратегий работает только с установленным zapret2">
    <div class="sr-stack">
      <p class="sr-small sr-sec">Установка скачает с GitHub сборку zapret2 под ваш роутер (alex0310/zapret2-openwrt — её же ставит Zapret Manager), поставит пакет и запустит службу. Стратегии для перебора уже есть в панели.</p>
      {st.zapret1 && <div class="sr-callout">Установлен zapret первой версии. Он несовместим с zapret2 — сначала удалите его.</div>}
      <div><Btn kind="primary" disabled={!allow || busy || running || st.zapret1 || st.busy} onClick={() => void start()}>{running || busy ? <Spin /> : null}{running ? 'Устанавливаю…' : 'Установить zapret2'}</Btn></div>
      {!allow && <p class="sr-small sr-muted">Нужен вход в LuCI с правом записи.</p>}
      {p && <Progress p={p} />}
      {p?.state === 'failed' && !running && <p class="sr-state bad">{p.message}</p>}
      {err && <p class="sr-state bad" role="alert">{err}</p>}
    </div>
  </Block>
}

function Progress({ p }: { p: NonNullable<Z2Status['progress']> }) {
  const share = p.total ? Math.min(1, (p.n ?? 0) / p.total) : 0
  const last = p.log[p.log.length - 1] ?? ''
  return <div class="sr-z2-progress">
    {p.running && p.total ? <div class="sr-z2-meter" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.n ?? 0} aria-label="Ход теста">
      <span class="accent" style={{ width: `${Math.round(share * 100)}%` }} /></div> : null}
    {p.running && <p class="sr-small">{p.outer ? `${p.outer} · ` : ''}{p.phase === 'strategy' && p.total ? `Стратегия ${p.n} из ${p.total}: ` : ''}<b>{p.phase === 'strategy' ? p.name : last.replace(/^(==>|!!) /, '').trim()}</b></p>}
    <details class="sr-details sr-z2-log">
      <summary><Icon name="chevron" size={14} />Журнал</summary>
      <pre class="sr-mono">{p.log.join('\n')}</pre>
    </details>
  </div>
}

function Installed({ st, allow, refresh }: { st: Z2Status; allow: boolean; refresh: () => Promise<void> }) {
  const cur = (g: Z2Group) => st.groups[g].filter((m) => m.on).map((m) => m.name)
  const main = cur('main'), yt = cur('youtube')
  return <>
    <Block title="Сейчас" note={st.version ? `zapret2 ${st.version}` : undefined}>
      <div>
        <Service st={st} allow={allow} refresh={refresh} />
        <Row label="Основная стратегия" hint={`В переборе: ${st.groups.main.length}`}><span class="sr-mono">{main.join(' + ') || 'не выбрана'}</span></Row>
        <Row label="YouTube" hint={`В переборе: ${st.groups.youtube.length}`}><span class="sr-mono">{[...(st.gvideo_on ? ['steerui_gvideo'] : []), ...yt].join(' + ') || 'не выбрана'}</span></Row>
        {st.game && <Row label="Игры">{st.game.variant ? <span class="sr-mono">{`Gv${st.game.variant}${st.game.xtreme ? ' Xtreme' : ''}`}</span> : <span class="sr-muted">выключены</span>}</Row>}
        <Update st={st} allow={allow} refresh={refresh} />
      </div>
      <SysLog />
    </Block>
    <Test st={st} allow={allow} refresh={refresh} />
    <Results st={st} allow={allow} refresh={refresh} />
    {st.discord !== undefined && <DiscordVoice st={st} allow={allow} refresh={refresh} />}
    {st.game && <Games st={st} allow={allow} refresh={refresh} />}
    <Auto st={st} allow={allow} refresh={refresh} />
    <Exclude allow={allow} busy={st.busy} />
    <Conf allow={allow} busy={st.busy} refresh={refresh} />
  </>
}

/* Служба, обновление, журнал, исключения и конфиг — как в Zapret Manager (_z2_start_task/_stop_task/_restart_task,
 * _z2_upd_avail/_z2_core_update, _z2_log_tail, _z2_exclude_refresh, z2_conf_restore). */
function Service({ st, allow, refresh }: { st: Z2Status; allow: boolean; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [warn, setWarn] = useState(''), [log, setLog] = useState<string[]>([])
  const run = async (action: 'start' | 'stop' | 'restart') => {
    setBusy(action); setErr(''); setWarn(''); setLog([])
    try { const r = await rpc.z2Service(action); setWarn(r.warn ?? ''); await refresh() }
    catch (e) { setErr(msg(e)); if (e instanceof RpcError && e.code === 'service' && e.detail) setLog(e.detail.split('\n')) }
    finally { setBusy('') }
  }
  const off = !allow || !!busy || st.busy
  return <Row label="Служба" hint={st.service ? undefined : 'Не запустится и после перезагрузки, пока не нажмёте «Запустить службу»'}>
    <div class="sr-stack">
      <div class="sr-z2-svc">
        <State tone={st.service ? 'ok' : 'bad'} text={st.service ? 'Работает' : 'Остановлена'} />
        {st.service ? <>
          <Btn sm kind="ghost" disabled={off} onClick={() => void run('restart')}>{busy === 'restart' && <Spin />}Перезапустить</Btn>
          <Btn sm kind="danger" disabled={off} onClick={() => void run('stop')}>{busy === 'stop' && <Spin />}Остановить службу</Btn>
        </> : <Btn sm disabled={off} onClick={() => void run('start')}>{busy === 'start' && <Spin />}Запустить службу</Btn>}
      </div>
      {warn && <p class="sr-state warn">{warn}</p>}
      {err && <p class="sr-state bad" role="alert">{err}</p>}
      {log.length > 0 && <pre class="sr-mono sr-z2-syslog">{log.join('\n')}</pre>}
    </div>
  </Row>
}

function Update({ st, allow, refresh }: { st: Z2Status; allow: boolean; refresh: () => Promise<void> }) {
  const [info, setInfo] = useState<{ latest: string; newer: boolean } | null>(null)
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const p = st.progress?.kind === 'install' ? st.progress : null
  const running = !!p?.running
  const check = async (force: boolean) => {
    setBusy(true); setErr('')
    try { const r = await rpc.z2Latest(force); setInfo({ latest: r.latest, newer: r.newer }) } catch (e) { if (force) setErr(msg(e)) } finally { setBusy(false) }
  }
  useEffect(() => { void check(false) }, [st.version])
  const update = async () => {
    setBusy(true); setErr('')
    try { await rpc.z2Install(true); await refresh() } catch (e) { setErr(msg(e)) } finally { setBusy(false) }
  }
  return <Row label="Обновление" hint={info ? `Последний выпуск: ${info.latest}` : undefined}>
    <div class="sr-stack">
      <div class="sr-z2-svc">
        {running ? <State tone="idle" text="Обновляю…" />
          : info?.newer ? <Btn sm kind="primary" disabled={!allow || busy || st.busy} onClick={() => void update()}>{busy && <Spin />}Обновить до {info.latest}</Btn>
          : <>
            <span class="sr-small sr-muted">{info ? 'Стоит последняя версия' : 'Не проверено'}</span>
            <Btn sm kind="ghost" disabled={busy} onClick={() => void check(true)}>{busy && <Spin />}Проверить</Btn>
          </>}
      </div>
      {p?.update && <Progress p={p} />}
      {p?.update && p.state === 'failed' && !running && <p class="sr-state bad">{p.message}</p>}
      {err && <p class="sr-state bad" role="alert">{err}</p>}
    </div>
  </Row>
}

function SysLog() {
  const [lines, setLines] = useState<string[] | null>(null), [err, setErr] = useState('')
  const load = async () => { setErr(''); try { setLines((await rpc.z2Log()).lines) } catch (e) { setErr(msg(e)) } }
  return <details class="sr-details sr-z2-log" onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) void load() }}>
    <summary><Icon name="chevron" size={14} />Системный журнал zapret2</summary>
    {err ? <p class="sr-state bad">{err}</p> : lines === null ? <Spin />
      : <><pre class="sr-mono">{lines.length ? lines.join('\n') : 'В журнале нет строк zapret2.'}</pre><Btn sm kind="ghost" onClick={() => void load()}>Обновить</Btn></>}
  </details>
}

const domainCount = (t: string) => t.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).length

function Exclude({ allow, busy: jobBusy }: { allow: boolean; busy: boolean }) {
  const [text, setText] = useState<string | null>(null), [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [note, setNote] = useState('')
  const load = async () => {
    setErr('')
    try { const r = await rpc.z2Exclude(); setText(r.text); setSaved(r.text) } catch (e) { setErr(msg(e)) }
  }
  const save = async (a: { text: string } | { fetch: true }) => {
    setBusy(true); setErr(''); setNote('')
    try {
      const r = await rpc.z2ExcludeSet(a)
      setNote(r.warn ?? `Сохранено: ${r.count} ${r.count === 1 ? 'домен' : 'доменов'}${r.restarted ? ', zapret2 перезапущен' : ''}.`)
      await load()
    } catch (e) { setErr(msg(e)) } finally { setBusy(false) }
  }
  const off = !allow || busy || jobBusy
  return <Block title="Исключения" note="Сайты, которые zapret2 не трогает: госуслуги, банки и другие, что ломаются от обхода. Файл zapret_hosts_user_exclude.txt — тот же, что правит Zapret Manager">
    <details class="sr-details" onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open && text === null) void load() }}>
      <summary><Icon name="chevron" size={14} />Список{text !== null ? ` · ${domainCount(text)}` : ''}</summary>
      {text === null ? (err ? <p class="sr-state bad">{err}</p> : <Spin />) : <div class="sr-stack">
        <Field label="Домены" hint="По одному в строке; строки с # — комментарии. Прежний файл сохраняется рядом как .old.">
          <textarea class="sr-mono" rows={8} spellcheck={false} disabled={off} value={text} placeholder={'gosuslugi.ru\nsberbank.ru'}
            onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
        </Field>
        <div class="sr-z2-svc">
          <Btn sm kind="primary" disabled={off || text === saved || !text.trim()} onClick={() => void save({ text })}>{busy && <Spin />}Сохранить</Btn>
          <Btn sm kind="ghost" disabled={off} onClick={() => { void askConfirm('Заменить список исключений списком Zapret Manager с GitHub?', { title: 'Заменить список исключений?', ok: 'Заменить' }).then((ok) => { if (ok) void save({ fetch: true }) }) }}>Взять список Zapret Manager</Btn>
        </div>
        {note && <p class="sr-state ok">{note}</p>}
        {err && <p class="sr-state bad" role="alert">{err}</p>}
      </div>}
    </details>
  </Block>
}

function Conf({ allow, busy: jobBusy, refresh }: { allow: boolean; busy: boolean; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [note, setNote] = useState('')
  const run = async (action: 'default' | 'undo') => {
    const q = action === 'default' ? 'Заменить /etc/config/zapret2 стандартным конфигом Zapret Manager? Ваши стратегии, игры и Discord пропадут; текущий конфиг можно будет вернуть.'
      : 'Вернуть конфиг zapret2, который был до последней замены?'
    if (!(await askConfirm(q, { title: action === 'default' ? 'Заменить конфиг zapret2?' : 'Вернуть прежний конфиг?', ok: action === 'default' ? 'Заменить' : 'Вернуть', danger: action === 'default' }))) return
    setBusy(action); setErr(''); setNote('')
    try {
      const r = await rpc.z2Conf(action)
      setNote(r.warn ?? (action === 'default' ? 'Стандартный конфиг записан.' : 'Прежний конфиг возвращён.') + (r.restarted ? ' zapret2 перезапущен.' : ''))
      await refresh()
    } catch (e) { setErr(msg(e)) } finally { setBusy('') }
  }
  const off = !allow || !!busy || jobBusy
  return <Block title="Конфиг zapret2" note="Если после ручных правок zapret2 работает не так — верните стандартный конфиг Zapret Manager. Заменённый сохраняется, его можно вернуть">
    <div class="sr-stack">
      <div class="sr-z2-svc">
        <Btn sm kind="ghost" disabled={off} onClick={() => void run('default')}>{busy === 'default' && <Spin />}Стандартный конфиг</Btn>
        <Btn sm kind="ghost" disabled={off} onClick={() => void run('undo')}>{busy === 'undo' && <Spin />}Вернуть прежний</Btn>
      </div>
      {note && <p class="sr-state ok">{note}</p>}
      {err && <p class="sr-state bad" role="alert">{err}</p>}
    </div>
  </Block>
}

const count = (text: string) => text.match(/^\s*#/gm)?.length ?? 0
const about = (n: number, per: number) => `около ${Math.max(1, Math.round((n + 1) * per))} мин`

function Test({ st, allow, refresh }: { st: Z2Status; allow: boolean; refresh: () => Promise<void> }) {
  const [mode, setMode] = useState<Z2Mode>('v_flowseal')
  const [ipid, setIpid] = useState(false), [gv, setGv] = useState(''), [base, setBase] = useState('none')
  const [domains, setDomains] = useState(st.domains.join('\n'))
  const [cdomains, setCdomains] = useState((st.custom_domains ?? []).join('\n'))
  const [custom, setCustom] = useState(st.custom)
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const p = st.progress && st.progress.kind !== 'install' ? st.progress : null
  const running = !!p?.running
  const gvs = st.gvideo ?? [], gvOk = gvs.filter((g) => !g.why)
  const yt = YT_MODES.includes(mode), own = mode.startsWith('custom')
  const main = st.groups.main.length, ytn = st.groups.youtube.length, cn = count(custom)
  const hint: Record<Z2Mode, string> = {
    v: `Стратегии основной группы (${main}) на 18 заблокированных сайтах и узлах CDN из набора dpi-checkers. ${about(main, 0.75)}.`,
    flowseal: 'Стратегии Flowseal (zapret-discord-youtube, уже на zapret2) скачиваются с GitHub перед тестом: берётся их профиль для сайтов.',
    v_flowseal: `Сначала стратегии Flowseal, затем основные (${main}) — как «v + Flowseal» в Zapret Manager.`,
    youtube: `Стратегии YouTube (${ytn}) на 32 адресах YouTube и googlevideo. ${about(ytn, 0.5)}.`,
    gvonly: 'Варианты отдельного обхода googlevideo.com из Zapret Manager, переложенные на zapret2. Без основы — каждый один, только на серверах googlevideo.',
    domain: 'Основные и Flowseal на ваших сайтах, до 30. Нужно, когда важен конкретный сайт.',
    custom: 'Ваш список в формате Zapret Manager: строка «#имя», под ней аргументы nfqws2 — каждый с новой строки.',
    custom_dom: 'Ваш список на ваших сайтах. В стратегии со списком сайтов на время теста добавляются ваши домены.',
    custom_yt: 'Ваш список на адресах YouTube, с теми же дополнениями, что у теста YouTube.',
    current: 'Проверяет то, что стоит сейчас, на заблокированных сайтах и YouTube. Ничего не меняет.',
  }
  const extra = yt ? [ipid ? 'ipid' : '', gv === 'all' ? 'gvall' : gv ? `gv${gv}` : ''].filter(Boolean).join(',')
    : mode === 'gvonly' ? [base, base !== 'none' && ipid ? 'ipid' : ''].filter(Boolean).join(',') : ''
  const lines = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)
  const start = async () => {
    setBusy(true); setErr('')
    try {
      await rpc.z2Test({ mode, ...(extra ? { extra } : {}), ...(own ? { custom } : {}),
        ...(mode === 'domain' ? { domains: lines(domains) } : mode === 'custom_dom' ? { domains: lines(cdomains) } : {}) })
      await refresh()
    } catch (e) { setErr(msg(e)) } finally { setBusy(false) }
  }
  const stop = async () => { try { await rpc.z2Stop(); await refresh() } catch (e) { setErr(msg(e)) } }
  const tester = st.tester ? st.tester.nfqws && st.tester.nft : true
  const empty = (mode === 'v' && !main) || (mode === 'youtube' && !ytn) || (own && !cn)
  const locked = !allow || busy || st.busy || !tester
  return <Block title="Тест стратегий" note={ISOLATION}>
    <div class="sr-stack">
      <Field label="Что проверить">
        <Select value={mode} disabled={running} onChange={(e) => { setMode(e.target.value as Z2Mode); setErr('') }}>
          {MODES.map((m) => <option key={m.v} value={m.v}>{m.label}</option>)}
        </Select>
      </Field>
      <p class="sr-small sr-sec">{hint[mode]}</p>
      {(yt || (mode === 'gvonly' && base !== 'none')) && <div>
        <Row label="Маскировка подменных пакетов" hint="ip_id=zero в каждой функции обхода — дополнение ZM «ipid»"><Switch label="Маскировка подменных пакетов" on={ipid} disabled={running} onChange={setIpid} /></Row>
      </div>}
      {yt && <Field label="Отдельный обход googlevideo.com" hint={gvs.length ? 'Вариант gVideo ставится перед каждой стратегией. «Все» — отдельный тест на каждый вариант.' : 'Список вариантов скачается из Zapret Manager при первом тесте с gVideo.'}>
        <Select value={gv} disabled={running} onChange={(e) => setGv(e.target.value)}>
          <option value="">Без gVideo</option>
          {gvs.map((g) => <option key={g.id} value={g.id} disabled={!!g.why}>{g.why ? `gVideo${g.id} — не переносится в zapret2 (${g.why})` : `gVideo${g.id}`}</option>)}
          <option value="all">Все варианты по очереди</option>
        </Select>
      </Field>}
      {mode === 'gvonly' && <Field label="Основа" hint={base === 'none' ? 'Каждый вариант gVideo проверяется один, только на серверах googlevideo.com.' : 'Сравниваются: основа без gVideo и основа с каждым вариантом gVideo.'}>
        <Select value={base} disabled={running} onChange={(e) => setBase(e.target.value)}>
          <option value="none">Без основы</option>
          {st.groups.youtube.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
        </Select>
      </Field>}
      {mode === 'gvonly' && gvs.length > 0 && gvs.length !== gvOk.length && <p class="sr-small sr-muted">Не переносятся в zapret2: {gvs.filter((g) => g.why).map((g) => `gVideo${g.id} (${g.why})`).join(', ')}.</p>}
      {own && <Field label="Свои стратегии" hint="Без кавычек, $, ` и \. До 30 стратегий. Список сохраняется на роутере.">
        <textarea class="sr-mono" rows={6} spellcheck={false} disabled={running} value={custom} placeholder={'#мой вариант\n--payload=tls_client_hello\n--lua-desync=multisplit:pos=1:seqovl=681:seqovl_pattern=blob_stun'} onInput={(e) => setCustom(e.currentTarget.value)} />
      </Field>}
      {(mode === 'domain' || mode === 'custom_dom') && <Field label="Ваши сайты" hint="По одному домену в строке или через запятую, до 30.">
        <textarea class="sr-mono" rows={3} spellcheck={false} disabled={running} value={mode === 'domain' ? domains : cdomains} placeholder={'example.com\nmy.site.ru'}
          onInput={(e) => (mode === 'domain' ? setDomains : setCdomains)(e.currentTarget.value)} />
      </Field>}
      <div class="sr-z2-actions">
        {running
          ? <Btn kind="danger" disabled={!allow} onClick={() => void stop()}>Остановить</Btn>
          : <Btn kind="primary" disabled={locked || empty} onClick={() => void start()}>{busy ? <Spin /> : null}Запустить тест</Btn>}
        {running && <span class="sr-small sr-sec">{p?.kind === 'auto' ? 'Идёт автоподбор' : `Идёт тест: ${keyLabel(p?.key ?? '')}`}. Вкладку можно закрыть.</span>}
      </div>
      {!tester && <p class="sr-small sr-muted">Для теста нужны nfqws2 из пакета zapret2 и nftables.</p>}
      {!allow && <p class="sr-small sr-muted">Нужен вход в LuCI с правом записи.</p>}
      {err && <p class="sr-state bad" role="alert">{err}</p>}
      {p && (p.running || p.state === 'failed') && <Progress p={p} />}
      {p?.state === 'failed' && !p.running && <p class="sr-state bad">{p.message}</p>}
    </div>
  </Block>
}

const SOURCE: Record<string, string> = { catalog: 'набор ZM', custom: 'своя', flowseal: 'Flowseal', gvideo: 'gVideo' }
const WHY: Record<Z2Why, string> = { dns: 'DNS', ip: 'адрес', dpi: 'DPI' }
const WHY_TITLE: Record<Z2Why, string> = { dns: 'Имя не нашлось в DNS', ip: 'Адрес недоступен — обход тут не поможет', dpi: 'Соединение оборвалось или зависло — похоже на блокировку' }
const SKIP: Record<string, (it: Z2Item) => string> = {
  blob: (it) => `Пропущена: нет блоба ${it.detail}`,
  start: (it) => `Пропущена: nfqws2 не принял стратегию${it.detail ? ` (${it.detail})` : ''}`,
  slow: () => 'Пропущена: nfqws2 не успел запуститься за 30 с — роутер слишком медленный для этой стратегии',
  died: () => 'Пропущена: nfqws2 завершился во время проверки',
}

function Results({ st, allow, refresh }: { st: Z2Status; allow: boolean; refresh: () => Promise<void> }) {
  const keys = Object.keys(st.results).sort((a, b) => keyRank(a) - keyRank(b) || a.localeCompare(b))
  const live = st.progress?.running && st.progress.kind !== 'install' ? st.progress.key : undefined
  const [key, setKey] = useState<Z2Key | undefined>(live ?? keys[0])
  useEffect(() => { if (live) setKey(live) }, [live])
  const k = key && keys.includes(key) ? key : keys[0]
  const [res, setRes] = useState<Z2Results | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [ok, setOk] = useState('')
  const stamp = k ? `${st.results[k]?.at}:${st.results[k]?.count}:${st.results[k]?.done}` : ''
  useEffect(() => {
    if (!k) { setRes(null); return }
    let stop = false
    rpc.z2Results(k).then((r) => { if (!stop) setRes(r.results) }, (e) => { if (!stop) setErr(msg(e)) })
    return () => { stop = true }
  }, [k, stamp])
  if (!keys.length || !k) return null
  const apply = async (it: Z2Item) => {
    setBusy(it.name); setErr(''); setOk('')
    try { await rpc.z2Apply({ key: k, name: it.name }); setOk(`Стратегия ${it.name} применена`); await refresh() }
    catch (e) { setErr(msg(e)) } finally { setBusy('') }
  }
  const clear = async () => { try { await rpc.z2Clear(k); setOk(''); await refresh() } catch (e) { setErr(msg(e)) } }
  const ctrl = res?.control?.ok ?? 0
  const now = new Set(res?.current ?? [])
  const running = !!st.progress?.running
  const tested = res ? res.items.filter((x) => !x.probe).length : 0
  const extras = res ? [res.extra?.ipid ? 'ip_id=zero' : '', res.extra?.gv ? `gVideo${res.extra.gv}` : '', res.extra?.base ? (res.extra.base === 'none' ? 'без основы' : `основа ${res.extra.base}`) : ''].filter(Boolean) : []
  const note = res ? [`Проверено ${date(res.at)}`, res.mode !== 'current' ? `${tested} стратегий` : '', `${res.urls} адр.`, ...extras,
    res.stopped ? 'тест остановлен' : !res.done ? 'идёт тест' : ''].filter(Boolean).join(' · ') : undefined
  const all = res?.names ?? []
  let rank = 0
  return <Block title="Результаты" note={note} actions={!running && allow ? <Btn sm kind="ghost" onClick={() => void clear()}>Очистить</Btn> : undefined}>
    <div class="sr-stack">
      {keys.length > 1 && <Field label="Тест">
        <Select value={k} onChange={(e) => { setKey(e.target.value); setOpen(null) }}>
          {keys.map((v) => <option key={v} value={v}>{keyLabel(v)}</option>)}
        </Select>
      </Field>}
      {ok && <p class="sr-state ok" role="status">{ok}</p>}
      {err && <p class="sr-state bad" role="alert">{err}</p>}
      {res?.notes?.map((n) => <p key={n} class="sr-callout">{n}</p>)}
      {!res ? <Spin /> : <div class="sr-z2-list" role="list" aria-label="Стратегии по числу открывшихся сайтов">
        {res.control && <ResultRow plain name="Без обхода" hint="Контрольный замер: те же адреса без zapret2" ok={res.control.ok} total={res.control.total} tone="idle"
          fails={res.control.fail} why={res.control.why} names={all} open={open === '\0'} onToggle={() => setOpen(open === '\0' ? null : '\0')} />}
        {res.items.map((it) => {
          const tone = it.error ? 'bad' : it.ok === it.total ? 'ok' : it.ok > ctrl || it.probe ? 'warn' : 'bad'
          const n = it.error || it.probe ? undefined : ++rank
          return <ResultRow key={it.name} rank={n} best={n === 1} name={it.name} tags={it.tags} hint={it.error ? SKIP[it.error]?.(it) : undefined} ok={it.ok} total={it.total} tone={tone}
            fails={it.error ? [] : it.fail} why={it.why} names={it.probe ? it.names ?? [] : all} error={!!it.error}
            now={!it.probe && now.has(it.name) && (it.source === 'config' || it.source === 'catalog')} tag={it.source ? SOURCE[it.source] : undefined}
            open={open === it.name} onToggle={() => setOpen(open === it.name ? null : it.name)}
            action={!it.probe && !it.error && res.done && allow && res.mode !== 'current' ? <Btn sm disabled={!!busy || running} onClick={() => void apply(it)}>{busy === it.name ? <Spin /> : null}Применить</Btn> : undefined} />
        })}
        {!res.items.length && <p class="sr-block-note">Стратегии ещё не проверены</p>}
      </div>}
    </div>
  </Block>
}

function Chips({ title, hosts, why }: { title: string; hosts: string[]; why?: Record<string, Z2Why> }) {
  if (!hosts.length) return null
  return <div class="sr-z2-chipset">
    <span class="sr-small sr-sec">{title} · {hosts.length}</span>
    <div class="sr-chips">{hosts.map((h) => { const w = why?.[h]; return <span key={h} class={`sr-chip${w ? ` sr-z2-why-${w}` : ''}`} title={w ? WHY_TITLE[w] : undefined}>{h}{w ? <span class="sr-muted"> · {WHY[w]}</span> : null}</span> })}</div>
  </div>
}

function ResultRow({ name, hint, ok, total, tone, fails, why, names, open, onToggle, action, now, error, tag, tags, plain, rank, best }: {
  name: string; hint?: string; ok: number; total: number; tone: 'ok' | 'warn' | 'bad' | 'idle'; fails: string[]; why?: Record<string, Z2Why>; names: string[]
  open: boolean; onToggle: () => void; action?: ComponentChildren; now?: boolean; error?: boolean; tag?: string; tags?: string; plain?: boolean; rank?: number; best?: boolean
}) {
  const share = total ? ok / total : 0
  const failed = new Set(fails), opened = names.filter((h) => !failed.has(h))
  const can = !error && (fails.length > 0 || opened.length > 0)
  return <div class={`sr-z2-row${open ? ' is-open' : ''}${plain ? ' is-ctrl' : ''}`} role="listitem">
    <button type="button" class="sr-z2-head" aria-expanded={can ? open : undefined} disabled={!can} onClick={onToggle}>
      <span class="sr-z2-rank" aria-hidden="true">{rank ?? ''}</span>
      <span class="sr-z2-name"><span class={plain ? 'sr-z2-plain' : 'sr-mono'}>{name}</span>{best && <span class="sr-z2-tag">лучшая</span>}{now && <span class="sr-z2-tag">сейчас</span>}{tag && <span class="sr-z2-tag muted" title={tag === 'набор ZM' ? 'Из набора Zapret Manager для zapret2: в конфиге её нет, при применении добавится' : undefined}>{tag}</span>}{tags && <small class="sr-mono">в стратегии: {tags}</small>}{hint && <small>{hint}</small>}</span>
      {!error && <span class="sr-z2-meter" aria-hidden="true"><span class={tone} style={{ width: `${Math.round(share * 100)}%` }} /></span>}
      <span class="sr-z2-score">{error ? '—' : `${ok} / ${total}`}</span>
    </button>
    {action && <div class="sr-z2-act">{action}</div>}
    {open && can && <div class="sr-z2-fails">
      <Chips title="Не открылись" hosts={fails} why={why} />
      <Chips title="Открылись" hosts={opened} />
    </div>}
  </div>
}

const GAME: { v: Z2GameVariant | 'off'; label: string }[] = [
  { v: 'off', label: 'Выключены' },
  { v: '1', label: 'Gv1 — одна подмена на первые пакеты' },
  { v: '2', label: 'Gv2 — подмены ×10 до 2-го пакета' },
  { v: '3', label: 'Gv3 — подмены ×10 до 3-го пакета' },
  { v: '4', label: 'Gv4 — подмены ×10 до 4-го пакета' },
]
// Игровой режим Zapret Manager (Gv1…Gv4, Xtreme, fake-файл): не тестируется, ставится сразу в боевой zapret2.
function Games({ st, allow, refresh }: { st: Z2Status; allow: boolean; refresh: () => Promise<void> }) {
  const g = st.game!
  const [v, setV] = useState<Z2GameVariant | 'off'>(g.variant ?? 'off')
  const [fake, setFake] = useState(g.fake ?? g.fakes[0] ?? 'stun.bin'), [xt, setXt] = useState(!!g.xtreme)
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [ok, setOk] = useState('')
  useEffect(() => { setV(g.variant ?? 'off'); setXt(!!g.xtreme); if (g.fake) setFake(g.fake) }, [g.variant, g.xtreme, g.fake])
  const dirty = v !== (g.variant ?? 'off') || (v !== 'off' && (xt !== !!g.xtreme || fake !== (g.fake ?? 'stun.bin')))
  const off = !allow || busy || st.busy
  const save = async () => {
    setBusy(true); setErr(''); setOk('')
    try {
      await rpc.z2Game(v === 'off' ? { variant: 'off' } : { variant: v, fake, xtreme: xt })
      setOk(v === 'off' ? 'Игровой режим выключен' : `Включён Gv${v}${xt ? ' Xtreme' : ''}, zapret2 перезапущен`)
      await refresh()
    } catch (e) { setErr(msg(e)) } finally { setBusy(false) }
  }
  return <Block title="Игры" note="Обход для онлайн-игр, как в Zapret Manager: подмена UDP-пакетов на игровых портах и разрезание TCP. Тест его не проверяет: сайты по HTTPS игровой трафик не покажут, проверьте в самой игре.">
    <div class="sr-stack">
      <div class="sr-z2-auto">
        <Field label="Вариант">
          <Select value={v} disabled={off} onChange={(e) => setV(e.target.value as Z2GameVariant | 'off')}>
            {GAME.map((m) => <option key={m.v} value={m.v}>{m.label}</option>)}
          </Select>
        </Field>
        {v !== 'off' && <Field label="Fake-файл">
          <Select value={fake} disabled={off} onChange={(e) => setFake(e.target.value)}>
            {(g.fakes.length ? g.fakes : ['stun.bin']).map((f) => <option key={f} value={f}>{g.missing?.includes(f) ? `${f} · скачается` : f}</option>)}
          </Select>
        </Field>}
      </div>
      {v !== 'off' && g.missing?.includes(fake) && <p class="sr-small sr-sec">{`Файла ${fake} на роутере нет: при применении он скачается из Flowseal или zapret, как в Zapret Manager.`}</p>}
      {v !== 'off' && <div>
        <Row label="Xtreme" hint="Все порты, кроме 443: 80, 88, 444–65535. Для игр на нестандартных портах; нагружает роутер сильнее"><Switch label="Xtreme" on={xt} disabled={off} onChange={setXt} /></Row>
      </div>}
      {v !== 'off' && g.foreign.length > 0 && <p class="sr-small sr-sec">{`Сейчас в zapret2 включены другие игровые профили: ${g.foreign.join(', ')}. На время игрового режима они выключатся, а при его выключении вернутся.`}</p>}
      {allow && <div class="sr-z2-actions">
        <Btn kind="primary" disabled={off || !dirty} onClick={() => void save()}>{busy ? <Spin /> : null}Применить</Btn>
      </div>}
      {ok && <p class="sr-state ok" role="status">{ok}</p>}
      {err && <p class="sr-state bad" role="alert">{err}</p>}
    </div>
  </Block>
}

// Голос Discord идёт по UDP на своих портах — общий обход сайтов его не касается.
function DiscordVoice({ st, allow, refresh }: { st: Z2Status; allow: boolean; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const toggle = async (on: boolean) => {
    setBusy(true); setErr('')
    try { await rpc.z2Discord(on); await refresh() } catch (e) { setErr(msg(e)) } finally { setBusy(false) }
  }
  return <Block title="Голос Discord" note="Подмена первых UDP-пакетов на портах голосовых серверов Discord (STUN и протокол Discord), как профиль discord_udp в Zapret Manager. Сайт и чат Discord идут через общий обход, а голос — только этим профилем. Тест его не проверяет: проверьте звонком.">
    <Row label="Обход для голосовых каналов" hint={busy ? 'Перезапускаю zapret2…' : 'Порты 19294–19344 и 50000–50100. Fake-файл скачается при первом включении'}>
      <Switch label="Обход для голосовых каналов Discord" on={!!st.discord} disabled={!allow || busy || st.busy} onChange={(v) => void toggle(v)} />
    </Row>
    {err && <p class="sr-state bad" role="alert">{err}</p>}
  </Block>
}

function Auto({ st, allow, refresh }: { st: Z2Status; allow: boolean; refresh: () => Promise<void> }) {
  const a = st.auto
  const [time, setTime] = useState(a.time), [mode, setMode] = useState(a.mode)
  const [yt, setYt] = useState(a.youtube), [nochange, setNochange] = useState(a.nochange)
  const [own, setOwn] = useState(!!a.time && !TIMES.includes(a.time))
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [ok, setOk] = useState('')
  const dirty = time !== a.time || mode !== a.mode || yt !== a.youtube || nochange !== a.nochange
  const valid = time === '' || /^([01]?\d|2[0-3]):[0-5]\d$/.test(time)
  const act = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true); setErr(''); setOk('')
    try { await run(); setOk(done); await refresh() } catch (e) { setErr(msg(e)) } finally { setBusy(false) }
  }
  const save = () => void act(() => rpc.z2Auto({ time, mode, youtube: mode !== 'youtube' && yt, nochange }), time ? `Автоподбор каждый день в ${time}` : 'Автоподбор выключен')
  const pick = own ? 'own' : time || 'off'
  const off = !allow || busy
  const last = [a.last_main, a.last_youtube].filter((e): e is Z2LogEntry => !!e)
  return <Block title="Автоподбор по расписанию" note="Провайдеры меняют фильтры. Раз в сутки роутер перебирает стратегии так же изолированно, как тест, и ставит новую, только если она открывает заметно больше текущей: на 5 %, но не меньше чем на 2 сайта.">
    <div class="sr-stack">
      <div class="sr-z2-auto">
        <Field label="Когда">
          <Select value={pick} disabled={off} onChange={(e) => {
            const v = (e.target as HTMLSelectElement).value
            if (v === 'own') { setOwn(true); setTime(time || '04:30') } else { setOwn(false); setTime(v === 'off' ? '' : v) }
          }}>
            <option value="off">Выключен</option>
            {TIMES.map((t) => <option key={t} value={t}>{`Каждый день в ${t}`}</option>)}
            <option value="own">Своё время</option>
          </Select>
        </Field>
        {own && <Field label="Время"><input type="time" class="sr-mono" disabled={off} value={time} onInput={(e) => setTime(e.currentTarget.value)} /></Field>}
        <Field label="Что подбирать">
          <Select value={mode} disabled={off} onChange={(e) => setMode(e.target.value as Z2AutoMode)}>
            {AUTO_MODES.map((m) => <option key={m.v} value={m.v}>{m.label}</option>)}
          </Select>
        </Field>
      </div>
      <div>
        <Row label="Подбирать и стратегию для YouTube" hint="После основной — отдельно на адресах YouTube"><Switch label="Подбирать и стратегию для YouTube" on={mode !== 'youtube' && yt} disabled={off || mode === 'youtube'} onChange={setYt} /></Row>
        <Row label="Не менять стратегию" hint="Автоподбор ничего не трогает, пока включено"><Switch label="Не менять стратегию" on={nochange} disabled={off} onChange={setNochange} /></Row>
      </div>
      <div class="sr-z2-actions">
        <Btn kind="primary" disabled={off || !dirty || !valid} onClick={save}>Сохранить</Btn>
        <Btn disabled={off || st.busy} onClick={() => void act(() => rpc.z2Auto({ run: true }), 'Автоподбор запущен')}>Подобрать сейчас</Btn>
      </div>
      {ok && <p class="sr-state ok" role="status">{ok}</p>}
      {err && <p class="sr-state bad" role="alert">{err}</p>}
      {last.length > 0 && <div>{last.map((e) => <div key={e.kind} class="sr-z2-last"><span class="sr-small sr-sec">Последний запуск · {e.kind === 'main' ? 'основная' : 'YouTube'} · {date(e.at)}</span><State tone={toneOf(e.result)} text={RESULT[e.result]?.(e) ?? e.result} /></div>)}</div>}
      {a.log.length > 1 && <details class="sr-details">
        <summary><Icon name="chevron" size={14} />Журнал автоподбора</summary>
        <div>{[...a.log].reverse().map((e, i) => <Row key={i} label={`${date(e.at)} · ${e.kind === 'main' ? 'основная' : 'YouTube'}`}><span class="sr-small">{RESULT[e.result]?.(e) ?? e.result}</span></Row>)}</div>
      </details>}
    </div>
  </Block>
}
