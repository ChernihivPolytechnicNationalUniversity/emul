type Paint = { role: string; fill: string; stroke?: string }

export type PartShape = Paint & (
  | { tag: "rect"; x: number; y: number; width: number; height: number; rx: number }
  | { tag: "circle"; x: number; y: number; r: number }
  | { tag: "path"; d: string }
)

export const paint = {
  ink: "var(--foreground)",
  glass: "color-mix(in oklch, var(--foreground) 81%, var(--background))",
  rim: "color-mix(in oklch, var(--foreground) 62%, var(--background))",
  rubber: "color-mix(in oklch, var(--foreground) 78%, var(--background))",
  rib: "color-mix(in oklch, var(--foreground) 52%, var(--background))",
  paper: "var(--background)",
  soft: "var(--secondary)",
  metal: "color-mix(in oklch, var(--foreground) 10%, var(--secondary))",
  lead: "var(--muted-foreground)",
  edge: "var(--border)",
} as const

export function box(role: string, x: number, y: number, width: number, height: number, rx: number, fill: string, stroke?: string): PartShape {
  return { tag: "rect", role, x, y, width, height, rx, fill, stroke }
}

export function disc(role: string, x: number, y: number, r: number, fill: string, stroke?: string): PartShape {
  return { tag: "circle", role, x, y, r, fill, stroke }
}

export function measured(name: string, value: number, min: number, max: number) {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`${name} must be from ${min} to ${max}`)
  return value
}
