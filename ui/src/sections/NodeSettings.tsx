/* steer 2.5.0: параметры узлов живут в самом файле подписки, а не в спеке (docs/rpc-v2.md, раздел 2.5.0).
 * Здесь: почему узлы пропущены, признаки узлов Hysteria2 и точечная правка локального файла узлов. */
import { useEffect, useState } from 'preact/hooks'
import { hasMethod, rpc, RpcError, type Json, type NodeProfile, type NodeSettings as NS, type PatchOp, errText } from '../rpc'
import { canWrite, getStore, load, setFlash } from '../store'
import { forgetNodes, useNodes } from '../nodes'
import { plural } from '../model'
import { Btn, Field, Group, Row, Seg, Switch } from '../ui/kit'
import { Select } from '../ui/Select'


/** Сколько узлов ядро отбросило и почему. Значения неизвестного flow ядро не раскрывает, их и не показываем. */
export function SkippedNodes({ name, on }: { name: string; on: boolean }) {
  const list = useNodes(name, on)
  if (!list || list.ok === false) return null
  const reasons = list.skipped_reasons ?? []
  const skipped = list.skipped ?? 0
  const hy = (list.nodes ?? []).filter((n) => n.type === 'hysteria2')
  if (!skipped && !hy.length) return null
  return (
    <div class="sr-nodes-note">
      {skipped > 0 && (
        <>
          <div class="sr-small">Пропущено {skipped} {plural(skipped, 'узел', 'узла', 'узлов')} подписки</div>
          {reasons.map((r, i) => (
            <div key={i} class="sr-small sr-muted">{r.reason} · {r.count}{r.example ? ` · например «${r.example}»` : ''}</div>
          ))}
          {(list.skipped_other ?? 0) > 0 && <div class="sr-small sr-muted">Другие причины · {list.skipped_other}</div>}
        </>
      )}
      {hy.length > 0 && (
        <div class="sr-small sr-muted sr-mono">
          {hy.slice(0, 6).map((n) => [n.name, n.hop && 'прыжки портов', n.obfs && n.obfs !== 'plain' && n.obfs, n.pinned && 'pin', n.insecure && 'без проверки сертификата'].filter(Boolean).join(' · ')).join('\n')}
        </div>
      )}
    </div>
  )
}

type Edit = { path: (string | number)[]; value: Json | undefined }
const get = (o: Json | undefined, path: (string | number)[]): Json | undefined => path.reduce<Json | undefined>((x, k) => (x && typeof x === 'object' ? (x as Record<string, Json>)[k as never] : undefined), o)
const isHy = (p: NodeProfile) => 'ports' in p || 'hopInterval' in p || 'congestion' in p || 'pinSHA256' in p || 'lazy' in p || !('streamSettings' in p)

