import { useEffect, useState } from 'preact/hooks'
import { rpc, type ZmMigratePreview, type ZmMigrateScan, errText } from '../rpc'
import { load } from '../store'
import { Block, Btn, Group, Modal, Page, Seg, Spin, State, Switch } from '../ui/kit'

/* Мастер переноса: Steer настроен из ZapretManager (spec.json с его именами), панель его не правит,
 * пока конфигурация не перенесена в spec.yaml. Бэкенд — zm_migrate_*: ни адресов подписок, ни ключей
 * в ответах нет, поэтому показывать можно всё, что пришло. */


/* Задачи Steer в ZapretManager, которые надо выключить до переноса: общей блокировки с ним нет,
 * и уже начатая задача может переписать spec.json посреди переноса. Подписи — как в его меню. */
const JOBS: { id: keyof ZmMigrateScan['jobs']; label: string }[] = [
  { id: 'autorestart', label: 'Автоперезапуск' },
  { id: 'subscriptions', label: 'Обновлять подписку' },
  { id: 'lists', label: 'Автообновление списков' },
  { id: 'warp_repair', label: 'Автоисправление WARP' },
  { id: 'ping', label: 'VPN «По пингу» (переключите на «По порядку»)' },
]

const CODES: Record<string, string> = {
  netifd_unchanged: 'интерфейс тот же, имя выхода по правилам панели',
  warp_adopted: 'туннель SteerUI с теми же ключами, точку и параметры AWG подберёт панель',
  masque_keys: 'MASQUE с теми же ключами',
  name_changed: 'имя выхода по правилам панели',
  subscription_cache: 'узлы подписки сохранены',
  manual_nodes: 'свои узлы сохранены',
  subscription_cache_only: 'сохранены последние узлы, адреса подписки нет',
  refresh_manual: 'подписки обновятся по расписанию ниже',
  verify_node_indices_before_refresh: 'после первого обновления подписки проверьте выбранные узлы',
  catalog: 'список из каталога панели',
  catalog_plus_local: 'список из каталога панели и свои дополнения',
  catalog_unavailable: 'каталожный список недоступен — сохранится своя копия',
  local_copy: 'своя копия списка',
  custom_copy: 'копия своего списка',
  exclude_copy: 'копия исключений',
  list_not_migrated: 'список внешнего каталога ZM — не переносится',
  ordered_rules: 'порядок правил, устройства и исключения сохранены',
  rule_name_kept: 'имя сохранено',
  rule_name_adjusted: 'имя приведено к формату панели или дополнено суффиксом',
  lan_devices: 'сети LAN',
  effective_policies: 'DNS, TTL, точно по IP, торренты и QUIC',
  zm_automation: 'автоматика ZapretManager: расписания, проверки, починка WARP',
  zm_selection_state: 'выключенные и невыбранные сервисы, история',
  unsupported_spec: 'формат конфигурации незнаком',
  unsupported_output: 'выход такого вида панель не поддерживает',
  unsupported_subscription: 'подписка в незнакомом виде',
  unsupported_list: 'список в незнакомом виде',
  unsupported_rule: 'правило в незнакомом виде',
  missing_subscription: 'нет сохранённых узлов подписки',
  missing_list: 'файла списка нет',
  outside_zm: 'файл лежит вне каталогов ZapretManager',
  file_conflict: 'такой файл у панели уже есть',
}
const WARN: Record<string, string> = {
  no_zm_actions: 'Пока идёт перенос, ничего не меняйте в разделе Steer у ZapretManager.',
  restart: 'Steer перезапустится, соединения прервутся на несколько секунд.',
  local_lists_snapshot: 'Списки вне каталога панели перенесутся копией и сами обновляться не будут.',
  zm_tasks_unchanged: 'Расписания ZapretManager мастер не трогает.',
  undo_guard: 'Вернуть как было можно, пока настройки не меняли в панели.',
}
const KIND: Record<string, string> = { configuration: 'Настройки', output: 'Выход', list: 'Список', rule: 'Правило' }
const STATUS = [
  { v: 'kept', title: 'Перенесётся как есть' },
  { v: 'changed', title: 'Перенесётся с изменениями' },
  { v: 'skipped', title: 'Не перенесётся' },
] as const
const EVERY = [{ v: '21600', label: '6 ч' }, { v: '43200', label: '12 ч' }, { v: '86400', label: 'Сутки' }]

