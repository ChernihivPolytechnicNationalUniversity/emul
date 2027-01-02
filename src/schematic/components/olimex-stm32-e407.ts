import { NOT_MODELLED as ETHERNET } from "@/mcu/periph/eth"
import { STM32F407ZG } from "@/mcu/chip"
import { BoardIcon } from "../icons"
import { mcuModel } from "../mcu-model"
import { boardDef, count, horizontal, vertical, type BoardPart, type BoardPin, type Footprint } from "../boards/board-def"
import layout from "../boards/olimex-stm32-e407"
import { dcSupply } from "../dc-jack"
import type { ComponentDef, Datasheet, ModelElement, PinKind, Side } from "../types"
import { LED_COLORS } from "./basic"
import { DOCS } from "../datasheets/docs"

type Row = [label: string, mcu?: string, note?: string]

const NOT_FITTED = (resistor: string, pad: string) => `Open: ${resistor} to ${pad} is not fitted`
const port = (letter: string, bits: Record<number, Row>): Row[] => [
  ["3.3V"], ["GND"],
  ...Array.from({ length: 16 }, (_, n): Row => bits[n] ?? [`P${letter}${n}`, `P${letter}${n}`]),
  ["5V"], ["GND"],
]

const ROWS: Record<string, Row[]> = {
  PD: port("D", { 2: ["NC", undefined, NOT_FITTED("R36", "PD2, the microSD's CMD")] }),
  PE: port("E", {}),
  PF: port("F", {}),
  PG: port("G", {
    10: ["NC", undefined, NOT_FITTED("R43", "PG10, UEXT's chip select")],
    11: ["NC", undefined, NOT_FITTED("R44", "PG11, Ethernet TX_EN")],
    13: ["NC", undefined, NOT_FITTED("R45", "PG13, Ethernet TXD0")],
    14: ["NC", undefined, NOT_FITTED("R46", "PG14, Ethernet TXD1")],
  }),
  CON1: [["RST", "NRST"], ["3V3"], ["5V"], ["GND"], ["GND"], ["VIN", undefined, "The DC jack's voltage, unregulated"]],
  CON2: [["A0", "PC0"], ["A1", "PF6"], ["A2", "PF7"], ["A3", "PF8"], ["A4", "PF9"], ["A5", "PF10"]],
  CON3: [["D0", "PB7", "USART1_RX"], ["D1", "PB6", "USART1_TX"], ["D2", "PE2"], ["D3", "PE4"], ["D4", "PE5"], ["D5", "PE6"], ["D6", "PG7"], ["D7", "PG8"]],
  CON4: [["D8", "PG12"], ["D9", "PG15"], ["D10", "PA4", "SPI1_NSS"], ["D11", "PB5", "SPI1_MOSI"], ["D12", "PA6", "SPI1_MISO"], ["D13", "PA5", "SPI1_SCK"], ["GND", undefined, "AGND: joined to GND by AGND_E"], ["AREF", undefined, "VREF+ through R4 22 Ω; tied to VDDA by AREF_EN"]],
  UEXT: [["3.3V"], ["GND"], ["TX", "PC6", "USART6_TX"], ["RX", "PC7", "USART6_RX"], ["SCL", "PB8", "I2C1_SCL, R17 4.7 kΩ to 3.3 V"], ["SDA", "PB9", "I2C1_SDA, R18 4.7 kΩ to 3.3 V"], ["MISO", "PC2", "SPI2_MISO"], ["MOSI", "PC3", "SPI2_MOSI, R19 47 kΩ to 3.3 V"], ["SCK", "PB10", "SPI2_SCK, shared with BOOT pin 1"], ["CS", "PG10"]],
  BOOT: [["TX3", "PB10", "USART3_TX, shared with UEXT pin 9"], ["RX3", "PB11", "USART3_RX, R54 47 kΩ to 3.3 V"], ["GND"], ["3.3V"]],
  JTAG: [
    ["3.3V"], ["3.3V"], ["TRST", "PB4"], ["GND"], ["TDI", "PA15"], ["GND"], ["TMS", "PA13", "SWDIO"], ["GND"], ["TCK", "PA14", "SWCLK"], ["GND"],
    ["RTCK", undefined, "RM5 10 kΩ to GND"], ["GND"], ["TDO", "PB3", "SWO"], ["GND"], ["RST", "NRST"], ["GND"], ["NC", undefined, "RM5 10 kΩ to GND"], ["GND"],
    ["5V", undefined, "A debugger's 5 V supply, chosen by PWR_SEL 3–4"], ["GND"],
  ],
  "3V_BAT": [["+", undefined, "Backup cell for VBAT, through D1"], ["GND"]],
}

