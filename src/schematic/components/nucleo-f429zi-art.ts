import { NUCLEO_LOGO } from "../nucleo-logo"
import { Artwork, type BoardFrame, type Mm, type TextStyle } from "../pcb-art"
import { stLogo } from "../st-logo"
import type { BodyShape } from "../types"
import { ESD_CUTS, ESD_PIECES } from "./stm32f4-discovery-art"

/**
 * The Nucleo-144 (MB1137 rev B) top side, ST-LINK up, in millimetres, drawn the way the
 * Open746I-C is: headers with their printed names, connectors, the chips that matter, buttons,
 * LEDs and the board's own marks, no passives. Sources (docs/nucleo-144): the MB1137 rev B
 * Gerbers — the outline from the copper layers (70 × 133.32 mm, the RJ45 2.5 mm over the bottom
 * edge, the three ST-LINK break slots), positions from "Pick Place for MB1137.txt", header rows
 * from the drill file — and UM1974 Fig. 4/6. The Nucleo mark is traced from the top silkscreen
 * Gerber (ST's own artwork for this board); ST's logo (st-logo.ts) and the ESD sign (the
 * Discovery's) are the Wikimedia vectors, where the silkscreen prints them.
 *
 * What emul does not model is under a "soon" badge, in boxes clear of every working pin and part:
 * the ST-LINK/V2-1, the ST morpho headers CN11/CN12, JP3 (power source) with LD6, JP5 (IDD),
 * and Ethernet on CN14. USB OTG FS on CN13 works: the USB part draws its cable, LD7/LD8 are parts,
 * JP4 (PG7 to U12's FAULT) is drawn fitted; positions from the MB1137 PcbDoc's component records.
 */

/**
 * CN13, the USB OTG FS Micro-AB receptacle on the bottom edge, its LEDs (LD7 red over-current, LD8
 * green VBUS) and JP4 (PG7 to U12's FAULT, pins at 26.09 and 28.63 mm): MB1137 rev B PcbDoc.
 */
export const OTG = { cn13: { x: 20.81, y: 132.82 }, ld7: { x: 16.99, y: 121.89 }, ld8: { x: 29.11, y: 121.64 }, jp4: { xs: [26.09, 28.63], y: 39.34 } }

/** Puts CN8/CN9/CN10 (and so every header pin but CN7's, see CN7_SHIFT) on whole cells. */
export const FRAME: BoardFrame = { originX: 1.85, originY: 1.3, cellsPerMm: 1 / 2.54 }
export const BOARD_MM = { w: 70, h: 133.32, corner: 2 }
export const PITCH = 2.54

/** Header columns (mm across) and first rows (mm down), from the drill file. */
export const ZIO = {
  left: { outer: 10.85, inner: 13.39 },
  right: { inner: 56.57, outer: 59.11 },
  cn8: 41.88,
  cn9: 64.74,
  /** CN7 sits 0.6 pitch off the others (the Arduino D8–D15 offset): 32.74 mm on the board. */
  cn7: 32.74,
  cn10: 59.66,
}
/** CN7 is drawn 0.4 pitch higher than it is, so its pins land on the grid like the others'. */
export const CN7_SHIFT = -0.4 * PITCH
export const MORPHO = { left: [3.23, 5.77], right: [64.19, 66.73], first: 31.72, rows: 36 }

export const SOON = {
  stlink: { from: { x: 0.6, y: 4.2 }, to: { x: 44.8, y: 24.3 }, label: "ST-LINK/V2-1 · SWD" },
  com: { from: { x: 53.5, y: 4.2 }, to: { x: 62.3, y: 24.3 }, label: "LD4 COM" },
  cn11: { from: { x: 1.9, y: 30.4 }, to: { x: 6.9, y: 121.9 }, label: "CN11 ST morpho" },
  cn12: { from: { x: 63.1, y: 30.4 }, to: { x: 68.1, y: 121.9 }, label: "CN12 ST morpho" },
  jp3: { from: { x: 43.6, y: 26.0 }, to: { x: 53.5, y: 37.6 }, label: "JP3 power source · LD6" },
  jp5: { from: { x: 31.55, y: 37.9 }, to: { x: 38.45, y: 41.8 }, label: "JP5 IDD" },
  eth: { from: { x: 35.6, y: 120.5 }, to: { x: 53.4, y: 136.4 }, label: "CN14 Ethernet" },
} as const

const pairs = (flat: number[]): Mm[] => Array.from({ length: flat.length / 2 }, (_, i) => ({ x: flat[i * 2], y: flat[i * 2 + 1] }))

