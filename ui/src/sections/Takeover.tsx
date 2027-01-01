import { useEffect, useState } from 'preact/hooks'
import { hasMethod, rpc, RpcError, type TakeoverScan, errText } from '../rpc'
import { load } from '../store'
import { Block, Btn } from '../ui/kit'
import { startTask } from '../ui/tasks'

/* Панель в режиме просмотра: что мешает записи и перехват управления у другого менеджера. */
export function Takeover({ block }: { block?: boolean }) {
  const [scan, setScan] = useState<TakeoverScan | null>(null)
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { rpc.takeoverScan().then(setScan).catch(() => setScan(null)) }, [])
  if (!scan || !scan.items.length) return null
  const foreign = scan.items.some((i) => i.fix && i.id !== 'perms')
  const go = async () => {
    setBusy(true)
    const t = startTask('Перехват управления steer', 'Сохраняю резервную копию…')
    try {
      const r = await rpc.takeoverApply()
      for (const line of r.log) t.step(line)
      t.done('Панель управляет steer')
      await load()
    } catch (e) {
      const err = e instanceof RpcError ? e : null
      t.fail(errText(e), err?.detail)
      rpc.takeoverScan().then(setScan).catch(() => {})
    }
    setBusy(false); setSure(false)
  }
  const body = (
    <div class="sr-takeover">
      <ul>{scan.items.map((i) => <li key={i.id} class={i.fix ? '' : 'sr-muted'}>{i.text}</li>)}</ul>
      {scan.can && (!sure
        ? <Btn kind="primary" sm disabled={busy} onClick={() => setSure(true)}>Перехватить управление</Btn>
        : <div class="sr-takeover-confirm">
            <span>{foreign ? 'Другой менеджер перестанет управлять steer. Его настройки сохранятся в /etc/steer-ui.' : 'Перед изменением панель сохранит копию в /etc/steer-ui.'}</span>
            <Btn kind="danger" sm disabled={busy} onClick={() => void go()}>{busy ? 'Перехватываю…' : 'Да, перехватить'}</Btn>
            <Btn sm disabled={busy} onClick={() => setSure(false)}>Отмена</Btn>
          </div>)}
    </div>
  )
  return block ? <Block title="Управление steer">{body}</Block> : body
}

/* «Начать заново»: когда перехват не помогает. Каталог steer удаляется и создаётся заново с правами
   root, в нём пустая спека, steer запускается от неё. Копия старого — в /etc/steer-ui/reset-<время>. */
export function ResetClean({ block }: { block?: boolean }) {
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!hasMethod('takeover_reset')) return null
  const go = async () => {
    setBusy(true)
    const t = startTask('Чистая конфигурация steer', 'Сохраняю резервную копию…')
    try {
      const r = await rpc.takeoverReset()
      for (const line of r.log) t.step(line)
      t.done('Чистая конфигурация: панель управляет steer')
      await load()
    } catch (e) {
      const err = e instanceof RpcError ? e : null
      t.fail(errText(e), err?.detail)
    }
    setBusy(false); setSure(false)
  }
  const body = <div class="sr-takeover">
    <p class="sr-small sr-sec">Если панель не может управлять steer или он не запускается: каталог /etc/steer удаляется и создаётся заново с правильными правами, steer запускается с пустой конфигурацией. Подключения и правила придётся настроить заново. Копия старых настроек и профилей сохранится в /etc/steer-ui.</p>
    {!sure
      ? <Btn sm kind="danger" disabled={busy} onClick={() => setSure(true)}>Начать с чистой конфигурации</Btn>
      : <div class="sr-takeover-confirm">
          <span>Все подключения, правила и списки на роутере будут удалены.</span>
          <Btn kind="danger" sm disabled={busy} onClick={() => void go()}>{busy ? 'Сбрасываю…' : 'Да, удалить и начать заново'}</Btn>
          <Btn sm disabled={busy} onClick={() => setSure(false)}>Отмена</Btn>
        </div>}
  </div>
  return block ? <Block title="Чистая конфигурация">{body}</Block> : body
}
