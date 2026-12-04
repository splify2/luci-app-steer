import { useEffect, useState } from 'preact/hooks'
import { Icon } from './icons'
import { apply, canWrite, changes, discard, load, startLive, useStore } from './store'
import { Btn, Spin } from './ui/kit'
import { Logo } from './ui/Logo'
import pkg from '../package.json'
import { str } from './model'
import Rules from './sections/Rules'
import Dns from './sections/Dns'
import Recheck, { useRecheck } from './sections/Recheck'
import Telegram from './sections/Telegram'
import Warp from './sections/Warp'
import Settings from './sections/Settings'

export type SectionId = 'rules' | 'dns' | 'recheck' | 'telegram' | 'warp' | 'settings'
const SECTIONS: { id: SectionId; label: string; short: string; icon: string }[] = [
  { id: 'rules', label: 'Правила и VPN', short: 'Правила', icon: 'rules' },
  { id: 'dns', label: 'DNS', short: 'DNS', icon: 'dns' },
  { id: 'recheck', label: 'ReCheck', short: 'ReCheck', icon: 'recheck' },
  { id: 'telegram', label: 'Telegram', short: 'Telegram', icon: 'telegram' },
  { id: 'warp', label: 'WARP', short: 'WARP', icon: 'warp' },
  { id: 'settings', label: 'Настройки', short: 'Настройки', icon: 'settings' },
]

const READONLY: Record<string, string> = {
  readonly_splify2: 'Установлен splify2 — он управляет steer. Здесь только просмотр, чтобы две панели не переписывали настройки друг друга.',
  readonly_unverified: 'Не удалось точно проверить, что splify2 не установлен. Пока только просмотр.',
  no_core: 'Ядро steer не найдено или слишком старое: нужен steer 2.3.1 или новее.',
  no_source: 'Настройки лежат не в /etc/steer/spec.yaml — панель их не правит.',
}

export default function App() {
  const st = useStore()
  const [section, setSection] = useState<SectionId>(() => (sessionStorage.getItem('steer-ui:section') as SectionId) || 'rules')
  const [again, setAgain] = useState(0)
  useEffect(() => { void load(); return startLive() }, [])
  useEffect(() => { sessionStorage.setItem('steer-ui:section', section) }, [section])
  const go = (id: SectionId) => { if (id === section) setAgain((n) => n + 1); else setSection(id) }

  const rc = useRecheck(section === 'recheck')
  const outs = st.draft?.outputs ?? {}
  const rulesN = st.draft?.rules?.length ?? 0
  const warpN = Object.values(outs).filter((o) => str(o.kind) === 'warp').length
  const tgN = Object.values(outs).filter((o) => str(o.kind) === 'tgws').length
  const fail = st.live?.diag.fail ?? 0
  const counts: Partial<Record<SectionId, { text: string; alarm?: boolean; title?: string }>> = {
    recheck: rc.status?.enabled && !rc.status.running && !rc.error ? { text: '', alarm: true, title: 'ReCheck включён, но не работает' } : undefined,
    rules: rulesN ? { text: String(rulesN) } : undefined,
    warp: warpN ? { text: String(warpN) } : undefined,
    telegram: tgN ? { text: 'вкл' } : undefined,
    settings: fail ? { text: String(fail), alarm: true, title: `Диагностика: проблем — ${fail}. Подробности в «Настройках»` } : undefined,
  }
  const n = changes()
  const core = st.state?.core

  return (
    <div class="sr-root an-backdrop">
      <aside class="sr-rail an-glass-chrome">
        <div class="sr-brand">
          <Logo size={34} />
          <div><div class="sr-brand-name">SteerUI</div><div class="sr-brand-ver">{pkg.version}{core?.version ? ` · steer ${core.version}` : ''}</div></div>
        </div>
        <nav class="sr-nav" aria-label="Разделы">
          {SECTIONS.map((s) => (
            <button type="button" key={s.id} class="sr-nav-item" aria-current={section === s.id ? 'page' : undefined} onClick={() => go(s.id)}>
              <Icon name={s.icon} />{s.label}
              {counts[s.id] && (counts[s.id]!.alarm
                ? <span class="sr-nav-alarm" title={counts[s.id]!.title} aria-label={counts[s.id]!.title} />
                : <span class="sr-nav-count">{counts[s.id]!.text}</span>)}
            </button>
          ))}
        </nav>
        <div class="sr-rail-foot">
          <div class="sr-links">
            <a class="sr-nav-item" href="https://t.me/ssplify" target="_blank" rel="noopener noreferrer"><Icon name="chat" size={18} />Чат в Telegram</a>
            <a class="sr-nav-item" href="https://pay.cloudtips.ru/p/fb925110" target="_blank" rel="noopener noreferrer"><Icon name="heart" size={18} />Поддержать проект</a>
          </div>
          <div class="sr-core an-glass">
            <div class="sr-core-label">ядро</div>
            <div>steer {core?.version ?? '—'} · {core ? (core.running ? 'работает' : 'остановлен') : '…'}</div>
          </div>
        </div>
      </aside>

      <main class="sr-main">
        {st.state && st.state.mode !== 'write' && (
          <div class="sr-callout" style={{ marginBottom: 16 }}>
            <b>Только просмотр.</b> {READONLY[st.state.mode] ?? ''} {st.state.reasons.join(' ')}
          </div>
        )}
        {st.loading ? <div class="sr-empty"><Spin /></div>
          : st.loadError ? (
            <div class="sr-callout bad">Не удалось прочитать состояние steer: {st.loadError} <Btn sm onClick={() => void load()}>Повторить</Btn></div>
          ) : (
            <div key={`${section}:${again}`}>
              {section === 'rules' && <Rules />}
              {section === 'dns' && <Dns />}
              {section === 'recheck' && <Recheck data={rc} />}
              {section === 'telegram' && <Telegram />}
              {section === 'warp' && <Warp />}
              {section === 'settings' && <Settings />}
            </div>
          )}
      </main>

      <nav class="sr-tabbar" aria-label="Разделы">
        {SECTIONS.map((s) => (
          <button type="button" key={s.id} aria-current={section === s.id ? 'page' : undefined} onClick={() => go(s.id)}>
            <Icon name={s.icon} size={s.id === 'recheck' ? 18 : 20} />{s.short}
          </button>
        ))}
      </nav>

      {(n > 0 || st.applying || st.applyError || st.flash) && canWrite() && (
        <div class="sr-changes" role="status">
          {st.flash && !n ? <span class="sr-changes-text"><Icon name="check" size={16} style={{ verticalAlign: '-3px', color: 'var(--an-success)' }} /> {st.flash}</span> : (
            <>
              <div>
                <div class="sr-changes-text">{st.applying ? 'Применяю…' : `Изменено: ${n}`}</div>
                {st.applyError && <div class="sr-changes-err">{st.applyError.message}{st.applyError.detail ? `\n${st.applyError.detail}` : ''}</div>}
              </div>
              <Btn kind="ghost" disabled={st.applying} onClick={discard}>Отменить</Btn>
              <Btn kind="primary" disabled={st.applying || !n} onClick={() => void apply()}>{st.applying ? <Spin /> : null}Сохранить и применить</Btn>
            </>
          )}
        </div>
      )}
    </div>
  )
}
