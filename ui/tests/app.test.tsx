import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, expect, it, vi } from 'vitest'
import { App, moveRule } from '../src/App'
import { type Caps, type Mode, type Snapshot, type SteerRpc } from '../src/rpc'
import { serviceFor } from '../src/catalog'
import { draftOps } from '../src/draft'
import { newDraft } from '../src/components/Editor'

afterEach(cleanup)
const snapshot: Snapshot = { rev:'sample', sourceFormat:'yaml', editable:true,
  clients:[{ id:'guests', label:'Гости' }], lists:[{id:'ui_cat_youtube'}, {id:'custom_discord',srs:true,catalogIds:['svc_itdoginfo_discord']}],
  outputs:[{id:'vpn',label:'Домашний VPN',on_fail:'direct',kind:'tunnel'},{id:'block',kind:'block'}], dns:[{id:'safe'}],
  rules:[{index:0,name:'Видео и соцсети',for:'guests',to:['ui_cat_youtube','ui_cat_instagram','custom_discord'],out:'vpn',torrent:'direct',
    dns:{url:'https://dns.example',urlRedacted:true}}, {index:1,name:'Реклама',to:'all',out:'block',enabled:false}] }
function mock(mode: Mode='preview', writable=true): SteerRpc {
  const caps: Caps = { mode, present:mode==='readonly_splify2', reasons:[], core:{available:true,version:'2.3.1'},
    daemon:{available:true,customSource:false},features:{write:writable,draft:mode==='preview',specSource:'source_or_convert'} }
  return { dnsStatus:vi.fn(async()=>[]), capabilities:vi.fn(async()=>caps), coexist:vi.fn(async()=>caps), writeAccess:vi.fn(async()=>writable),
    apply:vi.fn(async()=>({ saved:true, applied:true, rev:'next' })),
    status:vi.fn(async()=>[{id:'vpn',up:false,failed:true,unavailable:false},{id:'block',kind:'block',up:true,failed:false,unavailable:false}]),
    snapshot:vi.fn(async()=>snapshot),diag:vi.fn(async()=>({healthy:false,checks:[{id:'table',verdict:'fail'}]})),
    devices:vi.fn(async()=>[{id:'host_phone',name:'Телефон',up:true,present:true,selectable:true}]),
    explain:vi.fn(async(target:string)=>({target,result:'matched' as const,output:'vpn'})) }
}
const toggle = (subject:ReturnType<typeof within>, name:string|RegExp) => subject.getAllByRole('switch', {name})[0]
async function open() {
  fireEvent.click(await screen.findByRole('button',{name:'Открыть редактор: Видео и соцсети'}))
  return within(screen.getByRole('region',{name:'Правило №1'}))
}
const rows = () => within(screen.getByRole('list')).getAllByRole('listitem')

