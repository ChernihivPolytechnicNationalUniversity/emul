import { arduinoUno } from "@/schematic/components/arduino-uno"
import { arduinoNano } from "@/schematic/components/arduino-nano"
import { defs as blackPills } from "@/schematic/components/weact-blackpill"
import { stm32f4Discovery } from "@/schematic/components/stm32f4-discovery"
import { nucleoF429zi } from "@/schematic/components/nucleo-f429zi"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { netduinoPlus2 } from "@/schematic/components/netduino-plus-2"
import { open746ic } from "@/schematic/components/open746i-c"
import { defs as usbUarts } from "@/schematic/components/usb-uart"
import { validateHeader, type Header } from "@/schematic/pin-header"
import type { ComponentDef } from "@/schematic/types"
import { placeBoard } from "./board-def"
import { assemblyHeader } from "./headers"
import { readLayout, type BoardLayout, type HeaderPart } from "./layout"
import { reservationArt } from "./reservations"
import { boardLayoutOf, boardSpecOf } from "./seal"

export * from "./layout"
export { assemblyHeader }

export const boardSources = [arduinoUno, arduinoNano, ...blackPills, stm32f4Discovery, nucleoF429zi, olimexStm32H405, netduinoPlus2, open746ic]

export const moduleSources = usbUarts

export function sourceFor(id: string) {
  const source = [...boardSources,...moduleSources].find(s => s.id === id)
  if (!source || !boardLayoutOf(source) || source.retired) throw Error("Unknown or retired board " + id)
  return source
}

function idleSide(p: HeaderPart, { layout, rows, table, placement }: Header) {
  const named = p.showName !== false && ["Side","Bracket"].includes(p.placement ?? placement ?? "Side")
  return !named && !table && layout === "individual" && rows.length > 1
}

function checkHeaders(layout: BoardLayout, source: ComponentDef) {
  for (const p of layout.parts) {
    if (p.kind !== "PinHeader") continue
    const header = assemblyHeader(source,p)
    validateHeader(header)
    if (p.side && idleSide(p,header)) throw Error("The side of "+p.ref+" changes nothing")
  }
}

export function readBoard(input: unknown): BoardLayout {
  const layout = readLayout(input)
  for (const id of layout.models) {
    const source = sourceFor(id)
    placeBoard(layout,boardSpecOf(source)!)
    checkHeaders(layout,source)
    layout.soon.forEach(area => reservationArt(id,area.ref))
  }
  return layout
}
