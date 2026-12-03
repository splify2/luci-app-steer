import ipaddr from 'ipaddr.js'
import data from '../../assets/catalog/index.json'
export type Service = { id: string; name: string; file: string; kind: string; source: string;
  count?: number; domains?: string[]; prefixes?: string[]; conditions?: string[]; partial?: boolean }
export const catalog = data as { version: string; entries: Service[] }
const brands: [RegExp, string, string][] = [
  [/youtube/i, '#ff0033', 'YT'], [/discord/i, '#5865f2', 'DC'], [/telegram/i, '#229ed9', 'TG'],
  [/meta/i, '#0866ff', 'M'], [/tiktok/i, '#fe2c55', 'TT'], [/twitter/i, '#16181c', 'X'],
  [/openai|chatgpt/i, '#087b68', 'GPT'], [/anthropic|claude/i, '#aa5034', 'CL'], [/google_ai/i, '#6149a6', 'GE'], [/google/i, '#4285f4', 'G'], [/roblox/i, '#e2231a', 'RB'],
  [/twitch/i, '#9146ff', 'TW'], [/steam/i, '#1b2838', 'ST'], [/valve/i, '#8e3924', 'VA'], [/cloudflare/i, '#f38020', 'CF'],
  [/cloudfront/i, '#ff9900', 'AW'], [/hetzner/i, '#d50c2d', 'HZ'], [/digitalocean/i, '#0080ff', 'DO'],
]
export function brand(service: Service) {
  const known = brands.find(([regex]) => regex.test(service.id))
  if (known) return { color: known[1], mark: known[2] }
  const hash = [...service.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0)
  return { color: `hsl(${hash%360} 56% ${32+(hash%9)}%)`, mark: service.name.trim().slice(0, 2).toUpperCase() }
}
export function matches(service: Service, query: string) {
  const name = query.trim().toLowerCase().replace(/\.$/, '')
  if (!name) return false
  if (ipaddr.isValid(name)) {
    const address = ipaddr.parse(name)
    return service.prefixes?.some(prefix => {
      try {
        const [net, len] = ipaddr.parseCIDR(prefix)
        return address instanceof ipaddr.IPv4 && net instanceof ipaddr.IPv4 ? address.match(net, len)
          : address instanceof ipaddr.IPv6 && net instanceof ipaddr.IPv6 && address.match(net, len)
      } catch { return false }
    }) ?? false
  }
  return service.domains?.some(pattern => pattern[0] === '=' ? name === pattern.slice(1)
    : name === pattern || name.endsWith(`.${pattern}`)) ?? false
}

export const byCatalogId = new Map(catalog.entries.map(s => [s.id, s]))
const aliases: Record<string, string> = { instagram:'meta', facebook:'meta', whatsapp:'meta', openai:'openai', chatgpt:'openai', claude:'anthropic' }
function tokenFor(s: Service) { return s.file.split('/').at(-1)?.replace(/\.(srs|lst)(\.lst)?$/i, '') ?? '' }
export function serviceFor(ref: string, items: {id:string; catalogIds?:string[]}[]) {
  const item = items.find(x => x.id === ref)
  const exact = item?.catalogIds?.map(x => byCatalogId.get(x)).find(Boolean)
  if (exact) return exact
  const key = ref.match(/^ui_cat_(.+)$/i)?.[1]?.toLowerCase()
  if (!key) return undefined
  const token = aliases[key] ?? key
  return catalog.entries.find(s => tokenFor(s) === token)
}
export function categoryOf(service: Service) {
  const key = tokenFor(service)
  if (/youtube|tiktok|twitch|netflix|vimeo|video/.test(key)) return 'Видео'
  if (/meta|instagram|facebook|twitter|reddit|social/.test(key)) return 'Соцсети'
  if (/discord|telegram|signal|messenger|skype|whatsapp|meet/.test(key)) return 'Мессенджеры'
  if (/openai|anthropic|google_ai|bing_ai|copilot|gemini|deepseek/.test(key)) return 'ИИ'
  if (/cloud|hetzner|ovh|digitalocean|azure|amazon|hosting/.test(key)) return 'Облака'
  if (/game|steam|roblox|valve|playstation|xbox|b4geoip/.test(service.id)) return 'Игры'
  return 'Другое'
}