/** Точечная правка локального файла узлов. Пишем отдельно от черновика спеки: у файла своя ревизия. */
export function NodeSettings({ name, protocol, pending }: { name: string; protocol: string; pending: boolean }) {
  const w = canWrite()
  const [ns, setNs] = useState<NS | null>(null)
  const [err, setErr] = useState('')
  const [edits, setEdits] = useState<Edit[]>([])
  const [busy, setBusy] = useState(false)
  const [n, setN] = useState(0)
  useEffect(() => {
    if (pending || !hasMethod('node_settings') || !['vless', 'hysteria2'].includes(protocol)) return
    let live = true
    setNs(null); setErr(''); setEdits([])
    rpc.nodeSettings(name).then((r) => { if (live) setNs(r) }, (e) => { if (live) setErr(errText(e)) })
    return () => { live = false }
  }, [name, protocol, pending, n])
  if (pending) return <p class="sr-small sr-muted">Параметры узлов можно будет менять после применения: файл подписки ещё не записан.</p>
  if (!hasMethod('node_settings') || !['vless', 'hysteria2'].includes(protocol)) return null
  if (err) return <p class="sr-small sr-muted">Параметры узлов недоступны: {err}</p>
  if (!ns) return null
  if (!ns.editable) return <p class="sr-small sr-muted">Параметры узлов задаёт подписка. Править можно только локальный файл узлов в формате Xray JSON или ссылки hy2://.</p>
  const profiles = ns.profiles ?? []
  if (!profiles.length) return null

  /* Правка применяется ко всем профилям файла: у панели подписки они обычно одинаковые. */
  const cur = (path: (string | number)[]) => {
    const e = [...edits].reverse().find((x) => x.path.join('\0') === path.join('\0'))
    return e ? e.value : get(profiles[0], path)
  }
  const put = (path: (string | number)[], value: Json | undefined) => setEdits((x) => [...x.filter((e) => e.path.join('\0') !== path.join('\0')), { path, value }])
  const save = async () => {
    const st = getStore()
    if (!ns.rev || !ns.path || !st.state?.rev) return
    const patch: PatchOp[] = profiles.flatMap((_, i) => edits.map((e) => e.value === undefined ? { op: 'del' as const, path: [i, ...e.path] } : { op: 'set' as const, path: [i, ...e.path], value: e.value }))
    setBusy(true)
    try {
      await rpc.nodeApply(st.state.rev, { path: ns.path, rev: ns.rev, patch })
      forgetNodes(name); setFlash('Параметры узлов записаны'); setEdits([]); setN((k) => k + 1); await load()
    } catch (e) {
      setErr(e instanceof RpcError && e.code === 'conflict' ? 'файл узлов изменился, перечитал его, повторите правку' : errText(e))
      setN((k) => k + 1)
    } finally { setBusy(false) }
  }
  const hy = isHy(profiles[0])
  const count = profiles.length
  return (
    <div class="sr-form">
      <p class="sr-small sr-muted">Файл /etc/steer/{ns.path} · {count} {plural(count, 'профиль', 'профиля', 'профилей')}. Изменения пишутся во все профили файла сразу.</p>
      {hy ? <HyFields cur={cur} put={put} w={w} /> : <VlessFields cur={cur} put={put} w={w} />}
      {w && <div><Btn sm kind="primary" disabled={!edits.length || busy} onClick={() => void save()}>{busy ? 'Записываю…' : 'Записать в файл узлов'}</Btn></div>}
    </div>
  )
}

type FProps = { cur: (p: (string | number)[]) => Json | undefined; put: (p: (string | number)[], v: Json | undefined) => void; w: boolean }
const s = (v: Json | undefined) => (v === undefined || v === null ? '' : String(v))
const range = /^\d+(-\d+)?$/

function NumOrRange({ label, hint, path, cur, put, w }: FProps & { label: string; hint?: string; path: (string | number)[] }) {
  const v = s(cur(path))
  return (
    <Field label={label} hint={hint}>
      <input disabled={!w} value={v} placeholder="как в Xray" style={{ fontVariantNumeric: "tabular-nums" }} onInput={(e) => {
        const t = (e.target as HTMLInputElement).value.trim()
        if (!t) put(path, undefined); else if (range.test(t)) put(path, /^\d+$/.test(t) ? Number(t) : t)
      }} />
    </Field>
  )
}

function VlessFields({ cur, put, w }: FProps) {
  const x = ['streamSettings', 'xhttpSettings']
  const net = s(cur(['streamSettings', 'network']))
  const xmux = cur([...x, 'xmux'])
  const xmuxOff = xmux !== undefined && xmux !== null && typeof xmux === 'object' && Number((xmux as Record<string, Json>).maxConcurrency) === 1 && Number((xmux as Record<string, Json>).maxConnections ?? 0) === 0
  return (
    <>
      <Group label="UDP через узел">
        <Seg full disabled={!w} value={s(cur(['packetEncoding'])) || 'auto'} onChange={(v) => put(['packetEncoding'], v === 'auto' ? undefined : v === 'none' ? '' : v)}
          options={[{ v: 'auto', label: 'Как в Xray' }, { v: 'xudp', label: 'XUDP' }, { v: 'none', label: 'Без XUDP' }]} />
      </Group>
      {(net === 'xhttp' || net === 'splithttp') && (
        <>
          <Row label="Общие соединения HTTP/2" hint="Несколько сеансов в одном соединении, как xmux в Xray. Включено по умолчанию">
            <Switch disabled={!w} label="xmux" on={!xmuxOff} onChange={(on) => put([...x, 'xmux'], on ? {} : { maxConcurrency: 1 })} />
          </Row>
          {!xmuxOff && (
            <div class="sr-grid-2">
              <NumOrRange label="Сеансов на соединение" hint="maxConcurrency, число или «от-до»" path={[...x, 'xmux', 'maxConcurrency']} cur={cur} put={put} w={w} />
              <NumOrRange label="Соединений всего" hint="maxConnections. Вместе с предыдущим нельзя" path={[...x, 'xmux', 'maxConnections']} cur={cur} put={put} w={w} />
              <NumOrRange label="Запросов на соединение" hint="hMaxRequestTimes" path={[...x, 'xmux', 'hMaxRequestTimes']} cur={cur} put={put} w={w} />
              <NumOrRange label="Срок жизни соединения, с" hint="hMaxReusableSecs" path={[...x, 'xmux', 'hMaxReusableSecs']} cur={cur} put={put} w={w} />
            </div>
          )}
          <div class="sr-grid-2">
            <NumOrRange label="Пауза между POST, мс" hint="scMinPostsIntervalMs" path={[...x, 'scMinPostsIntervalMs']} cur={cur} put={put} w={w} />
            <NumOrRange label="Набивка, байт" hint="xPaddingBytes, до 65535" path={[...x, 'xPaddingBytes']} cur={cur} put={put} w={w} />
          </div>
          {cur([...x, 'downloadSettings']) != null && <p class="sr-small sr-muted">Скачивание идёт отдельным каналом на {s(get(cur([...x, 'downloadSettings']), ['address']))}</p>}
        </>
      )}
    </>
  )
}

