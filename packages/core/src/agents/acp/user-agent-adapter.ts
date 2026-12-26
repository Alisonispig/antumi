import { agentDescriptor } from '@antumi/protocol'
import type { AgentAdapter } from '../agent-adapter'
import { Rejection } from '../../rejection'
import { AcpDriver } from './acp-driver'
import { userAgentDialect } from './user-agent-dialect'

// An agent the user added (acp-agents.ts): whatever speaks ACP, told apart only by what its launch carries.
export const acp: AgentAdapter = {
  kind: 'acp',
  // A chat lists its models once it is open; asking apart from one would leave a session behind.
  catalog: async () => null,
  // 'ask' is the local name for leaving its own policy alone, and it takes no MCP server of ours.
  createDriver: (stageId, { mcp, userMcp, preferred, ...options }) => new AcpDriver(userAgentDialect(options.acpAgent?.name ?? agentDescriptor('acp').label), stageId, {
    ...options, preferred: preferred?.permissionMode === 'ask' ? { ...preferred, permissionMode: undefined } : preferred
  }),
  command: ({ acpAgent }) => {
    if (!acpAgent) throw new Rejection('acp-agent-unknown', '没有指定要运行的自定义智能体')
    return { command: acpAgent.command, args: [...acpAgent.args], env: { ...acpAgent.env } }
  },
  permissionModes: ['ask'],
  fallbackMode: 'ask',
  session: { preassignedId: false, folderBound: true, nativeFork: 'none' },
  startTimeoutMs: 60_000,
  mcpApproval: 'antumi',
  turns: { serialized: true, denialAsMessage: true }
}
