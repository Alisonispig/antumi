import type { AcpDialect } from './acp-dialect'

// The standard protocol and nothing more, under the name the user gave the agent.
export function userAgentDialect(name: string): AcpDialect {
  return { name, idPrefix: 'acp', modes: {}, preferResume: true, resumeOptional: true, denialPicksOption: true, signIn: { hint: '请按该智能体自己的说明登录或配置' } }
}
