import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup as renderBare } from 'react-dom/server'
import type { HostKey } from '../../shared/backend-location'
import { HostScope } from './host-scope'
import { registerHost } from './hosts'

// One host for tests that need no more than that: registered as this is imported, its store to seed
// and read, and the scope a component under test is drawn in.
export const TEST_HOST: HostKey = 'local'
export const testCore = registerHost(TEST_HOST)

export const inTestHost = (node: ReactNode) => createElement(HostScope, { host: TEST_HOST }, node)

export const renderToStaticMarkup = (node: ReactNode): string => renderBare(inTestHost(node))

// Calls a component or a hook as a function, for tests that read what it answers rather than draw it.
export function insideTestHost<T>(read: () => T): T {
  const answers: T[] = []
  function Reader() {
    answers.push(read())
    return null
  }
  renderToStaticMarkup(createElement(Reader))
  const [answer] = answers
  if (answer === undefined) throw new Error('nothing was read')
  return answer
}
