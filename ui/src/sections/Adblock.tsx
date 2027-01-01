import { useEffect, useState } from 'preact/hooks'
import { ago, plural } from '../model'
import { errText, rpc, type AdblockCheck, type AdblockLevel, type AdblockSet, type AdblockStatus } from '../rpc'
import { canWrite, load, setFlash, useStore } from '../store'
import { Block, Btn, Field, Group, Page, Row, Seg, Spin, State, Switch } from '../ui/kit'
import { useJobPoll } from '../ui/tasks'

/* «AdBlock»: домены рекламы и трекеров получают пустой ответ DNS. Работу делает роутер фоновым заданием;
   настройки применяются сразу, мимо черновика правил. */

const LEVELS: { v: AdblockLevel; label: string; hint: string }[] = [
  { v: 'light', label: 'Light', hint: 'Самая частая реклама и трекеры. Почти ничего не ломает, меньше всего памяти.' },
  { v: 'multi', label: 'Multi', hint: 'Реклама, трекеры, сбор данных приложениями.' },
  { v: 'pro', label: 'Pro', hint: 'Полнее, чем Multi, сайты ломает редко. Подходит большинству.' },
  { v: 'proplus', label: 'Pro++', hint: 'Строже: часть сайтов и приложений может потребовать исключений.' },
  { v: 'ultimate', label: 'Ultimate', hint: 'Самый строгий: исключения почти наверняка понадобятся.' },
]
const SOURCE: Record<string, string> = { own: 'ваш список', tif: 'защита от фишинга', doh: 'серверы защищённого DNS', light: 'Light', multi: 'Multi', pro: 'Pro', proplus: 'Pro++', ultimate: 'Ultimate' }
const count = (n: number) => `${n.toLocaleString('ru-RU')} ${plural(n, 'домен', 'домена', 'доменов')}`
const withLine = (text: string, d: string) => (text.trim() ? text.replace(/\s*$/, '\n') : '') + d

export default function Adblock() {
  const w = canWrite(), st = useStore()
  const [s, setS] = useState<AdblockStatus | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [job, setJob] = useState<string | null>(null)
  const [log, setLog] = useState('')

  const refresh = async () => { try { const r = await rpc.adblockStatus(); setS(r); if (r.job) setJob(r.job) } catch (e) { setErr(errText(e)) } }
  // Правило можно выключить и на доске: состояние перечитывается вместе с настройками steer.
  useEffect(() => { void refresh() }, [st.state?.rev])
  useJobPoll(job, 1000, async (r) => {
    setLog(r.log_tail?.trim().split('\n').pop() ?? '')
    if (r.state === 'running') return
    setJob(null); setLog('')
    if (r.state === 'failed') setErr([r.message, r.detail].filter(Boolean).join(' ') || 'Не получилось применить настройки.')
    await refresh(); await load(true)
  }, (e) => { setJob(null); setErr(errText(e)) })

  const run = async (call: () => Promise<{ job?: string }>) => {
    setBusy(true); setErr('')
    try { const r = await call(); if (r.job) setJob(r.job); else await refresh(); return true }
    catch (e) { setErr(errText(e)); return false }
    finally { setBusy(false) }
  }
  const save = (a: AdblockSet) => run(() => rpc.adblockSet(a))

  if (!s) return <Page title="AdBlock">{err ? <div class="sr-callout bad" role="alert">{err} <Btn sm onClick={() => { setErr(''); void refresh() }}>Повторить</Btn></div> : <div class="sr-empty"><Spin /></div>}</Page>
  const working = busy || !!job, off = !w || !s.writable || !s.supported || working
  const problem = err || (s.on && !job && s.error) || ''
  return (
    <Page title="AdBlock" sub="Реклама и трекеры блокируются для всех устройств, чей трафик забирает steer">
      <div class="sr-stack">
        {!s.supported && <div class="sr-callout">AdBlock работает со steer 2.1.0 или новее. Обновите ядро в «Настройках».</div>}
        {problem && <div class="sr-callout bad" role="alert">{problem}{s.on && ' Прежние списки продолжают работать.'}</div>}
        <Block title="Блокировка" actions={<Switch label="Блокировка рекламы" on={s.on} disabled={off} onChange={(on) => void save({ on })} />}>
          <div class="sr-ab-state" role="status">
            {working ? <span class="sr-state"><Spin size={14} decorative />{log || 'Применяю…'}</span>
              : s.on ? <State tone="ok" text={`${count(s.count)}, списки обновлены ${ago(s.now - s.at)}`} />
                : <State tone="idle" text="Выключена" />}
            {s.on && !working && <Btn sm icon="refresh" disabled={off} onClick={() => void run(rpc.adblockUpdate)}>Обновить списки</Btn>}
          </div>
          <Group label="Список" hint={LEVELS.find((l) => l.v === s.level)?.hint}>
            <div class="sr-ab-levels"><Seg full value={s.level} disabled={off} options={LEVELS} onChange={(level) => { if (level !== s.level) void save({ level }) }} /></div>
          </Group>
          <div class="sr-ab-rows">
            <Row label="Защита от фишинга" hint="Поддельные и вредоносные сайты. Ещё около 130 тысяч доменов">
              <Switch label="Защита от фишинга" on={s.tif} disabled={off} onChange={(tif) => void save({ tif })} />
            </Row>
            <Row label="Не давать обходить блокировку" hint="Закрывает устройствам чужой защищённый DNS: DoT, DoQ и известные серверы DoH. Если в телефоне вручную указан частный DNS, интернет на нём пропадёт, пока его не выключить">
              <Switch label="Не давать обходить блокировку" on={!!s.strict} disabled={off} onChange={(strict) => void save({ strict })} />
            </Row>
            <Row label="Обновлять раз в сутки" hint="Если скачать не удалось, работают прежние списки">
              <Switch label="Обновлять раз в сутки" on={s.auto} disabled={off} onChange={(auto) => void save({ auto })} />
            </Row>
          </div>
        </Block>
        <div class="sr-cols">
          <Check s={s} off={off} save={save} />
          <Own s={s} off={off} save={save} />
        </div>
        <p class="sr-small sr-muted sr-ab-foot">Реклама с того же адреса, что и сам сайт, так не убирается: например, ролики в YouTube. {s.strict ? 'Сервер DoH, которого нет в списке, VPN и приложения со своими адресами всё ещё могут обойти блокировку.' : 'Если на устройстве включён свой защищённый DNS, он обходит блокировку.'} Списки — HaGeZi DNS Blocklists.</p>
      </div>
    </Page>
  )
}