it('reflects installed services in rules, selected tiles and Ctrl+K results', async () => {
  render(<App rpc={mock()} />)
  await screen.findByText('Видео и соцсети')
  expect(within(rows()[0]).getByText('Гости')).toBeTruthy()
  expect(within(rows()[0]).getByLabelText('Instagram')).toBeTruthy()
  expect(within(rows()[1]).getByText('Выключено')).toBeTruthy()
  expect(within(rows()[1]).queryByText('Блокирует')).toBeNull()
  const editor = await open()
  expect(editor.getAllByRole('heading',{level:3}).map(h=>h.textContent)).toEqual(['1. Что','2. Куда','3. Для кого'])
  for(const name of ['YouTube','Discord',/^Meta/]) expect(toggle(editor,name).getAttribute('aria-checked')).toBe('true')
  const tiles = editor.getAllByRole('switch').filter(b=>b.closest('.su-tile'))
  expect(tiles.slice(0,3).every(tile=>tile.getAttribute('aria-checked')==='true')).toBe(true)
  fireEvent.click(editor.getByRole('button',{name:'Видео',exact:true}))
  expect(editor.queryByRole('switch',{name:'Discord'})).toBeNull()
  fireEvent.input(editor.getByRole('searchbox',{name:'Фильтр по названию'}),{target:{value:'no matching title'}})
  expect(editor.getByText('Ничего не найдено')).toBeTruthy()
  fireEvent.keyDown(document,{key:'k',ctrlKey:true})
  const modal = screen.getByRole('dialog',{name:'Найти сайт или IP'}), search = within(modal)
  const query = search.getByRole('searchbox')
  expect(document.activeElement).toBe(query)
  fireEvent.input(query,{target:{value:'104.16.0.1'}})
  expect(toggle(search,'Cloudflare')).toBeTruthy()
  fireEvent.input(query,{target:{value:'notfound.invalid'}})
  expect(search.getByText(/В локальном индексе совпадений нет/)).toBeTruthy()
  fireEvent.input(query,{target:{value:'youtube.com'}})
  fireEvent.click(search.getByRole('button',{name:'Состав: YouTube'}))
  expect(search.getByText('youtube.com')).toBeTruthy()
  expect(toggle(search,'YouTube').getAttribute('aria-checked')).toBe('true')
  fireEvent.click(toggle(search,'YouTube'))
  expect(toggle(search,'YouTube').getAttribute('aria-checked')).toBe('false')
  fireEvent(modal,new Event('cancel',{cancelable:true}))
  expect(screen.queryByRole('dialog',{name:'Найти сайт или IP'})).toBeNull()
  expect(editor.queryByRole('button',{name:'Убрать: YouTube'})).toBeNull()
  expect(editor.getByLabelText('URL (часть адреса скрыта)')).toBeTruthy()
  expect(editor.getByText('Политики торрент-трафика не поддерживаются со списками SRS.')).toBeTruthy()
  expect(serviceFor('ui_cat_discord',[])?.name).toBe('Discord')
  expect(serviceFor('ui_cat_instagram',[])?.name).toMatch(/^Meta/)
  expect(serviceFor('custom_discord',snapshot.lists)?.id).toBe('svc_itdoginfo_discord')
})
it('saves inline toggles with revision, and reverting a toggle clears the draft',async()=>{
  const rpc=mock(); render(<App rpc={rpc}/>)
  const enabled=await screen.findByRole('switch',{name:'Включено: Видео и соцсети'})
  fireEvent.click(enabled)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByText('Изменено правил: 1')).toBeTruthy()
  fireEvent.click(enabled)
  expect(screen.queryByText(/Изменено правил/)).toBeNull()
  fireEvent.click(enabled)
  fireEvent.click(screen.getByRole('button',{name:'Сохранить и применить'}))
  await waitFor(()=>expect(rpc.apply).toHaveBeenCalledWith([{op:'enable',id:0,enabled:false}],'sample'))
  expect(await screen.findByText('Правила применены.')).toBeTruthy()
})
it('offers real output cards, selectable client chips, and keeps unknown DNS fields out of patches',async()=>{
  const rpc=mock(); render(<App rpc={rpc}/>)
  const editor=await open()
  expect(editor.getByText(/маршрут может не работать/)).toBeTruthy()
  fireEvent.click(editor.getByRole('button',{name:/Блокировка/}))
  const people=within(editor.getByRole('group',{name:'Для кого'}))
  fireEvent.click(people.getByRole('button',{name:'Все устройства'}))
  fireEvent.click(people.getByRole('button',{name:'Выбрать'}))
  expect((editor.getByRole('button',{name:'Готово'}) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(editor.getByRole('button',{name:'Телефон'}))
  fireEvent.click(editor.getByLabelText('Фрагментация TLS'))
  fireEvent.click(editor.getByRole('button',{name:'Готово'}))
  fireEvent.click(screen.getByRole('button',{name:'Сохранить и применить'}))
  await waitFor(()=>expect(rpc.apply).toHaveBeenCalledWith([
    {op:'add_client',id:'host_phone',device:'host_phone'},
    {op:'set',id:0,set:{out:'block',for:['host_phone']},unset:[],dnsPatch:{set:{fragment:true},unset:[]}},
  ],'sample'))
})
it.each(['denied','readonly_splify2','fallback'] as const)('shows rules and composition without editing: %s',async mode=>{
  const rpc=mock(mode==='readonly_splify2'?mode:'preview',mode!=='denied')
  if(mode==='fallback') vi.mocked(rpc.snapshot).mockResolvedValue({...snapshot,editable:false,reason:'lossy_convert'})
  render(<App rpc={rpc}/>)
  expect(await screen.findByText(/^Только просмотр:/)).toBeTruthy()
  fireEvent.click(await screen.findByRole('button',{name:'Просмотреть: Видео и соцсети'}))
  expect((toggle(within(screen.getByRole('region',{name:'Правило №1'})),'YouTube') as HTMLButtonElement).disabled).toBe(true)
  expect(screen.queryByRole('button',{name:'Готово'})).toBeNull()
  expect(screen.queryByText('+ Правило')).toBeNull()
})
it('moves the whole list with both arrows and drag and reverses the draft', async()=>{
  render(<App rpc={mock()}/>)
  fireEvent.click(await screen.findByRole('button',{name:'Ниже: Видео и соцсети'}))
  expect(within(rows()[0]).getByText('Реклама')).toBeTruthy()
  const transfer={setData:vi.fn(),effectAllowed:'',dropEffect:''}
  fireEvent.dragStart(rows()[1].querySelector('.su-handle')!,{dataTransfer:transfer})
  fireEvent.dragOver(rows()[0],{dataTransfer:transfer})
  fireEvent.drop(rows()[0],{dataTransfer:transfer})
  expect(within(rows()[0]).getByText('Видео и соцсети')).toBeTruthy()
  expect(screen.queryByText(/Изменено правил/)).toBeNull()
  expect(moveRule([1,2,3],1,2)).toEqual([2,3,1])
})
it('keeps URL and manual entries visible in the draft; only the manual list can be applied',async()=>{
  const rpc=mock(); render(<App rpc={rpc}/>)
  const editor=await open()
  fireEvent.input(editor.getByLabelText('Домены или сети, по записи на строку'),{target:{value:'example.net\n2001:db8::/32'}})
  fireEvent.click(editor.getByRole('button',{name:'Добавить URL'}))
  fireEvent.input(editor.getByLabelText('HTTPS-адрес списка 1'),{target:{value:'https://example.net/set.srs'}})
  fireEvent.click(editor.getByText('Готово'))
  fireEvent.click(screen.getByRole('button',{name:'Сохранить и применить'}))
  expect((await screen.findByRole('alert')).textContent).toMatch(/Списки по URL/)
  expect(rpc.apply).not.toHaveBeenCalled()
  const reopened=await open()
  expect((reopened.getByLabelText('Домены или сети, по записи на строку') as HTMLTextAreaElement).value).toBe('example.net\n2001:db8::/32')
  expect((reopened.getByLabelText('HTTPS-адрес списка 1') as HTMLInputElement).value).toBe('https://example.net/set.srs')
  const draft={...newDraft(snapshot.rules[0]),manual:'example.net'}
  expect(draftOps(snapshot,[draft],[],[0,1],[])[0]).toMatchObject({op:'add_list',kind:'manual',text:'example.net'})
})
it('shows daemon errors without hiding rules; the poll timer is disposed',async()=>{
  const rpc=mock(); vi.mocked(rpc.status).mockRejectedValue(new Error('Демон недоступен'))
  const {unmount}=render(<App rpc={rpc}/>)
  expect(await screen.findByText('Видео и соцсети')).toBeTruthy()
  fireEvent.click(screen.getByText('Диагностика'))
  expect(await screen.findByText('Проверки нашли ошибки')).toBeTruthy()
  fireEvent.input(screen.getByLabelText('Домен или IP в применённых правилах'),{target:{value:'192.0.2.4'}})
  fireEvent.submit(screen.getByText('Объяснить маршрут').closest('form')!)
  expect(await screen.findByText('192.0.2.4: выход «vpn»')).toBeTruthy()
  const calls=vi.spyOn(globalThis,'clearTimeout')
  try {unmount();expect(calls).toHaveBeenCalled()} finally {calls.mockRestore()}
})

it('keeps unknown DNS keys even when switching from an inline server to a group',()=>{
  const initial=snapshot.rules[0]
  const draft=newDraft({...initial,dns:{servers:['safe'],mode:'race'}})
  expect(draftOps(snapshot,[draft],[],[0,1],[])).toEqual([
    {op:'set',id:0,set:{},unset:[],dnsPatch:{set:{servers:['safe'],mode:'race'},unset:['url']}},
  ])
})
