import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../icons'
import { errText, rpc, type Check, type Diag } from '../rpc'
import { Block, Btn, Page, Seg, State } from '../ui/kit'
import Requests from './Requests'

type Tab = 'checks' | 'names' | 'conns' | 'journal'
const TONE: Record<string, 'bad' | 'warn' | 'ok' | 'idle'> = { fail: 'bad', warn: 'warn', note: 'idle', ok: 'ok' }

/** «Диагностика»: всё, чтобы понять, почему что-то не открывается. */
export default function Diagnostics() {
  const [tab, setTab] = useState<Tab>('checks')
  const [diag, setDiag] = useState<Diag | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true); setErr('')
    try { setDiag(await rpc.diag()) } catch (e) { setErr(errText(e)) }
    setBusy(false)
  }
  useEffect(() => { void run() }, [])
  return (
    <Page title="Диагностика" sub="Исправен ли steer, какие сайты открывают устройства и через что идут соединения">
      <div class="sr-diag-tabs"><Seg full value={tab} onChange={setTab} options={[
        { v: 'checks', label: 'Проверки' }, { v: 'names', label: 'Запросы' }, { v: 'conns', label: 'Соединения' }, { v: 'journal', label: 'Журнал' },
      ]} /></div>
      {tab === 'checks' ? <Health diag={diag} err={err} busy={busy} onRun={() => void run()} /> : tab === 'journal' ? <Journal /> : <Requests key={tab} tab={tab} />}
    </Page>
  )
}

/* ── Здоровье: проблемы первыми, остальное свёрнуто ───────────────────────── */
function Health({ diag, err, busy, onRun }: { diag: Diag | null; err: string; busy: boolean; onRun: () => void }) {
  const [showOk, setShowOk] = useState(false)
  const checks = diag?.checks ?? []
  const order = (c: Check) => ({ fail: 0, warn: 1, note: 2, ok: 3 } as Record<string, number>)[c.verdict] ?? 2
  const sorted = [...checks].sort((a, b) => order(a) - order(b))
  const bad = sorted.filter((c) => c.verdict === 'fail' || c.verdict === 'warn')
  const notes = sorted.filter((c) => c.verdict === 'note')
  const ok = sorted.filter((c) => c.verdict === 'ok')
  const head = !diag ? (err ? ['bad', 'не удалось проверить'] : ['idle', 'проверяю…'])
    : diag.fail ? ['bad', `проблем: ${diag.fail}${diag.warn ? `, предупреждений: ${diag.warn}` : ''}`]
    : diag.warn ? ['warn', `предупреждений: ${diag.warn}`] : ['ok', 'всё в порядке']
  return (
    <Block title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>Проверки<State tone={head[0] as never} text={head[1]} /></span>}
      actions={<Btn sm icon="refresh" disabled={busy} onClick={onRun}>{busy ? 'Проверяю…' : 'Проверить снова'}</Btn>}>
      {err && <div class="sr-callout bad">{err}</div>}
      {[...bad, ...notes].map((c, i) => <CheckRow key={c.id + i} c={c} />)}
      {diag && !bad.length && !notes.length && <p class="sr-small sr-sec">Ни одной проблемы — steer перехватывает трафик, DNS и выходы работают.</p>}
      {ok.length > 0 && (
        <>
          <button type="button" class="sr-more-row" onClick={() => setShowOk(!showOk)}>
            <Icon name={showOk ? 'up' : 'check'} size={14} />{showOk ? 'Свернуть' : `Всё остальное в порядке (${ok.length})`}
          </button>
          {showOk && ok.map((c, i) => <CheckRow key={c.id + i} c={c} />)}
        </>
      )}
    </Block>
  )
}
/* ── Журнал steer ── */
function Journal() {
  const [lines, setLines] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = async () => {
    setBusy(true); setErr('')
    try { setLines((await rpc.journal()).lines) } catch (e) { setErr(errText(e)) }
    setBusy(false)
  }
  useEffect(() => { void load() }, [])
  // Свежие записи внизу — туда и открываем.
  const box = useRef<HTMLPreElement>(null)
  useLayoutEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight }, [lines])
  return (
    <Block title="Журнал ядра" note="Последние 200 строк системного журнала о steer" actions={<Btn sm icon="refresh" disabled={busy} onClick={() => void load()}>{busy ? 'Читаю…' : 'Обновить'}</Btn>}>
      {err && <div class="sr-callout bad" role="alert">{err}</div>}
      {lines !== null && (lines.trim() ? <pre ref={box} class="sr-journal" tabIndex={0} aria-label="Журнал ядра">{lines.trimEnd()}</pre> : <p class="sr-small sr-muted">Записей о steer нет.</p>)}
    </Block>
  )
}

/** Ядро подставляет служебное имя экземпляра (sce71caddf): человеку оно ничего не говорит. */
const plainWhat = (t: string) => t.replace(/^s[0-9a-f]{6,12} — (\S)/, (_, c: string) => c.toUpperCase())

function CheckRow({ c }: { c: Check }) {
  const tone = TONE[c.verdict] ?? 'idle'
  return (
    <div class={`sr-check sr-check-${tone}`}>
      <span class="sr-check-ico"><Icon name={tone === 'ok' ? 'check' : tone === 'idle' ? 'info' : 'shield'} size={16} /></span>
      <div><div class="sr-check-what">{plainWhat(c.what || c.id)}</div>{c.why && <div class="sr-check-why">{c.why}</div>}</div>
    </div>
  )
}
