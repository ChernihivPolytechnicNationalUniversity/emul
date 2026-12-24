import { ESP8266EX } from "@/mcu/esp8266/chip"
import type { Artwork, BoardFrame } from "../pcb-art"
import type { Claim, Element, ModelElement, NodeRef, PinDef } from "../types"
import { espMcuModel, moduleLed } from "./esp-12e"

const CH340 = { supply: 4e-3, outOhms: 0.6 / 2e-3, pullUp: 3.3 / 70e-6 }
export const S8050 = { beta: 160, rc: 0.5 }

export const gridCell = (frame: BoardFrame) => (x: number, y: number) => ({
  x: Math.round((x + frame.originX) * frame.cellsPerMm * 100) / 100,
  y: Math.round((y + frame.originY) * frame.cellsPerMm * 100) / 100,
})

export function ch340Serial(chip: string, rxOhms: string, txOhms: string) {
  return {
    tx: { kind: "digital" as const, signal: `${chip} RXD`, note: `TX/GPIO1${txOhms}: what the board sends to the PC. A terminal's RX here is the PC listening over USB`, hostSerial: "in" as const },
    rx: { kind: "digital" as const, signal: `${chip} TXD`, note: `The bridge's TXD, to RX/GPIO3${rxOhms}: what the PC sends`, hostSerial: "out" as const, hostChip: chip, hostDtr: "$dtr", hostRts: "$rts", hostDtrResets: false, hostBaud: 115200 },
  }
}

const joint = (a: NodeRef, b: NodeRef, ohms: number, label: string): ModelElement => (ohms ? { kind: "R", a, b, value: ohms, label } : { kind: "SHORT", nodes: [a, b] })

type Circuit = {
  pins: PinDef[]
  v33: string
  gnd: string
  a0: string
  rst: string
  en?: string
  chip: string
  rxOhms: number
  txOhms: number
  pull: number
  rstFarads: number
  base: { ohms: number; toEmitter?: number; label: string }
  ledOhms?: number
}

export function espBoardModel(c: Circuit): ModelElement[] {
  const { v33, gnd, rst } = c
  const en = c.en ?? "$en"
  const node = (gpio: number) => c.pins.find((p) => p.mcu === `GPIO${gpio}`)!.id
  const nets = new Map<string, string[]>()
  for (const p of c.pins) if (p.mcu) nets.set(p.mcu, [...(nets.get(p.mcu) ?? []), p.id])
  const pull = (to: NodeRef, label: string): ModelElement => ({ kind: "R", a: v33, b: to, value: c.pull, label })
  const transistor = (from: string, collector: NodeRef, emitter: string, n: number): ModelElement[] => [
    { kind: "R", a: from, b: `$vb${n}`, value: c.base.ohms, label: `${c.base.label} ${n} base resistor` },
    ...(c.base.toEmitter ? [{ kind: "R", a: `$vb${n}`, b: emitter, value: c.base.toEmitter, hidden: true } as ModelElement] : []),
    { kind: "Q", polarity: "npn", b: `$vb${n}`, c: collector, e: emitter, ...S8050, label: `${c.base.label} ${n}` },
  ]
  return [
    { kind: "SHORT", nodes: c.pins.filter((p) => p.kind === "gnd").map((p) => p.id) },
    { kind: "GND", node: gnd },
    ...[...nets.values()].filter((ids) => ids.length > 1).map((nodes): Element => ({ kind: "SHORT", nodes })),
    { kind: "R", a: v33, b: gnd, value: 3.3 / CH340.supply, label: `${c.chip} supply` },
    { kind: "GPIO", node: "VCP-RX", vddNode: v33, drive: { ohms: CH340.outOhms }, label: `${c.chip} TXD` },
    joint("VCP-RX", node(3), c.rxOhms, "RX resistor"),
    joint("VCP-TX", node(1), c.txOhms, "TX resistor"),
    { kind: "R", a: v33, b: "VCP-TX", value: CH340.pullUp, label: `${c.chip} RXD pull-up` },
    { kind: "GPIO", node: "$dtr", vddNode: v33, drive: { ohms: CH340.outOhms }, label: `${c.chip} DTR` },
    { kind: "GPIO", node: "$rts", vddNode: v33, drive: { ohms: CH340.outOhms }, label: `${c.chip} RTS` },
    ...transistor("$dtr", rst, "$rts", 1),
    ...transistor("$rts", node(0), "$dtr", 2),
    pull(node(0), "GPIO0 pull-up"),
    pull(node(2), "GPIO2 pull-up"),
    pull(en, "EN pull-up"),
    pull(rst, "RST pull-up"),
    { kind: "R", a: node(15), b: gnd, value: c.pull, label: "GPIO15 pull-down" },
    { kind: "C", a: rst, b: gnd, value: c.rstFarads, label: "RST capacitor" },
    { kind: "R", a: c.a0, b: "$ADC0", value: 220e3, label: "A0 divider, top" },
    { kind: "R", a: "$ADC0", b: gnd, value: 100e3, label: "A0 divider, bottom" },
    ...moduleLed(v33, node(2), "LED", c.ledOhms),
    ...espMcuModel(ESP8266EX, { vdd: v33, gnd, adc: "$ADC0", pads: [...nets].filter(([name]) => name.startsWith("GPIO")).map(([, ids]) => ids[0]) }),
  ]
}

