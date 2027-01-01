import { arr, coreAtLeast, str } from '../model'
import { canWrite, edit, useStore } from '../store'
import { Block, Field, Group, ListText, Row, Seg, Switch } from '../ui/kit'
import type { Json } from '../rpc'

type Obj = Record<string, Json | undefined>
type Mode = 'block' | 'redirect' | 'allow'

/* Чужой DNS клиентов (dns.guard) и короткий путь для туннелей (lan.offload): ядро 2.8.5 и новее. */
export function CoreExtras() {
  const st = useStore()
  if (!coreAtLeast(st.state?.core.version, '2.8.5')) return null
  return <><Guard /><Offload /></>
}

function Guard() {
  const st = useStore(), w = canWrite()
  const g = ((st.draft?.dns as Obj | undefined)?.guard as Obj | undefined) ?? {}
  const on = g.enabled === true, mode = (str(g.other) || 'block') as Mode, main = str(g.main)
  const set = (k: string, v?: Json) => edit((x) => {
    const d = (x.dns ??= {}) as Obj, q = { ...(d.guard as Obj | undefined) }
    if (v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length)) delete q[k]
    else q[k] = v
    if (Object.keys(q).length) d.guard = q as Json
    else delete d.guard
    if (!Object.keys(d).length) delete x.dns
  })
  const hint: Record<Mode, string> = {
    block: 'Запросы к чужим серверам отвергаются сразу, устройство переходит на DNS роутера.',
    redirect: main ? `Все запросы, и к роутеру тоже, получает ${main}. DNS по IPv6 отвергается.` : 'Запросы к чужим серверам получает steer.',
    allow: 'Устройство ходит к чужому серверу напрямую. Сайты, найденные так, правила по доменам не узнают.',
  }
  return (
    <Block title="DNS Guard" note="Что делать, когда устройство спрашивает не DNS роутера, а чужой сервер">
      <div class="sr-form">
        <Row label="Следить за чужим DNS" hint={on ? undefined : 'Сейчас все запросы к порту 53 забирает steer'}>
          <Switch on={on} disabled={!w} label="DNS Guard" onChange={(v) => set('enabled', v)} />
        </Row>
        {on && <>
          <Group label="Чужой DNS">
            <Seg full value={mode} disabled={!w} onChange={(v: Mode) => set('other', v === 'block' ? undefined : v)} options={[
              { v: 'block', label: 'Отвергнуть' }, { v: 'redirect', label: 'Завернуть' }, { v: 'allow', label: 'Пропустить' },
            ]} />
            <p class="sr-small sr-muted" style={{ marginTop: 6 }}>{hint[mode]}</p>
          </Group>
          <Field label="Свой DNS в сети" hint={main ? 'В самом сервере укажите DNS роутера, иначе правила по доменам не увидят имён' : 'AdGuard Home или Pi-hole на другом устройстве. Если его нет, оставьте пустым'}>
            <input class="sr-mono" disabled={!w} value={main} placeholder="192.168.1.2" onInput={(e) => set('main', e.currentTarget.value.trim())} />
          </Field>
          <Field label="Разрешённые серверы" hint="Через запятую, для всех устройств">
            <ListText disabled={!w} class="sr-mono" value={arr(g.allow)} placeholder="1.1.1.1, 9.9.9.9" onChange={(v) => set('allow', v)} />
          </Field>
          <Row label="Не трогать локальные адреса" hint="Серверы на 192.168.x.x, 10.x.x.x и других частных адресах">
            <Switch on={g.only_external === true} disabled={!w} label="Не трогать локальные адреса" onChange={(v) => set('only_external', v)} />
          </Row>
          <Row label="Закрыть порт 853" hint="DoT и DoQ. Если в телефоне вручную указан частный DNS, интернет на нём пропадёт">
            <Switch on={g.block_dot === true} disabled={!w} label="Закрыть порт 853" onChange={(v) => set('block_dot', v)} />
          </Row>
        </>}
      </div>
    </Block>
  )
}

function Offload() {
  const st = useStore(), w = canWrite()
  return (
    <Block title="Ускорение туннелей">
      <Row label="Короткий путь в ядре" hint="Установленные соединения через VPN минуют firewall роутера. Счётчики правил увидят только первые пакеты">
        <Switch on={(st.draft?.lan as Obj | undefined)?.offload === true} disabled={!w} label="Короткий путь в ядре" onChange={(v) => edit((x) => {
          const l = { ...(x.lan as Obj | undefined) }
          if (v) l.offload = true
          else delete l.offload
          if (Object.keys(l).length) x.lan = l as typeof x.lan
          else delete x.lan
        })} />
      </Row>
    </Block>
  )
}
