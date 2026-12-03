import ipaddr from 'ipaddr.js'
import data from '../../assets/catalog/index.json'
export type Service = { id: string; name: string; file: string; kind: string; source: string;
  count?: number; domains?: string[]; prefixes?: string[]; conditions?: string[]; partial?: boolean }
export const catalog = data as { version: string; entries: Service[] }
const brands: [RegExp, string, string][] = [
  [/youtube/i, '#ff0033', 'YT'], [/discord/i, '#5865f2', 'DC'], [/telegram/i, '#229ed9', 'TG'],
  [/meta/i, '#0866ff', 'M'], [/tiktok/i, '#fe2c55', 'TT'], [/twitter/i, '#16181c', 'X'],
  [/google_ai|anthropic/i, '#10a37f', 'AI'], [/google/i, '#4285f4', 'G'], [/roblox/i, '#e2231a', 'RB'],
  [/twitch/i, '#9146ff', 'TW'], [/steam|valve/i, '#1b2838', 'ST'], [/cloudflare/i, '#f38020', 'CF'],
  [/cloudfront/i, '#ff9900', 'AW'], [/hetzner/i, '#d50c2d', 'HZ'], [/digitalocean/i, '#0080ff', 'DO'],
]
const colors = ['#6366f1', '#0ea5e9', '#14b8a6', '#f59e0b', '#ec4899', '#64748b']
export function brand(service: Service) {
  const known = brands.find(([regex]) => regex.test(service.id))
  if (known) return { color: known[1], mark: known[2] }
  const hash = [...service.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0)
  return { color: colors[hash % colors.length], mark: service.name.trim().slice(0, 2).toUpperCase() }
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
