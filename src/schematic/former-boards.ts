import type { ComponentDef, PartDef, Point } from "./types"

type Direction = "left" | "right" | "up" | "down"
type Pads = readonly [ids: string, x: number, y: number, towards?: Direction]
type Seat = readonly [x: number, y: number, span?: number, vertical?: boolean]
type FormerBoard = {
  size: readonly [width: number, height: number]
  silhouette: readonly (readonly [x: number, y: number, w: number, h: number])[]
  pads: readonly Pads[]
  parts: Readonly<Record<string, Seat>>
}

const blackPill: FormerBoard = {
  size: [24, 10],
  silhouette: [[1.45, 0.91, 20.79, 8.18]],
  pads: [
    ["P1-1..20", 2, 2, "right"],
    ["P2-1..20", 2, 8, "right"],
    ["P3-1..4", 19.5, 6.5, "up"],
  ],
  parts: {
    "NRST": [7.3937, 4.0591],
    "BOOT0": [7.3937, 5.9094],
    "KEY": [17.6299, 5.752],
    "C13": [17.9055, 3.1142],
    "PWR": [17.9055, 6.9724],
    "USB": [1.1732, 5.0039],
  },
}

export const VERSION_5_BOARDS: Readonly<Record<string, FormerBoard>> = {
  "open746i-c": {
    size: [73, 58],
    silhouette: [[0.02, 0, 72.83, 53.15], [34.5, 51.24, 20, 5.67]],
    pads: [
      ["P22-1..4", 37, 1, "right"],
      ["P24-1..4", 37, 2, "right"],
      ["P23-1..4", 37, 3, "right"],
      ["VCP-TX", 45, 7],
      ["VCP-RX", 45, 8],
      ["VCP-CTS", 45, 9],
      ["VCP-RTS", 45, 10],
      ["P6-1..9", 15, 1, "right"],
      ["P3-1..8", 27, 1, "right"],
      ["P5-2..16/2", 54, 1, "right"],
      ["P5-1..15/2", 54, 2, "right"],
      ["P2-1..7", 1, 12, "up"],
      ["P8-1..4", 1, 19, "up"],
      ["P7-1..4", 1, 25, "up"],
      ["P4-2..10/2", 1, 32, "up"],
      ["P4-1..9/2", 2, 32, "up"],
      ["P13-2..24/2", 1, 47, "up"],
      ["P13-1..23/2", 2, 47, "up"],
      ["P11-1..13/2", 71, 14, "down"],
      ["P11-2..14/2", 72, 14, "down"],
      ["P1-1..11/2", 71, 27, "down"],
      ["P1-2..12/2", 72, 27, "down"],
      ["P9-1..15/2", 71, 37, "down"],
      ["P9-2..16/2", 72, 37, "down"],
      ["P12-1..19/2", 21, 51, "left"],
      ["P12-2..20/2", 21, 52, "left"],
      ["P10-1..19/2", 34, 51, "left"],
      ["P10-2..20/2", 34, 52, "left"],
      ["P15-1..20", 35, 55, "right"],
      ["P15-21..40", 35, 56, "right"],
      ["CN2-1..8", 44, 19, "down"],
      ["CN3-1..6", 44, 28, "down"],
      ["CN1-1..10", 63, 24, "up"],
      ["CN4-1..8", 63, 33, "up"],
      ["CN5-5..6", 53, 33, "down"],
      ["CN5-3..4", 54, 33, "down"],
      ["CN5-1..2", 55, 33, "down"],
      ["VBAT", 18.5, 12.5],
      ["VREF+", 19.5, 12.5],
      ["BOOT0", 15, 33.5],
      ["P18-1..35/2", 39, 40, "up"],
      ["P18-2..36/2", 38, 40, "up"],
      ["P19-1..35/2", 39, 22, "up"],
      ["P19-2..36/2", 38, 22, "up"],
      ["P20-1..35/2", 10, 5, "down"],
      ["P20-2..36/2", 11, 5, "down"],
      ["P21-1..35/2", 10, 23, "down"],
      ["P21-2..36/2", 11, 23, "down"],
    ],
    parts: {
      "DC": [12.65, 0.02],
      "USB": [48.6, 0.63],
      "S2": [8.64, 1.71, 1.24, false],
      "MUSB": [24.78, 38.09],
      "SW1": [19.31, 35.26, 1.88, false],
      "VBATJ": [18.5, 11.5, 1, true],
      "VREFJ": [19.5, 11.5, 1, true],
      "JMP1": [24.72, 3.98],
      "JMP3_1": [63.58, 7.05, 1.01, false],
      "JMP3_2": [63.58, 8.05, 1.01, false],
      "JMP3_3": [63.58, 9.05, 1.01, false],
      "JMP3_4": [63.58, 10.05, 1.01, false],
      "JMP4_1": [63.48, 47.17, 0.99, false],
      "JMP4_2": [63.48, 48.17, 0.99, false],
      "JMP4_3": [63.48, 49.17, 0.99, false],
      "JMP4_4": [63.48, 50.17, 0.99, false],
      "JMP4_5": [63.48, 51.17, 0.99, false],
      "JMP6": [63.48, 52.17, 0.99, false],
      "JMP2_1": [44, 7, 1, false],
      "JMP2_2": [44, 8, 1, false],
      "JMP2_3": [44, 9, 1, false],
      "JMP2_4": [44, 10, 1, false],
      "OTG_VBUS": [26.16, 31, 1, true],
      "OTG_PWR": [27.15, 31, 1, true],
      "OTG_FLG": [28.13, 31, 1, true],
      "JMP5_A5": [44.15, 34.39, 1, true],
      "JMP5_A4": [45.18, 34.39, 1, true],
      "JMP5_A5_PB8": [44.15, 35.39, 1, true],
      "JMP5_A4_PB9": [45.18, 35.39, 1, true],
      "BOOT": [22.32, 31.83, 1.27, false],
      "PWR": [69.55, 5.55],
      "RXLED": [69.55, 6.66],
      "TXLED": [69.55, 7.77],
      "LED1": [69.55, 8.88],
      "LED2": [69.55, 9.99],
      "LED3": [69.55, 11.1],
      "LED4": [69.55, 12.21],
      "MPWR": [22.07, 35.49],
      "MVBUS": [27.36, 35.61],
      "JOY_A": [57.97, 47.95],
      "JOY_B": [59.37, 49.35],
      "JOY_C": [56.57, 49.35],
      "JOY_D": [57.97, 50.75],
      "JOY_CTR": [57.97, 49.35],
      "WAKEUP": [52.46, 51.42],
      "RESET": [8.05, 51.34],
      "MRESET": [29.67, 35.51],
    },
  },
  "nucleo-f429zi": {
    size: [29, 55],
    silhouette: [[0.73, 0.51, 27.56, 52.49]],
    pads: [
      ["VCP-TX", 18, 1],
      ["VCP-RX", 22, 1],
      ["CN8-1..15/2", 5, 17, "down"],
      ["CN8-2..16/2", 6, 17, "down"],
      ["CN9-1..29/2", 5, 26, "down"],
      ["CN9-2..30/2", 6, 26, "down"],
      ["CN7-2..20/2", 24, 13, "down"],
      ["CN7-1..19/2", 23, 13, "down"],
      ["CN10-2..34/2", 24, 24, "down"],
      ["CN10-1..33/2", 23, 24, "down"],
    ],
    parts: {
      "LD1": [15.04, 11.4],
      "LD2": [13.79, 11.4],
      "LD3": [12.51, 11.4],
      "B1": [3.78, 50.53],
      "RESET": [25.29, 50.53],
      "USB": [20, 0.71],
      "CN13": [8.92, 52.8],
      "LD7": [7.42, 48.5],
      "LD8": [12.19, 48.4],
    },
  },
  "stm32f4-discovery": {
    size: [27, 40],
    silhouette: [[0.51, 0.69, 25.98, 38.19], [6.87, 38.72, 2, 1.26]],
    pads: [
      ["P1-1..49/2", 3, 14, "down"],
      ["P1-2..50/2", 4, 14, "down"],
      ["P2-1..49/2", 23, 14, "down"],
      ["P2-2..50/2", 24, 14, "down"],
    ],
    parts: {
      "LD2": [16.8702, 5.5433],
      "LD3": [13.7009, 24.9842],
      "LD4": [12.0592, 26.6338],
      "LD5": [15.3308, 26.6338],
      "LD6": [13.7009, 28.2834],
      "LD7": [12.0001, 37.9685],
      "LD8": [17.9883, 37.9685],
      "B1": [8.76, 26.3661],
      "B2": [18.2403, 26.3661],
      "JP1": [7.4411, 16.933, 1, true],
      "USB": [13.6419, 0.8819],
      "CN5": [14.9962, 38.4803],
    },
  },
  "olimex-stm32-h405": {
    size: [32, 23],
    silhouette: [[3.25, 0.75, 27.11, 20.66]],
    pads: [
      ["EXT2-1..25/2", 22, 3, "left"],
      ["EXT2-2..26/2", 22, 2, "left"],
      ["EXT1-1..25/2", 10, 19, "right"],
      ["EXT1-2..26/2", 10, 20, "right"],
      ["JTAG-1..19/2", 27, 6, "down"],
      ["JTAG-2..20/2", 28, 6, "down"],
    ],
    parts: {
      "PWR": [4.65, 18.85],
      "STAT": [4.65, 20.25],
      "BUT": [9.25, 12.1],
      "RESET": [9.27, 8.66],
      "USB": [0.53, 10.5],
      "B1": [6.66, 18.58, 0.5, false],
      "B0": [6.66, 19.25, 0.5, false],
      "USBP_E": [23.11, 2.94, 0.43, false],
    },
  },
  "netduino-plus-2": {
    size: [29, 22],
    silhouette: [[0.98, -0.1, 28.12, 21.2]],
    pads: [
      ["D0 D1 D2 D3 D4 D5 D6 D7", 27, 1, "left"],
      ["D8 D9 D10 D11 D12 D13 GND1 AREF SDA SCL", 18, 1, "left"],
      ["NC IOREF RESET 3V3 5V GND2 GND3 VIN", 13, 20, "right"],
      ["A0 A1 A2 A3 A4 A5", 22, 20, "right"],
    ],
    parts: {
      "DC": [2, 17.76],
      "LED": [25.7, 4.11],
      "PWR": [5.76, 12.99],
      "ACT": [3.06, 1.52],
      "BTN": [23.83, 10.35],
      "USB": [2.59, 12.09],
    },
  },
  "weact-blackpill-f411": blackPill,
  "weact-blackpill-f401ce": blackPill,
  "weact-blackpill-f401cc": blackPill,
  "arduino-uno": {
    size: [30, 21],
    silhouette: [[2.61, -0.39, 27.78, 21.78]],
    pads: [
      ["VCP-TX", 3, 3],
      ["VCP-RX", 3, 9],
      ["IOH-1..10", 19, 1, "left"],
      ["IOL-1..8", 28, 1, "left"],
      ["POWER-1..8", 14, 20, "right"],
      ["AD-1..6", 23, 20, "right"],
      ["ICSP-1..5/2", 28, 9, "down"],
      ["ICSP-2..6/2", 29, 9, "down"],
    ],
    parts: {
      "USB": [0.68, 6],
      "DC": [3, 18],
      "RESET": [5.56, 1.08],
      "RESET-EN": [13.5, 10.25, 1, false],
      "L": [14, 4.4],
      "TXLED": [14, 6.6],
      "RXLED": [14, 7.5],
      "ON": [26, 6.6],
    },
  },
  "arduino-nano": {
    size: [8, 18],
    silhouette: [[0.35, 0.5, 7.3, 17]],
    pads: [
      ["VCP-TX", 2, 1],
      ["VCP-RX", 6, 1],
      ["J2-1..15", 1, 16, "up"],
      ["J1-1..15", 7, 16, "up"],
      ["J4-1..5/2", 3, 16, "right"],
      ["J4-2..6/2", 3, 15, "right"],
    ],
    parts: {
      "USB": [4, 0.15],
      "RESET": [4, 9.95],
      "L": [3.19, 12.39],
      "PWR": [3.89, 12.39],
      "RXLED": [4.6, 12.39],
      "TXLED": [5.31, 12.39],
    },
  },
}

