import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { fieldDetail } from "@/components/field/detail"
import { numberGap, packageNumber } from "@/components/field/package-number"
import { PinLayer } from "@/components/field/PinLayer"
import type { BoardLayout } from "@/schematic/boards/layout"
import { headerNames } from "@/schematic/boards/headers"
import { sourceFor } from "@/schematic/boards/model"
import { GRID } from "@/schematic/grid"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import released from "../data/released-modules.json"
import { drawnShapes, type DrawnShape } from "./drawn-shapes"

type Drawing = { texts: string[]; logos: string[]; shapes: DrawnShape[] }
type ReleasedShape = [near: string, form: string, x: number, y: number, w: number, h: number]
type Released = { texts: string[]; logos: string[]; parts?: string[]; shapes?: ReleasedShape[]; numbers?: Record<string, string> }

const bare = "the board prints no name beside this LED"
const caption = "the real board prints no description; the owner removed it, 2026-12-24"
const leftOut: Record<string, Record<string, string>> = {
  "lx-lcbst": { "10 µH": "the part itself is marked 100", "{vout}": "the board prints no voltage beside the trimmer", CHRG: bare, STDBY: bare },
  "usb-i2c-spi-ch341a": { PWR: "the board prints D1", ACT: "the board prints D2" },
  "ky-040": { "KY-040": "the board on the photo has no name" },
  "lcd-1602": { "LCD 1602 · HD44780": caption, V0: "the board prints VO", "R/W": "the board prints RW" },
  "lcd-1602-i2c": { "LCD 1602 · PCF8574 · {address}": caption },
  "lcd7-f": { "7inch Capacitive Touch LCD (F) · 1024 × 600 · 24-bit RGB · GT911": caption },
  "led-matrix-8x8": { "{part} 8×8": caption },
  "logic-analyser-8ch": { "Logic Analyzer": "the case prints the two words on two lines", "24MHz · 8CH": "the case prints 8CH before 24MHz, with no dot", PWR: "the case prints no name beside this LED" },
  "led-ring-12": { "{part}": caption },
  "led-ring-16": { "{part}": caption },
  "led-ring-24": { "{part}": caption },
  "led-stick-8": { "{part} ×8": caption },
  "oled-ssd1306-i2c": { "SSD1306 · 128×64 · I²C · {address}": caption },
  "oled-ssd1306-i2c-32": { "SSD1306 · 128×32 · I²C · {address}": caption },
  "oled-ssd1306-spi": { "SSD1306 · 128×64 · SPI": caption },
  "usb-uart-ch340g": { PWR: bare, TX: bare, RX: bare },
  "usb-uart-ft232rl": { PWR: bare, TX: bare, RX: bare },
  "usb-uart-cp2102": { PWR: "the board prints POWER", TX: "the board prints TXD", RX: "the board prints RXD" },
}

const pinSquare = "block 0.65 × 0.65"
const unplated = "round 0.91 × 0.91 × 4"
const unplatedHole = "the photo shows a hole with no metal ring"
const roundPads = "the photo shows a round pad 1 like the others"
const squareRemoved = "the release draws a square round pin 1; the owner removed it, 2026-12-23"
const metalFrame = "the panel has its real frame of 71.2 × 25.2 mm"
const realBoard = "the board has its real size, 80 × 36 mm on the drawing of the LCD-016M002B"
const realLeds = "the release drew a symbol, the board has the outline and the LEDs of Adafruit's CAD files"
const realCase = "the case, its label and its header have the sizes of the TOL-18627"
const realSheet = "the sheet has its real size, 69 × 76 mm, and its keys lie on it"
const oneLogo = "the release drew the JSN mark in pieces, now it is one path of the same size"
const drawnOtherwise: Record<string, Record<string, string>> = {
  "hc-sr04": { [`VCC ${pinSquare}`]: roundPads, [`board ${unplated}`]: unplatedHole },
  "hc-sr04-slow": { [`VCC ${pinSquare}`]: roundPads, [`board ${unplated}`]: unplatedHole },
  "hc-sr04p": { [`VCC ${pinSquare}`]: "the header body covers the pads on the photo", [`board ${unplated}`]: unplatedHole },
  "rcwl-1601": {
    [`VCC ${pinSquare}`]: roundPads,
    [`board ${unplated}`]: unplatedHole,
    "board outline 1.81 × 0.27": "the release drew both forks as one shape, the header draws one per pin",
  },
  "lx-lcbst": {
    "board block 1.8 × 1.2": "MT3608 at the size of its SOT-23-6 case",
    "board block 1.6 × 1.2": "DW03 at the size of its SOT-23-6 case",
    "board block 2.2 × 1": "SS34 at the size of its SMA case",
    "board block 2.8 × 2.2": "TP4056 at the size of its SOIC-8 case",
  },
  "lcd-1602": { "board block 16.8 × 4.6": metalFrame, "board block 19 × 8.5": realBoard },
  "lcd-1602-i2c": { "board block 16.8 × 4.6": metalFrame, "board block 19.5 × 7.1": realBoard },
  "ky-040": { "board block 6.8 × 6.4": "the board has its real size, 25.7 × 18.8 mm" },
  "led-stick-8": { "board block 13 × 4": realLeds },
  "led-ring-12": { "board block 10 × 12": realLeds, "board round 2.8 × 2.8": realLeds, "board round 5.2 × 5.2": realLeds },
  "led-ring-16": { "board block 12 × 14": realLeds, "board round 3.89 × 3.89": realLeds, "board round 6.29 × 6.29": realLeds },
  "led-ring-24": { "board block 14 × 16": realLeds, "board round 6.44 × 6.44": realLeds, "board round 8.84 × 8.84": realLeds },
  "led-matrix-8x8": { "board block 13 × 11": realLeds },
  "us-100": { [`VCC ${pinSquare}`]: squareRemoved, "board round 1 × 1 × 2": unplatedHole },
  "usb-i2c-spi-ch341a": { "board block 4.33 × 1.81": "the crystal stands further right, where the photo shows it" },
  "logic-analyser-8ch": { "board block 5.2 × 5.7": realCase },
  "keypad-4x4": { "board block 8.8 × 9.9": realSheet, "board outline 7 × 0": realSheet },
  "jsn-sr04t": {
    [`GND ${pinSquare}`]: squareRemoved,
    "board outline 3.35 × 1.21": oneLogo, "board round 0.14 × 0.14": oneLogo, "board round 0.44 × 0.44": oneLogo, "board round 0.52 × 0.52": oneLogo,
    "board outline 3.23 × 2.56": "the outline of the socket is a stroke on its body",
    "board round 0.8 × 0.8 × 2": "the metal ring is a stroke around its bore",
  },
  "parallax-ping": {
    [`GND ${pinSquare}`]: squareRemoved,
    "board round 0.4 × 0.4": "ACT is a chip LED on the photo and is drawn as one",
  },
}

