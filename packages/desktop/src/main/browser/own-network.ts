import { BlockList } from 'node:net'
import { isLocalHost } from '@antumi/protocol'

// Loopback, the private ranges and link-local, whichever of a host's literal spellings: the URL
// parser has made one of them by now. BlockList reads an IPv4 address mapped into IPv6 as the first.
const near = new BlockList()
for (const [net, prefix] of [['0.0.0.0', 8], ['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]] as const) near.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [['::', 127], ['fc00::', 7], ['fe80::', 10]] as const) near.addSubnet(net, prefix, 'ipv6')

// Whether an address is of this computer or the network it is in, by what it says alone: a public
// name that resolves to such an address is not told apart here.
export function inOwnNetwork(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  return isLocalHost(name) || near.check(name, name.includes(':') ? 'ipv6' : 'ipv4')
}

// What a plugin's tab may show when its core is on another machine: its session goes out from this
// computer, so a page from here would be read back to that machine.
export function refusedFromElsewhere(address: string): boolean {
  if (address === 'about:blank') return false
  try {
    const url = new URL(address)
    return (url.protocol !== 'http:' && url.protocol !== 'https:') || inOwnNetwork(url.hostname)
  } catch {
    return true
  }
}
