import { expect, it } from 'vitest'
import { catalog, matches, type Service } from '../src/catalog'

const test: Service = { id: 'test', name: 'Test', file: 'test.lst', kind: 'SRS', source: 'test',
  domains: ['example.org', '=just.example.net'], prefixes: ['192.0.2.0/24', '2001:db8::/32'] }
it('matches suffix on the label boundary, qualified names and exact-only entries', () => {
  for (const q of ['EXAMPLE.ORG.', 'one.example.org', 'just.example.net']) expect(matches(test, q)).toBe(true)
  for (const q of ['otherexample.org', 'sub.just.example.net', 'example.org.invalid', 'org', '']) expect(matches(test, q)).toBe(false)
})
it('tests prefixes in both address families', () => {
  for (const q of ['192.0.2.4', '2001:db8:0:1::1']) expect(matches(test, q)).toBe(true)
  for (const q of ['192.0.3.4', '2001:db9::1', '999.1.2.3']) expect(matches(test, q)).toBe(false)
})
it('uses a snapshot with real entries and provides no false match from catalog names', () => {
  const youtube = catalog.entries.find(x => x.id === 'itdoginfo:youtube')!
  expect(matches(youtube, 'www.youtube.com')).toBe(true)
  expect(matches(youtube, 'Youtube')).toBe(false)
  expect(catalog.entries.every(e => !e.id.toLowerCase().includes('tachyon'))).toBe(true)
})
it('distinguishes Claude, ChatGPT and Gemini and preserves the disk layout',async()=>{
 const {brand}=await import('../src/catalog'); const badges=['openai','anthropic','google_ai'].map(id=>brand({...test,id}));expect(new Set(badges.map(x=>x.mark)).size).toBe(3);expect(new Set(badges.map(x=>x.color)).size).toBe(3)
 expect(catalog.entries.find(x=>x.id==='itdoginfo:youtube')?.file).toBe('itdoginfo/domains/youtube.srs')
})
