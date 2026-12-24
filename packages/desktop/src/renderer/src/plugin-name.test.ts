import { afterEach, expect, it } from 'vitest'
import { setLocale } from './i18n'
import { memoryChipText } from './plugin-name'

afterEach(() => setLocale('zh-CN'))

it('names a memory reference for its store, with the title the store gave it', () => {
  const plugin = { memory: { label: '记忆', translations: { en: { label: 'Mem0' } } } }
  expect(memoryChipText('记忆', plugin)).toBe('记忆库 记忆')
  expect(memoryChipText('3 条记忆', plugin)).toBe('记忆库 记忆：3 条记忆')
  // Its plugin is gone: what the reference itself carries.
  expect(memoryChipText('Mem0', undefined)).toBe('记忆库 Mem0')
  setLocale('en')
  expect(memoryChipText('记忆', plugin)).toBe('Memory Mem0')
})