const NAME: TextStyle = { size: 0.33, mono: true }
const CAPTION: TextStyle = { size: 0.42, muted: true }
const named = (style: TextStyle, extra: Partial<TextStyle>): TextStyle => ({ ...style, ...extra })
/** Pad centre to the near edge of its name. */
const NAME_GAP_MM = 1.35

export type HeaderSide = { outer: string[]; inner: string[] }
export type HeaderNames = { cn8: HeaderSide; cn9: HeaderSide; cn7: HeaderSide; cn10: HeaderSide }

function soon(region: { from: Mm; to: Mm; label: string }, draw: (a: Artwork) => void): BodyShape {
  const a = new Artwork(FRAME)
  draw(a)
  const x = a.cellX(region.from.x)
  const y = a.cellY(region.from.y)
  return { type: "soon", x, y, w: a.cellX(region.to.x) - x, h: a.cellY(region.to.y) - y, label: region.label, body: a.shapes() }
}

/** A quad flat pack's leads as one band round the body, clear of the corners. */
function leads(a: Artwork, x: number, y: number, tip: number, span: number) {
  const h = span / 2
  a.polygon("zone", [
    { x: x - h, y: y - tip }, { x: x + h, y: y - tip }, { x: x + h, y: y - h }, { x: x + tip, y: y - h },
    { x: x + tip, y: y + h }, { x: x + h, y: y + h }, { x: x + h, y: y + tip }, { x: x - h, y: y + tip },
    { x: x - h, y: y + h }, { x: x - tip, y: y + h }, { x: x - tip, y: y - h }, { x: x - h, y: y - h },
  ])
}

/** A male header: the black body and a pad mark per pin. */
function header(a: Artwork, xs: number[], ys: number[]) {
  a.rect("chip", Math.min(...xs) - 1.27, Math.min(...ys) - 1.27, Math.max(...xs) + 1.27, Math.max(...ys) + 1.27, 0.2)
  for (const x of xs) for (const y of ys) a.rect("mark", x - 0.32, y - 0.32, x + 0.32, y + 0.32)
}

const rows = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i * PITCH)

function zio(art: Artwork, names: HeaderSide, columns: { outer: number; inner: number }, first: number, title: string) {
  const left = columns.outer < columns.inner
  const ys = rows(first, names.outer.length)
  const [x0, x1] = [Math.min(columns.outer, columns.inner) - 1.27, Math.max(columns.outer, columns.inner) + 1.27]
  art.outline(x0, ys[0] - 1.27, x1, ys[ys.length - 1] + 1.27)
  const outer = art.grouped()
  const inner = art.grouped()
  names.outer.forEach((name, i) => outer.text(name, columns.outer + (left ? -NAME_GAP_MM : NAME_GAP_MM), ys[i], named(NAME, { anchor: left ? "end" : "start" })))
  names.inner.forEach((name, i) => inner.text(name, columns.inner + (left ? NAME_GAP_MM : -NAME_GAP_MM), ys[i], named(NAME, { anchor: left ? "start" : "end" })))
  art.text(title, (x0 + x1) / 2, ys[0] - 2.35, CAPTION)
}

