import type { Tier } from "./detail.ts"
import { box, disc, paint, type PartShape } from "./part-shape.ts"
import { caseSizes } from "./part-standard.ts"

export const encoderDetents = [18, 20, 30, 36] as const
export type EncoderDetents = typeof encoderDetents[number]
export const encoderShafts = ["Flat", "Serrated", "Knob"] as const
export type EncoderShaft = typeof encoderShafts[number]
export type EncoderValue = { turns: number; pressed: boolean }

export const encoderTravel = .92

const [width, height] = caseSizes.PushEncoder.EC11E
const lug = { across: 13.1, height: 2.6 }
const terminal = { pitch: 2.5, width: 1, top: 7.2, bottom: 7.9 }
const shaft = { radius: 3, flat: 1.5 }
const knobRadius = 7.5

function known(name: EncoderShaft) {
  if (!encoderShafts.includes(name)) throw new RangeError("Unknown encoder shaft")
  return name
}

export function encoderSize(name: EncoderShaft) {
  return { width: known(name) === "Knob" ? 2 * knobRadius : lug.across, height: 2 * terminal.bottom }
}

export function shaftAngle(turns: number, detents: EncoderDetents) {
  if (!Number.isInteger(turns)) throw new RangeError("The encoder rests on whole detents")
  if (!encoderDetents.includes(detents)) throw new RangeError("Unknown detent count")
  return ((turns % detents + detents) % detents) * 360 / detents
}

export function encoderAim(x: number, y: number, pxPerMm: number): "press" | "turn" {
  return Math.hypot(x, y) <= Math.min(4.5, Math.max(shaft.radius, 6 / pxPerMm)) ? "press" : "turn"
}

function tooth(angle: number): PartShape {
  const at = (radius: number) => `${radius * Math.sin(angle)} ${-radius * Math.cos(angle)}`
  return { tag: "path", role: "tooth", d: `M${at(shaft.radius * .78)}L${at(shaft.radius)}`, fill: "none", stroke: paint.lead }
}

export function encoderShapes(name: EncoderShaft, tier: Tier): { body: PartShape[]; rotor: PartShape[] } {
  const knob = known(name) === "Knob"
  const full = tier === "full", detailed = tier !== "silhouette"
  const body: PartShape[] = []
  if (full) {
    const pin = (x: number, side: number, reach: number) =>
      box("lead", x, side * (height / 2 + reach) / 2, terminal.width, reach - height / 2, .1, paint.lead)
    body.push(...[-1, 1].map(side => box("lug", side * (width + lug.across) / 4, 0, (lug.across - width) / 2, lug.height, .1, paint.lead)),
      ...[-1, 1].map(side => pin(side * terminal.pitch, -1, terminal.top)),
      ...[-1, 0, 1].map(column => pin(column * terminal.pitch, 1, terminal.bottom)))
  }
  body.push(box(knob ? "base" : "case", 0, 0, width, height, .8, paint.metal, paint.edge))
  if (detailed && !knob) body.push(disc("collar", 0, 0, 4.5, paint.soft, paint.lead))
  if (full && !knob) body.push(disc("bushing", 0, 0, 3.6, paint.metal, paint.edge))

  if (knob) {
    const rotor = [disc("case", 0, 0, knobRadius, paint.ink)]
    if (detailed) rotor.push(box("pointer", 0, -5.2, .9, 3, .2, paint.paper))
    if (full) rotor.push(disc("rim", 0, 0, 6.9, "none", paint.lead))
    return { body, rotor }
  }
  const rotor = [disc("cap", 0, 0, shaft.radius, paint.ink)]
  if (detailed) rotor.push(box("pointer", 0, -shaft.flat / 2, .5, shaft.flat, .1, paint.paper))
  if (full && name === "Flat") {
    const half = Math.sqrt(shaft.radius ** 2 - shaft.flat ** 2)
    rotor.push({ tag: "path", role: "flat", d: `M${-half} ${-shaft.flat}A3 3 0 0 1 ${half} ${-shaft.flat}Z`, fill: paint.metal, stroke: paint.lead })
  }
  if (full && name === "Serrated") rotor.push(...Array.from({ length: 18 }, (_, i) => tooth(i * Math.PI / 9)))
  return { body, rotor }
}