const SIDES: Record<string, [side: Side, odd: Side, even: Side]> = {
  PD: ["top", "bottom", "top"], PE: ["top", "bottom", "top"], PF: ["bottom", "top", "bottom"], PG: ["bottom", "top", "bottom"],
  CON1: ["bottom", "top", "top"], CON2: ["bottom", "top", "top"], CON3: ["top", "bottom", "bottom"], CON4: ["top", "bottom", "bottom"],
  UEXT: ["right", "left", "right"], JTAG: ["right", "left", "right"], BOOT: ["top", "top", "top"], "3V_BAT": ["left", "right", "right"],
}
const PULLED_DOWN = ["JTAG-11", "JTAG-17"]

function kindOf(id: string, label: string, mcu?: string): PinKind {
  if (label === "GND") return "gnd"
  if (PULLED_DOWN.includes(id)) return "node"
  if (/^(3\.3V|3V3|5V|VIN|AREF|\+)$/.test(label)) return "power"
  return mcu ? "digital" : "nc"
}

const pins: BoardPin[] = [
  ...Object.entries(ROWS).flatMap(([connector, rows]) => rows.map(([label, mcu, note], i): BoardPin => {
    const id = `${connector}-${i + 1}`
    const [side, odd, even] = SIDES[connector]
    return { id, label, side, labelAt: i % 2 ? even : odd, kind: kindOf(id, label, mcu), mcu, connector, connectorPin: i + 1, note, printed: true }
  })),
  { id: "GND_PIN", label: "GND", side: "right", labelAt: "left", kind: "gnd", note: "Clip for a probe's ground", printed: true },
]

const twoRows = (last: number) => [count(1, last, 2), count(2, last + 1, 2)] as const
const headers: Record<string, Footprint> = {
  PD: horizontal(...twoRows(19)), PE: horizontal(...twoRows(19)),
  PF: horizontal(count(20, 2, 2), count(19, 1, 2)), PG: horizontal(count(20, 2, 2), count(19, 1, 2)),
  CON1: horizontal(count(1, 6)), CON2: horizontal(count(1, 6)), CON3: horizontal(count(8, 1)), CON4: horizontal(count(8, 1)),
  UEXT: vertical(...twoRows(9)), JTAG: vertical(...twoRows(19)), BOOT: horizontal(count(1, 4)), "3V_BAT": vertical(count(2, 1)),
}

const link = (id: string, joins: string, on = false): BoardPart => ({ type: "switch", id, label: `${id}: ${joins}`, initial: on ? { on: true } : undefined })

const DC = dcSupply({ label: "PWR_JACK", side: "left", connector: "dc5521", mouth: 0.6, socket: { w: 9, d: 14.2 }, centre: "CON1-6", sleeve: "CON1-4", volts: "12 V", initial: { on: true } })

