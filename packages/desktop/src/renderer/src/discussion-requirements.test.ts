import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_DISCUSSION_REQUIREMENTS } from '@antumi/protocol'
import { setLanguage, setLocale } from './i18n'
import { debateStances, defaultRequirements, DISCUSSION_REQUIREMENT_PRESETS } from './discussion-requirements'

afterEach(() => setLocale('zh-CN'))

describe('discussion requirement presets', () => {
  it('has the Chinese default core falls back to, and every preset in each language', async () => {
    expect(defaultRequirements()).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
    const chinese = DISCUSSION_REQUIREMENT_PRESETS.map((preset) => preset.text.split('\n').length)
    for (const language of ['en', 'pt-BR']) {
      await setLanguage(language)
      for (const preset of DISCUSSION_REQUIREMENT_PRESETS) expect(preset.text, `${language} ${preset.id}`).not.toMatch(/\p{Script=Han}/u)
      expect(DISCUSSION_REQUIREMENT_PRESETS.map((preset) => preset.text.split('\n').length), language).toEqual(chinese)
    }
  })

  it('sets a debate on fixed sides, with the last of three or more judging and chairing', () => {
    const three = debateStances(3)
    expect(three.roles.map((role) => role.slice(0, 2))).toEqual(['正方', '反方', '裁判'])
    expect(three.chair).toBe(2)
    expect(debateStances(4).roles.map((role) => role.slice(0, 2))).toEqual(['正方', '反方', '正方', '裁判'])
    expect(debateStances(2)).toMatchObject({ chair: 0 })
    expect(debateStances(2).roles.map((role) => role.slice(0, 2))).toEqual(['正方', '反方'])
  })

  it('keeps debate and relay to the round table, and has only the debate set stances', () => {
    const roundtableOnly = DISCUSSION_REQUIREMENT_PRESETS.filter((preset) => preset.roundtable).map((preset) => preset.id)
    expect(roundtableOnly).toEqual(['debate', 'relay'])
    expect(DISCUSSION_REQUIREMENT_PRESETS.filter((preset) => preset.stances).map((preset) => preset.id)).toEqual(['debate'])
    expect(DISCUSSION_REQUIREMENT_PRESETS.find((preset) => preset.id === 'relay')?.text).toContain('在别人已有内容的基础上补充')
  })
})
