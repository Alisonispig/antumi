import { MAX_PLUGIN_ICON_BYTES } from '@antumi/protocol'
import { pngProblem } from './plugin-icon-file'
import { Rejection } from './rejection'

const PREFIX = 'data:image/png;base64,'
// A few KB of PNG can unpack to an image that takes a phone's memory.
const MAX_SIDE = 1024

// The icon a user gave an agent, as the data URL every client draws. PNG alone: phones draw no
// other kind safely, so the desktop turns the rest into one first.
export function checkAcpAgentIcon(icon: string): string {
  const refuse = (problem: string) => new Rejection('acp-agent-icon-invalid', `图标${problem}`)
  const base64 = icon.startsWith(PREFIX) ? icon.slice(PREFIX.length) : ''
  if (!base64 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw refuse('要用 PNG 图片')
  const data = Buffer.from(base64, 'base64')
  if (data.length > MAX_PLUGIN_ICON_BYTES) throw refuse(`超过 ${MAX_PLUGIN_ICON_BYTES / 1024} KiB`)
  if (pngProblem(data)) throw refuse('不是 PNG 图片')
  // IHDR is always the first chunk: its length and name, then the width and the height.
  if (data.length < 33 || data.toString('latin1', 12, 16) !== 'IHDR') throw refuse('不是完整的 PNG 图片')
  const width = data.readUInt32BE(16)
  const height = data.readUInt32BE(20)
  if (!width || !height || width > MAX_SIDE || height > MAX_SIDE) throw refuse(`的宽和高要在 1 到 ${MAX_SIDE} 像素之间`)
  return icon
}