const parts: BoardPart[] = [
  { type: "led", id: "LED", label: "LED", color: LED_COLORS.green.css, mcu: "PC13", printed: true },
  { type: "led", id: "PWR_LED", label: "PWR_LED", color: LED_COLORS.red.css, printed: true },
  { type: "button", id: "WKUP", label: "WKUP", mcu: "PA0", printed: true },
  { type: "button", id: "RESET", label: "RESET", mcu: "NRST", pin: "CON1-1", printed: true },
  { type: "usb", id: "USB_OTG1", label: "USB_OTG1", side: "left", connector: "mini-b", mouth: 0.6, initial: { on: false } },
  { type: "usb", id: "USB_OTG2", label: "USB_OTG2", side: "left", connector: "mini-b", mouth: 0.6, initial: { on: false } },
  DC.part,
  { type: "ethernet", id: "LAN", label: "LAN", side: "left", connector: "Shielded" },
  link("PWR_DC", "PWR_SEL 1–2, 5 V from the DC jack (as shipped)", true),
  link("PWR_JTAG", "PWR_SEL 3–4, 5 V from the debugger"),
  link("PWR_OTG2", "PWR_SEL 5–6, 5 V from USB_OTG2"),
  link("PWR_OTG1", "PWR_SEL 7–8, 5 V from USB_OTG1"),
  { type: "switch", id: "B0", label: "B0_1/B0_0: BOOT0 through R5 4.7 kΩ to 3.3 V (on) or GND (off, as shipped). Sampled at RESET" },
  { type: "switch", id: "B1", label: "B1_1/B1_0: BOOT1 (PB2) through R3 4.7 kΩ to 3.3 V (on) or GND (off, as shipped)" },
  link("3.3V_E", "the regulator ↔ the 3.3 V rail", true),
  link("AGND_E", "AGND ↔ GND", true),
  link("AREF_EN", "AREF ↔ VDDA", true),
]

const GND = "CON1-4"
const AGND = "CON4-7"
const VIN = "CON1-6"
const V5 = "CON1-3"
const V33 = "CON1-2"
const V5EXT = "$5vext"
const VDDA = "$vdda"
const AREF = "CON4-8"
const VREF = "$vref"
const VBAT = "$vbat_pin"
const NRST = "CON1-1"
const BOOT0 = "$boot0"
const VCAP = "$vcap"
const OPEN = 1e12
const CLOSED = 1e-3
const NOT_FATAL = { fail: "open", fatal: false } as const

const BRIDGES: Record<string, [header: string, pad: string]> = {
  PE2: ["PE-5", "CON3-3"], PE4: ["PE-7", "CON3-4"], PE5: ["PE-8", "CON3-5"], PE6: ["PE-9", "CON3-6"],
  PF6: ["PF-9", "CON2-2"], PF7: ["PF-10", "CON2-3"], PF8: ["PF-11", "CON2-4"], PF9: ["PF-12", "CON2-5"], PF10: ["PF-13", "CON2-6"], PF11: ["PF-14", "$PF11"],
  PG7: ["PG-10", "CON3-7"], PG8: ["PG-11", "CON3-8"], PG12: ["PG-15", "CON4-1"], PG15: ["PG-18", "CON4-2"],
}
const bridged = new Set(Object.values(BRIDGES).map(([header]) => header))
const bridge = (key: string) => (props: Record<string, string>) => (props[key] === "open" ? OPEN : CLOSED)

const byPad = new Map<string, string[]>()
for (const p of pins) if (p.mcu && p.mcu !== "NRST" && !bridged.has(p.id)) byPad.set(p.mcu, [...(byPad.get(p.mcu) ?? []), p.id])
const INNER = ["PA0", "PA1", "PA2", "PA3", "PA7", "PA8", "PA9", "PA10", "PA11", "PA12", "PB0", "PB1", "PB2", "PB12", "PB13", "PB14", "PB15", "PC1", "PC4", "PC5", "PC8", "PC9", "PC10", "PC11", "PC12", "PC13", "PD2", "PF11", "PG11", "PG13", "PG14"]
const nodeOf = (pad: string) => byPad.get(pad)?.[0] ?? `$${pad}`
const same = (label: string[], ...more: string[]) => [...pins.filter((p) => label.includes(p.label)).map((p) => p.id), ...more]
const pull = (label: string, pad: string, to: string, value: number): ModelElement => ({ kind: "R", a: to, b: nodeOf(pad), value, label })
const cap = (label: string, a: string, value: number): ModelElement => ({ kind: "C", a, b: GND, value, hidden: true, label })

