import { NUCLEO_LOGO } from "../nucleo-logo"
import { Artwork } from "../pcb-art"
import { stLogo } from "../st-logo"
import { ESD_CUTS, ESD_PIECES } from "./stm32f4-discovery-art"

// MB1136 rev C, component side. Keep the working controls and their footprints together.
// Positions are in bench cells to preserve the grid and clearance for the Morpho labels.
export const controls = {
  b1: { x: 12.1, y: 14.65 }, b2: { x: 19.9, y: 14.65 },
  ld2: { x: 20.15, y: 21.05 }, ld3: { x: 11.55, y: 21.55 },
}

function qfp(a: Artwork, x: number, y: number, half: number, count: number) {
  const step = (half * 2 - 0.8) / (count - 1)
  for (let i = 0; i < count; i++) {
    const d = 0.4 - half + i * step
    for (const h of [-half - 0.6, half]) {
      a.rect("connector", x + d - 0.09, y + h, x + d + 0.09, y + h + 0.6)
      a.rect("connector", x + h, y + d - 0.09, x + h + 0.6, y + d + 0.09)
    }
  }
  a.rect("chip", x - half, y - half, x + half, y + half, 0.14)
  a.circle("mark", x - half + 0.34, y - half + 0.34, 0.12)
}

function header(a: Artwork, x: number, y: number, cols: number, rows: number, pitch = 1) {
  a.rect("connector", x - 0.47, y - 0.47, x + (cols - 1) * pitch + 0.47, y + (rows - 1) * pitch + 0.47, 0.09)
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const cx = x + i * pitch, cy = y + j * pitch
    a.rect("mark", cx - 0.13, cy - 0.13, cx + 0.13, cy + 0.13)
  }
}

function shunt(a: Artwork, x: number, y: number) {
  const w = 0.38, h = 0.9
  a.rect("chip", x - w, y - h, x + w, y + h, 0.12)
  a.rect("mark", x - w * 0.6, y - h * 0.6, x + w * 0.6, y + h * 0.6, 0.06)
}

