import { chargeBoostModule } from "@/schematic/components/charge-boost"
import { addressableModules } from "@/schematic/components/addressable"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { nodemcu } from "@/schematic/components/nodemcu"
import { nodemcuV3 } from "@/schematic/components/nodemcu-v3"
import { d1Mini } from "@/schematic/components/d1-mini"
import { d1R1, d1R2 } from "@/schematic/components/wemos-d1"
import { pico2 } from "@/schematic/components/pico-2"
import { pico2W } from "@/schematic/components/pico-2-w"
import { m0sDock } from "@/schematic/components/m0s-dock"
import { arduinoNano } from "@/schematic/components/arduino-nano"
import { defs as blackPills } from "@/schematic/components/weact-blackpill"
import { stm32f4Discovery } from "@/schematic/components/stm32f4-discovery"
import { defs as nucleo144 } from "@/schematic/components/nucleo-f429zi"
import { defs as nucleo64 } from "@/schematic/components/nucleo-l476rg"
import { olimexStm32E407 } from "@/schematic/components/olimex-stm32-e407"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { netduinoPlus2 } from "@/schematic/components/netduino-plus-2"
import { open746ic } from "@/schematic/components/open746i-c"
import { defs as busAdapters } from "@/schematic/components/ch341a"
import { defs as gasModules } from "@/schematic/components/gas-module"
import { defs as gasSensors } from "@/schematic/components/gas-sensor"
import { ky040 } from "@/schematic/components/encoder"
import { keypad4x4 } from "@/schematic/components/keypad"
import { LOGIC_ANALYSER } from "@/schematic/components/logic-analyser"
import { sonarModules } from "@/schematic/components/hc-sr04"
import { lcdModules } from "@/schematic/components/lcd1602"
import { oledModules } from "@/schematic/components/oled"
import { lcd7f } from "@/schematic/components/lcd7-f"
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

export const boardSources = [arduinoUno, arduinoNano, ...blackPills, stm32f4Discovery, ...nucleo144, ...nucleo64, olimexStm32H405, olimexStm32E407, netduinoPlus2, open746ic, nodemcu, nodemcuV3, d1Mini, d1R1, d1R2, pico2, pico2W, m0sDock]

export const moduleSources = [...usbUarts, ...busAdapters, ...sonarModules, ...lcdModules, ...oledModules, lcd7f, chargeBoostModule, ...addressableModules, ky040, LOGIC_ANALYSER, keypad4x4, ...gasModules]

/** Drawn by the same layouts, but with no board under them. */
export const bareSources = [...gasSensors]

export function sourceFor(id: string) {
  const source = [...boardSources,...moduleSources,...bareSources].find(s => s.id === id)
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