const MP1584 = { vout: 0.8 * (1 + 11 / 2), rdrop: 0.15, imax: 4.7, vinMax: 30, on: 3.0, off: 2.65 }
const SY8009 = { vout: 0.6 * (1 + 4.99 / 1.1), rdrop: 0.18, imax: 1.8, vinMax: 6 }
const SY6280 = { ron: 0.063, imax: 6800 / 6810, enOn: 2.0, enOff: 0.8, discharge: { ohms: 120, above: 2.3 } }
const BAT54C_AT_10MA = 0.4
const USB_HOST = { volts: 5, limitAmps: 0.5, cableOhms: 0.5 }

function usbPort(n: 1 | 2, pad: { vbus: string; dm: string; dp: string; enable: string; sense: string }, r: Record<"en" | "top" | "bottom" | "dm" | "dp" | "vbus", string>): ModelElement[] {
  const id = `USB_OTG${n}`
  const v = `$otg${n}`
  return [
    { kind: "V", plus: `${v}pc`, minus: GND, value: USB_HOST.volts },
    { kind: "REG", in: `${v}pc`, out: `${v}host`, gnd: GND, value: USB_HOST.volts, dropout: 0, imax: USB_HOST.limitAmps, label: `${id} host port switch` },
    { kind: "SW", a: `${v}host`, b: `${v}plug`, part: id, closed: "on" },
    { kind: "R", a: `${v}plug`, b: v, value: USB_HOST.cableOhms, hidden: true, label: `${id} cable` },
    cap(n === 1 ? "C41" : "C43", v, 47e-6),
    { kind: "SW", a: v, b: V5, part: `PWR_OTG${n}`, closed: "on" },
    { kind: "REG", in: V5, out: v, gnd: GND, value: 6, dropout: 0, rdrop: SY6280.ron, imax: SY6280.imax, en: `$${pad.enable}`, enOn: SY6280.enOn, enOff: SY6280.enOff, discharge: SY6280.discharge, label: `U${9 + n} SY6280` },
    { kind: "R", a: `$${pad.enable}`, b: GND, value: 10e3, label: r.en },
    { kind: "R", a: v, b: nodeOf(pad.sense), value: 4.99e3, label: r.top },
    { kind: "R", a: nodeOf(pad.sense), b: GND, value: 10e3, label: r.bottom },
    { kind: "R", a: v, b: `$${pad.vbus}`, value: CLOSED, label: r.vbus },
    { kind: "R", a: `$${pad.dm}`, b: `${v}dm`, value: 22, label: r.dm },
    { kind: "R", a: `$${pad.dp}`, b: `${v}dp`, value: 22, label: r.dp },
    { kind: "SW", a: `${v}dm`, b: `${v}hostdm`, part: id, closed: "on" },
    { kind: "SW", a: `${v}dp`, b: `${v}hostdp`, part: id, closed: "on" },
    { kind: "R", a: `${v}hostdm`, b: GND, value: 15e3, hidden: true, label: "PC's D− pull-down" },
    { kind: "R", a: `${v}hostdp`, b: GND, value: 15e3, hidden: true, label: "PC's D+ pull-down" },
  ]
}

const threeWay = (id: string, centre: string): ModelElement[] => [
  { kind: "SW", a: centre, b: V33, part: id, closed: "on" },
  { kind: "SW", a: centre, b: GND, part: id, closed: "off" },
]

