import {expect,it} from 'vitest'
import {dnsModel,dnsOps,dnsProblem} from '../src/dns'
import type {Snapshot} from '../src/rpc'
const source:Snapshot={rev:'r',sourceFormat:'yaml',rules:[],clients:[],outputs:[],lists:[],dns:[{id:'one',url:'https://example.org',urlRedacted:true,ips:['192.0.2.1']},{id:'two',url:'udp://192.0.2.2'},{id:'g',servers:['one','two']}],dnsSettings:{cache_ttl:{max:90}}}
it('sends only changed fields, preserving hidden URL path and unrelated TTL keys',()=>{
 const m=dnsModel(source);expect(dnsOps(source,m)).toEqual([]);expect(dnsProblem(m,[])).toBe('')
 m.servers=m.servers.map(u=>u.id==='one'?{...u,fragment:true}:u.id==='g'?{...u,servers:['two','one'],mode:'race'}:u);m.settings={cache_ttl:{max:90,min:3}}
 expect(dnsOps(source,m)).toEqual([{op:'dns_server',id:'one',set:{fragment:true},unset:[]},{op:'dns_server',id:'g',set:{mode:'race',servers:['two','one']},unset:[]},{op:'dns_ttl',set:{min:3},unset:[]}])
})
it('rejects ambiguous upstreams, nested groups, duplicate members and unsupported fragmentation',()=>{
 for(const row of [{servers:['g']},{servers:['one','one']},{servers:['one'],url:'tls://dns.example'},{url:'quic://192.0.2.1',fragment:true}])expect(dnsProblem({...dnsModel(source),servers:[...source.dns,{id:'bad',...row}]},[])).toContain('bad:')
})
