import { patch } from '../src/diff'
import type { Bridge, FileOp, PatchOp, State } from '../src/rpc'

/** Роутер, который помнит применённое: state отдаёт спеку после всех apply. deny — отказ вместо применения. */
export interface Router { now: State; sent: { patch: PatchOp[]; files: FileOp[] }[]; deny: null | Record<string, unknown>; touch(fn: (s: State) => void): void; bridge: Bridge }
export function router(state: State): Router {
  let rev = 1
  const now = structuredClone(state), sent: { patch: PatchOp[]; files: FileOp[] }[] = []
  const at = () => `sha256:${rev}`
  const r: Router = {
    now, sent, deny: null,
    /** Настройки сменил кто-то другой. */
    touch(fn: (s: State) => void) { fn(now); rev++ },
    bridge: {
      state: async () => structuredClone({ ...now, rev: at() }),
      apply: async (a) => {
        if (a!.rev !== at()) return { ok: false, code: 'conflict', message: 'conflict' }
        if (r.deny) return r.deny
        sent.push({ patch: a!.patch as PatchOp[], files: a!.files as FileOp[] })
        patch(now.spec as never, a!.patch as PatchOp[]); rev++
        return { ok: true, rev: at() }
      },
    },
  }
  return r
}