/* Переключатель с видимой подписью: у Switch подпись только для экранных чтецов. */
function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer' }} onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) onChange(!on) }}>
      <Switch on={on} onChange={onChange} label={label} /><span>{label}</span>
    </div>
  )
}

function outLabel(o: ZmMigrateScan['outputs'][number]): string {
  if (o.warp) return `WARP${o.device ? ` · ${o.device}` : ''}`
  if (o.subscription === 'url') return `${o.protocol ?? 'VPN'} · подписка`
  if (o.subscription === 'manual') return `${o.protocol ?? 'VPN'} · свои серверы`
  if (o.protocol === 'masque') return 'MASQUE'
  if (o.kind === 'group') return `группа из ${o.members}`
  if (o.kind === 'interface') return `интерфейс${o.device ? ` ${o.device}` : ''}`
  if (o.kind === 'direct') return 'напрямую'
  return o.kind
}

function Found({ s }: { s: ZmMigrateScan }) {
  const lists = Object.entries(s.lists).filter(([, n]) => n)
  const LN: Record<string, string> = { service: 'сервисы', exclude: 'исключения', custom: 'свои' }
  return (
    <Block title="Что нашлось" note={s.zm_version ? `ZapretManager ${s.zm_version}${s.core_version ? ` · steer ${s.core_version}` : ''}` : undefined}>
      {s.outputs.map((o) => <div class="sr-kv" key={o.id}><span>Выход {o.id}</span><span class="sr-muted">{outLabel(o)}</span></div>)}
      <div class="sr-kv"><span>Правила</span><span class="sr-muted">{s.rules.total}{s.rules.scoped ? ` · для устройств ${s.rules.scoped}` : ''}{s.rules.all ? ` · весь трафик ${s.rules.all}` : ''}{s.rules.direct ? ` · напрямую ${s.rules.direct}` : ''}</span></div>
      {lists.length > 0 && <div class="sr-kv"><span>Списки</span><span class="sr-muted">{lists.map(([k, n]) => `${LN[k] ?? k} ${n}`).join(' · ')}</span></div>}
      {s.clients > 0 && <div class="sr-kv"><span>Устройства</span><span class="sr-muted">{s.clients}</span></div>}
      {s.lan.extra > 0 && <div class="sr-kv"><span>Доп. сети</span><span class="sr-muted">{s.lan.extra}</span></div>}
    </Block>
  )
}

function Preview({ p }: { p: ZmMigratePreview }) {
  return (
    <Block title="Как перенесётся" note={p.check === 'passed' ? 'Ядро steer проверило новую конфигурацию' : undefined}>
      {p.check !== 'passed' && (
        <div class="sr-callout bad" style={{ marginBottom: 12 }}>
          {p.check === 'failed' ? 'Ядро steer отказало новой конфигурации. Перенос недоступен, ZapretManager продолжает управлять Steer.'
            : 'Часть конфигурации не перевести без потерь. Перенос недоступен, ZapretManager продолжает управлять Steer.'}
        </div>
      )}
      {STATUS.map(({ v, title }) => {
        const items = p.items.filter((i) => i.status === v)
        if (!items.length) return null
        return (
          <div key={v} style={{ marginBottom: 12 }}>
            <div class="sr-block-note" style={{ marginBottom: 4 }}>{title}</div>
            {items.map((i, index) => (
              <div class="sr-kv" key={`${i.kind}:${i.id}:${index}`}>
                <span>{KIND[i.kind] ?? i.kind} {i.kind === 'configuration' ? '' : i.id}</span>
                <span class="sr-muted">{CODES[i.code] ?? i.code}</span>
              </div>
            ))}
          </div>
        )
      })}
      {p.warnings.length > 0 && <ul class="sr-muted" style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13, listStyle: 'disc' }}>{p.warnings.map((w) => <li key={w}>{WARN[w] ?? w}</li>)}</ul>}
    </Block>
  )
}

