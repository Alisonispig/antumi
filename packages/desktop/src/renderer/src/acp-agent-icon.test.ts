import { expect, it } from 'vitest'
import { containedIn, iconFileProblem } from './acp-agent-icon'

it('takes a PNG or a small SVG only', () => {
  expect(iconFileProblem({ type: 'image/png', size: 5 * 1024 * 1024 })).toBeNull()
  expect(iconFileProblem({ type: 'image/svg+xml', size: 1024 })).toBeNull()
  expect(iconFileProblem({ type: 'image/svg+xml', size: 5 * 1024 * 1024 })).toBe('size')
  expect(iconFileProblem({ type: 'image/jpeg', size: 10 })).toBe('type')
})

it('fits a picture whole in the square, in its own proportions', () => {
  expect(containedIn(128, 256, 128)).toEqual({ x: 0, y: 32, width: 128, height: 64 })
  expect(containedIn(128, 0, 0)).toEqual({ x: 0, y: 0, width: 128, height: 128 })
})
