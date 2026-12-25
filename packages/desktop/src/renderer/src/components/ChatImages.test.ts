import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ChatImageStrip } from './ChatImages'
import { ImageViewer } from './ImageViewer'
import { renderToStaticMarkup } from '../test-host'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})

it('opens every image viewer toolbar tooltip upward so it cannot extend below the dialog', () => {
  const html = renderToStaticMarkup(createElement(ImageViewer, {
    images: [{ id: 'photo', name: 'photo.png', width: 1600, height: 900 }],
    index: 0,
    onIndex: () => {},
    onClose: () => {}
  }))
  const buttons = html.match(/<button\b[^>]*data-tooltip="[^"]*"[^>]*>/g) ?? []
  expect(buttons.length).toBeGreaterThan(0)
  for (const button of buttons) expect(button).toContain('data-tooltip-side="top"')
})

const images = [
  { id: `${'a'.repeat(64)}.png`, width: 1600, height: 400 },
  { id: `${'b'.repeat(64)}.png`, width: 400, height: 1600 },
  { id: `${'c'.repeat(64)}.png`, width: 800, height: 800 }
]

describe('image thumbnails', () => {
  it('sets composer and sent thumbnails in the same square regardless of the original shape', () => {
    const composer = renderToStaticMarkup(createElement(ChatImageStrip, { images, onRemove: () => {} }))
    expect(composer.match(/data-square=""/g)).toHaveLength(images.length)
    expect(composer).not.toContain('aspect-ratio')
    const sent = renderToStaticMarkup(createElement(ChatImageStrip, { images }))
    expect(sent.match(/data-square=""/g)).toHaveLength(images.length)
    expect(sent).not.toContain('aspect-ratio')
    expect(composer).toContain('aria-label="删除图片"')
    expect(sent).not.toContain('aria-label="删除图片"')
  })
})
