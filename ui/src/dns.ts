import ipaddr from 'ipaddr.js'
import type {DnsSettings,DraftOp,Item,Snapshot} from './rpc'
export type DnsDraft={settings:DnsSettings;servers:Item[]}
export const dnsModel=(s:Snapshot):DnsDraft=>({settings:s.dnsSettings??{},servers:s.dns})
export const eligible=(o:Item)=>['interface','awg','xsteer','tunnel','direct'].includes(o.kind??'')
export const proto:Record<string,string>={https:'DoH',tls:'DoT',quic:'DoQ',h3:'DoH3',udp:'UDP',tcp:'TCP'}
export function dnsOps(s:Snapshot,d:DnsDraft):DraftOp[]{
 const ops:DraftOp[]=[]
 function delta(op:'dns_server'|'dns_settings'|'dns_ttl',fields:string[],a:Record<string,unknown>,b:Record<string,unknown>,id?:string){
  const set:Record<string,unknown>={},unset:string[]=[]
  for(const k of fields){if(JSON.stringify(a[k])===JSON.stringify(b[k]) && !(k==='url'&&a.urlRedacted&&!b.urlRedacted))continue;if(b[k]===undefined||b[k]==='')unset.push(k);else set[k]=b[k]}
  if(Object.keys(set).length||unset.length)ops.push({op,set,unset,...(id?{id}:{})})
 }
 for(const row of d.servers)delta('dns_server',['url','ips','out','bootstrap','servers','mode','fragment'],s.dns.find(i=>i.id===row.id)??{},row,row.id)
 for(const row of s.dns)if(!d.servers.some(x=>x.id===row.id))ops.push({op:'dns_remove',id:row.id})
 delta('dns_settings',['mode','bootstrap','upstream','other','cache','traceroute_hops','mesh_clients'],s.dnsSettings??{},d.settings)
 delta('dns_ttl',['min','max','negative'],s.dnsSettings?.cache_ttl??{},d.settings.cache_ttl??{})
 return ops
}
export function dnsProblem(d:DnsDraft,outputs:Item[]){
 const g=d.settings,ttl=g.cache_ttl??{};const ips=(a?:string[])=>a?.every(ip=>ipaddr.isValid(ip))??true
 if(!ips(g.bootstrap))return 'Bootstrap: укажите IP-адреса.'
 if(g.cache!=null&&(!Number.isInteger(g.cache)||g.cache<0||g.cache>100000))return 'Размер кэша: от 0 до 100000 записей.'
 for(const k of ['min','max','negative'] as const){const n=ttl[k];if(n!=null&&(!Number.isInteger(n)||n<(k==='max'?1:0)||n>(k==='max'?604800:86400)))return `TTL (${k}): недопустимое число секунд.`}
 if((ttl.min??10)>(ttl.max??3600))return 'Минимальное время жизни не может быть больше максимального.'
 for(const ref of [g.upstream,g.other])if(ref&&!d.servers.some(x=>x.id===ref))return `Сервер «${ref}» больше не существует.`
 for(const u of d.servers){const why=(()=>{
  if(u.servers){if(u.url||u.urlRedacted)return 'нельзя одновременно указать группу и URL';if(!u.servers.length)return 'выберите хотя бы один сервер';if(new Set(u.servers).size!==u.servers.length||u.servers.some(n=>!d.servers.some(x=>x.id===n&&!x.servers)))return 'нужны разные серверы, не группы';if(u.mode&&!['race','failover'].includes(u.mode))return 'неизвестный режим группы';return}
  const scheme=u.url?.split(':')[0];if(!u.urlRedacted&&(!scheme||!proto[scheme]))return 'укажите URL с поддерживаемым протоколом';
  if(u.url&&!u.urlRedacted){let host;try{host=new URL(u.url).hostname.replace(/^\[|\]$/g,'')}catch{return 'проверьте URL'}if(!host)return 'нет адреса';if(!ipaddr.isValid(host)){if(scheme==='tcp'||scheme==='udp')return 'для обычного DNS нужен IP-адрес';if(!u.ips?.length&&!u.bootstrap?.length&&!g.bootstrap?.length)return 'укажите IP сервера или bootstrap'}}
  if(u.fragment&&!['tls','https'].includes(scheme??''))return 'фрагментация доступна только для DoT и DoH';if(!ips(u.ips)||!ips(u.bootstrap))return 'проверьте IP-адреса';if(u.out&&u.out!=='direct'&&!outputs.some(o=>o.id===u.out&&eligible(o)))return 'выберите выход со своим устройством'
 })();if(why)return `${u.id}: ${why}.`}
 return ''
}
