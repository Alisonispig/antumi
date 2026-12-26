import { describe, expect, it } from 'vitest'
import { keptStartMode, startKeys } from './start-pick'

describe('picks across a change to an instance', () => {
  it('stay through a rename, which only reads the models again, and drop a mode no longer offered', () => {
    const keys = (updatedAt: number) => startKeys({ agent: 'acp', instance: { id: 'one', updatedAt }, providerId: null })
    expect(keys(2).key).toBe(keys(1).key)
    expect(keys(2).catalogKey).not.toBe(keys(1).catalogKey)
    expect(startKeys({ agent: 'acp', instance: { id: 'two', updatedAt: 1 }, providerId: null }).key).not.toBe(keys(1).key)

    expect(keptStartMode('ask', ['ask'], {})).toBe('ask')
    expect(keptStartMode('plan', ['ask'], {})).toBeUndefined()
    expect(keptStartMode('auto', ['ask'], null)).toBe('auto')
  })
})