type Part = { s: AdblockStatus; off: boolean; save: (a: AdblockSet) => Promise<boolean> }

function Check({ s, off, save }: Part) {
  const [text, setText] = useState('')
  const [res, setRes] = useState<AdblockCheck | null>(null)
  const [err, setErr] = useState('')
  const [wait, setWait] = useState(false)
  const check = async () => {
    if (!text.trim() || wait) return
    setWait(true); setErr(''); setRes(null)
    try { setRes(await rpc.adblockCheck(text.trim())) } catch (e) { setErr(errText(e)) }
    setWait(false)
  }
  const add = async (k: 'allow' | 'block') => { if (res && await save({ [k]: withLine(s[k], res.domain) })) { setRes(null); setFlash(k === 'allow' ? `${res.domain} — в разрешённых` : `${res.domain} — в запрещённых`) } }
  return (
    <Block title="Проверить сайт" note="Если страница или приложение не открывается">
      <form class="sr-ab-check" onSubmit={(e) => { e.preventDefault(); void check() }}>
        <input class="sr-input" aria-label="Домен или ссылка" placeholder="example.com" autocapitalize="none" autocomplete="off" spellcheck={false} value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <Btn type="submit" disabled={!text.trim() || wait || !s.on}>{wait ? <Spin size={14} /> : 'Проверить'}</Btn>
      </form>
      {!s.on && <p class="sr-small sr-muted">Проверка работает при включённой блокировке.</p>}
      {err && <p class="sr-changes-err" role="alert">{err}</p>}
      {res && <div class="sr-ab-res" role="status">
        {res.state === 'blocked' ? <State tone="bad" text="Блокируется" /> : res.state === 'allowed' ? <State tone="ok" text="Разрешён исключением" /> : <State tone="ok" text="Не блокируется" />}
        <div class="sr-small sr-muted"><span class="sr-mono">{res.by && res.by !== res.domain ? `${res.domain} → ${res.by}` : res.domain}</span>{res.source && res.state === 'blocked' && <> — {SOURCE[res.source] ?? res.source}</>}</div>
        {res.state === 'blocked' && res.source !== 'own' && <Btn sm disabled={off} onClick={() => void add('allow')}>Разрешить</Btn>}
        {res.state === 'clean' && <Btn sm disabled={off} onClick={() => void add('block')}>Заблокировать</Btn>}
      </div>}
    </Block>
  )
}

function Own({ s, off, save }: Part) {
  const [allow, setAllow] = useState<string | null>(null)
  const [block, setBlock] = useState<string | null>(null)
  const dirty = (allow !== null && allow !== s.allow) || (block !== null && block !== s.block)
  const reset = () => { setAllow(null); setBlock(null) }
  const put = async () => { if (await save({ allow: allow ?? s.allow, block: block ?? s.block })) reset() }
  return (
    <Block title="Свои списки" note="По одному домену в строке, поддомены входят. Разрешённые важнее готовых списков">
      <div class="sr-form-2">
        <Field label="Разрешить"><textarea class="sr-input sr-mono" rows={7} spellcheck={false} disabled={off} value={allow ?? s.allow} onInput={(e) => setAllow(e.currentTarget.value)} /></Field>
        <Field label="Заблокировать"><textarea class="sr-input sr-mono" rows={7} spellcheck={false} disabled={off} placeholder="ads.example.com" value={block ?? s.block} onInput={(e) => setBlock(e.currentTarget.value)} /></Field>
      </div>
      {(dirty || s.allow !== s.allow_default) && <div class="sr-ab-actions">
        {dirty && <><Btn kind="primary" sm disabled={off} onClick={() => void put()}>Сохранить</Btn><Btn sm disabled={off} onClick={reset}>Отменить</Btn></>}
        {(allow ?? s.allow) !== s.allow_default && <Btn sm kind="ghost" disabled={off} onClick={() => setAllow(s.allow_default)}>Вернуть исходные разрешения</Btn>}
      </div>}
    </Block>
  )
}
