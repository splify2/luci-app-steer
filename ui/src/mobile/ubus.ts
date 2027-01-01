import type { Bridge } from '../rpc'

/* Мост к rpcd без LuCI: страница /mobile/ ходит в /ubus сама, со своей сессией.
 * Сессия живёт неделю и хранится на телефоне; rpcd забывает её при перезагрузке роутера. */

const KEY = 'steer-ui:mobile-sid'
const NULL_SID = '00000000000000000000000000000000'
export const SESSION_SECONDS = 7 * 24 * 3600

/* Что у LuCI-моста (view/steer/index.js) проверяется как отдельное право; остальное — право на apply. */
const OWN_ACCESS = ['engine', 'amnezia_preview', 'amnezia_import', 'amnezia_cleanup', 'xsteer_import', 'xsteer_enroll', 'xsteer_select',
  'xsteer_probe', 'xsteer_rebuild', 'xsteer_cleanup', 'xsteer_sub_import', 'xsteer_sub_reenroll', 'zm_migrate_apply', 'zm_migrate_undo', 'takeover_apply', 'takeover_reset',
  'core_install', 'plugin_update', 'plugin_migrate', 'update_run', 'awg_install', 'sub_set', 'sub_refresh', 'remote_set']
const LONG = ['takeover_apply', 'takeover_reset', 'zm_migrate_preview', 'sub_refresh', 'core_status', 'core_install', 'update_status', 'awg_status', 'awg_install', 'zapret2_apply', 'zapret2_game', 'zapret2_discord', 'zapret2_service', 'zapret2_latest', 'zapret2_exclude_set', 'zapret2_conf', 'zapret2_remove_info', 'warp_zm', 'apply', 'fetch_lists']

/* Текст ошибки повторяет LuCI (код JSON-RPC и «Access denied»): по нему rpc.ts узнаёт отказ сессии. */
export class UbusError extends Error {
  constructor(readonly code: number, message: string) { super(`ubus ${code}: ${message}`) }
}
const STATUS: Record<number, string> = { 2: 'Invalid argument', 3: 'Method not found', 4: 'Not found', 5: 'No data', 6: 'Permission denied', 7: 'Timeout', 8: 'Not supported' }

let seq = 0
async function ubus(sid: string, object: string, method: string, args: Record<string, unknown>, ms: number): Promise<Record<string, unknown>> {
  const ctl = new AbortController()
  const timer = window.setTimeout(() => ctl.abort(), ms)
  try {
    const res = await fetch('/ubus', {
      method: 'POST', credentials: 'omit', signal: ctl.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method: 'call', params: [sid, object, method, args] }),
    })
    const j = await res.json() as { error?: { code: number; message: string }; result?: [number, Record<string, unknown>?] }
    if (j.error) throw new UbusError(j.error.code, j.error.message)
    const [code, data] = j.result ?? [-1]
    if (code !== 0) throw new UbusError(code, STATUS[code] ?? 'Error')
    return data ?? {}
  } catch (e) {
    if (ctl.signal.aborted) throw new UbusError(7, 'Timeout')
    throw e
  } finally { window.clearTimeout(timer) }
}

/* Если хранилище недоступно (приватный режим), сессия живёт до закрытия страницы. */
let mem = ''
export const session = {
  get: () => { try { return localStorage.getItem(KEY) || mem } catch { return mem } },
  set: (sid: string) => { mem = sid; try { if (sid) localStorage.setItem(KEY, sid); else localStorage.removeItem(KEY) } catch { /* приватный режим */ } },
}

/** Вход: тот же пользователь и пароль, что у LuCI. */
export async function login(username: string, password: string): Promise<string> {
  const r = await ubus(NULL_SID, 'session', 'login', { username, password, timeout: SESSION_SECONDS }, 20000)
  const sid = String(r.ubus_rpc_session ?? '')
  if (!/^[0-9a-f]{32}$/.test(sid)) throw new UbusError(-1, 'Bad session')
  session.set(sid)
  return sid
}

/** Сессия жива и пускает к панели. Любая ошибка — «войдите заново». */
export async function alive(sid: string): Promise<boolean> {
  if (!sid) return false
  try { return (await ubus(sid, 'session', 'access', { scope: 'ubus', object: 'steer-ui', function: 'state' }, 15000)).access === true }
  catch { return false }
}

export async function logout(): Promise<void> {
  const sid = session.get()
  session.set('')
  if (sid) await ubus(sid, 'session', 'destroy', {}, 8000).catch(() => {})
}

/** Мост для панели: любой метод steer-ui, плюс write_access как у LuCI. onDenied — сессия кончилась. */
export function bridge(onDenied: () => void): Bridge {
  const deny = (e: unknown) => { if (e instanceof UbusError && e.code === -32002) onDenied(); throw e }
  return new Proxy({} as Bridge, {
    get: (_t, method) => {
      if (typeof method !== 'string') return undefined
      if (method === 'write_access') return (a?: Record<string, unknown>) => {
        const m = String(a?.method ?? '')
        return ubus(session.get(), 'session', 'access', { scope: 'ubus', object: 'steer-ui', function: OWN_ACCESS.includes(m) ? m : 'apply' }, 15000).catch(deny)
      }
      const ms = method.startsWith('zm_migrate_') ? 190000 : method.startsWith('xsteer_') || method.startsWith('amnezia_') || LONG.includes(method) ? 70000 : 30000
      return (a?: Record<string, unknown>) => {
        const args: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(a ?? {})) if (v !== undefined) args[k] = v
        return ubus(session.get(), 'steer-ui', method, args, ms).catch(deny)
      }
    },
  })
}
