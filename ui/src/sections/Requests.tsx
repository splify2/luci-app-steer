import { useEffect, useState } from 'preact/hooks'
import { ago, bytes, outTitle } from '../model'
import { errText, rpc, type ConnRow, type DnsName } from '../rpc'
import { useStore } from '../store'
import { Block, Btn, Spin } from '../ui/kit'
import { Icon } from '../icons'

/* Вкладки «Запросы» и «Соединения» в «Диагностике»: какие имена спрашивают устройства и какие соединения steer ведёт через выходы.
   По странице «Запросы» из SteerKA (freefelt/luci-app-steer). Кто спросил имя, ядро не хранит. */

const SHOWN = 200

export default function Requests({ tab }: { tab: 'names' | 'conns' }) {
  const st = useStore()
  const [names, setNames] = useState<DnsName[] | null>(null)
  const [conns, setConns] = useState<{ conns: ConnRow[]; total: number } | null>(null)
  const [err, setErr] = useState('')
  const [paused, setPaused] = useState(false)
  const [q, setQ] = useState('')

  // Опрашивается только открытая вкладка; следующий запрос — после ответа на прежний.
  useEffect(() => {
    if (paused) return
    let stop = false, t = 0
    const tick = async () => {
      if (!document.hidden) {
        try {
          if (tab === 'names') { const r = await rpc.dnsLog(); if (!stop) setNames(r.names ?? []) }
          else { const r = await rpc.conns(); if (!stop) setConns(r) }
          if (!stop) setErr('')
        } catch (e) { if (!stop) setErr(errText(e)) }
      }
      if (!stop) t = window.setTimeout(tick, 5000)
    }
    void tick()
    return () => { stop = true; clearTimeout(t) }
  }, [tab, paused])

  const outs = st.state?.spec?.outputs ?? {}
  const title = (o?: string | null) => o ? (o === 'ui_adblock' || outs[o]?.kind === 'block' ? 'заблокировано' : outTitle(o, outs[o])) : ''
  const host = (ip?: string) => st.live?.hosts.find((h) => h.ip === ip)?.name || ip || ''
  const has = (...v: (string | null | undefined)[]) => v.join(' ').toLowerCase().includes(q.trim().toLowerCase())
  const nRows = (names ?? []).filter((n) => has(n.name, n.channel, title(n.out)))
  const cRows = (conns?.conns ?? []).filter((c) => has(host(c.src), c.src, c.dst, String(c.dport ?? ''), title(c.out)))
  const loaded = tab === 'names' ? names : conns, rows = tab === 'names' ? nRows.length : cRows.length

  return (
      <Block title={tab === 'names' ? 'Запросы' : 'Соединения'}
        note={tab === 'names' ? 'Что спрашивали у DNS, свежие сверху. Кто спрашивал, steer не хранит' : conns && conns.total > conns.conns.length ? `Идут через правила steer, самые тяжёлые — ${conns.conns.length} из ${conns.total}` : 'Идут через правила steer, самые тяжёлые сверху'}
        actions={<Btn sm kind="ghost" onClick={() => setPaused(!paused)}>{paused ? 'Продолжить' : 'Пауза'}</Btn>}>
        <div class="sr-req-bar">
          <div class="sr-search"><Icon name="search" size={16} /><input class="sr-input" aria-label="Найти" placeholder={tab === 'names' ? 'Сайт, правило или выход' : 'Устройство, адрес или выход'} value={q} onInput={(e) => setQ(e.currentTarget.value)} /></div>
        </div>
        {err && <div class="sr-callout bad" role="alert">{err}</div>}
        {!loaded ? !err && <div class="sr-empty"><Spin /></div>
          : !rows ? <div class="sr-empty">{q.trim() ? 'Ничего не найдено' : tab === 'names' ? 'Запросов пока не было' : 'Соединений через правила сейчас нет'}</div>
          : tab === 'names' ? nRows.slice(0, SHOWN).map((n) => (
            <div class="sr-row sr-req-row" key={n.name}>
              <div class="sr-row-label"><span class="sr-mono">{n.name}</span><small>{n.ago !== undefined && ago(n.ago)}{(n.count ?? 0) > 1 && `, всего ${n.count}`}</small></div>
              <div class="sr-req-side">{n.out ? <>{title(n.out)}{n.channel && <div class="sr-small sr-muted">{n.channel}</div>}</> : <span class="sr-muted">вне правил</span>}</div>
            </div>
          )) : cRows.slice(0, SHOWN).map((c, i) => (
            <div class="sr-row sr-req-row" key={i}>
              <div class="sr-row-label">{host(c.src)} → <span class="sr-mono">{c.dst}{c.dport ? `:${c.dport}` : ''}</span><small>{(c.proto ?? '').toUpperCase()}{c.bytes !== undefined && ` · отдано ${bytes(c.bytes)}, получено ${bytes(c.reply_bytes ?? 0)}`}</small></div>
              <div class="sr-req-side">{c.out ? title(c.out) : <span class="sr-muted">выход убран</span>}</div>
            </div>
          ))}
        {rows > SHOWN && <p class="sr-small sr-muted">Показано {SHOWN} из {rows}. Остальное найдёт поиск.</p>}
      </Block>
  )
}
