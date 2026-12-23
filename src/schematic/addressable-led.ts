import type { Tier } from "./detail.ts"

export const addressableLeds = {
  "5050": { body: 5, span: 5.4, lens: 4, well: 3.35, contact: { width: .9, y: 1.65 } },
  "3535": { body: 3.46, span: 3.8, lens: 2.85, well: 2.2, contact: { width: .63, y: .88 } },
} as const
export type AddressableLedPackage = keyof typeof addressableLeds

const contactDepth = .47
const rounding = .06
const cornerCut = .2

export function cornerMark(name: AddressableLedPackage) {
  const { body } = addressableLeds[name]
  const edge = body / 2, round = edge - body * rounding, cut = edge - body * cornerCut
  return `M${edge} ${cut}V${round}A${edge - round} ${edge - round} 0 0 1 ${round} ${edge}H${cut}Z`
}

export function ledShapes(name: AddressableLedPackage, tier: Tier) {
  if (!Object.hasOwn(addressableLeds, name)) throw new RangeError("Unknown addressable LED package " + name)
  const { body, span, contact } = addressableLeds[name]
  const contacts = tier !== "full" ? [] : [-1, 1].flatMap(side => [-1, 1].map(row => ({
    role: "contact", x: side < 0 ? -span / 2 : span / 2 - contactDepth, y: row * contact.y - contact.width / 2,
    width: contactDepth, height: contact.width, rx: .05, fill: "var(--muted-foreground)", stroke: "none",
  })))
  return [...contacts, {
    role: "case", x: -body / 2, y: -body / 2, width: body, height: body, rx: body * rounding,
    fill: tier === "silhouette" ? "var(--pixel-color, var(--secondary))" : "var(--secondary)", stroke: "var(--muted-foreground)",
  }]
}

const readablePeak = 96

export function pixelLight(rgb?: number) {
  if (rgb === undefined || !Number.isInteger(rgb) || rgb <= 0 || rgb > 0xffffff) return
  const channels = [rgb >> 16, rgb >> 8 & 0xff, rgb & 0xff]
  const peak = Math.max(...channels)
  const gain = Math.max(1, readablePeak / peak)
  return { color: `rgb(${channels.map(channel => Math.round(channel * gain)).join(" ")})`, halo: .12 + .4 * peak / 255 }
}
