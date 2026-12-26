import type { AgentDescriptor } from './agent-descriptor'

// Any agent the user adds by the command that speaks ACP (acp-agent.ts).
export const acp: AgentDescriptor = {
  label: '自定义 ACP 智能体',
  clientRead: 'agent-acp',
  userDefined: true,
  cli: '',
  setup: 'provider',
  modes: {
    ask: { label: '默认', description: '沿用该智能体自己的设置，它请求批准时在聊天里询问' }
  },
  startModes: ['ask'],
  defaultStartMode: 'ask',
  discussionMode: 'ask',
  readOnlyMode: 'ask',
  capabilities: { keepsOwnMemory: true, readOnly: false, squadPlanning: false, unattended: false, bypass: false, autoMode: false, pathMentions: false, optionsWhileBusy: false, skills: false, userMcp: false, antumiMcp: false, modelProviders: [], accounts: false },
  environment: {
    role: '运行你填写的启动命令，通过 ACP 对话，沿用它自己的模型和工具权限。',
    install: '',
    signIn: '按该智能体自己的说明登录或配置'
  },
  usageWhere: '在该智能体自己的服务里查看',
  translations: { en: {
    label: 'Custom ACP agent',
    modes: {
      ask: { label: 'Default', description: 'Use the agent’s own settings, and ask in the chat when it requests approval' }
    },
    environment: {
      role: 'Runs the command you entered and talks to it over ACP, with its own model and tool permissions.',
      install: '',
      signIn: 'Sign in or configure it as the agent’s own instructions say'
    },
    usageWhere: 'Check in the agent’s own service'
  } }
}
