import { describe, expect, it, vi } from 'vitest'
import { createRpc, type Transport } from '../src/rpc'

const ready = { ok: true, page: { items: [], next: null }, rev: 'same', sourceFormat: 'yaml' }
function mocks(overrides: Partial<Transport> = {}): Transport {
  const no = async () => ({ ok: false, code: 'unavailable', message: 'Нет данных' })
  return { capabilities: no, spec_get: no, objects_get: no, status_get: no, diag_get: no,
    explain: no, devices_get: no, splify2_present: no, ...overrides }
}
describe('read transport', () => {
  it('pins revision across rule pages and object sections', async () => {
    const spec = vi.fn().mockResolvedValueOnce({ ...ready, page: { items: [{ index: 0 }], next: 1 } })
      .mockResolvedValueOnce({ ...ready, page: { items: [{ index: 1 }], next: null } })
    const objects = vi.fn().mockResolvedValue(ready)
    const rpc = createRpc(mocks({ spec_get: spec, objects_get: objects }))
    const result = await rpc.snapshot(new AbortController().signal)
    expect(result.rules).toEqual([{ index: 0 }, { index: 1 }])
    expect(spec.mock.calls).toEqual([[{ section: 'rules', cursor: 0 }], [{ section: 'rules', cursor: 1, rev: 'same' }]])
    expect(objects).toHaveBeenCalledTimes(5)
    expect(objects).toHaveBeenCalledWith({ section: 'outputs', cursor: 0, rev: 'same' })
  })
  it('rejects mixed revisions instead of returning a partial snapshot', async () => {
    const rpc = createRpc(mocks({ spec_get: async () => ready, objects_get: async () => ({ ...ready, rev: 'changed' }) }))
    await expect(rpc.snapshot(new AbortController().signal)).rejects.toMatchObject({ code: 'stale' })
  })
  it('does not continue loading pages after view disposal', async () => {
    const ctrl = new AbortController()
    const spec = vi.fn(async () => { ctrl.abort(); return ready })
    const objects = vi.fn(async () => ready)
    const rpc = createRpc(mocks({ spec_get: spec, objects_get: objects }))
    await expect(rpc.snapshot(ctrl.signal)).rejects.toHaveProperty('name', 'AbortError')
    expect(objects).not.toHaveBeenCalled()
  })
})