const model: ModelElement[] = [
  { kind: "SHORT", nodes: same(["GND"]).filter((id) => id !== AGND) },
  { kind: "GND", node: GND },
  { kind: "SHORT", nodes: same(["3.3V", "3V3"]) },
  { kind: "SHORT", nodes: same(["5V"]).filter((id) => id !== "JTAG-19") },
  { kind: "SHORT", nodes: [NRST, "JTAG-15"] },
  ...[...byPad.values()].filter((ids) => ids.length > 1).map((nodes): ModelElement => ({ kind: "SHORT", nodes })),
  ...Object.entries(BRIDGES).map(([pad, [header, node]]): ModelElement => ({ kind: "R", a: node, b: header, value: bridge(pad), label: `${pad}_E` })),
  { kind: "R", a: "JTAG-15", b: "JTAG-3", value: (props) => (props.rt === "closed" ? CLOSED : OPEN), label: "R-T" },

  ...DC.model,
  { kind: "REG", in: VIN, out: V5EXT, gnd: GND, value: MP1584.vout, dropout: 0, rdrop: MP1584.rdrop, imax: MP1584.imax, en: VIN, enOn: MP1584.on, enOff: MP1584.off, limits: { voltage: MP1584.vinMax, ...NOT_FATAL }, label: "U14 MP1584EN" },
  cap("C60, C61", VIN, 20e-6),
  cap("C204, C205", V5EXT, 94e-6),
  { kind: "SW", a: V5EXT, b: V5, part: "PWR_DC", closed: "on" },
  { kind: "SW", a: "JTAG-19", b: V5, part: "PWR_JTAG", closed: "on" },
  { kind: "REG", in: V5, out: "$3v3", gnd: GND, value: SY8009.vout, dropout: 0, rdrop: SY8009.rdrop, imax: SY8009.imax, limits: { voltage: SY8009.vinMax, ...NOT_FATAL }, label: "U17 SY8009A" },
  cap("C24", V5, 47e-6),
  cap("C212, C213", "$3v3", 94e-6),
  { kind: "SW", a: "$3v3", b: V33, part: "3.3V_E", closed: "on" },
  { kind: "D", anode: V33, cathode: VBAT, vf: BAT54C_AT_10MA, label: "D1" },
  { kind: "D", anode: "3V_BAT-1", cathode: VBAT, vf: BAT54C_AT_10MA, label: "D1" },
  { kind: "R", a: V33, b: VDDA, value: 0.1, label: "L1" },
  { kind: "SW", a: AGND, b: GND, part: "AGND_E", closed: "on" },
  { kind: "SW", a: VDDA, b: AREF, part: "AREF_EN", closed: "on" },
  { kind: "R", a: AREF, b: VREF, value: 22, label: "R4" },
  { kind: "C", a: VREF, b: AGND, value: 100e-9, label: "C18" },

  { kind: "R", a: V33, b: "$pwra", value: 2e3, label: "R50" },
  { kind: "D", anode: "$pwra", cathode: GND, vf: LED_COLORS.red.vf, part: "PWR_LED" },
  { kind: "R", a: V33, b: "$leda", value: 2e3, label: "R26" },
  { kind: "D", anode: "$leda", cathode: "$PC13", vf: LED_COLORS.green.vf, part: "LED" },

  { kind: "SW", a: V33, b: "$wkup", part: "WKUP", closed: "pressed" },
  { kind: "C", a: V33, b: "$wkup", value: 100e-9, label: "C35" },
  { kind: "R", a: "$wkup", b: GND, value: 47e3, label: "R32" },
  { kind: "R", a: "$wkup", b: "$PA0", value: 1.1e3, label: "R30" },

  { kind: "R", a: V33, b: "$reset", value: 10e3, label: "R6" },
  { kind: "C", a: "$reset", b: GND, value: 100e-9, label: "C22" },
  { kind: "SW", a: "$reset", b: GND, part: "RESET", closed: "pressed" },
  { kind: "R", a: "$reset", b: NRST, value: 1.1e3, label: "R8" },

  { kind: "R", a: BOOT0, b: "$b0", value: 4.7e3, label: "R5" },
  ...threeWay("B0", "$b0"),
  { kind: "R", a: "$PB2", b: "$b1", value: 4.7e3, label: "R3" },
  ...threeWay("B1", "$b1"),

  ...usbPort(1, { vbus: "PA9", dm: "PA11", dp: "PA12", enable: "PB0", sense: "PB1" }, { en: "R56", top: "R57", bottom: "R58", dm: "R38", dp: "R39", vbus: "R37" }),
  ...usbPort(2, { vbus: "PB13", dm: "PB14", dp: "PB15", enable: "PA8", sense: "PF11" }, { en: "R60", top: "R61", bottom: "R62", dm: "R42", dp: "R41", vbus: "R40" }),

  pull("R17", "PB8", V33, 4.7e3), pull("R18", "PB9", V33, 4.7e3), pull("R19", "PC3", V33, 47e3), pull("R54", "PB11", V33, 47e3),
  ...["PC8", "PC9", "PC10", "PD2"].map((pad) => pull("RM1", pad, V33, 33e3)), pull("R12", "PC11", GND, 1e6),
  ...["PA2", "PA7", "PC4", "PC5"].map((pad) => pull("RM2", pad, V33, 4.7e3)), pull("R13", "PA3", V33, 2e3),
  ...[...PULLED_DOWN, "JTAG-19"].map((a): ModelElement => ({ kind: "R", a, b: GND, value: 10e3, label: "RM5" })),

  ...mcuModel(STM32F407ZG, { vdd: V33, gnd: GND, nrst: NRST, boot0: BOOT0, vbat: VBAT, vref: VREF, vcap: VCAP, pads: [...INNER.map((pad) => `$${pad}`), ...[...byPad.values()].map(([id]) => id)] }),
  cap("C1, C15", VCAP, 4.4e-6),
]

