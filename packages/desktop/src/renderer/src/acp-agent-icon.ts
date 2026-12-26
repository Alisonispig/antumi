// Core keeps an agent's icon as a small PNG, which phones draw too, so what the user picks is drawn
// into one here.
export const ACP_ICON_SIDE = 128
const MAX_PNG_BYTES = 10 * 1024 * 1024
// An SVG is a program to draw with: a big one can hold the page up.
const MAX_SVG_BYTES = 512 * 1024

export type AcpIconProblem = 'type' | 'size' | 'unreadable'

export function iconFileProblem({ type, size }: Pick<File, 'type' | 'size'>): AcpIconProblem | null {
  if (type !== 'image/png' && type !== 'image/svg+xml') return 'type'
  return size > (type === 'image/png' ? MAX_PNG_BYTES : MAX_SVG_BYTES) ? 'size' : null
}

// Where a picture goes in the square, whole and in its own proportions. An SVG may give no size.
export function containedIn(side: number, width: number, height: number): { x: number; y: number; width: number; height: number } {
  if (!width || !height) return { x: 0, y: 0, width: side, height: side }
  const scale = side / Math.max(width, height)
  return { x: (side - width * scale) / 2, y: (side - height * scale) / 2, width: width * scale, height: height * scale }
}

export async function readAcpAgentIcon(file: File): Promise<{ icon: string } | { problem: AcpIconProblem }> {
  const problem = iconFileProblem(file)
  if (problem) return { problem }
  try {
    const image = new Image()
    // As a data URL, which the page's content policy lets an image be.
    image.src = await dataUrl(file)
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ACP_ICON_SIDE
    const context = canvas.getContext('2d')
    if (!context) return { problem: 'unreadable' }
    const at = containedIn(ACP_ICON_SIDE, image.naturalWidth, image.naturalHeight)
    context.drawImage(image, at.x, at.y, at.width, at.height)
    return { icon: canvas.toDataURL('image/png') }
  } catch {
    return { problem: 'unreadable' }
  }
}

function dataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('not text'))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