export function boardArt(names: HeaderNames): BodyShape[] {
  const art = new Artwork(FRAME)

  // --- The ST-LINK break-off slots, and CN1 (the USB part draws the receptacle).
  for (const [x0, x1] of [[0, 15.47], [18.97, 37.97], [54.0, 70]]) art.rect("zone", x0, 24.49, x1, 25.51, 0.5)

  // --- ST Zio headers CN8/CN9 (left) and CN7/CN10 (right), their names either side as printed.
  zio(art, names.cn8, ZIO.left, ZIO.cn8, "CN8")
  zio(art, names.cn9, ZIO.left, ZIO.cn9, "CN9")
  zio(art.moved({ x: 0, y: CN7_SHIFT }), names.cn7, ZIO.right, ZIO.cn7, "CN7")
  zio(art, names.cn10, ZIO.right, ZIO.cn10, "CN10")

  // --- User LEDs LD1–LD3 (the parts), U8 STM32F429ZIT6 (LQFP144, 20 mm body, 22 mm over the leads).
  art.text("User LEDs", 25.0, 27.6, CAPTION)
  const mcu = { x: 35.08, y: 62.2 }
  leads(art, mcu.x, mcu.y, 11, 17.8)
  art.rect("chip", mcu.x - 10, mcu.y - 10, mcu.x + 10, mcu.y + 10, 0.25)
  art.circle("board", mcu.x - 8.6, mcu.y - 8.6, 0.55)
  art.text("STM32F429ZIT6", mcu.x, mcu.y - 0.9, { size: 0.62, inverse: true }).text("LQFP144 · 180 MHz", mcu.x, mcu.y + 1.6, { size: 0.42, inverse: true })

  // --- The board's marks: the Nucleo logo, ST's logo, the board name and the URL.
  for (const outline of NUCLEO_LOGO) art.polygon("mark", pairs(outline))
  art.text("Nucleo", 20.03, 109.1, { size: 0.92, muted: true })
  stLogo(art, { x: 56.6, y: 110.35 }, 11.4)
  const esd = { x: 62.6, y: 10.4, side: 6.8 }
  for (const outline of [...ESD_PIECES, ...ESD_CUTS]) art.polygon("mark", pairs(outline).map((p) => ({ x: esd.x + p.x * esd.side, y: esd.y + p.y * esd.side })))
  art.text("MB1137 Rev B", 57.2, 115.0, CAPTION)
  art.text("www.st.com/stm32nucleo", 48.6, 118.0, { size: 0.73, muted: true })

  // --- CN13 USB OTG FS (the USB part draws the receptacle and its cable) and JP4, fitted.
  header(art, OTG.jp4.xs, [OTG.jp4.y])
  art.text("JP4", (OTG.jp4.xs[0] + OTG.jp4.xs[1]) / 2, OTG.jp4.y - 2.1, CAPTION)

  // --- B1 USER and B2 RESET (6 × 6 mm switches; the parts draw the caps).
  for (const [x, name] of [[7.75, "USER"], [62.38, "RESET"]] as const) {
    art.rect("connector", x - 3.1, 123.95, x + 3.1, 130.15, 0.3)
    art.text(name, x, 131.5, CAPTION)
  }

  // --- The things emul does not model, each under its soon badge.
  const stlink = soon(SOON.stlink, (a) => {
    header(a, [3.23], [3.78, 6.32])
    header(a, [8.31], rows(8.86, 6))
    a.text("SWD", 5.6, 15.2, named(CAPTION, { rotate: -90 }))
    a.rect("connector", 17.0, 2.6, 19.9, 7.5, 0.4).rect("connector", 17.0, 7.7, 19.9, 12.6, 0.4)
    a.text("ST-LINK", 15.2, 7.6, named(CAPTION, { rotate: -90 })).text("NUCLEO", 21.9, 7.6, named(CAPTION, { rotate: -90 }))
    header(a, [33.71, 36.25], [3.28])
    a.text("PWR-EXT", 35.0, 1.2, CAPTION)
    a.rect("connector", 25.9, 13.1, 28.4, 16.3, 0.2)
    leads(a, 34.98, 15.21, 4.5, 5.9)
    a.rect("chip", 31.48, 11.71, 38.48, 18.71, 0.15)
    a.text("STM32F103", 34.98, 15.21, { size: 0.32, inverse: true })
    header(a, [18.46], [19.02, 21.56])
    a.text("TX", 20.6, 19.02, named(CAPTION, { anchor: "start" })).text("RX", 20.6, 21.56, named(CAPTION, { anchor: "start" }))
    header(a, [3.23], [19.02, 21.56])
  })
  const com = soon(SOON.com, (a) => {
    a.rect("connector", 59.3, 4.3, 60.9, 6.3, 0.2)
    a.text("COM", 58.6, 5.3, named(CAPTION, { anchor: "end" }))
  })
  const morpho = (key: "cn11" | "cn12", xs: number[]) =>
    soon(SOON[key], (a) => header(a, xs, rows(MORPHO.first, MORPHO.rows)))
  const jp3 = soon(SOON.jp3, (a) => {
    a.rect("connector", 47.3, 26.88, 48.1, 28.48, 0.1)
    a.text("PWR", 46.2, 27.7, named(CAPTION, { anchor: "end" }))
    header(a, [46.41, 48.95, 51.49], [32.99, 35.53])
    a.text("E5V U5V VIN", 48.95, 30.6, named(CAPTION, { size: 0.36 }))
  })
  const jp5 = soon(SOON.jp5, (a) => {
    header(a, [33.71, 36.25], [39.34])
  })
  const eth = soon(SOON.eth, (a) => {
    a.rect("connector", 37.5, 121.0, 51.3, 135.8, 0.4)
    a.text("Ethernet", 44.4, 128.0, CAPTION)
  })

  const plate: BodyShape = { type: "rect", x: art.cellX(0), y: art.cellY(0), w: art.cells(BOARD_MM.w), h: art.cells(BOARD_MM.h), rx: art.cells(BOARD_MM.corner), fill: "board" }
  return [plate, ...art.shapes(), stlink, com, morpho("cn11", MORPHO.left), morpho("cn12", MORPHO.right), jp3, jp5, eth]
}
