import { ESD_CUTS, ESD_PIECES } from "../boards/logo-shapes"
import { Artwork, type BoardFrame, type Mm, type TextStyle } from "../pcb-art"
import { stLogo } from "../st-logo"
import type { BodyShape } from "../types"

/**
 * The MB997's top side (USB CN1 up), in millimetres, drawn the way the Open746I-C is: the
 * headers with their printed names, the connectors, the chips that matter, the crystals,
 * buttons and LEDs, the board's own titles and marks — no passives, small transistors or
 * reference designators. Positions from the rev-E top silkscreen (SCH-E p8, docs/stm32f4-discovery);
 * where the user's MB997A differs (UM1472 Fig. 1, the user's photo): the ESD sign above the ST
 * logo, MB997A instead of MB997E, no STM32F407G-DISC1 title, and a 3 × 5 mm LIS302DL as U5. ST's logo
 * is the shared vector one (st-logo.ts).
 *
 * What emul does not model (the ST-LINK/V2 with its SWD header, CN3 and LD1) is drawn under a "soon"
 * badge, in boxes that keep clear of every working part. CN5, the OTG FS micro-AB, and LD7 work.
 */

export const FRAME: BoardFrame = { originX: 0.508 * 2.54, originY: 0.685 * 2.54, cellsPerMm: 1 / 2.54 }
export const BOARD_MM = { w: 66, h: 97 }
export const PITCH = 2.54

/** P1/P2: pin 1 at (6.33, 33.82) and (57.13, 33.82), 25 rows (UM1472 Fig. 5). */
export const HEADER = { p1: 6.33, p2: 57.13, top: 33.82, rows: 25 }
export const rowY = (row: number) => HEADER.top + row * PITCH

export const SOON = {
  stlink: { from: { x: 1.0, y: 8.0 }, to: { x: 39.2, y: 26.2 }, label: "ST-LINK/V2 · SWD" },
  cn3: { from: { x: 42.0, y: 14.3 }, to: { x: 52.6, y: 26.2 }, label: "CN3 ST-LINK/DISCOVERY" },
} as const

const pairs = (flat: number[]): Mm[] => Array.from({ length: flat.length / 2 }, (_, i) => ({ x: flat[i * 2], y: flat[i * 2 + 1] }))

const NAME: TextStyle = { size: 0.55, mono: true }
const REF: TextStyle = { size: 0.32, muted: true }
const CAPTION: TextStyle = { size: 0.42, muted: true }
const named = (style: TextStyle, extra: Partial<TextStyle>): TextStyle => ({ ...style, ...extra })

/** Pad centre to the near edge of its name, on both sides of both headers (SCH-E p8: 1.6–2.3 mm). */
const NAME_GAP_MM = 1.9

export type HeaderNames = { p1: [string, string][]; p2: [string, string][] }

function soon(region: { from: Mm; to: Mm; label: string }, draw: (a: Artwork) => void): BodyShape {
  const a = new Artwork(FRAME)
  draw(a)
  const x = a.cellX(region.from.x)
  const y = a.cellY(region.from.y)
  return { type: "soon", x, y, w: a.cellX(region.to.x) - x, h: a.cellY(region.to.y) - y, label: region.label, body: a.shapes() }
}

/**
 * A quad flat pack's leads as one band round the body (as the Open746I-C draws its LQFP176):
 * `span` mm of leads along each side, out to `tip` from the centre, clear of the corners.
 */
function leads(a: Artwork, x: number, y: number, tip: number, span: number) {
  const h = span / 2
  a.polygon("zone", [
    { x: x - h, y: y - tip }, { x: x + h, y: y - tip }, { x: x + h, y: y - h }, { x: x + tip, y: y - h },
    { x: x + tip, y: y + h }, { x: x + h, y: y + h }, { x: x + h, y: y + tip }, { x: x - h, y: y + tip },
    { x: x - h, y: y + h }, { x: x - tip, y: y + h }, { x: x - tip, y: y - h }, { x: x - h, y: y - h },
  ])
}

