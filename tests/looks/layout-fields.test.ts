import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { placementFields, printFields, upright, type BoardLayout, type Placement } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { sourceFor } from "@/schematic/boards/model"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { gasSensorPlastics } from "@/schematic/gas-sensor"
import { encoderDetents, encoderShafts } from "@/schematic/push-encoder"
import { deadFields, drawOn, itemsOf, type Draw, type Item } from "../lib/layout-fields"

const boards = { ...layouts, ...moduleLayouts }
const items = itemsOf(boards)
const draw = drawOn(boards, 60)

const fieldsOf = ({ list, kind, stored }: Item) => {
  if (list === "soon") return ["name", "label", "width", "height", "angle"]
  if (list === "print") return "legend" in stored ? [] : [...printFields(kind), "angle"]
  return [...placementFields(kind) ?? [], ...upright.has(kind) ? [] : ["angle"]]
}

const wiring = "names the part of the circuit it reads or drives"
const behaviour = {
  "ChipResistor.bind": wiring, "DcConnector.bind": wiring, "EthernetConnector.bind": wiring, "DisplayPanel.bind": wiring, "PushEncoder.bind": wiring, "PushEncoder.push": wiring,
  "Trimmer.bind": wiring, "ZeroOhmLink.bind": wiring, "ZeroOhmSelector.bind": wiring, "Jumper.posts": wiring,
  "BoardText.block": "joins lines that fade together",
  "PinHeader.numbers": "the View menu prints them outside the board",
  "PushEncoder.detents": "sets how far one step turns the shaft",
}

const other = <T,>(options: readonly T[], now: T) => options.find(option => option !== now)
const nested: Record<string,Record<string,(now: never) => unknown>> = {
  label: { text: () => "Q7",side: now => other(["top","bottom"],now),angle: now => (now+90)%360,size: now => now*1.3,gap: now => now+.7,offset: now => now+.7 },
  print: { angle: now => now === 0 ? 90 : 0,first: now => other(["8","7"],now),second: now => other(["8","7"],now),scale: now => now*.7,x: now => -now,y: now => -now,logo: () => undefined },
}
const changed: Record<string,(now: never) => unknown> = {
  model: now => other(["NodeMCU V3","D1 R2"],now),trace: now => other(["D1 mini","ESP-12E"],now),
  angle: now => (now+90)%360,mirror: now => !now,width: now => now*1.2,height: now => now*1.2,length: now => now*1.2,value: now => !now,
  pins: now => ({ 3: 6,4: 8,5: 6,6: 3,8: 4 } as Record<number,number>)[now] ?? now+4,color: now => other(["Ivory","Silver"],now),
  capColor: now => other(["Ink","Ivory"],now),pads: now => now === 2 ? 3 : 2,side: now => other(["Left","Right"],now),labelSide: now => other(["Left","Right"],now),
  showName: now => !now,parallelNames: now => !now,caption: () => "Q7",placement: now => other(["End","Bracket"],now),table: () => undefined,postLabels: now => (now as string[]).map(() => "Q7"),
  cable: now => now*1.2,socket: () => undefined,legend: () => "Q",channels: now => (now as string[][]).map(row => row.map(() => "Q7")),
  shaft: now => other(encoderShafts,now),detents: now => other(encoderDetents,now),
  core: now => other(["Round","None"],now),postLabelSize: now => now*.7,nameSize: now => now*.8,
  plastic: now => other(Object.keys(gasSensorPlastics),now),
}
const structural = new Set(["ref","kind","x","y","bind","push","links","posts","numbers","pattern","package","layout","form"])

function ignoredFields(layout: BoardLayout, part: Placement) {
  const turned = part.kind === "PushEncoder" ? { [part.bind]: { turns: 1,pressed: false } } : part.kind === "ZeroOhmLink" ? { [part.bind]: { on: true } } : {}
  const only = (p: Placement) => renderToStaticMarkup(createElement(BoardFace,{
    layout: { ...layout,parts: [p],soon: [],print: [],daughter: undefined },source: sourceFor(layout.fittedOn?.[part.ref] ?? layout.models[0]),rotation: 0,px: 60,focus: false,states: turned,
  }))
  const before = only(part)
  const dead: string[] = []
  const attempt = (field: string,patch: object) => { if (only({ ...part,...patch } as Placement) === before) dead.push(part.ref+" "+field) }
  for (const [field,now] of Object.entries(part)) {
    if (structural.has(field) || field === "pins" && "layout" in part && ["DIP socket","SOT-223","DPAK"].includes(part.layout)) continue
    if (field in nested) for (const [key,value] of Object.entries(now as object)) attempt(field+"."+key,{ [field]: { ...now as object,[key]: nested[field][key](value as never) } })
    else attempt(field,{ [field]: part.kind === "SmdLed" && field === "color" ? other(["blue","red"],now) : changed[field](now as never) })
  }
  return dead
}

describe("layout fields", () => {
  it("every field a layout may store changes what the board draws", () => {
    expect(deadFields(items, draw, fieldsOf, behaviour)).toEqual({ dead: [], stale: [] })
  })

  it("reports a stored field the drawing ignores, and a reason that is no longer needed", () => {
    const resistors = items.filter(item => item.kind === "ChipResistor").slice(0, 3)
    const deaf: Draw = (item, stored) => draw(item, { ...stored, width: item.stored.width })
    const own = () => ["width", "height"]
    expect(deadFields(resistors, draw, own, {}).dead).toEqual([])
    expect(deadFields(resistors, deaf, own, {}).dead).toEqual(["ChipResistor.width changes nothing on any board"])
    expect(deadFields(resistors, deaf, own, { "ChipResistor.width": "why" })).toEqual({ dead: [], stale: [] })
    expect(deadFields(resistors, draw, own, { "ChipResistor.width": "why" }).stale).toEqual(["ChipResistor.width"])
  })

  it.each(Object.entries<BoardLayout>(boards))("%s draws every field written for its parts", (_, layout) => {
    expect(layout.parts.flatMap(part => ignoredFields(layout, part))).toEqual([])
  })
})