const solderBridge = (key: string, label: string) => ({ key, label, type: "select" as const, options: [{ value: "closed", label: "Closed" }, { value: "open", label: "Open" }] })

export const olimexStm32E407: ComponentDef = boardDef(layout, {
  id: "olimex-stm32-e407",
  name: "Olimex STM32-E407",
  board: { vendor: "Olimex", mcu: "STM32F407ZG", mhz: 168, volts: 3.3, tags: ["Ethernet"], photo: "olimex-stm32-e407.webp", core: "Cortex-M4F", memory: "1 MB / 192 KB", onBoard: ["Ethernet", "2 × USB OTG", "DC jack", "UEXT", "JTAG"] },
  description: "STM32F407ZG",
  keywords: ["STM32", "STM32F407ZG", "STM32F407ZGT6", "Olimex", "E407", "Cortex-M4", "Ethernet", "LAN8710A", "UEXT"],
  nativeUsb: { part: "USB_OTG1" },
  ethernet: { part: "LAN", phy: "LAN8710A", pads: { refClk: "PA1", mdio: "PA2", mdc: "PC1", crsDv: "PA7", rxd0: "PC4", rxd1: "PC5", txEn: "PG11", txd0: "PG13", txd1: "PG14" } },
  category: "boards",
  icon: BoardIcon,
  prefix: "U",
  defaults: { ...DC.defaults, rt: "open", ...Object.fromEntries(Object.keys(BRIDGES).map((pad) => [pad, "closed"])) },
  fields: [
    ...DC.fields,
    solderBridge("rt", "R-T bridge (bottom): JTAG RST to TRST"),
    ...Object.entries(BRIDGES).map(([pad, [header]]) => solderBridge(pad, `${pad}_E bridge (bottom): ${pad} to ${header.replace("-", " pin ")}`)),
  ],
  headers,
  soon: ["microSD socket"],
  pins,
  parts,
  model,
  hideIdle: true,
  pinsAreSockets: true,
  chip: STM32F407ZG.id,
  mcuPower: V33,
  mcuReset: NRST,
  mcuBoot0: BOOT0,
  mcuVbat: VBAT,
  mcuVref: AREF,
  mcuVdda: VDDA,
  mcuClocks: { hse: { hz: 12e6, kind: "crystal", startup: 2e-3 }, lse: { hz: 32768, kind: "crystal", startup: 2 } },
  info: {
    Board: "Revision F, names added",
    LEDs: "LED on PC13, active low",
    Buttons: "WKUP on PA0, active high",
    Power: "6–16 V jack, USB, JTAG",
    USB: "OTG1 PA11/PA12, OTG2 PB14/PB15",
    "Ethernet RMII": "LAN8710A, address 0",
    UEXT: "USART6, I2C1, SPI2",
  },
})

