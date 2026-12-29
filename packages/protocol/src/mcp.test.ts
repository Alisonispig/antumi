import { describe, expect, it } from 'vitest'
import { McpProbe } from './mcp'

describe('McpProbe', () => {
  it('accepts an older result that has only the error text', () => {
    const legacy = { ok: false, tools: [], error: '初始化失败：HTTP 401：no token', stderr: null, at: 1, signInRequired: true }
    expect(McpProbe.parse(legacy)).toEqual(legacy)
  })

  it('accepts a structured failure and keeps the legacy error alongside it', () => {
    const result = {
      ok: false, tools: [], stderr: null, at: 1,
      error: '初始化失败：连不上 http://127.0.0.1:49199/mcp：fetch failed（connect ECONNREFUSED 127.0.0.1:49199）',
      failure: {
        stage: 'initialize',
        cause: { kind: 'unreachable', url: 'http://127.0.0.1:49199/mcp', message: 'fetch failed', cause: 'connect ECONNREFUSED 127.0.0.1:49199' }
      }
    }
    expect(McpProbe.parse(result)).toEqual(result)
  })

  it('drops an unknown future failure variant but keeps the legacy error readable', () => {
    const future = {
      ok: false, tools: [], stderr: null, at: 1, error: '初始化失败：HTTP 401：no token',
      failure: { kind: 'future-cause', detail: 'not known to this client' }
    }
    const parsed = McpProbe.parse(future)
    expect(parsed).toMatchObject({ ok: false, tools: [], stderr: null, at: 1, error: '初始化失败：HTTP 401：no token' })
    expect(parsed.failure).toBeUndefined()
  })

  it('still rejects invalid unrelated fields when the failure variant is unknown', () => {
    const future = {
      ok: false, tools: [], stderr: null, at: 1, error: 'legacy',
      failure: { kind: 'future-cause' }
    }
    expect(() => McpProbe.parse({ ...future, tools: 'not-an-array' })).toThrow()
    expect(() => McpProbe.parse({ ...future, at: 'later' })).toThrow()
  })
})
