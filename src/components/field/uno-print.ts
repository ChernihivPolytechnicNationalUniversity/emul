import { arduinoMark, arduinoWordmark, unoBlock } from "@/schematic/arduino-logo"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { ROWS } from "@/schematic/components/arduino-uno-art"
import { Artwork } from "@/schematic/pcb-art"
import { contactPrint, type SilkMark } from "@/schematic/silkscreen"

function vector(draw: (art: Artwork) => void) {
  const art = new Artwork({ originX: 0, originY: 0, cellsPerMm: 1 })
  draw(art)
  return art.shapes().map(s => s.type === "art" ? s.d : "").join("")
}

const symbol = vector(art => arduinoMark(art, { x: 0, y: -1.4 }, 13.3))
const word = vector(art => arduinoWordmark(art, { x: 0, y: 3.4 }, 12.4))
const model = vector(art => unoBlock(art, { x: -6.65, y: -1.55 }, 7.4, 3.1))

function ground(ref: "IOH" | "POWER", y: number, angle: number, plateWidth?: number) {
  const pins = arduinoUno.pins.filter(pin => pin.connector === ref && pin.kind === "gnd")
  const row = ref === "IOH" ? ROWS.ioh : ROWS.power
  const x = row.x + row.step * pins.reduce((sum, pin) => sum + pin.connectorPin! - 1, 0) / pins.length
  return contactPrint(pins, x, y, 1.48, plateWidth, angle)
}

export function unoGrounds(plate: boolean) {
  return {
    "Single ground": ground("IOH", 6.055, -90, plate ? 4.19 : undefined),
    "Shared ground": ground("POWER", 48.11, 0, plate ? 4.66 : undefined),
  }
}

export const unoPrint: Record<string, SilkMark> = {
  Arduino: { role: "logo", x: 39.1, y: 16.4, height: 9, path: symbol + word, simplified: symbol },
  "Uno R3": {
    role: "logo", x: 38.65, y: 24.65, height: 3.1,
    path: model + "M.75 -1.55H6.65V1.55H.75ZM.75 -1.42V1.42H6.52V-1.42Z",
    texts: [{ text: "R3", x: 3.7, y: 0, size: 2.48 }],
  },
  Digital: {
    role: "legend", x: 37.27, y: 9.35, path: "M-7.99 -.82H7.99V.69H26.83V.82H-7.99Z",
    texts: [{ text: "DIGITAL - PWM~", x: 0, y: 0, size: 1.54, inverse: true }],
  },
  "Power and analog": {
    role: "legend", x: 49.05, y: 44.75,
    path: "M-15.05 -.89H15.05V-.76H10.12V.92H.31V-.76H-1.93V.92H-8.22V-.76H-15.05Z",
    texts: [
      { text: "POWER", x: -5.07, y: 0, size: 1.52, inverse: true },
      { text: "ANALOG IN", x: 5.22, y: 0, size: 1.52, inverse: true },
    ],
  },
  ...unoGrounds(true),
}

export const marks = Object.values(unoPrint)