export function boardArt() {
  const a = new Artwork({ originX: 0, originY: 0, cellsPerMm: 1 })
  const caption = { size: 0.46, muted: true }
  const small = { size: 0.37, muted: true }
  a.polygon("board", [
    { x: 0, y: 1 }, { x: 32, y: 1 }, { x: 32, y: 38 }, { x: 22.5, y: 38 },
    { x: 21.5, y: 39 }, { x: 6.4, y: 39 }, { x: 5.4, y: 38 }, { x: 0, y: 38 },
  ], 0.55)
  for (const [x, y] of [[5.1, 14.15], [26.85, 14.65], [20.1, 37.9]]) {
    a.circle("zone", x, y, 0.8).circle("none", x, y, 0.8)
  }
  for (const [x0, x1] of [[0, 7.4], [8.55, 17.6], [19.35, 23.2], [24.65, 32]]) {
    a.rect("zone", x0, 12.35, x1, 12.8, 0.22).outline(x0, 12.35, x1, 12.8, 0.22)
  }

  // ST-LINK/V2-1. The USB part draws the Mini-B receptacle and cable.
  header(a, 1.45, 2.35, 1, 2)
  header(a, 30.55, 2.35, 1, 2)
  for (const [x, name] of [[1.45, "CN12"], [30.55, "CN11"]] as const) {
    a.text(name, x, 1.53, small).text("GND", x, 4.25, caption)
  }
  header(a, 4, 5.7, 1, 6, 1.13)
  header(a, 5.7, 10.15, 1, 2)
  a.text("SWD", 4, 4.7, caption).text("CN4", 4, 12.03, small)
  a.text("TX", 6.7, 10.15, small).text("RX", 6.7, 11.15, small)
  a.outline(1, 9.25, 2.05, 11.6, 0.1).circle("none", 1.52, 9.88, 0.3).circle("none", 1.52, 10.98, 0.3)
  a.text("JP4", 1.52, 8.83, small)
  for (const outline of NUCLEO_LOGO) {
    a.polygon("mark", Array.from({ length: outline.length / 2 }, (_, i) => ({
      x: 1.7 + (outline[i * 2] - 20) * 0.36, y: 6 + (outline[i * 2 + 1] - 103.6) * 0.36,
    })))
  }
  a.text("Nucleo", 1.7, 7.78, caption)
  a.text("ST-LINK/V2-1", 8.35, 3.81, { ...caption, rotate: -90 })
  for (const y of [2.38, 4.68]) {
    header(a, 10.2, y - 0.5, 1, 2)
    shunt(a, 10.2, y)
  }
  a.text("CN2", 10.2, 6.18, small)
  header(a, 15.3, 2.08, 2, 1)
  a.text("JP1", 17.5, 2.08, caption)
  a.text("USB PWR", 19.5, 2.86, { ...caption, rotate: -90 }).text("CN1", 25.4, 2.5, caption)
  qfp(a, 16.15, 7.45, 2.05, 12)
  a.text("STM32F103", 16.15, 7.45, { size: 0.48, inverse: true }).text("U2", 13.32, 4.85, small)
  a.rect("connector", 10.9, 6.8, 12.68, 11.05, 0.89).outline(10.77, 6.67, 12.81, 11.18, 1)
  a.text("X1", 11.8, 11.7, small)
  a.outline(27.02, 2.7, 28.35, 4.48, 0.14).rect("connector", 27.2, 3.02, 28.17, 4.16, 0.13)
  a.text("LD1", 27.68, 2.17, small).text("COM", 27.68, 5, caption)
  for (const outline of [...ESD_PIECES, ...ESD_CUTS]) {
    a.polygon("mark", Array.from({ length: outline.length / 2 }, (_, i) => ({
      x: 28.67 + outline[i * 2] * 2.93, y: 4.97 + outline[i * 2 + 1] * 2.93,
    })))
  }
  for (const [x, y, w, name] of [[23.6, 8.2, 1.45, "U1"], [28.1, 10, 2.12, "T2"]] as const) {
    for (let i = 0; i < 4; i++) a.rect("connector", x - w * 0.4 + i * w / 4, y - 1.12, x - w * 0.27 + i * w / 4, y + 1.12)
    a.rect("chip", x - w / 2, y - 0.74, x + w / 2, y + 0.74, 0.1).text(name, x, y - 1.58, small)
  }

  // Target power selection, IDD link, regulators and switches.
  for (const [p, name] of [[controls.b1, "B1 USER"], [controls.b2, "B2 RESET"]] as const) {
    for (const y of [p.y - 0.95, p.y + 0.95]) a.rect("connector", p.x - 2.06, y - 0.16, p.x + 2.06, y + 0.16)
    a.outline(p.x - 1.38, p.y - 1.38, p.x + 1.38, p.y + 1.38, 0.19)
    a.text(name, p.x, 16.58, { size: 0.47 })
  }
  a.text("MB1136", 8.1, 15.86, { size: 0.57 }).text("rev C", 8.1, 16.58, caption)
  a.rect("chip", 9.1, 17.56, 11.45, 18.69, 0.1).text("D4", 10.27, 17.14, small)
  a.rect("connector", 9.47, 19.24, 11.22, 20.65, 0.15).text("C16", 10.34, 21.04, small)
  for (let i = 0; i < 3; i++) a.rect("connector", 12.12, 17.59 + i, 13.6, 17.94 + i)
  a.rect("connector", 14.24, 17.83, 15.19, 19.75).rect("chip", 13.06, 17.24, 14.57, 20.36, 0.13)
  a.text("U3", 13.62, 20.84, small)
  header(a, 18.45, 17.82, 3, 1)
  a.text("JP5", 18.85, 17.05, small).text("E5V", 17.42, 17.82, { ...small, rotate: -90 })
  a.text("U5V", 21.38, 17.82, { ...small, rotate: -90 })
  a.rect("chip", 19.45, 18.92, 20.85, 20.16, 0.1).text("U4", 21.16, 19.54, small)
  header(a, 15.5, 20.48, 2, 1)
  a.text("JP6", 16, 19.56, small).text("IDD", 16, 21.34, small)
  for (const [p, label] of [[controls.ld2, "LD2"], [controls.ld3, "LD3"]] as const) {
    a.outline(p.x - 0.55, p.y - 0.37, p.x + 0.55, p.y + 0.37, 0.05)
    a.text(label, p.x, p.y + 0.85, caption)
  }
  a.outline(13.18, 22, 18.82, 24.2, 0.09)
  a.text("NUCLEO", 16, 22.66, { size: 0.72 }).text("L476RG", 16, 23.56, { size: 0.78, mono: true })
  qfp(a, 15.58, 28.24, 2.64, 16)
  a.text("STM32", 15.58, 27.82, { size: 0.65, inverse: true }).text("L476RGT6", 15.58, 28.73, { size: 0.55, inverse: true })
  a.text("U5", 12.02, 31.45, caption)
  a.rect("chip", 10.92, 34.24, 13.92, 35.56, 0.15).text("X2", 11.33, 33.68, small)
  a.outline(14.46, 34.03, 18.12, 35.77, 0.86).circle("none", 15.35, 34.9, 0.25).circle("none", 17.23, 34.9, 0.25)
  a.text("X3", 16.29, 36.26, small)
  stLogo(a, { x: 19.95, y: 34.92 }, 3.05)
  a.text("www.st.com/stm32nucleo", 14.4, 37.91, caption)
  return a
}