export default function ZmMigrate() {
  const [scan, setScan] = useState<ZmMigrateScan | null>(null)
  const [prev, setPrev] = useState<ZmMigratePreview | null>(null)
  const [busy, setBusy] = useState<'' | 'scan' | 'preview' | 'apply' | 'undo'>('scan')
  const [err, setErr] = useState('')
  const [jobsOff, setJobsOff] = useState(false)
  const [auto, setAuto] = useState(true)
  const [every, setEvery] = useState('86400')
  const [ask, setAsk] = useState(false)
  const [done, setDone] = useState<{ backup: string; subsWarn?: string; warp?: string } | null>(null)

  const doScan = () => { setBusy('scan'); setErr(''); rpc.zmMigrateScan().then(setScan, (e) => setErr(errText(e))).finally(() => setBusy('')) }
  useEffect(doScan, [])

  const jobs = scan ? JOBS.filter((j) => scan.jobs[j.id]) : []
  const hasSubs = !!scan?.outputs.some((o) => o.subscription === 'url')

  const preview = () => {
    setBusy('preview'); setErr(''); setPrev(null)
    rpc.zmMigratePreview().then(setPrev, (e) => setErr(errText(e))).finally(() => setBusy(''))
  }
  const run = async () => {
    if (!prev?.plan) return
    setAsk(false); setBusy('apply'); setErr('')
    try {
      const r = await rpc.zmMigrateApply(prev.plan, true)
      let subsWarn: string | undefined
      if (hasSubs && auto) {
        try {
          const { items } = await rpc.subs()
          for (const it of items) if (it.host && !it.every) await rpc.subSet(it.path, Number(every))
        } catch (e) { subsWarn = `Не удалось включить автообновление подписок: ${errText(e)}. Включите его у выхода в «Правила и VPN».` }
      }
      let warp: string | undefined
      if (r.warp) {
        try { await rpc.warpZmTune(); warp = 'Ключи WARP прежние. SteerUI подбирает точку входа и параметры AWG, это займёт несколько минут. Страницу можно закрыть, ход виден в разделе WARP. Если подобрать не удастся, останутся прежние параметры.' }
        catch (e) { warp = `WARP работает с параметрами ZapretManager, подбор не запустился: ${errText(e)}. Запустите его в разделе WARP.` }
      }
      setDone({ backup: r.backup, subsWarn, warp })
    } catch (e) {
      setErr(errText(e)); setPrev(null)
    } finally { setBusy('') }
  }
  const undo = async (backup: string) => {
    setBusy('undo'); setErr('')
    try { await rpc.zmMigrateUndo(backup, true); setDone(null); setPrev(null); await load(); doScan() }
    catch (e) { setErr(errText(e)) } finally { setBusy('') }
  }

  if (done) return (
    <Page title="Конфигурация перенесена" sub="Steer работает по настройкам панели. ZapretManager больше не меняет Steer, zapret в нём работает как раньше">
      {done.warp && <div class="sr-callout" style={{ marginBottom: 16 }}>{done.warp}</div>}
      {done.subsWarn && <div class="sr-callout" style={{ marginBottom: 16 }}>{done.subsWarn}</div>}
      <Block title="Прежняя конфигурация" note={`Сохранена на роутере в /etc/steer/backup/${done.backup}. Вернуть её можно, пока вы не меняли настройки в панели`}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Btn kind="primary" onClick={() => void load()}>Открыть панель</Btn>
          <Btn kind="ghost" disabled={!!busy} onClick={() => void undo(done.backup)}>{busy === 'undo' ? <Spin /> : null}Вернуть как было</Btn>
        </div>
      </Block>
      {err && <div class="sr-callout bad">{err}</div>}
    </Page>
  )

  return (
    <Page title="Перенос из ZapretManager" sub="Сейчас Steer настраивает ZapretManager, поэтому панель только показывает настройки. После переноса ими управляет панель, а ZapretManager продолжает работать с zapret">
      {busy === 'scan' && !scan ? <div class="sr-empty"><Spin /></div> : scan && !scan.detected ? (
        <div class="sr-callout">Конфигурация ZapretManager не найдена. <Btn sm onClick={() => void load()}>Обновить</Btn></div>
      ) : scan && (
        <>
          <Found s={scan} />
          {scan.blocked && <div class="sr-callout bad" style={{ marginBottom: 16 }}>Перенос сейчас недоступен: {CODES[scan.blocked] ?? scan.blocked}</div>}
          {jobs.length > 0 && (
            <Block title="Сначала в ZapretManager" note="Общей блокировки с ZapretManager нет: его задача может переписать конфигурацию посреди переноса. В разделе Steer у ZapretManager выключите">
              <ul style={{ margin: '0 0 12px', paddingLeft: 18, fontSize: 13, listStyle: 'disc' }}>{jobs.map((j) => <li key={j.id}>{j.label}</li>)}</ul>
              <p class="sr-block-note" style={{ marginBottom: 10 }}>Не нажимайте там «Удалить Steer» или «Удалить WARP»: это снимет интерфейсы и правила firewall</p>
              <Toggle on={jobsOff} onChange={setJobsOff} label="Выключил и дождался окончания задач" />
            </Block>
          )}
          {prev && <Preview p={prev} />}
          {prev?.check === 'passed' && hasSubs && (
            <Block title="Подписки">
              <Toggle on={auto} onChange={setAuto} label="Обновлять подписки автоматически" />
              {auto && <div style={{ marginTop: 10 }}><Group label="Как часто"><Seg value={every} options={EVERY} onChange={setEvery} /></Group></div>}
            </Block>
          )}
          {err && <div class="sr-callout bad" style={{ marginBottom: 16 }}>{err}</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {prev?.check === 'passed'
              ? <Btn kind="primary" disabled={!!busy || (jobs.length > 0 && !jobsOff)} onClick={() => setAsk(true)}>{busy === 'apply' ? <Spin /> : null}Перенести</Btn>
              : <Btn kind="primary" disabled={!!busy || !!scan.blocked || (jobs.length > 0 && !jobsOff)} onClick={preview}>{busy === 'preview' ? <Spin /> : null}{prev ? 'Проверить заново' : 'Проверить перенос'}</Btn>}
            {prev?.check === 'passed' && <Btn kind="ghost" disabled={!!busy} onClick={preview}>Проверить заново</Btn>}
            {busy === 'apply' && <State tone="warn" text="Переношу, Steer перезапускается" />}
          </div>
          {scan.undo && (
            <p class="sr-block-note" style={{ marginTop: 16 }}>
              Есть копия с прошлого переноса. <Btn sm kind="ghost" disabled={!!busy} onClick={() => void undo(scan.undo!)}>Вернуть её</Btn>
            </p>
          )}
        </>
      )}
      {!scan && err && <div class="sr-callout bad">{err} <Btn sm onClick={doScan}>Повторить</Btn></div>}
      {ask && (
        <Modal title="Перенести конфигурацию?" onClose={() => setAsk(false)}>
          <p style={{ fontSize: 13, margin: '0 0 16px' }}>Steer перезапустится, соединения прервутся на несколько секунд. Прежняя конфигурация сохранится на роутере, и её можно будет вернуть</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn kind="ghost" onClick={() => setAsk(false)}>Отмена</Btn>
            <Btn kind="primary" onClick={() => void run()}>Перенести</Btn>
          </div>
        </Modal>
      )}
    </Page>
  )
}
