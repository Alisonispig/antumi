import '../test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import type { McpProbe, McpServer, McpServerInput } from '@antumi/protocol'
import { setLanguage, t } from '../i18n'
import { mcpProbeErrorText } from '../mcp-probe-text'
import { useWindow } from '../window-store'
import { container, elements, handler, type FakeElement, type FakeNode } from '../test-dom'
import { TEST_HOST, inTestHost, testCore } from '../test-host'
import { fakeCore } from '../test-two-hosts'
import { McpSettingsSection } from './McpSettingsSection'

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  return {
    ...zustand,
    create: <T>() => (initializer: StateCreator<T>) => {
      const store = zustand.create(initializer)
      return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
    }
  }
})

const unmounts: (() => void)[] = []

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
})

afterEach(async () => {
  for (const unmount of unmounts.splice(0).reverse()) unmount()
  await setLanguage('zh-CN')
})

// The shape mcp-probe.test.ts checks against the real loopback probe.
function unreachable(url: string): McpProbe {
  const host = new URL(url).host
  return {
    ok: false, tools: [], stderr: null, at: 1,
    error: `初始化失败：连不上 ${url}：fetch failed（connect ECONNREFUSED ${host}）`,
    failure: { stage: 'initialize', cause: { kind: 'unreachable', url, message: 'fetch failed', cause: `connect ECONNREFUSED ${host}` } }
  }
}

function httpServer(name: string, url: string): McpServer {
  return { name, enabled: true, agents: [], transport: { type: 'http', url, headerKeys: [] }, createdAt: 1, updatedAt: 1 }
}

// A staged settings page over a fake core: save keeps a server the probe then reads, and the probe
// answers with a staged result. Nothing touches the live app or the network.
function stage(answer: (server: McpServer) => McpProbe | Promise<McpProbe>, existing?: McpServer) {
  let saved: McpServer[] = existing ? [existing] : []
  const core = fakeCore({
    'mcpServers.save': (params) => {
      const input = params as McpServerInput
      if (input.transport.type !== 'http') throw new Error('expected a remote URL server')
      const now = Date.now()
      const server: McpServer = {
        name: input.name, enabled: input.enabled, agents: [...input.agents],
        transport: { type: 'http', url: input.transport.url, headerKeys: [] },
        createdAt: now, updatedAt: now
      }
      saved = [...saved.filter((each) => each.name !== input.name), server]
      testCore.setState({ mcpServers: saved })
      return server
    },
    'mcpServers.probe': async (params) => {
      const name = (params as { name: string }).name
      const server = saved.find((each) => each.name === name)
      if (!server) throw new Error('unknown server')
      return await answer(server)
    }
  }, ['mcp-servers'])
  testCore.setState({ connection: 'connected', rpc: core.rpc, mcpServers: saved })
  return core
}

function mount() {
  const place = container()
  const root = createRoot(place.element)
  act(() => root.render(inTestHost(createElement(McpSettingsSection))))
  unmounts.push(() => act(() => root.unmount()))
  return place
}

const all = (place: { node: FakeNode }, wanted: (element: FakeElement) => boolean) => elements(place.node, wanted)
const button = (place: { node: FakeNode }, text: string): FakeElement => {
  const found = all(place, (element) => element.tagName === 'BUTTON' && element.textContent === text)[0]
  if (!found) throw new Error(`no button "${text}"`)
  return found
}
const input = (place: { node: FakeNode }, placeholder: string): FakeElement => {
  const found = all(place, (element) => element.tagName === 'INPUT' && element.getAttribute('placeholder') === placeholder)[0]
  if (!found) throw new Error(`no input with placeholder "${placeholder}"`)
  return found
}
const click = (place: { node: FakeNode }, text: string) => act(() => handler(button(place, text), 'onClick')({ preventDefault() {}, stopPropagation() {} }))
const change = (element: FakeElement, value: string) => act(() => handler(element, 'onChange')({ target: { value }, currentTarget: { value } }))

async function waitFor(check: () => boolean, what: string, timeout = 5000): Promise<void> {
  const deadline = Date.now() + timeout
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  }
}

