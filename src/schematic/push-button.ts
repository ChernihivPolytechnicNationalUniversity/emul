import { type Tier } from "./detail.ts"
import { printLines, printScale, rotatedSize, type CasePrint } from "./part-label.ts"

export const buttonColors = { Ink: "var(--foreground)", Blue: "var(--button-cap-blue)", Ivory: "var(--button-cap-ivory)" } as const
export type ButtonColor = keyof typeof buttonColors

export type PushButtonPackage = {
  width: number
  height: number
  capColor?: ButtonColor
  capWidth: number
  capHeight: number
  mount?: "SMD" | "Through-hole"
  leads: 2 | 4 | 5
  form: "round" | "slotted" | "rectangular" | "side"
}

function tactile(width: number, height: number, leads: PushButtonPackage["leads"], capWidth: number, capHeight = capWidth, form: PushButtonPackage["form"] = "round"): PushButtonPackage {
  return { width, height, leads, capWidth, capHeight, form }
}

export const buttonPackages = {
  "6 × 6, cap Ø 3.1": tactile(6, 6, 5, 3.1),
  "4 × 2.5, cap Ø 1.9": tactile(4, 2.5, 2, 1.9),
  "4.2 × 3.2, cap 3.1 × 2.25": tactile(4.2, 3.2, 4, 3.1, 2.25),
  "6 × 6, cap Ø 4.35": tactile(6, 6, 4, 4.35),
  "6 × 6, cap Ø 4.45": tactile(6, 6, 4, 4.45),
  "6 × 6, cap Ø 3.5": tactile(6, 6, 4, 3.5),
  "6 × 3.5, cap 3 × 1.7": tactile(6, 3.5, 2, 3, 1.7, "slotted"),
  "4.5 × 4.5, cap Ø 3.1": tactile(4.5, 4.5, 4, 3.1),
  "6 × 6, cap Ø 3.6": tactile(6, 6, 4, 3.6),
  "6 × 3.5, cap 2.65 × 1.5": tactile(6, 3.5, 2, 2.65, 1.5, "rectangular"),
  "4.5 × 3.6, cap 2.1 × 1.1": tactile(4.5, 3.6, 2, 2.1, 1.1, "side"),
}

const padWidth = (part: PushButtonPackage) => Math.min(part.width, part.height) * .2

export function buttonWidth(part: PushButtonPackage, tier: Tier) {
  return part.width + (tier === "full" && part.mount && part.form !== "side" ? 2 * padWidth(part) : 0)
}

const travel = .82
const sideTravel = .15

function actuator(part: PushButtonPackage, pressed: boolean) {
  const side = part.form === "side"
  const scale = pressed && !side ? travel : 1
  const width = part.capWidth * scale
  const height = side && pressed ? part.capHeight - sideTravel : part.capHeight * scale
  const y = side ? part.height / 2 - part.capHeight + height / 2 : 0
  return { width, height, y }
}

export function buttonPrint(part: PushButtonPackage, mark: CasePrint, pressed: boolean) {
  const lines = printLines(mark)
  const { angle = 0, scale: percent = printScale } = mark
  const text = rotatedSize(Math.max(1, ...lines.map(line => line.length * .65)), lines.length * 1.2, angle)
  const cap = actuator(part, pressed)
  const fit = Math.min(cap.width / text.width, cap.height / text.height)
  const inset = part.form === "round" ? Math.SQRT1_2 : .88
  const size = fit * inset * percent / 100
  const room = (length: number, extent: number) => Math.max(0, length * inset - extent * size) / 2
  const x = room(cap.width, text.width) * (mark.x ?? 0) / 100
  const y = cap.y + room(cap.height, text.height) * (mark.y ?? 0) / 100
  return { lines, angle, size, x, y }
}

