import type { Tier } from "./detail.ts"

export const gasSensorSizes = { "Ø 9.4": 9.4, "Ø 16": 16, "Ø 16.7": 16.7, "Ø 19": 19 } as const
export type GasSensorSize = keyof typeof gasSensorSizes

const black = "color-mix(in oklch, var(--foreground) 76%, var(--card))"
export const gasSensorPlastics = { Black: black, Red: "var(--sensor-red)" } as const
export type GasSensorPlastic = keyof typeof gasSensorPlastics

type Ring = { role: string; r: number; fill: string; band: number; line: string; from: Tier }
type Hole = { x: number; y: number; r: number }
type Drawing = { rings: Ring[]; mesh?: number; tab?: { reach: number; width: number }; holes: Hole[] }

const metalLine = "var(--muted-foreground)"
const plasticLine = "color-mix(in oklch, var(--foreground) 70%, transparent)"
const shine = "color-mix(in oklch, var(--card) 45%, transparent)"
const metal = (role: string, r: number, fill: string, from: Tier): Ring => ({ role, r, fill, band: .12, line: metalLine, from })
const opening = (r: number): Ring => metal("opening", r, "var(--card)", "simple")

const vent = 5.1
const drawings: Record<GasSensorSize, (plastic: string) => Drawing> = {
  "Ø 9.4": () => ({
    rings: [metal("case", 4.7, "var(--muted)", "silhouette"), metal("can", 4, "var(--card)", "simple"), opening(2.45)],
    mesh: 2.45, tab: { reach: 5.1, width: 1 }, holes: [],
  }),
  "Ø 16": () => ({
    rings: [
      { role: "case", r: 8, fill: black, band: .12, line: plasticLine, from: "silhouette" },
      { role: "edge", r: 7.4, fill: "none", band: .12, line: shine, from: "full" },
    ],
    holes: [[vent, 0], [0, vent], [-vent, 0], [0, -vent]].map(([x, y]) => ({ x, y, r: .6 })),
  }),
  "Ø 16.7": plastic => ({
    rings: [
      { role: "case", r: 8.35, fill: plastic, band: .12, line: plasticLine, from: "silhouette" },
      { role: "edge", r: 7.5, fill: "none", band: .12, line: shine, from: "full" },
      { role: "lip", r: 5.35, fill: "color-mix(in oklch, var(--foreground) 22%, transparent)", band: .1, line: shine, from: "full" },
      opening(4.85),
    ],
    mesh: 4.85, holes: [],
  }),
  "Ø 19": () => ({
    rings: [
      metal("case", 9.5, "var(--muted)", "silhouette"), metal("rim", 8.4, "var(--card)", "simple"),
      metal("neck", 8, "var(--muted)", "full"), opening(7.4), metal("crown", 5.9, "var(--muted)", "simple"),
    ],
    mesh: 7.4, holes: [],
  }),
}

const order = { silhouette: 0, simple: 1, full: 2 } satisfies Record<Tier, number>

export function gasSensorDrawing(size: GasSensorSize, plastic: GasSensorPlastic, tier: Tier): Drawing {
  if (!Object.hasOwn(gasSensorSizes, size)) throw new RangeError("Unknown gas sensor size " + size)
  if (!Object.hasOwn(gasSensorPlastics, plastic)) throw new RangeError("Unknown gas sensor plastic " + plastic)
  const { rings, mesh, tab, holes } = drawings[size](gasSensorPlastics[plastic])
  return {
    rings: rings.filter(({ from }) => order[from] <= order[tier]),
    mesh: tier === "full" ? mesh : undefined,
    tab: tier === "silhouette" ? undefined : tab,
    holes: tier === "silhouette" ? [] : holes,
  }
}
