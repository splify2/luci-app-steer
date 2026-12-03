import { brand, byCatalogId, serviceFor } from './catalog'
import type { Device, Item, Rule, RuntimeOutput, Snapshot } from './rpc'

export const refs = (x?: string | string[]) => Array.isArray(x) ? x : x ? [x] : []
export function label(id:string|undefined,info?:{name?:string;label?:string;kind?:string;device?:string}) {
  if(!id)return 'Не выбран'
  const name=info?.label||info?.name
  if(info?.kind==='interface')return `${name||(/^wan\d*$/i.test(id)?id.toUpperCase():id)}${info.device?` (${info.device})`:''}`
  if(name)return name
  if(info?.kind==='direct')return 'Напрямую'
  if(info?.kind==='block')return 'Блокировка'
  const custom=id.match(/^ui_list_custom(?:_(\d+))?$/)
  return custom?`Свой список${custom[1]?' '+custom[1]:''}`:id
}
export function outputKind(kind?: string) {
  if (kind === 'interface') return 'Сетевой интерфейс'
  if (kind === 'direct') return 'Напрямую'
  if (kind === 'block') return 'Блок'
  if (kind === 'warp' || kind === 'warpbox') return 'WARP'
  if (kind === 'group') return 'Группа выходов'
  return kind ? 'Туннель' : 'Выход'
}
export function outputState(output?: RuntimeOutput) {
  if (!output) return { text:'Нет данных', tone:'idle' } as const
  if (output.unavailable || output.failed || output.up === false) return { text:'Не отвечает', tone:'bad' } as const
  if (output.kind === 'block') return { text:'Блокирует', tone:'warn' } as const
  if (output.kind === 'direct') return { text:'Напрямую', tone:'good' } as const
  if (output.up === true) return { text:'Работает', tone:'good' } as const
  return { text:'Без оценки', tone:'idle' } as const
}
export function who(rule: Rule, clients: Item[], devices: Device[] = []) {
  const people = refs(rule.for).filter(x=>x!=='lan')
  return people.length ? people.map(id=>{
    const client=clients.find(c=>c.id===id), host=devices.find(d=>d.id===id)
    return client?.label||client?.name||host?.name||id
  }).join(', ') : 'Все устройства' 
}
export type Destination = { key:string; name:string; mark?:string; color?:string; service?:string }
export function destination(id: string, snapshot: Snapshot): Destination {
  if (id === 'all') return { key:id, name:'Весь трафик' }
  const item = snapshot.lists.find(x=>x.id===id)
  const s = serviceFor(id,snapshot.lists)
  if (id === 'ui_cat_instagram') return { key:id, name:item?.label||item?.name||'Instagram', mark:'IG', color:'#b82c7a', service:s?.id }
  if (id === 'ui_cat_openai' && !s) return { key:id, name:item?.label||item?.name||'ChatGPT', mark:'GPT', color:'#087b68' }
  return { key:id, name:item?.label || item?.name || s?.name || label(id), ...(s ? { ...brand(s), service:s.id } : {}) }
}
export function selectedDestinations(rule: Rule, services: string[], snapshot: Snapshot): Destination[] {
  return [...refs(rule.to).map(ref=>destination(ref,snapshot)), ...services.flatMap(id=>{
    const s = byCatalogId.get(id)
    return s ? [{ key:id, name:s.name, ...brand(s), service:id }] : []
  })]
}
