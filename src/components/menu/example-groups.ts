import type { Target } from "emul-shared/source"
import { buildTarget } from "@/project/board-build"
import { prebuilt } from "@/project/prebuilt"
import { examples, showcase, type Example } from "@/schematic/examples"
import { EXAMPLE_BOARDS } from "@/schematic/catalogue.gen"
import { getMeta } from "@/schematic/registry"

export type ExampleItem = { example: Example; /** Every board comes programmed: it opens running. */ ready: boolean }
export type ExampleGroup = { title: string; items: ExampleItem[] }

/** The menu's sections, by the chip the example's firmware is for, in this order; circuits without code last. */
const SECTIONS: { title: string; targets?: readonly (Target | null)[]; chip?: string }[] = [
  { title: "ESP8266 · NodeMCU, D1 mini, ESP-01", targets: ["esp8266ex"] },
  { title: "STM32 · Nucleo-F429ZI", targets: ["stm32f429zi"] },
  { title: "STM32 · Nucleo-F767ZI", targets: ["stm32f767zi"] },
  { title: "STM32 · Nucleo-L476RG", targets: ["stm32l476rg"] },
  { title: "STM32 · Nucleo-F446RE", targets: ["stm32f446re"] },
  { title: "STM32 · F746 stand", targets: ["stm32f746ig"] },
  { title: "STM32 · Olimex E407", targets: ["stm32f407zg"] },
  { title: "STM32 · F4-Discovery", targets: ["stm32f407vg"] },
  { title: "STM32 · F405 boards", targets: ["stm32f405rg"] },
  { title: "STM32 · Black Pill (F411, F401)", targets: ["stm32f411ce", "stm32f401cc", "stm32f401ce"] },
  { title: "RISC-V · Sipeed M0S Dock", chip: "BL616C50" },
  { title: "Arduino · Nano", targets: ["atmega328p"] },
  { title: "Circuits", targets: [null] },
]

/** The chip of the first board an example hands code to, as the catalogue has it: no example is built for the menu. */
function targetOf(example: Example): Target | null {
  const board = EXAMPLE_BOARDS[example.id]
  return buildTarget(board ? getMeta(board) : undefined) ?? null
}

/** The chip of a board that comes with a ready image, for which the build service has no target. */
const readyChip = (example: Example) => (example.projects?.some((p) => p.image) ? getMeta(EXAMPLE_BOARDS[example.id])?.chip : undefined)

const item = (example: Example): ExampleItem => ({
  example,
  ready: !!example.projects?.length && example.projects.every((p) => !!p.image || !!prebuilt[example.id]?.[p.ref]),
})

let groups: ExampleGroup[] | null = null

/** The Examples menu: the showcase on its own first, then a section per board. Built once, when first opened. */
export function exampleGroups(): ExampleGroup[] {
  if (groups) return groups
  const rest = examples.filter((e) => e !== showcase).map((e) => ({ e, target: targetOf(e), chip: readyChip(e) }))
  groups = [
    { title: "Start here", items: [item(showcase)] },
    ...SECTIONS.map((s) => ({ title: s.title, items: rest.filter((r) => (r.chip ? r.chip === s.chip : s.targets?.includes(r.target))).map((r) => item(r.e)) })),
  ]
  // A chip with no section of its own (a PIC, a new target) still gets listed.
  const listed = new Set(groups.flatMap((g) => g.items.map((i) => i.example)))
  const other = rest.filter((r) => !listed.has(r.e)).map((r) => item(r.e))
  if (other.length) groups.splice(groups.length - 1, 0, { title: "Other boards", items: other })
  groups = groups.filter((g) => g.items.length)
  return groups
}
