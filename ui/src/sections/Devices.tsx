import { useState } from 'preact/hooks'
import { arr, clientLabel, clientName, safeId, str, uniqueKey } from '../model'
import { hasMethod, type Obj, type Spec } from '../rpc'
import { canWrite, edit, rename, submit, useStore } from '../store'
import { Block, Btn, Empty, Field, Group, IconBtn, Modal, Page, Row, Seg, Switch, askConfirm } from '../ui/kit'
import { Select } from '../ui/Select'

/* «Устройства»: откуда ядро забирает трафик клиентов (`lan`) и именованные группы клиентов (`clients`).
   Группа — по MAC или по адресам: ядро не принимает оба ключа в одной группе. */

const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i
const V4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
/** Адрес, подсеть или диапазон IPv4/IPv6 в той форме, что принимает ядро (без ведущих нулей в октетах). */
export function addrOk(s: string): boolean {
  const one = (a: string) => V4.test(a) || (/^[0-9a-f:]+$/i.test(a) && a.includes(':') && a.split('::').length <= 2)
  const [range, ...rest] = s.split('-')
  if (rest.length === 1) return one(range) && one(rest[0]) && range.includes(':') === rest[0].includes(':')
  if (rest.length) return false
  const [a, len, ...more] = s.split('/')
  if (more.length || !one(a)) return false
  if (len === undefined) return true
  const n = Number(len); return /^\d+$/.test(len) && n <= (a.includes(':') ? 128 : 32)
}
const split = (t: string) => t.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean)
const usedBy = (d: Spec | null, id: string) => (d?.rules ?? []).filter((r) => arr(r.for).includes(id)).map((r) => str(r.name) || 'без имени')

export default function Devices() {
  return (
    <Page title="Устройства" sub="Чей трафик забирает steer и как называются группы устройств для правил">
      <div class="sr-stack">
        <Lan />
        <Clients />
      </div>
    </Page>
  )
}