const movedOrigin: Record<string, { x: number; y: number }> = { "jsn-sr04t": { x: 0, y: 10 } }

const entities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&#x27;": "'", "&quot;": '"' }
const plain = (markup: string) => markup.replace(/<[^>]+>/g, "").replace(/&[#\w]+;/g, code => entities[code] ?? code).trim()

function drawn(id: string, layout: BoardLayout): Drawing {
  const markup = renderToStaticMarkup(createElement(BoardFace, { layout, source: sourceFor(id), rotation: 0, px: 60, focus: false, contacts: true, states: {} }))
  return {
    texts: [...markup.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map(([, inner]) => plain(inner)),
    logos: layout.print.flatMap(print => print.kind === "BoardLogo" ? [print.logo] : []),
    shapes: drawnShapes(markup, [1 / MM_PER_CELL, 0, 0, 1 / MM_PER_CELL, -layout.frame!.x / MM_PER_CELL, -layout.frame!.y / MM_PER_CELL]),
  }
}

function missing(before: readonly string[], now: readonly string[]) {
  const rest = [...now]
  return before.filter(item => {
    const at = rest.indexOf(item)
    if (at >= 0) rest.splice(at, 1)
    return at < 0
  })
}

const releasedOf = (id: string) => (released as unknown as Record<string, Released>)[id]

function missingShapes(id: string, shapes: readonly DrawnShape[]) {
  const pins = new Map(sourceFor(id).pins.map(pin => [pin.id, pin]))
  const rest = [...shapes]
  const lost = new Map<string, number>()
  for (const [near, form, x, y, w, h] of releasedOf(id).shapes!) {
    const pin = pins.get(near) ?? movedOrigin[id] ?? { x: 0, y: 0 }
    const reach = near === "board" ? 1 + Math.max(w, h) / 2 : .15
    const alike = (is: number, was: number) => Math.abs(is - was) <= Math.max(.1, was * .25)
    const distance = (s: DrawnShape) => Math.hypot(s.x - pin.x - x, s.y - pin.y - y) + Math.abs(s.w - w) + Math.abs(s.h - h)
    const [match] = rest.filter(s => s.form === form && alike(s.w, w) && alike(s.h, h) && Math.hypot(s.x - pin.x - x, s.y - pin.y - y) <= reach)
      .sort((a, b) => distance(a) - distance(b))
    if (match) rest.splice(rest.indexOf(match), 1)
    else {
      const kind = `${near} ${form} ${w} × ${h}`
      lost.set(kind, (lost.get(kind) ?? 0) + 1)
    }
  }
  return [...lost].map(([kind, count]) => count > 1 ? `${kind} × ${count}` : kind).sort()
}

const backlightOf = (id: string, display: string) =>
  sourceFor(id).parts.flatMap(part => part.id === display && "backlight" in part && part.backlight ? [part.backlight] : [])
const controlsOf = (id: string, layout: BoardLayout) => layout.parts.flatMap(part =>
  part.kind === "Jumper" ? part.links : part.kind === "PushEncoder" ? [part.bind, part.push] : "bind" in part && part.bind ? [part.bind, ...backlightOf(id, part.bind)] : [])

/** Modules that never had a hand-made drawing, so there is nothing for them to keep. */
const neverReleased = new Set(["fc22-mq-2", "fc22-mq-3", "fc22-mq-9", "fc22-mq135", "waveshare-mq-2", "waveshare-mq-3", "waveshare-mq-5", "waveshare-mq-7", "waveshare-mq135", "gravity-mq-2", "gravity-mq-3b", "gravity-mq-4", "gravity-mq-5", "gravity-mq-6", "gravity-mq-7b", "gravity-mq-8", "gravity-mq-9b", "grove-mq-2", "grove-mq-3", "grove-mq-5", "grove-mq-9b", "ks0040"])
const converted = Object.values<BoardLayout>(moduleLayouts).flatMap(layout => layout.models.filter(id => !neverReleased.has(id)).map(id => [id, layout] as const))

describe("a converted module keeps what the released drawing shows", () => {
  it.each(converted)("%s", (id, layout) => {
    const before = releasedOf(id)
    const now = drawn(id, layout)
    const lost = [...missing(before.texts, now.texts), ...missing(before.logos, now.logos)]
    expect.soft(lost.sort()).toEqual(Object.keys(leftOut[id] ?? {}).sort())
    expect.soft(missingShapes(id, now.shapes)).toEqual(Object.keys(drawnOtherwise[id] ?? {}).sort())
    expect.soft(before.parts!.filter(part => !controlsOf(id, layout).includes(part))).toEqual([])
  })

  it("and notices a lost logo, a lost name and one of two equal names", () => {
    const layout = moduleLayouts["rcwl-1601"] as BoardLayout
    const bare = drawn("rcwl-1601", { ...layout, print: [] })
    expect(missing(released["rcwl-1601"].logos, bare.logos)).toEqual(["rcwl"])
    expect(missing(released["rcwl-1601"].texts, bare.texts)).toEqual(["T", "R", "RCWL-1601"])
    expect(missing(["GND", "GND"], ["GND"])).toEqual(["GND"])
  })

  it("and notices right-angle legs that are gone, at every pin", () => {
    const layout = moduleLayouts["hc-sr04p"] as BoardLayout
    const straight = { ...layout, parts: layout.parts.map(part => part.kind === "PinHeader" ? { ...part, mounting: undefined } : part) }
    const accepted = Object.keys(drawnOtherwise["hc-sr04p"])
    const lost = missingShapes("hc-sr04p", drawn("hc-sr04p", straight).shapes).filter(shape => !accepted.includes(shape))
    expect(lost).toEqual(["ECHO", "GND", "TRIG", "VCC"].flatMap(pin => [`${pin} block 0.2 × 0.35`, `${pin} block 0.91 × 0.37`]))
  })

  it("and notices a lost part and a lost crystal", () => {
    const layout = moduleLayouts["us-100"] as BoardLayout
    const without = { ...layout, parts: layout.parts.filter(part => part.kind !== "Crystal" && part.ref !== "R") }
    const lost = missingShapes("us-100", drawn("us-100", without).shapes)
    expect(lost).toContain("board block 4.17 × 1.58")
    expect(lost).toContain("board round 6.3 × 6.3")
  })
})

describe("Pin numbers in View", () => {
  const ignore = () => {}
  const shown = (id: string, showPinNumbers?: boolean) => {
    const markup = renderToStaticMarkup(createElement(PinLayer, {
      definition: sourceFor(id), objects: [{ id: "u1", def: id, x: 0, y: 0, props: { ref: "U1" } }], showPinNumbers,
      grid: GRID, detail: fieldDetail(GRID, 1, 1, 1), connected: () => false, contacts: new Map(), selected: new Set<string>(),
      onPinPointerDown: ignore, onPinPointerMove: ignore, onPinPointerUp: ignore,
    }))
    return Object.fromEntries([...markup.matchAll(/<text data-pin-number="([^"]+)"[^>]*>(.*?)<\/text>/g)].map(([, pin, number]) => [pin, number]))
  }

  it.each(converted.map(([id]) => id))("%s numbers the pins the release numbered", id => {
    expect(shown(id, true)).toEqual(releasedOf(id).numbers ?? {})
    expect(shown(id)).toEqual({})
  })

  it("and on the character LCD they stay clear of the header, its names and the board edge", () => {
    const def = sourceFor("lcd-1602"), layout = moduleLayouts["lcd-1602"] as BoardLayout
    const names = layout.parts.flatMap(part => part.kind === "PinHeader" ? headerNames(def, part) : [])
    const nameTop = Math.min(...names.map(({ box }) => box.y - box.width / 2)) / MM_PER_CELL - layout.frame!.y / MM_PER_CELL
    expect(names).toHaveLength(16)
    for (const pin of def.pins) {
      const at = packageNumber(def.assembly!.numbers![pin.id], pin, pin, 1, 1, .6, new Map(), [], undefined, numberGap(def))!
      expect.soft(pin.y - at.y - at.size / 2, pin.id).toBeGreaterThan(.5)
      expect.soft(at.y + at.size / 2, pin.id).toBeLessThan(nameTop)
      expect.soft(at.y - at.size / 2, pin.id).toBeGreaterThan(-layout.frame!.y / MM_PER_CELL)
      expect.soft(at.value.length * .6 * at.size, pin.id).toBeLessThan(1)
    }
  })
})