async function probeAdd(place: { node: FakeNode }, url: string): Promise<void> {
  click(place, t('McpSettingsSection.addServer'))
  click(place, t('McpSettingsSection.remoteUrl'))
  change(input(place, 'github'), 'local')
  change(input(place, 'https://mcp.example.com/mcp'), url)
  const form = all(place, (element) => element.tagName === 'FORM')[0]
  if (!form) throw new Error('no server form')
  await act(async () => {
    handler(form, 'onSubmit')({ preventDefault() {} })
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}

async function probeExisting(place: { node: FakeNode }): Promise<void> {
  click(place, t('McpSettingsSection.testConnection'))
}

const connectionFailed = {
  en: (rest: string) => `Connection failed: ${rest}`,
  'zh-CN': (rest: string) => `没连上：${rest}`,
  'pt-BR': (rest: string) => `Falha na conexão: ${rest}`
} as const

const unreachableText = {
  en: (url: string, host: string) => `Initialization failed: Could not connect to ${url}: fetch failed (connect ECONNREFUSED ${host})`,
  'zh-CN': (url: string, host: string) => `初始化失败：连不上 ${url}：fetch failed（connect ECONNREFUSED ${host}）`,
  'pt-BR': (url: string, host: string) => `Falha na inicialização: Não foi possível conectar a ${url}: fetch failed (connect ECONNREFUSED ${host})`
} as const

const actions = [
  ['Save and test', 'add'],
  ['Test connection', 'existing']
] as const

describe.each(Object.keys(connectionFailed) as (keyof typeof connectionFailed)[])('MCP connection test errors in %s', (language) => {
  it.each(actions)('localizes %s from an unreachable Remote URL', async (_action, kind) => {
    await setLanguage(language)
    const url = 'http://127.0.0.1:49199/mcp'
    const host = new URL(url).host
    stage((server) => unreachable(server.transport.type === 'http' ? server.transport.url : url), kind === 'existing' ? httpServer('local', url) : undefined)
    const place = mount()
    if (kind === 'add') await probeAdd(place, url)
    else await probeExisting(place)
    const expected = connectionFailed[language](unreachableText[language](url, host))
    await waitFor(() => place.node.textContent.includes(expected), expected)
    const shown = place.node.textContent
    expect(shown).toContain(expected)
    expect(shown).toContain('ECONNREFUSED')
    if (language !== 'zh-CN') {
      expect(shown).not.toContain('初始化')
      expect(shown).not.toContain('连不上')
      expect(shown).not.toContain('：')
    }
  })
})

describe('MCP connection test diagnostics', () => {
  it('shows the heading and both generated stages in English while keeping the original diagnostic', async () => {
    await setLanguage('en')
    const url = 'http://127.0.0.1:49199/mcp'
    stage((server) => unreachable(server.transport.type === 'http' ? server.transport.url : url), httpServer('local', url))
    const place = mount()
    await probeExisting(place)
    await waitFor(() => place.node.textContent.includes('Connection failed:'), 'the probe result')
    const text = place.node.textContent
    expect(text).toContain(`Connection failed: Initialization failed: Could not connect to ${url}: fetch failed (connect ECONNREFUSED ${new URL(url).host})`)
    expect(text).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('keeps an HTTP 401 sign-in requirement and the server message verbatim in every language', async () => {
    const body = '请先登录：令牌已过期。\n第二行说明（原样保留）'
    const url = 'http://127.0.0.1:49199/mcp'
    const probe: McpProbe = {
      ok: false, tools: [], stderr: null, at: 1, signInRequired: true,
      error: `初始化失败：HTTP 401：${body}`,
      failure: { stage: 'initialize', cause: { kind: 'http', status: 401, detail: body } }
    }
    for (const [language, stageWords, signIn] of [
      ['en', 'Initialization failed: HTTP 401: ', 'This server asks you to sign in'],
      ['zh-CN', '初始化失败：HTTP 401：', '这个服务器要求登录'],
      ['pt-BR', 'Falha na inicialização: HTTP 401: ', 'Este servidor pede que você faça login']
    ] as const) {
      await setLanguage(language)
      stage(() => probe, httpServer('login', url))
      const place = mount()
      await probeExisting(place)
      await waitFor(() => place.node.textContent.includes(body), 'the HTTP error body')
      const text = place.node.textContent
      expect(text).toContain(`${connectionFailed[language](stageWords)}${body}`)
      expect(text).toContain(signIn)
      expect(text).toContain(t('McpSettingsSection.signIn'))
    }
  })

  it('keeps a server JSON-RPC error verbatim, including Chinese punctuation and multiline detail', async () => {
    const message = '服务端拒绝：缺少初始化参数（请检查配置）\n第二行：细节'
    const url = 'http://127.0.0.1:49199/mcp'
    const probe: McpProbe = {
      ok: false, tools: [], stderr: null, at: 1,
      error: `初始化失败：${message}`,
      failure: { stage: 'initialize', cause: { kind: 'rpc', message } }
    }
    await setLanguage('en')
    stage(() => probe, httpServer('rpc', url))
    const place = mount()
    await probeExisting(place)
    await waitFor(() => place.node.textContent.includes(message), 'the server message')
    expect(place.node.textContent).toContain(`Connection failed: Initialization failed: ${message}`)
  })

  it('preserves successful tools and status in English', async () => {
    const url = 'http://127.0.0.1:49199/mcp'
    const probe: McpProbe = {
      ok: true, error: null, stderr: null, at: 1,
      tools: [{ name: 'search', description: 'Searches the docs' }, { name: 'read', description: 'Reads a page' }]
    }
    await setLanguage('en')
    stage(() => probe, httpServer('live', url))
    const place = mount()
    await probeExisting(place)
    await waitFor(() => place.node.textContent.includes('Connected, 2 tools.'), 'a successful probe')
    const text = place.node.textContent
    expect(text).toContain('Connected, 2 tools.')
    expect(text).not.toContain('Connection failed')
    expect(text).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('falls back to an old unstructured probe error without guessing its language', async () => {
    const legacy: McpProbe = { ok: false, tools: [], error: '初始化失败：HTTP 401：no token', stderr: null, at: 1, signInRequired: true }
    const core = fakeCore({ 'mcpServers.probe': () => legacy }, ['mcp-servers'])
    testCore.setState({
      connection: 'connected', rpc: core.rpc,
      mcpServers: [httpServer('old', 'http://127.0.0.1:9/mcp')]
    })
    await setLanguage('en')
    const place = mount()
    await probeExisting(place)
    await waitFor(() => place.node.textContent.includes(legacy.error ?? ''), 'the legacy error')
    expect(place.node.textContent).toContain(`Connection failed: ${legacy.error}`)
    expect(place.node.textContent).not.toContain('Initialization failed')
  })

  it('falls back to the legacy error when a future structured failure is unrecognized', async () => {
    const future = {
      ok: false, tools: [], stderr: null, at: 1, error: '初始化失败：HTTP 401：no token',
      failure: { kind: 'future-variant', detail: 'unknown to this client' }
    }
    const core = fakeCore({ 'mcpServers.probe': () => future }, ['mcp-servers'])
    testCore.setState({
      connection: 'connected', rpc: core.rpc,
      mcpServers: [httpServer('future', 'http://127.0.0.1:9/mcp')]
    })
    await setLanguage('en')
    const place = mount()
    await probeExisting(place)
    await waitFor(() => place.node.textContent.includes(future.error), 'the legacy error')
    expect(place.node.textContent).toContain(`Connection failed: ${future.error}`)
    expect(place.node.textContent).not.toContain('future-variant')
  })
})

describe('generated MCP probe text', () => {
  it('follows the current language for every generated failure and keeps diagnostics verbatim', async () => {
    await setLanguage('en')
    expect(mcpProbeErrorText({ error: '', failure: { stage: 'listTools', cause: { kind: 'closed' } } })).toBe('Connection closed while listing tools')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'launch', command: 'npx', detail: 'spawn ENOENT' } } })).toBe('Could not start npx: spawn ENOENT')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'exited', code: 3 } } })).toBe('Process exited (3)')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'exited', code: null } } })).toBe('Process exited (signal)')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'timeout', seconds: 1 } } })).toBe('No response within 1 second')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'timeout', seconds: 3 } } })).toBe('No response within 3 seconds')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'http', status: 502, detail: null } } })).toBe('HTTP 502')
    expect(mcpProbeErrorText({ error: '', failure: { stage: 'initialize', cause: { kind: 'http', status: 401, detail: '请先登录：令牌已过期。\n第二行' } } })).toBe('Initialization failed: HTTP 401: 请先登录：令牌已过期。\n第二行')

    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'noPluginTools' } } })).toBe('The plugin offers no tools right now. Check whether it is working or needs an update.')

    await setLanguage('pt-BR')
    expect(mcpProbeErrorText({ error: '', failure: { stage: 'listTools', cause: { kind: 'closed' } } })).toBe('Conexão encerrada ao listar ferramentas')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'timeout', seconds: 2 } } })).toBe('Sem resposta em 2 segundos')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'exited', code: 3 } } })).toBe('O processo terminou (3)')

    await setLanguage('zh-CN')
    expect(mcpProbeErrorText({ error: '', failure: { stage: 'initialize', cause: { kind: 'closed' } } })).toBe('初始化时连接断了')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'launch', command: 'npx', detail: 'spawn ENOENT' } } })).toBe('启动不了 npx：spawn ENOENT')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'exited', code: 3 } } })).toBe('进程退出了（3）')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'exited', code: null } } })).toBe('进程退出了（信号）')
    expect(mcpProbeErrorText({ error: '', failure: { stage: null, cause: { kind: 'timeout', seconds: 0 } } })).toBe('0 秒内没有回应')
  })

  it('uses the legacy error for an unrecognized future failure shape', () => {
    const future: Pick<McpProbe, 'error' | 'failure'> = JSON.parse(JSON.stringify({
      error: 'legacy text stays readable',
      failure: { kind: 'future-variant', payload: { detail: 'ignored' } }
    }))
    expect(mcpProbeErrorText(future)).toBe('legacy text stays readable')
  })
})
