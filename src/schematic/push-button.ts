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
  form: "round" | "slotted" | "rectangular"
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
}

const padWidth = (part: PushButtonPackage) => Math.min(part.width, part.height) * .2

export function buttonWidth(part: PushButtonPackage, tier: Tier) {
  return part.width + (tier === "full" && part.mount ? 2 * padWidth(part) : 0)
}

const travel = .82

export function buttonPrint(part: PushButtonPackage, mark: CasePrint, pressed: boolean) {
  const lines = printLines(mark)
  const { angle = 0, scale: percent = printScale } = mark
  const text = rotatedSize(Math.max(1, ...lines.map(line => line.length * .65)), lines.length * 1.2, angle)
  const fit = Math.min(part.capWidth / text.width, part.capHeight / text.height)
  const inset = part.form === "round" ? Math.SQRT1_2 : .88
  const scale = pressed ? travel : 1
  const size = fit * inset * percent / 100 * scale
  const room = (length: number, extent: number) => Math.max(0, length * inset * scale - extent * size) / 2
  const x = room(part.capWidth, text.width) * (mark.x ?? 0) / 100
  const y = room(part.capHeight, text.height) * (mark.y ?? 0) / 100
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
  const shapes = [feature("case", 0, 0, width, height, span * .15, "var(--secondary)", "var(--border)")]
  if (tier !== "silhouette") {
    const wellWidth = Math.min(width, capWidth * 1.22)
    const wellHeight = Math.min(height, capHeight * 1.22)
    shapes.push(feature("well", 0, 0, wellWidth, wellHeight, round ? Math.min(wellWidth, wellHeight) / 2 : span * .08,
      "color-mix(in oklch, var(--foreground) 12%, var(--secondary))"))
  }
  if (tier === "full") {
    const metal = "color-mix(in oklch, var(--foreground) 43%, var(--secondary))"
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
  const scale = pressed ? travel : 1
  const radius = round ? Math.min(capWidth, capHeight) / 2 : Math.min(span * .055, Math.min(capWidth, capHeight) * .16)
  const color = part.capColor ?? "Ink"
  if (!Object.hasOwn(buttonColors, color)) throw new RangeError("Unknown actuator colour")
  shapes.push(feature("cap", 0, 0, capWidth * scale, capHeight * scale, radius * scale, buttonColors[color], color === "Ivory" ? "var(--muted-foreground)" : "none"))
  return shapes
}