function Lan() {
  const st = useStore(), w = canWrite()
  const lan = st.draft?.lan ?? {}
  const devices = arr(lan.devices).length ? arr(lan.devices) : ['br-lan']
  const addrs = arr(lan.addr)
  const [text, setText] = useState<string | null>(null)
  const outs = st.draft?.outputs ?? {}
  const wan = new Set([...Object.keys(outs), ...Object.values(outs).map((o) => str(o.device)).filter(Boolean)])
  /* Сети клиентов — мосты, порты, VLAN, Wi-Fi; туннели и WAN сюда не годятся (ядро отвергнет петлю). */
  const live = (st.live?.ifaces ?? []).filter((i) => !/wireguard|tun|tap|ppp|gre|vti|ipip|sit|amnezia/i.test(i.kind ?? ''))
  /* Порт ethernet при живом мосте почти всегда — его участник: отдельной сетью клиентов он не бывает. */
  const bridged = live.some((i) => i.kind === 'bridge')
  const ifaces = live.filter((i) => !(bridged && i.kind === 'ethernet' && !i.name.includes('.'))).map((i) => i.name).filter((n) => n !== 'lo' && !wan.has(n) && !wan.has(n.split('.')[0]))
  const all = [...new Set([...devices, ...ifaces])]
  const setDevices = (v: string[]) => edit((d) => {
    d.lan ??= {}
    if (v.length === 1 && v[0] === 'br-lan') delete d.lan.devices; else d.lan.devices = v
    if (v.length > 1) delete d.lan.addr
    if (!Object.keys(d.lan).length) delete d.lan
  })
  const bad = text !== null ? split(text).filter((a) => !addrOk(a)) : []
  const saveAddr = () => {
    if (text === null || bad.length) return
    const v = split(text)
    edit((d) => { d.lan ??= {}; if (v.length) d.lan.addr = v; else delete d.lan.addr; if (!Object.keys(d.lan).length) delete d.lan })
    setText(null)
  }
  return (
    <Block title="Откуда забирать трафик" note="Правила «все устройства» действуют на устройства из этих сетей">
      <div class="sr-form">
        <div>
          {all.map((n) => {
            const on = devices.includes(n)
            const ifc = st.live?.ifaces.find((i) => i.name === n)
            const hint = n === 'br-lan' ? 'Основная домашняя сеть' : st.live && !ifc ? 'нет на роутере' : ifc?.kind === 'bridge' ? 'Мост' : ifc?.kind === 'ethernet' ? 'Порт' : ifc?.kind || ''
            return <Row key={n} label={<span class="sr-mono">{n}</span>} hint={hint}>
              <Switch label={n} on={on} disabled={!w || (on && devices.length === 1)} onChange={(v) => setDevices(v ? [...devices, n] : devices.filter((x) => x !== n))} />
            </Row>
          })}
        </div>
        {devices.length === 1
          ? <Field label="Только эти адреса" hint="Пусто — вся сеть. Адреса, подсети или диапазоны IPv4 и IPv6 через пробел или запятую: 192.168.1.0/25, 192.168.1.200-192.168.1.220">
            <div style={{ display: 'flex', gap: 8 }}>
              <input class="sr-mono" disabled={!w} value={text ?? addrs.join(', ')} placeholder="вся сеть" onInput={(e) => setText(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && saveAddr()} />
              {text !== null && <Btn sm kind="primary" disabled={!!bad.length} onClick={saveAddr}>Готово</Btn>}
            </div>
            {bad.length > 0 && <p role="alert" class="sr-small sr-callout bad">Не адрес: {bad.join(', ')}</p>}
          </Field>
          : <p class="sr-small sr-muted">При нескольких сетях ограничить адреса нельзя — создайте группу устройств ниже.</p>}
      </div>
    </Block>
  )
}

function Clients() {
  const st = useStore(), w = canWrite()
  const clients = st.draft?.clients ?? {}
  const [open, setOpen] = useState<string | null>(null)
  const ids = Object.keys(clients)
  return (
    <Block title="Группы устройств" count={ids.length || undefined} actions={<Btn sm icon="plus" aria-label="Добавить группу устройств" disabled={!w} onClick={() => setOpen('')}>Добавить</Btn>}>
      {ids.length ? <div>{ids.map((id) => {
        const c = clients[id], users = usedBy(st.draft, id)
        const what = arr(c.mac).length ? `${arr(c.mac).length} по MAC` : arr(c.addr).length ? arr(c.addr).join(', ') : 'пусто'
        return <Row key={id} label={clientLabel(id, st.draft, st.live)} hint={[what, users.length ? `правила: ${users.join(', ')}` : 'не в правилах'].join(' · ')}>
          <IconBtn icon="pencil" label={`Изменить ${id}`} onClick={() => setOpen(id)} />
        </Row>
      })}</div>
        : <Empty>Групп нет. Группа нужна, чтобы правило действовало только на выбранные устройства — по MAC или по адресам.</Empty>}
      {open !== null && (open === '' || clients[open]) && <ClientEdit id={open} c={open ? clients[open] : {}} onClose={() => setOpen(null)} />}
    </Block>
  )
}

function ClientEdit({ id, c, onClose }: { id: string; c: Obj; onClose: () => void }) {
  const st = useStore(), w = canWrite()
  const [by, setBy] = useState<'mac' | 'addr'>(arr(c.addr).length ? 'addr' : 'mac')
  const [text, setText] = useState((by === 'mac' ? arr(c.mac) : arr(c.addr)).join('\n'))
  const named = hasMethod('names_set')
  const [title, setTitle] = useState(id && clientName(id))
  const isNew = !id
  const key = title.trim() === id || (id && named) ? id : safeId(title.trim() || 'group', 'g')
  const taken = key !== id && !!st.draft?.clients?.[key]
  const items = split(text)
  const bad = items.filter((x) => by === 'mac' ? !MAC.test(x) : !addrOk(x))
  const users = usedBy(st.draft, id)
  const hosts = (st.live?.hosts ?? []).filter((h) => h.mac && !items.some((x) => x.toLowerCase() === h.mac.toLowerCase()))
  const save = () => submit(() => edit((d) => {
    d.clients ??= {}
    const to = key === id ? id : uniqueKey(key, d.clients)
    const x: Obj = { ...(id ? d.clients[id] : {}) }
    delete x.mac; delete x.addr
    x[by] = by === 'mac' ? items.map((m) => m.toLowerCase()) : items
    if (id && to !== id) {
      // Переименование: ключ группы — её имя в спеке, на него ссылаются правила.
      delete d.clients[id]
      for (const r of d.rules ?? []) if (arr(r.for).includes(id)) r.for = arr(r.for).map((f) => f === id ? to : f)
    }
    d.clients[to] = x
    if (named) void rename('clients', to, title)
  }))
  const remove = () => edit((d) => {
    delete d.clients![id]
    if (!Object.keys(d.clients!).length) delete d.clients
  })
  return (
    <Modal title={isNew ? 'Новая группа' : clientName(id)} onClose={onClose}>
      <div class="sr-form">
        <Field label="Название" hint={title.trim() && key !== title.trim() ? `Имя в настройках: ${key}` : named ? undefined : 'Латиница, цифры, «_-.» — так группу видят правила'}>
          <input disabled={!w} value={title} placeholder="Например: Детские" onInput={(e) => setTitle(e.currentTarget.value)} />
        </Field>
        {taken && <p role="alert" class="sr-small sr-callout bad">Группа «{key}» уже есть</p>}
        <Group label="Как узнавать устройства">
          <Seg full disabled={!w} value={by} onChange={(v) => { setBy(v); setText('') }}
            options={[{ v: 'mac', label: 'По MAC' }, { v: 'addr', label: 'По адресам' }]} />
        </Group>
        <Field label={by === 'mac' ? 'MAC-адреса' : 'Адреса и подсети'}
          hint={by === 'mac' ? 'По одному в строке. MAC узнаёт устройство и по IPv4, и по IPv6' : 'IPv4 и IPv6: адрес, подсеть 192.168.1.64/26 или диапазон. Устройство из одних IPv4 по IPv6 не узнаётся'}>
          <textarea rows={4} class="sr-mono" disabled={!w} value={text} placeholder={by === 'mac' ? 'aa:bb:cc:dd:ee:ff' : '192.168.1.64/26'} onInput={(e) => setText(e.currentTarget.value)} />
        </Field>
        {by === 'mac' && hosts.length > 0 && w && <Group label="Добавить из сети">
          <Select aria-label="Добавить из сети" value="" onChange={(e) => { const m = e.currentTarget.value; if (m) setText([...items, m].join('\n')) }}>
            <option value="">выберите устройство…</option>
            {hosts.map((h) => <option key={h.mac} value={h.mac}>{h.name || h.ip} · {h.mac}</option>)}
          </Select>
        </Group>}
        {bad.length > 0 && <p role="alert" class="sr-small sr-callout bad">{by === 'mac' ? 'Не MAC' : 'Не адрес'}: {bad.join(', ')}</p>}
        <div class="sr-modal-actions">
          {!isNew && <Btn kind="danger" disabled={!w || users.length > 0} title={users.length ? `Используют правила: ${users.join(', ')}` : undefined} onClick={() => { void askConfirm(`Удалить группу «${clientName(id)}»?`, { title: 'Удалить группу?', ok: 'Удалить', danger: true }).then((ok) => { if (ok) { remove(); onClose() } }) }}>Удалить</Btn>}
          <span style={{ flex: 1 }} />
          <Btn onClick={onClose}>Отмена</Btn>
          <Btn kind="primary" disabled={!w || st.applying || !items.length || bad.length > 0 || taken || (isNew && !title.trim())} onClick={() => void save().then((ok) => { if (ok) onClose() })}>Готово</Btn>
        </div>
        {users.length > 0 && <p class="sr-small sr-muted">Удалить нельзя, пока группу используют правила: {users.join(', ')}.</p>}
      </div>
    </Modal>
  )
}
