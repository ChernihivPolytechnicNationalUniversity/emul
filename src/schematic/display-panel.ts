import type { Tier } from "./detail.ts"

export type PanelArea = { x: number; y: number; width: number; height: number }

type Edges = { left: number; top: number; width: number; height: number }
type Character = { width: number; height: number; pitchX: number; pitchY: number; columns: number; rows: number }
type PanelDrawing = {
  body: readonly [width: number, height: number]
  frame: "Metal" | "Glass"
  window: Edges
  active: Edges
  ledge?: Edges
  characters?: Character
}

function panel({ body: [width, height], frame, window, active, ledge, characters }: PanelDrawing) {
  const centred = ({ left, top, width: w, height: h }: Edges): PanelArea => ({ x: left - width / 2, y: top - height / 2, width: w, height: h })
  return { width, height, frame, window: centred(window), active: centred(active), ledge: ledge && centred(ledge), characters }
}

export const displayPanels = {
  "16 × 2 LCD": panel({
    body: [71.2, 25.2], frame: "Metal",
    window: { left: 2.6, top: 4.6, width: 66, height: 16 },
    active: { left: 7.5, top: 7.35, width: 56.2, height: 11.5 },
    characters: { width: 2.95, height: 5.55, pitchX: 3.55, pitchY: 5.95, columns: 16, rows: 2 },
  }),
  '0.96" OLED': panel({
    body: [26.7, 19.26], frame: "Glass",
    window: { left: 1.478, top: 1.1, width: 23.744, height: 12.864 },
    active: { left: 2.478, top: 2.1, width: 21.744, height: 10.864 },
    ledge: { left: 0, top: 15.5, width: 26.7, height: 3.76 },
  }),
  '0.91" OLED': panel({
    body: [30, 11.5], frame: "Glass",
    window: { left: 1.1, top: 1.1, width: 24.384, height: 7.584 },
    active: { left: 2.1, top: 2.1, width: 22.384, height: 5.584 },
    ledge: { left: 26.6, top: 0, width: 3.4, height: 11.5 },
  }),
  '7" TFT': panel({
    body: [164.9, 100], frame: "Metal",
    window: { left: 2.4, top: 3.13, width: 156.9, height: 89.63 },
    active: { left: 3.62, top: 4.97, width: 154.21, height: 85.92 },
  }),
}
export type DisplayPanelName = keyof typeof displayPanels

export function panelCells(name: DisplayPanelName): PanelArea[] {
  const { active, characters } = displayPanels[name]
  if (!characters) return []
  const { width, height, pitchX, pitchY, columns, rows } = characters
  return Array.from({ length: columns * rows }, (_, i) =>
    ({ x: active.x + i % columns * pitchX, y: active.y + Math.floor(i / columns) * pitchY, width, height }))
}

export function displayShapes(name: DisplayPanelName, tier: Tier, occupied: boolean) {
  if (!Object.hasOwn(displayPanels, name)) throw new RangeError("Unknown display panel " + name)
  const { width, height, frame, window, active, ledge } = displayPanels[name]
  const full = tier === "full"
  const metal = "color-mix(in oklch, var(--foreground) 14%, var(--secondary))"
  const feature = (role: string, area: PanelArea, rx: number, fill: string, stroke = "none", opacity = 1) => ({ role, ...area, rx, fill, stroke, opacity })
  const cells = panelCells(name)
  return [
    feature("case", { x: -width / 2, y: -height / 2, width, height }, frame === "Metal" ? .8 : .3,
      frame === "Metal" ? metal : "var(--color-neutral-800)", "var(--muted-foreground)"),
    ...(ledge && tier !== "silhouette" ? [feature("ledge", ledge, .3, "var(--color-neutral-700)")] : []),
    feature("window", window, .3, "var(--panel-glass, var(--color-neutral-900))"),
    ...(full && !occupied ? cells.length
      ? cells.map(cell => feature("cell", cell, 0, "var(--color-neutral-500)", "none", .2))
      : [feature("active", active, 0, "none", "var(--color-neutral-700)")] : []),
  ]
}