const steps: Record<Direction, Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } }

function idsOf(pads: string): string[] {
  const range = pads.match(/^(.*-)(\d+)\.\.(\d+)(?:\/(\d+))?$/)
  if (!range) return pads.split(" ")
  const [first, last, step] = [Number(range[2]), Number(range[3]), Number(range[4] ?? 1)]
  return Array.from({ length: (last - first) / step + 1 }, (_, i) => range[1] + (first + i * step))
}

export function formerPads(id: string): Map<string, Point> {
  return new Map((VERSION_5_BOARDS[id]?.pads ?? []).flatMap(([ids, x, y, towards = "right"]) =>
    idsOf(ids).map((pin, i) => [pin, { x: x + i * steps[towards].x, y: y + i * steps[towards].y }] as const)))
}

const stoodAs = new WeakMap<ComponentDef, ComponentDef>()

function seated(part: PartDef, seat: Seat | undefined): PartDef {
  if (!seat) return part
  const [x, y, span, vertical] = seat
  return part.type === "switch" ? { ...part, x, y, span: span!, vertical, throws: undefined } : { ...part, x, y }
}

export function formerBoard(def: ComponentDef): ComponentDef | null {
  const board = VERSION_5_BOARDS[def.id]
  if (!board) return null
  const known = stoodAs.get(def)
  if (known) return known
  const pads = formerPads(def.id)
  const former: ComponentDef = {
    ...def,
    width: board.size[0],
    height: board.size[1],
    pins: def.pins.flatMap((pin) => (pads.has(pin.id) ? [{ ...pin, ...pads.get(pin.id)! }] : [])),
    parts: def.parts.map((part) => seated(part, board.parts[part.id])),
    body: board.silhouette.map(([x, y, w, h]) => ({ type: "rect", x, y, w, h, fill: "board" })),
  }
  stoodAs.set(def, former)
  stoodAs.set(former, former)
  return former
}
