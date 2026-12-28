import type { SweepOption } from "@/sim/sweeps"

/** The value a sweep starts from and the one it ends at, the higher one first when it is to fall. */
export type SweepRange = { from: number; to: number }

/** The values a sweep solves the circuit at: one for every pixel or two of a plot, and a round step in most ranges. */
export const POINTS = 501

export const optionKey = ({ objects, field }: SweepOption) => `${objects[0]}.${field.key}`
export const optionUnit = ({ field }: SweepOption) => field.unit ?? ""

/** "R1 resistance", "G1 DC offset". */
export function optionName({ name, field: { label } }: SweepOption): string {
  return `${name} ${/^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label}`
}

/** The lowest and the highest value there is to set. */
export const optionLimits = ({ field }: SweepOption): SweepRange => (field.type === "range" ? { from: field.min, to: field.max } : { from: field.unit === "Ω" ? 0 : -Infinity, to: Infinity })

/** The range to sweep unless told otherwise: a voltage from nothing to what it is, a resistance from a tenth of it to twice it, a slider from end to end. */
export function usualRange({ field, value }: SweepOption): SweepRange {
  if (field.type === "range") return { from: field.min, to: field.max }
  if (field.unit === "V") return { from: 0, to: value || 5 }
  return value > 0 ? { from: value / 10, to: value * 2 } : { from: 0, to: 1000 }
}

const GROUPS: { label: string; has: (o: SweepOption) => boolean }[] = [
  { label: "Voltages", has: ({ field }) => field.type === "quantity" && field.unit === "V" },
  { label: "Resistances", has: ({ field }) => field.type === "quantity" && field.key === "value" },
  { label: "Sliders", has: ({ field }) => field.type === "range" },
  { label: "Inside the parts", has: () => true },
]

/** The options as a list shows them: what one mostly sweeps first, "R2" before "R10". */
export function optionGroups(options: readonly SweepOption[]): { label: string; options: SweepOption[] }[] {
  const groups = GROUPS.map(({ label }) => ({ label, options: [] as SweepOption[] }))
  for (const o of options) groups[GROUPS.findIndex(({ has }) => has(o))].options.push(o)
  for (const g of groups) g.options.sort((a, b) => optionName(a).localeCompare(optionName(b), "en", { numeric: true }))
  return groups.filter((g) => g.options.length)
}

/** The option of this key, or the first of the list while none is chosen or its part is gone. */
export const chosenOption = (options: readonly SweepOption[], key: string | null): SweepOption | undefined => options.find((o) => optionKey(o) === key) ?? optionGroups(options)[0]?.options[0]
