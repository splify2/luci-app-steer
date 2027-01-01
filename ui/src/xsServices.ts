import { useEffect, useState } from 'preact/hooks'
import { hasMethod, rpc, type Catalog, type Spec, type XsService, type XsSub } from './rpc'
import type { Svc } from './model'

/* Сервисы, к которым нода xsteer выпускает подписку. null — без ограничения или подписки нет.
   Панель роутера читает их из JSON подписки; проверяет адреса всё равно нода. */
const cache = new Map<string, Promise<XsService[] | null>>()
const only = (s: XsSub) => (s.none || !s.services?.length ? null : s.services)

export function rememberSub(out: string, s: XsSub) { cache.set(out, Promise.resolve(only(s))) }

function subServices(out: string): Promise<XsService[] | null> {
  let p = cache.get(out)
  if (!p) {
    p = rpc.xsSubStatus(out).then(only, () => { cache.delete(out); return null })
    cache.set(out, p)
  }
  return p
}

export function useSubServices(spec: Spec | null, out: string): XsService[] | null {
  const xs = !!out && spec?.outputs?.[out]?.kind === 'xsteer' && hasMethod('xsteer_sub_status')
  const [v, setV] = useState<XsService[] | null>(null)
  useEffect(() => {
    setV(null)
    if (!xs) return
    let live = true
    void subServices(out).then((r) => { if (live) setV(r) })
    return () => { live = false }
  }, [out, xs])
  return xs ? v : null
}

/** Пропустит ли подключение сервис: ограничены бывают только подписки xsteer. */
export async function allowsService(spec: Spec | null, out: string, s: Svc | null, cat: Catalog | null): Promise<boolean> {
  if (spec?.outputs?.[out]?.kind !== 'xsteer' || !hasMethod('xsteer_sub_status')) return true
  const v = await subServices(out)
  return !v || (!!s && allowedSvc(v, cat)(s))
}

/** Плитки каталога, которые подписка пропустит: по id списка или по тому же файлу. */
export function allowedSvc(services: XsService[], cat: Catalog | null): (s: Svc) => boolean {
  const ids = new Set(services.flatMap((s) => s.lists))
  const files = new Set((cat?.entries ?? []).filter((e) => ids.has(e.id)).map((e) => e.file))
  return (s) => !!s.entry && (ids.has(s.id) || [s.entry.file, ...(s.alt ?? [])].some((f) => files.has(f)))
}