export function buttonShapes(part: PushButtonPackage, tier: Tier, pressed: boolean) {
  const { width, height, capWidth, capHeight, form, leads } = part
  if (![width, height, capWidth, capHeight].every(n => Number.isFinite(n) && n > 0) ||
      capWidth > width || capHeight > height || ![2, 4, 5].includes(leads)) {
    throw new RangeError("The actuator must fit a two-, four- or five-lead case.")
  }
  const span = Math.min(width, height)
  const round = form === "round"
  const feature = (role: string, x: number, y: number, width: number, height: number, rx: number, fill: string, stroke = "none") =>
    ({ role, x, y, width, height, rx, fill, stroke })
  const color = part.capColor ?? "Ink"
  if (!Object.hasOwn(buttonColors, color)) throw new RangeError("Unknown actuator colour")
  const cap = actuator(part, pressed)
  const edge = color === "Ivory" ? "var(--muted-foreground)" : "none"
  const metal = "color-mix(in oklch, var(--foreground) 43%, var(--secondary))"
  if (form === "side") {
    if (leads !== 2 || capHeight <= sideTravel || height <= capHeight + .4) throw new RangeError("Invalid side actuator")
    const body = height - capHeight - .4
    const y = (.4 - capHeight) / 2
    const shapes = [feature("case", 0, y, width, body, .1, "var(--secondary)", "var(--border)")]
    if (tier !== "silhouette") for (const side of [-1, 1]) {
      shapes.push(feature("tab", side * (width - .5) / 2, y, .5, body, .06, metal))
      if (tier === "full") shapes.push(feature("lead", side * .85, (.4 - height) / 2, .5, .4, .04, metal))
    }
    shapes.push(feature("cap", 0, cap.y, cap.width, cap.height, .05, buttonColors[color], edge))
    return shapes
  }
  const shapes = [feature("case", 0, 0, width, height, span * .15, "var(--secondary)", "var(--border)")]
  if (tier !== "silhouette") {
    const wellWidth = Math.min(width, capWidth * 1.22)
    const wellHeight = Math.min(height, capHeight * 1.22)
    shapes.push(feature("well", 0, 0, wellWidth, wellHeight, round ? Math.min(wellWidth, wellHeight) / 2 : span * .08,
      "color-mix(in oklch, var(--foreground) 12%, var(--secondary))"))
  }
  if (tier === "full") {
    const slot = form === "slotted"
    if (part.mount) {
      const size = padWidth(part)
      const drilled = part.mount === "Through-hole"
      const pad = (side: number, row: number, role = "lead") => {
        const x = side * (width + size) / 2
        const y = row * height * .34
        shapes.push(feature(role, x, y, size, size, size * (drilled ? .5 : .12), metal))
        if (drilled) shapes.push(feature("hole", x, y, size * .46, size * .46, size * .23, "var(--card)"))
      }
      for (const side of [-1, 1]) {
        for (const row of leads === 2 ? [0] : [-1, 1]) pad(side, row)
      }
      if (leads === 5) pad(-1, 0, "ground")
    }
    for (const side of [-1, 1]) {
      if (leads > 2) {
        const corner = !round && capWidth > width * .65 && capHeight > height * .65 ? .425 : .375
        for (const end of [-1, 1]) {
          shapes.push(feature("rivet", side * width * corner, end * height * corner, span * .085, span * .085, span * .043, metal))
        }
      }
      if (leads === 2 || slot) {
        const edge = capWidth > width * .76 ? .44 : .42
        shapes.push(feature(slot ? "slot" : "tab", side * width * edge, 0, width * .058, height * (slot ? .5 : .26), span * .021, metal))
      }
    }
    if (leads === 5 && !slot) shapes.push(feature("tab", -width * .45, 0, width * .075, height * .19, span * .022, metal))
  }
  const radius = round ? Math.min(capWidth, capHeight) / 2 : Math.min(span * .055, Math.min(capWidth, capHeight) * .16)
  shapes.push(feature("cap", 0, 0, cap.width, cap.height, radius * (pressed ? travel : 1), buttonColors[color], edge))
  return shapes
}
