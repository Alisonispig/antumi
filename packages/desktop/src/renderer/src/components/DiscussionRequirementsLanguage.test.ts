import { container, elements, FakeElement, handler, testDocument } from '../test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRpcClient, DEFAULT_DISCUSSION_REQUIREMENTS, DiscussionPreset, type RpcConnection } from '@antumi/protocol'
import { setLanguage, setLocale } from '../i18n'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { testCore, inTestHost } from '../test-host'
import { useWindow } from '../window-store'
import { defaultRequirements, DISCUSSION_REQUIREMENT_PRESETS } from '../discussion-requirements'
import { DiscussionDraft } from './DiscussionDraft'
import { PresetEditor } from './DiscussionPresets'

const frames: Array<{ method: string; params: Record<string, unknown> }> = []
const send = (frame: string) => frames.push(JSON.parse(frame))
const connection = (features: readonly string[]): RpcConnection => ({ ...createRpcClient(send), features, close() {}, closed: new Promise(() => {}) })

let root: Root | null = null
let page: FakeElement | null = null
const settled = () => act(async () => { for (let turn = 0; turn < 30; turn++) await Promise.resolve() })

beforeEach(() => {
  frames.length = 0
  setLocale('en')
  testCore.setState({
    ...testCore.getInitialState(),
    connection: 'connected',
    rpc: connection(['discussion-formats', 'discussion-requirements', 'discussion-model-providers', 'discussion-presets'])
  }, true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState(DEFAULT_PREFERENCES, true)
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  page = null
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  setLocale('zh-CN')
})

async function mount(node: ReturnType<typeof createElement>): Promise<FakeElement> {
  const made = container()
  page = made.node
  root = createRoot(made.element)
  await act(async () => { root?.render(inTestHost(node)) })
  return page
}

const byClass = (name: string) => (element: FakeElement) => (element.getAttribute('class') ?? '').split(' ').includes(name)
const requirementsField = () => {
  const found = elements(page!, byClass('discussion-draft-requirements'))[0]
  if (!found) throw new Error('no requirements textarea')
  return found
}
const valueOf = (element: FakeElement): string => {
  const key = Object.keys(element).find((each) => each.startsWith('__reactProps$'))
  const props: unknown = key ? Reflect.get(element, key) : undefined
  if (typeof props === 'object' && props !== null) {
    const value: unknown = Reflect.get(props, 'value') ?? Reflect.get(props, 'defaultValue')
    if (typeof value === 'string') return value
  }
  return element.textContent
}
const startButton = () => {
  const found = elements(page!, (element) => element.nodeName === 'BUTTON' && (element.getAttribute('class') ?? '').split(' ').includes('discussion-draft-start'))[0]
  if (!found) throw new Error('no start button')
  return found
}
async function openRequirements(): Promise<void> {
  const button = elements(page!, (element) => element.nodeName === 'BUTTON' && element.getAttribute('aria-haspopup') === 'dialog'
    && (element.textContent.includes('Requirements') || element.textContent.includes('讨论要求')))[0]
  if (!button) throw new Error('no requirements trigger')
  await act(async () => { handler(button, 'onClick')({}) })
}
async function changeRequirements(value: string): Promise<void> {
  await act(async () => { handler(requirementsField(), 'onChange')({ target: { value } }) })
}
const presetText = (id: string): string => DISCUSSION_REQUIREMENT_PRESETS.find((preset) => preset.id === id)?.text ?? ''
async function choosePreset(id: string): Promise<void> {
  const parent = requirementsField().parentNode
  const trigger = parent && elements(parent, (element) => element.nodeName === 'BUTTON' && element.getAttribute('aria-haspopup') === 'menu')[0]
  if (!trigger) throw new Error('no preset picker')
  await act(async () => { handler(trigger, 'onClick')({}) })
  const label = DISCUSSION_REQUIREMENT_PRESETS.find((preset) => preset.id === id)?.label ?? ''
  const option = elements(testDocument.body, (element) => element.getAttribute('role') === 'menuitemradio' && element.textContent.includes(label))[0]
  if (!option) throw new Error(`no preset option ${id}`)
  await act(async () => { handler(option, 'onClick')({}) })
}
async function language(locale: 'en' | 'zh-CN' | 'pt-BR'): Promise<void> {
  await act(async () => { await setLanguage(locale) })
}
async function submitted(method: 'discussions.create' | 'discussionPresets.save'): Promise<unknown> {
  if (method === 'discussions.create') await act(async () => { handler(startButton(), 'onClick')({}) })
  else {
    const form = elements(page!, (element) => element.nodeName === 'FORM')[0]
    if (!form) throw new Error('no form')
    await act(async () => { handler(form, 'onSubmit')({ preventDefault() {} }) })
  }
  await settled()
  return frames.find((frame) => frame.method === method)?.params.requirements
}
const saved = (requirements: string) => DiscussionPreset.parse({
  id: '00000000-0000-4000-8000-000000000901', name: 'Saved config', createdAt: 1, updatedAt: 2, requirements, chair: 0,
  members: [{ agent: 'claude', name: 'Ann', role: '' }, { agent: 'codex', name: 'Bob', role: '' }]
})
const draft = async (preset: DiscussionPreset | null = null) => {
  useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
  await mount(createElement(DiscussionDraft, { from: null, preset }))
  await openRequirements()
}
const editor = (preset: DiscussionPreset | null) => mount(createElement(PresetEditor, { preset, seed: null, onCancel: () => {}, onSaved: () => {} }))

describe('built-in discussion requirements in the interface language', () => {
  it('starts a draft on the default and sends the rules shown', async () => {
    await draft()
    expect(valueOf(requirementsField())).toBe(defaultRequirements())
    expect(valueOf(requirementsField())).not.toMatch(/\p{Script=Han}/u)
    await choosePreset('deep')
    await language('zh-CN')
    expect(valueOf(requirementsField())).toContain('主动检查反例')
    await language('pt-BR')
    expect(valueOf(requirementsField())).toContain('contraexemplos')
    await language('en')
    expect(await submitted('discussions.create')).toBe(presetText('deep'))
    expect(presetText('deep')).toContain('counterexamples')
  })

  it('shows a config saved with the Chinese default in English, and saves it so', async () => {
    await editor(saved(DEFAULT_DISCUSSION_REQUIREMENTS))
    expect(valueOf(requirementsField())).toBe(defaultRequirements())
    expect(await submitted('discussionPresets.save')).toBe(defaultRequirements())
  })

  it('uses a saved built-in in the current language when a draft applies it', async () => {
    await draft(saved(DEFAULT_DISCUSSION_REQUIREMENTS))
    expect(await submitted('discussions.create')).toBe(defaultRequirements())
  })

  it.each(['请用中文总结，Keep API names as-is。', `${DEFAULT_DISCUSSION_REQUIREMENTS}\n- Use a table.`, ''])('keeps what the user wrote or cleared: %j', async (written) => {
    await draft()
    await changeRequirements(written)
    for (const each of ['zh-CN', 'pt-BR', 'en'] as const) {
      await language(each)
      expect(valueOf(requirementsField())).toBe(written)
    }
    expect(await submitted('discussions.create')).toBe(written)
  })

  it('leaves a built-in with an unfinished edit alone while it is typed', async () => {
    await draft()
    await changeRequirements(`${defaultRequirements()}\n`)
    expect(valueOf(requirementsField())).toBe(`${defaultRequirements()}\n`)
  })
})