const MIB = 1024 * 1024
function HyFields({ cur, put, w }: FProps) {
  const win = Number(cur(['maxConnReceiveWindow']) ?? 0)
  return (
    <>
      <Field label="Порты" hint="Через запятую, можно диапазоны: 443,20000-30000. Несколько портов включают прыжки">
        <input class="sr-mono" disabled={!w} value={s(cur(['ports']))} placeholder="порт из ссылки" onInput={(e) => {
          const t = (e.target as HTMLInputElement).value.replace(/\s+/g, '')
          if (!t) put(['ports'], undefined); else if (/^\d+(-\d+)?(,\d+(-\d+)?){0,7}$/.test(t)) put(['ports'], t)
        }} />
      </Field>
      <Field label="Прыгать раз в, с" hint="5–3600">
        <input class="sr-mono" disabled={!w} value={s(cur(['hopInterval']))} placeholder="30" onInput={(e) => {
          const v = Number((e.target as HTMLInputElement).value)
          put(['hopInterval'], !(e.target as HTMLInputElement).value ? undefined : v >= 5 && v <= 3600 ? v : cur(['hopInterval']))
        }} />
      </Field>
      <Field label="Окно соединения" hint="Больше окно — быстрее на дальних узлах, но больше памяти роутера">
        <Select disabled={!w} value={win === 20 * MIB ? '20' : win ? 'custom' : ''} onChange={(e) => {
          const v = (e.target as HTMLSelectElement).value
          if (v === '') put(['maxConnReceiveWindow'], undefined); else if (v === '20') put(['maxConnReceiveWindow'], 20 * MIB)
        }}>
          <option value="">16 МБ, как в steer</option><option value="20">20 МБ, как в Hysteria</option>
          {win && win !== 20 * MIB ? <option value="custom">{Math.round(win / MIB)} МБ, из файла</option> : null}
        </Select>
      </Field>
      <Group label="Управление перегрузкой">
        <Seg full disabled={!w} value={s(cur(['congestion'])) || 'auto'} onChange={(v) => put(['congestion'], v === 'auto' ? undefined : v)}
          options={[{ v: 'auto', label: 'По полосе' }, { v: 'bbr', label: 'BBR' }, { v: 'reno', label: 'Reno' }]} />
      </Group>
      <Row label="Подключаться при первом трафике" hint="lazy. Узел не держит соединение, пока им никто не пользуется">
        <Switch disabled={!w} label="lazy" on={cur(['lazy']) === true} onChange={(v) => put(['lazy'], v ? true : undefined)} />
      </Row>
      <Row label="Быстрый старт" hint="fastOpen. Данные уходят, не дожидаясь ответа сервера на открытие потока">
        <Switch disabled={!w} label="fastOpen" on={cur(['fastOpen']) === true} onChange={(v) => put(['fastOpen'], v ? true : undefined)} />
      </Row>
      <Row label="Подбор размера пакета" hint="Выключите, если узел за туннелем с маленьким MTU">
        <Switch disabled={!w} label="PMTU" on={cur(['disablePathMTUDiscovery']) !== true} onChange={(v) => put(['disablePathMTUDiscovery'], v ? undefined : true)} />
      </Row>
    </>
  )
}