export function espModuleArt(art: Artwork, x: number, y: number, name: string, led?: { x: number; y: number }) {
  const w = 16
  const h = 24
  const left = x - w / 2
  const right = x + w / 2
  art.outline(left, y, right, y + h, 0.3)
  const turns = 5
  const step = (w - 4) / (turns * 2)
  const antenna = [{ x: left + 2, y: y + 5.4 }]
  for (let i = 0; i <= turns * 2; i++) {
    const at = left + 2 + i * step
    const level = y + (i % 2 === 0 ? 1.2 : 4)
    antenna.push({ x: at, y: level }, { x: Math.min(at + step, right - 2), y: level })
  }
  art.line(antenna)
  art.rect("connector", left + 1.9, y + 8.2, right - 1.9, y + h - 0.9, 0.5)
  art.text(name, x, y + 13.2, { size: 0.62 })
  art.text("ESP8266EX", x, y + 15.4, { size: 0.42, mono: true, muted: true })
  art.text("4 MB flash", x, y + 17.2, { size: 0.36, muted: true })
  if (led) ledPads(art, led)
}

export const ledPads = (art: Artwork, at: { x: number; y: number }) => art.rect("connector", at.x - 0.8, at.y - 0.4, at.x + 0.8, at.y + 0.4, 0.1)

export function soic(art: Artwork, x: number, y: number, name: string, legs: number, size: { w: number; h: number }) {
  art.rect("chip", x - size.w / 2, y - size.h / 2, x + size.w / 2, y + size.h / 2, 0.2)
  const pitch = size.w / legs
  for (let i = 0; i < legs; i++) {
    const at = x - size.w / 2 + pitch * (i + 0.5)
    art.rect("mark", at - 0.2, y - size.h / 2 - 0.9, at + 0.2, y - size.h / 2)
    art.rect("mark", at - 0.2, y + size.h / 2, at + 0.2, y + size.h / 2 + 0.9)
  }
  art.text(name, x, y, { size: 0.32, inverse: true })
}

export const espClaims = (doc: string, test: string): Claim[] => [
  { what: "Sketch runs through vendor SDK", test: "tests/firmware/esp8266.test.ts" },
  { what: "Boot pins and RST", cite: { doc }, test },
  { what: "USB serial, DTR/RTS reset", cite: { doc }, test },
  { what: "Watchdog, restart and deep sleep", test: "tests/firmware/esp8266.test.ts" },
  { what: "A0 through its divider", cite: { doc }, test },
]
export const ESP_NOT_MODELLED: Claim[] = [{ what: "No uploads over USB" }, { what: "Instruction timing is approximate" }]
