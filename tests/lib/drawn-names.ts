import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { PinHeader } from "@/components/field/PinHeader"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { assemblyHeader } from "@/schematic/boards/headers"
import { PRINTED_ADVANCE_EM } from "@/schematic/printed-text"
import { getDef } from "@/schematic/registry"
import type { PinDef } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"

export type DrawnName = { text: string; from: number; to: number }

const attribute = (tag: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1]
const shift = (tag: string) => Number(/translate\((-?[\d.e-]+)/.exec(tag)?.[1] ?? 0)

function extent(tag: string, text: string, offset: number): DrawnName {
  const at = Number(attribute(tag, "x")) + offset
  const length = text.length * PRINTED_ADVANCE_EM * Number(attribute(tag, "font-size"))
  const anchor = attribute(tag, "text-anchor")
  const from = anchor === "end" ? at - length : anchor === "middle" ? at - length / 2 : at
  return { text, from, to: from + length }
}

const drawn = new Map<string, ReadonlyMap<string, readonly DrawnName[]>>()

function namesOf(id: string): ReadonlyMap<string, readonly DrawnName[]> {
  const known = drawn.get(id)
  if (known) return known
  const def = getDef(id)!
  const names = new Map<string, DrawnName[]>()
  for (const p of boardLayoutOf(def)!.parts) {
    if (p.kind !== "PinHeader") continue
    const header = assemblyHeader(def, p)
    if (header.orientation !== "Vertical") continue
    const origin = p.x / MM_PER_CELL - (1 + (header.rows.length - 1) * (header.rowPitch ?? 1)) / 2
    let [table, cell, owners]: [number, number, string[]] = [0, 0, []]
    const markup = renderToStaticMarkup(createElement(PinHeader, { header, grid: 1, centered: true, placement: "Side" }))
    for (const [, tag, , text] of markup.matchAll(/<(g|text)\b[^>]*>(([^<]*)<\/text>)?/g).map((m) => [m[0], m[0].slice(0, m[0].indexOf(">")), m[1], m[3]] as const)) {
      if (attribute(tag, "data-table")) table = shift(tag)
      const [pin, cells] = [attribute(tag, "data-pin"), attribute(tag, "data-cell")]
      if (pin) [owners, table, cell] = [[pin], 0, 0]
      if (cells) [owners, cell] = [cells.split(" "), shift(tag)]
      if (tag.startsWith("<text") && text && owners.length && !attribute(tag, "transform")) for (const owner of owners) names.set(owner, [...(names.get(owner) ?? []), extent(tag, text, origin + table + cell)])
    }
  }
  drawn.set(id, names)
  return names
}

export function columnClearOfNames(id: string, pins: readonly PinDef[]): number {
  const outward = pins[0].side === "left" ? -1 : pins[0].side === "right" ? 1 : 0
  const edges = pins.map((p) => {
    const name = namesOf(id).get(p.id)?.filter((n) => (outward < 0 ? n.to < p.x : n.from > p.x)) ?? []
    if (!outward || p.side !== pins[0].side || !name.length) throw new Error(`${id} ${p.id}: no printed name beside it on the header's left or right side`)
    return outward < 0 ? Math.min(...name.map((n) => n.from)) : Math.max(...name.map((n) => n.to))
  })
  return outward < 0 ? Math.ceil(Math.min(...edges)) - 1 : Math.floor(Math.max(...edges)) + 1
}
