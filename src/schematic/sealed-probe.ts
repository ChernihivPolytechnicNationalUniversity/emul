import type { Tier } from "./detail.ts"
import { box, disc, measured, paint, type PartShape } from "./part-shape.ts"
import { caseSizes } from "./part-standard.ts"

const { width: flange } = caseSizes.SealedProbe["JSN-SR04T"]
const socketedScale = .4
const bodyRadius = 11
const faceRadius = 9.2
const grooveRadius = 6.55
const cableWidth = 2.7
const plug = { width: 4.4, height: 3.6 }
const socket = { width: 8.1, height: 6.4, contact: .63, contactY: -.65, pitch: 2.54 }
const notch = { width: 3.1, depth: .55 }
const cavity = { width: 6.6, height: 4.35, y: .27 }
const probeCableLimit = 2500

export function probeSize(cable: number, socketed = false) {
  const width = socketed ? flange * socketedScale : flange
  return { width, height: width + measured("Visible cable", cable, 1, probeCableLimit) + (socketed ? socketPast(cable) : 0) }
}

const plugLength = (cable: number) => Math.min(plug.height, cable)
const socketPast = (cable: number) => (socket.height - plugLength(cable)) / 2

export function probeBoxes(cable: number, socketed = false) {
  const { width, height } = probeSize(cable, socketed)
  const face = (width - height) / 2, end = face + width / 2 + cable
  return {
    flange: { x: 0, y: face, width, height: width },
    cable: { x: 0, y: end - cable / 2, width: cableWidth, height: cable },
    plug: { x: 0, y: end - plugLength(cable) / 2, width: plug.width, height: plugLength(cable) },
    ...socketed && { socket: { x: 0, y: end - plugLength(cable) / 2, width: socket.width, height: socket.height } },
  }
}

function socketShapes({ x, y, width, height }: { x: number; y: number; width: number; height: number }, tier: Tier): PartShape[] {
  const side = (width - notch.width) / 2
  const body = `M${x - width / 2} ${y - height / 2}h${side}v${notch.depth}h${notch.width}v${-notch.depth}h${side}v${height}h${-width}Z`
  const shapes: PartShape[] = [{ tag: "path", role: "socket", d: body, fill: paint.soft, stroke: paint.lead }]
  if (tier === "full") shapes.push(box("cavity", x, y + cavity.y, cavity.width, cavity.height, .2, paint.paper, paint.lead),
    ...[-1, 1].map(end => box("contact", x + end * socket.pitch / 2, y + socket.contactY, socket.contact, socket.contact, 0, paint.lead)))
  return shapes
}

export function probeShapes(cable: number, tier: Tier, socketed = false): PartShape[] {
  const boxes = probeBoxes(cable, socketed)
  const { y, width } = boxes.flange, end = boxes.cable.y + cable / 2
  const scale = width / flange
  const shapes = [
    ...boxes.socket ? socketShapes(boxes.socket, tier) : [],
    box("cable", 0, (y + end) / 2, cableWidth, end - y, .3, paint.rubber),
    disc("case", 0, y, width / 2, paint.ink),
  ]
  if (tier !== "silhouette") shapes.push(disc("body", 0, y, bodyRadius * scale, paint.metal))
  if (tier !== "silhouette") shapes.push(box("plug", 0, boxes.plug.y, boxes.plug.width, boxes.plug.height, .5, paint.ink))
  if (tier === "full") shapes.push(
    disc("face", 0, y, faceRadius * scale, paint.soft, paint.lead),
    disc("groove", 0, y, grooveRadius * scale, "none", paint.lead),
  )
  return shapes
}
