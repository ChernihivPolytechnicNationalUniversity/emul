import type { Tier } from "./detail.ts"
import { printLines, printScale, rotatedSize, type CasePrint } from "./part-label.ts"
import { box, measured, paint, type PartShape } from "./part-shape.ts"

export type ChannelRow = readonly [string, string?]

const drawn = { width: 54.7, height: 27.4, shell: 48.5 }
const inset = { left: 2.4, right: 2.3, top: 1.9, bottom: 2 }
const contactPitch = 2.54
const characterWidth = .65
const lineHeight = 1.2
const note = .48
const noteLine = .84

const shellRadius = 2.2
const headerHeight = 20.2

const shellScale = (width: number, height: number) => Math.min(width / drawn.width, height / drawn.height)

export function instrumentPlates(width: number, height: number) {
  const scale = shellScale(width, height)
  const header = (drawn.width - drawn.shell) * scale
  const shell = { x: -header / 2, y: 0, width: width - header, height }
  const label = {
    x: shell.x + (inset.left - inset.right) * scale / 2, y: (inset.top - inset.bottom) * scale / 2,
    width: shell.width - (inset.left + inset.right) * scale, height: height - (inset.top + inset.bottom) * scale,
  }
  return { scale, shell, label, socket: { x: (width - header) / 2, y: 0, width: 5.2 * scale, height: 13.2 * scale } }
}

export function instrumentBoxes(width: number, height: number) {
  const { scale, shell } = instrumentPlates(width, height)
  const left = shell.x + shell.width / 2
  return { shell, header: { x: (left + width / 2) / 2, y: 0, width: width / 2 - left, height: headerHeight * scale } }
}

export function instrumentOutline(width: number, height: number) {
  const { scale, shell } = instrumentPlates(width, height)
  const radius = shellRadius * scale, reach = width - shell.width, opening = headerHeight * scale
  const side = (height - opening) / 2
  const straight = shell.width - 2 * radius, corner = (dx: number, dy: number) => `a${radius} ${radius} 0 0 1 ${dx} ${dy}`
  return `M${radius} 0h${straight}${corner(radius, radius)}V${side}h${reach}v${opening}h${-reach}V${height - radius}${corner(-radius, radius)}h${-straight}${corner(-radius, -radius)}V${radius}${corner(radius, -radius)}Z`
}

export function instrumentShapes(width: number, height: number, tier: Tier): PartShape[] {
  measured("Case width", width, 5, 200)
  measured("Case height", height, 5, 200)
  const { scale, shell, label, socket } = instrumentPlates(width, height)
  const right = width / 2, overlap = .6 * scale, key = .8 * scale
  const headerLeft = shell.x + shell.width / 2 - overlap
  const shapes = [box("header", (headerLeft + right) / 2, 0, right - headerLeft, headerHeight * scale, .4 * scale, tier === "silhouette" ? paint.ink : paint.glass)]
  if (tier !== "silhouette") shapes.push(
    box("socket", socket.x, socket.y, socket.width, socket.height, .4 * scale, paint.soft),
    box("key", right - key / 2, 0, key, 5.4 * scale, 0, paint.soft),
  )
  shapes.push(box("case", shell.x, shell.y, shell.width, shell.height, shellRadius * scale, paint.ink))
  if (tier === "full") shapes.push(box("rim", shell.x, shell.y, shell.width - 1.8 * scale, shell.height - 1.8 * scale, 1.5 * scale, "none", paint.rim))
  if (tier !== "silhouette") shapes.push(box("plate", label.x, label.y, label.width, label.height, .6 * scale, paint.glass))
  return shapes
}

export function channelPrint(width: number, height: number, channels: readonly ChannelRow[]) {
  const { scale, label } = instrumentPlates(width, height)
  const pitch = Math.min(contactPitch, label.height / Math.max(1, channels.length))
  const lengths = [0, 1].map(column => Math.max(0, ...channels.map(row => row[column]?.trim().length ?? 0)))
  const printed = lengths.filter(Boolean).length
  const wanted = Math.min(1.8 * scale, pitch * .72)
  const spread = (size: number) => (lengths[0] + lengths[1]) * characterWidth * size + (printed > 1 ? size : 0)
  const size = printed ? Math.min(wanted, wanted * label.width * .45 / spread(wanted)) : 0
  let right = label.x + label.width / 2 - 1.4 * scale
  const names: { text: string; x: number; y: number }[] = []
  for (const column of [1, 0]) {
    if (!lengths[column]) continue
    const wide = lengths[column] * characterWidth * size
    channels.forEach((row, i) => {
      const text = row[column]?.trim()
      if (text) names.push({ text, x: right - wide / 2, y: (i - (channels.length - 1) / 2) * pitch })
    })
    right -= wide + size
  }
  return { size, names, left: printed ? right : label.x + label.width / 2 }
}

export function instrumentPrintArea(width: number, height: number, channels: readonly ChannelRow[] = []) {
  const { scale, label } = instrumentPlates(width, height)
  const left = label.x - label.width / 2 + 3 * scale
  const right = channelPrint(width, height, channels).left - (channels.length ? 0 : scale)
  return { x: (left + right) / 2, y: label.y, width: right - left, height: label.height - 2 * scale }
}

function titles(text: string) {
  const words = text.split(/\s+/)
  return words.map((_, i) => [words.slice(0, i).join(" "), words.slice(i).join(" ")].filter(Boolean))
}

export function instrumentPrint(width: number, height: number, mark: CasePrint, channels: readonly ChannelRow[] = []) {
  const [first, second] = printLines(mark)
  if (!first) return null
  const area = instrumentPrintArea(width, height, channels)
  const { angle = 0, scale = printScale, x = -100, y = 0 } = mark
  const [best] = titles(first).map(title => {
    const lines = [...title.map(text => ({ text, size: 1, leading: lineHeight })), ...second ? [{ text: second, size: note, leading: noteLine }] : []]
    const wide = Math.max(...lines.map(line => line.text.length * characterWidth * line.size))
    const tall = lines.reduce((sum, line) => sum + line.leading, 0)
    const block = rotatedSize(wide, tall, angle)
    return { lines, wide, tall, block, size: Math.min(area.width / block.width, area.height / block.height) * .88 * scale / 100 }
  }).toSorted((a, b) => b.size - a.size)
  const { size, block, wide, tall } = best
  const room = (length: number, extent: number, shift: number) => Math.max(0, length - extent * size) / 2 * shift / 100
  let top = -tall / 2
  return {
    size, angle, width: wide * size, height: tall * size, x: area.x + room(area.width, block.width, x), y: area.y + room(area.height, block.height, y),
    lines: best.lines.map((line, i) => {
      const centre = line.size === note && i === best.lines.length - 1 ? top + line.leading - note * lineHeight / 2 : top + line.leading / 2
      top += line.leading
      return { text: line.text, size: line.size * size, weight: line.size === 1 ? 600 : 400, x: -wide * size / 2, y: centre * size }
    }),
  }
}
