import { arduinoUno } from "@/schematic/components/arduino-uno"
import { arduinoNano } from "@/schematic/components/arduino-nano"
import { defs as blackPills } from "@/schematic/components/weact-blackpill"
import { stm32f4Discovery } from "@/schematic/components/stm32f4-discovery"
import { nucleoF429zi } from "@/schematic/components/nucleo-f429zi"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { netduinoPlus2 } from "@/schematic/components/netduino-plus-2"
import { open746ic } from "@/schematic/components/open746i-c"
import { jumperLayout } from "@/schematic/jumper"
import { validateHeader, type Header } from "@/schematic/pin-header"
import type { ComponentDef, PartDef } from "@/schematic/types"
import { MM_PER_CELL as pitch } from "@/schematic/usb-connectors"
import { joystickButtons } from "./controls"
import { assemblyHeader } from "./headers"
import { postPins, readLayout, type BoardLayout, type HeaderPart } from "./layout"
import { reservationArt } from "./reservations"
import { ribbonBounds } from "./ribbon-shape"

export * from "./layout"
export { assemblyHeader }

export const boardSources = [arduinoUno, arduinoNano, ...blackPills, stm32f4Discovery, nucleoF429zi, olimexStm32H405, netduinoPlus2, open746ic]

export function sourceFor(id: string) {
  const source = boardSources.find(s => s.id === id)
  if (!source?.board || source.retired) throw Error("Unknown or retired board " + id)
  return source
}

const extraAreas: Record<string, string[]> = {
  "stm32f4-discovery": ["CN4 audio output","U9 microphone","SB1","JP2 GND","JP3 GND"],
  "netduino-plus-2": ["J7 Mini JTAG"],
  "nucleo-f429zi": ["JP4 OTG","JP6","JP7"],
}

function idleSide(p: HeaderPart, { layout, rows, table, placement }: Header) {
  const named = p.showName !== false && ["Side","Bracket"].includes(p.placement ?? placement ?? "Side")
  return !named && !table && layout === "individual" && rows.length > 1
}

function checkSource(layout: BoardLayout, source: ComponentDef) {
  const devices = new Map(source.parts.map(p => [p.id,p]))
  const pins = new Map(source.pins.map(p => [p.id,p]))
  const occupied = new Set<string>()
  const claim = (id: string, type: PartDef["type"]) => {
    const device = devices.get(id)
    if (device?.type !== type || !devices.delete(id)) throw Error("Invalid or duplicate " + type + " " + id)
    return "initial" in device && !!device.initial?.on
  }
  function contact(id: string, x: number, y: number, extension = 0) {
    if ([x,y].some(n => Math.abs(n/pitch-Math.round(n/pitch)) > 1e-7)) throw Error("Off-grid contact " + id)
    const key = x.toFixed(4) + "/" + y.toFixed(4)
    if (!pins.delete(id) || occupied.has(key) || !within(x,pitch/2,layout.width-pitch/2) || !within(y,pitch/2,layout.height+extension-pitch/2))
      throw Error("Invalid, duplicate or off-board contact " + id)
    occupied.add(key)
  }
  for (const p of layout.parts) {
    switch (p.kind) {
      case "TemporaryRibbon":
      case "PinHeader": {
        const ribbon = source === open746ic && p.ref === "base:P15"
        if (ribbon !== (p.kind === "TemporaryRibbon")) throw Error("Unexpected connector " + p.ref)
        if (ribbon && (p.y+ribbonBounds.top >= layout.height ||
          p.y-pitch*2 <= layout.height || p.x+ribbonBounds.left < 0 || p.x+ribbonBounds.right > layout.width))
          throw Error("P15 must straddle the board edge")
        const header = assemblyHeader(source,p)
        validateHeader(header)
        if (p.kind === "PinHeader" && p.side && idleSide(p,header)) throw Error("The side of "+p.ref+" changes nothing")
        const horizontal = header.orientation === "Horizontal"
        header.rows.forEach((row,i) => row.forEach((pin,j) => {
          const actual = pins.get(pin.id)
          if (actual?.kind !== pin.kind || actual.connectorPin !== pin.connectorPin) throw Error("Pin mismatch " + pin.id)
          const across = (i-(header.rows.length-1)/2)*(header.rowPitch ?? 1)*pitch
          const along = (j-(row.length-1)/2)*pitch
          contact(pin.id, p.x+(horizontal ? along : across), p.y+(horizontal ? -across : along),ribbon ? p.y+ribbonBounds.bottom-layout.height : 0)
        }))
        break
      }
      case "Pin": contact(p.bind,p.x,p.y); break
      case "Joystick": Object.values(joystickButtons).forEach(id => claim(id,"button")); break
      case "PushButton": claim(p.bind,"button"); break
      case "SlideSwitch":
      case "SolderBridge": if ("bind" in p) claim(p.bind,"switch"); break
      case "Jumper": {
        const fitted = p.links.flatMap((id,i) => claim(id,"switch") ? [i+1] : [])
        jumperLayout(p.pattern,fitted)
        for (const id of p.links) {
          const post = postPins.get(id)
          if (post && !pins.delete(post)) throw Error("Missing jumper post " + post)
        }
        break
      }
      case "UsbConnector":
        claim(p.bind,"usb")
        break
      case "DcConnector": claim(p.bind,"dc"); break
      case "SmdLed": claim(p.bind,"led"); break
      case "ChipResistor":
      case "ZeroOhmLink": if ("bind" in p && p.bind !== undefined) claim(p.bind,"link"); break
    }
  }
  if (devices.size || pins.size) throw Error("Missing connections " + [...devices.keys(), ...pins.keys()].join(", "))
  const areas = new Set([...source.body.flatMap(s => s.type === "soon" ? [s.label] : []), ...extraAreas[source.id] ?? []])
  for (const region of layout.soon) {
    if (!areas.delete(region.name)) throw Error("Unexpected reservation " + region.name)
    reservationArt(source.id,region.ref)
  }
  if (areas.size) throw Error("Missing reservations " + [...areas].join(", "))
}

const within = (n: number, min: number, max: number) => n >= min && n <= max

export function readBoard(input: unknown): BoardLayout {
  const layout = readLayout(input)
  for (const id of layout.models) checkSource(layout,sourceFor(id))
  return layout
}