export const defs: ComponentDef[] = [olimexStm32E407]

const RECORDS: Record<string, Datasheet> = {
  "olimex-stm32-e407": {
    maker: "Olimex",
    docs: [DOCS["olimex-e407-um"], DOCS["olimex-e407-sch"], DOCS["olimex-e407-brd"], DOCS["st-ds8626"], DOCS["mps-mp1584"], DOCS["silergy-sy8009"], DOCS["silergy-sy6280"], DOCS["microchip-lan8710a"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { max: 168e6 }, cite: { doc: "st-ds8626", page: 81, at: "Table 14" } },
      { kind: "flash", value: { typ: 1048576 }, cite: { page: 5, at: "§1.1 Features" } },
      { kind: "ram", value: { typ: 196608 }, cite: { doc: "st-ds8626", page: 15, at: "Table 2" } },
      { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 4 }, cite: { doc: "olimex-e407-sch", page: 1, at: "U1 supply" }, limitCite: { doc: "st-ds8626", page: 80, at: "Table 11" } },
      { kind: "input", value: { min: 6, max: 16 }, cite: { page: 5, at: "§1.1 Features" } },
      { kind: "ioPins", value: { typ: 114 }, cite: { page: 5, at: "§1.1 Features" } },
    ],
    modelled: [
      { what: "168 MHz from crystal Q1", cite: { doc: "olimex-e407-sch", page: 1, at: "Q1" }, test: "tests/boards/olimex-e407.test.ts" },
      { what: "LED on PC13, active low", cite: { doc: "olimex-e407-sch", page: 1, at: "LED" }, test: "tests/boards/olimex-e407.test.ts" },
      { what: "WKUP on PA0, active high", cite: { doc: "olimex-e407-sch", page: 1, at: "WKUP" }, test: "tests/boards/olimex-e407.test.ts" },
      { what: "RESET stops the core", test: "tests/boards/board-power.test.ts" },
      { what: "Jack, USB and JTAG power", cite: { page: 20, at: "PWR_SEL" }, test: "tests/boards/olimex-e407.test.ts" },
      { what: "UEXT with I²C pull-ups", cite: { doc: "olimex-e407-sch", page: 1, at: "R17, R18" }, test: "tests/boards/olimex-e407.test.ts" },
      { what: "Converter fails past 30 V", cite: { doc: "mps-mp1584", page: 2, at: "Absolute maximum ratings" }, test: "tests/boards/olimex-e407.test.ts" },
      { what: "USB device on USB_OTG1", test: "tests/boards/board-usb.test.ts" },
      { what: "Ethernet through the LAN8710A", cite: { doc: "olimex-e407-sch", page: 1, at: "U3" }, test: "tests/boards/board-ethernet.test.ts" },
      { what: "USB cable without board power", cite: { doc: "st-ds8626", page: 82, at: "Table 14" }, test: "tests/boards/olimex-e407.test.ts" },
    ],
    notModelled: [{ what: "No microSD card (SDIO)" }, { what: "No USB on USB_OTG2" }, { what: "No USB host mode" }, ...ETHERNET.map((what) => ({ part: "Ethernet", what })), { what: "No JTAG/SWD protocol" }, { what: "No ST bootloader" }, { what: "Converters draw output current" }, { what: "No D4 surge clamp" }],
  },
}
for (const def of defs) def.datasheet ??= RECORDS[def.id]