export function boardArt(names: HeaderNames): BodyShape[] {
  const art = new Artwork(FRAME)

  // --- P1 and P2: the silkscreen box with pin 1's square, and the names either side.
  const p1 = art.grouped()
  const p2 = art.grouped()
  for (const [x, pins, side] of [[HEADER.p1, names.p1, p1], [HEADER.p2, names.p2, p2]] as const) {
    const top = rowY(0) - 1.27
    const bottom = rowY(HEADER.rows - 1) + 1.27
    art.outline(x - 1.23, top, x + PITCH + 1.27, bottom)
    art.line([{ x: x - 1.23, y: top + PITCH }, { x: x + 1.27, y: top + PITCH }, { x: x + 1.27, y: top }])
    pins.forEach(([odd, even], row) => {
      side.text(odd, x - NAME_GAP_MM, rowY(row), named(NAME, { anchor: "end" }))
      side.text(even, x + PITCH + NAME_GAP_MM, rowY(row), named(NAME, { anchor: "start" }))
    })
  }
  art.text("P1", HEADER.p1 + 1.27, 31.0, CAPTION).text("P2", HEADER.p2 + 1.27, 31.0, CAPTION)

  // --- CN1 mini-B shell (the USB part draws the receptacle) and LD2's PWR.
  art.text("PWR", 43.2, 13.0, named(REF, { rotate: -90 }))

  // --- MB997A, the ESD sign and ST's logo, stacked down the right as on the MB997A.
  art.text("MB997A", 58.4, 12.5, named(CAPTION, { size: 0.62 }))
  const esd = { x: 56.0, y: 15.0, side: 6.0 }
  const unit = (p: Mm): Mm => ({ x: esd.x + p.x * esd.side, y: esd.y + p.y * esd.side })
  for (const outline of [...ESD_PIECES, ...ESD_CUTS]) art.polygon("mark", pairs(outline).map(unit))
  stLogo(art, { x: 59.4, y: 23.9 }, 9.4)
  art.text("®", 64.9, 24.9, named(REF, { size: 0.36 }))

  // --- The URL and X2, the 8 MHz HSE crystal.
  art.text("www.st.com/stm32f4-discovery", 33.05, 27.7, { size: 0.7, muted: true })
  art.rect("connector", 25.05, 31.0, 36.15, 35.8, 2.4)
  art.text("8.000", 30.6, 33.4, CAPTION)

  // --- JP1 (Idd): the part draws the jumper; its box and name below, as printed.
  art.outline(16.2, 39.9, 19.0, 45.3, 0.2)
  art.text("Idd", 17.6, 46.6, CAPTION)

  // --- U4, STM32F407VGT6 (LQFP100, 14 mm body, 16 mm across the leads, pin 1 top right).
  const mcu = { x: 32.66, y: 48.52 }
  leads(art, mcu.x, mcu.y, 8, 12.4)
  art.polygon("chip", [
    { x: mcu.x - 7, y: mcu.y - 7 }, { x: mcu.x + 6, y: mcu.y - 7 }, { x: mcu.x + 7, y: mcu.y - 6 }, { x: mcu.x + 7, y: mcu.y + 7 }, { x: mcu.x - 7, y: mcu.y + 7 },
  ], 0.2)
  art.circle("board", mcu.x + 5.6, mcu.y - 5.6, 0.45)
  art.text("STM32F407VGT6", mcu.x, mcu.y - 0.6, { size: 0.5, inverse: true }).text("ARM · 168 MHz", mcu.x, mcu.y + 1.4, { size: 0.36, inverse: true })

  // --- B1 USER and B2 RESET (6 × 6 mm SMD switches; the parts draw the caps).
  for (const [x, name, nameX] of [[20.96, "User", 20.4], [45.04, "Reset", 46.3]] as const) {
    art.rect("connector", x - 3.1, 62.13, x + 3.1, 68.33, 0.3)
    art.text(name, nameX, 69.75, CAPTION)
  }

  // --- U5, the LIS302DL (3 × 5 mm on the MB997A), between the four user LEDs and their names.
  art.rect("chip", 32.01, 63.39, 35.01, 68.39, 0.15)
  art.text("LD3", 35.6, 60.55, named(REF, { anchor: "start" }))
  art.text("LD4", 27.4, 64.6, named(REF, { anchor: "end" }))
  art.text("LD5", 36.3, 64.35, REF)
  art.text("LD6", 31.3, 69.0, named(REF, { anchor: "end" }))

  // --- U7 CS43L22 (QFN-40, 6 × 6 mm) and U9, the MP45DT02 microphone (3 × 4 mm).
  const codec = { x: 27.0, y: 76.71 }
  art.rect("chip", codec.x - 3, codec.y - 3, codec.x + 3, codec.y + 3, 0.2)
  art.text("CIRRUS", codec.x, codec.y - 0.55, { size: 0.3, inverse: true }).text("43L22", codec.x, codec.y + 0.6, { size: 0.3, inverse: true })
  art.rect("connector", 46.17, 86.03, 49.17, 90.03, 0.2)

  // --- CN4 audio jack, hanging over the bottom edge as on the board; LD8.
  art.rect("chip", 15.26, 82.3, 23.74, 96.6, 0.3)
  art.rect("chip", 16.15, 96.6, 21.24, 99.8, 0.3)
  art.text("LD8", 43.4, 92.6, REF)

  // --- CN5, the OTG FS micro-AB shell at the bottom edge (the USB part draws the receptacle), as CN1's; LD7 VBUS.
  art.text("LD7", 30.2, 92.6, REF)

  // --- The things emul does not model, each under its soon badge.
  const stlink = soon(SOON.stlink, (a) => {
    // CN2 SWD (6 × 2.54 mm), LD1 COM, X1, U2 (STM32F103, LQFP48).
    a.rect("chip", 5.06, 10.03, 7.6, 25.27, 0.2)
    a.text("SWD", 3.3, 16.4, named(CAPTION, { size: 0.6, rotate: -90 }))
    a.rect("connector", 15.4, 6.45, 17.4, 8.25, 0.2)
    a.text("COM", 18.6, 7.4, named(REF, { anchor: "start" }))
    a.rect("connector", 17.8, 12.25, 22.5, 23.4, 2.3)
    leads(a, 31.25, 19.95, 4.5, 5.9)
    a.rect("chip", 27.75, 16.45, 34.75, 23.45, 0.15)
    a.text("STM32F103", 31.25, 19.95, { size: 0.32, inverse: true })
  })
  const cn3 = soon(SOON.cn3, (a) => {
    a.rect("connector", 45.9, 15.65, 48.7, 20.65, 0.4).rect("connector", 45.9, 21.15, 48.7, 26.1, 0.4)
    a.text("ST-LINK", 43.6, 20.7, named(CAPTION, { size: 0.5, rotate: -90 })).text("DISCOVERY", 51.4, 20.7, named(CAPTION, { size: 0.5, rotate: -90 }))
  })

  const plate: BodyShape = { type: "rect", x: art.cellX(0), y: art.cellY(0), w: art.cells(BOARD_MM.w), h: art.cells(BOARD_MM.h), rx: art.cells(0.6), fill: "board" }
  return [plate, ...art.shapes(), stlink, cn3]
}
