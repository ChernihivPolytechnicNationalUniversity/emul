import { STM32L476RG } from "@/mcu/chip"
import { DOCS } from "../datasheets/docs"
import { BoardIcon } from "../icons"
import { mcuModel } from "../mcu-model"
import { boardArt, controls } from "./nucleo-l476rg-art"
import type { ComponentDef, ModelElement, PinDef, PlacedBoard } from "../types"
import { usbPort } from "../usb-connectors"
import { LED_COLORS } from "./basic"

// UM1724 Rev 17, Fig. 23 and Tables 23, 32. Connector rows run from ST-LINK down.
// Space the columns out on the bench so the names fit beside both rows of Morpho pins.
const port = usbPort({
  type: "usb", id: "USB", label: "CN1 USB", x: 22, y: 0.4, side: "top", connector: "mini-b", mouth: 1.5, initial: { on: true },
  serial: {
    edge: 0,
    tx: { kind: "digital", mcu: "PA2", signal: "STLK_RX", fn: "USART2_TX", note: "Target to PC over the ST-LINK virtual COM port", hostSerial: "in" },
    rx: { kind: "digital", mcu: "PA3", signal: "STLK_TX", fn: "USART2_RX", note: "PC to target over the ST-LINK virtual COM port", hostSerial: "out", hostDriver: "$stlinktx", hostChip: "ST-LINK" },
  },
})
const pins: PinDef[] = [...port.pins]
const art = boardArt()

function column(connector: string, x: number, y: number, start: number, step: number, names: string, labels?: string[]) {
  const side = x < 16 ? "left" : "right"
  const labelAt = x === 3 || x === 23 || x === 28 ? "left" : "right"
  const rows = names.split(" ")
  art.rect("connector", x - 0.48, y - 0.48, x + 0.48, y + rows.length - 0.52, 0.12)
  rows.forEach((name, i) => {
    const number = start + i * step
    const label = labels?.[i] ?? name
    const serial = name === "PA2" || name === "PA3"
    const mcu = serial ? undefined : /^P[A-H]\d+$/.test(name) ? name : name === "RESET" ? "NRST" : undefined
    const kind = serial || name === "NC" ? "nc" : name.endsWith("GND") ? "gnd" : /^A\d$/.test(label) ? "analog" : mcu || name === "BOOT0" ? "digital" : "power"
    pins.push({
      id: `${connector}-${number}`, connector, connectorPin: number, label, x, y: y + i, side, labelAt, kind, mcu, printed: true,
      note: serial ? `${name} routed to ST-LINK (SB62/SB63 open)` : name === "PA5" ? "LD2 green LED" : name === "PC13" ? "B1 USER, active low" : undefined,
    })
    art.text(label, x + (labelAt === "left" ? -0.65 : 0.65), y + i, { size: 0.42, mono: true, anchor: labelAt === "left" ? "end" : "start" })
  })
  if (start !== 2) art.text(connector, step === 2 ? x + 0.5 : x, y + rows.length + 0.15, { size: 0.4, mono: true })
}

column("CN7", 3, 18, 1, 2, "PC10 PC12 VDD BOOT0 NC NC PA13 PA14 PA15 GND PB7 PC13 PC14 PC15 PH0 PH1 VBAT PC2 PC3")
column("CN7", 4, 18, 2, 2, "PC11 PD2 E5V GND NC IOREF RESET +3V3 +5V GND GND VIN NC PA0 PA1 PA4 PB0 PC1 PC0")
column("CN10", 28, 18, 1, 2, "PC9 PB8 PB9 AVDD GND PA5 PA6 PA7 PB6 PC7 PA9 PA8 PB10 PB4 PB5 PB3 PA10 PA2 PA3")
column("CN10", 29, 18, 2, 2, "PC8 PC6 PC5 U5V NC PA12 PA11 PB12 PB11 GND PB2 PB1 PB15 PB14 PB13 AGND PC4 NC NC")
column("CN6", 9, 22, 1, 1, "NC IOREF RESET +3V3 +5V GND GND VIN")
column("CN8", 9, 31, 1, 1, "PA0 PA1 PA4 PB0 PC1 PC0", ["A0", "A1", "A2", "A3", "A4", "A5"])
column("CN5", 23, 18, 10, -1, "PB8 PB9 AREF GND PA5 PA6 PA7 PB6 PC7 PA9", ["D15", "D14", "AREF", "GND", "D13", "D12", "D11", "D10", "D9", "D8"])
column("CN9", 23, 29, 8, -1, "PA8 PB10 PB4 PB5 PB3 PA10 PA2 PA3", ["D7", "D6", "D5", "D4", "D3", "D2", "D1", "D0"])

// Put one driver on each pad, even when two sockets and an LED share it.
const pads = new Map<string, string[]>()
for (const p of pins) if (p.mcu?.startsWith("P")) pads.set(p.mcu, [...(pads.get(p.mcu) ?? []), p.id])
const gnd = "CN6-6", vdd = "CN7-5", nrst = "CN6-3", user = "CN7-23", led = "CN10-11"
const model: ModelElement[] = [
  { kind: "GND", node: gnd },
  { kind: "SHORT", nodes: pins.filter((p) => p.kind === "gnd").map((p) => p.id) },
  { kind: "SHORT", nodes: [vdd, "CN7-33", "CN10-7", "CN5-8"] },
  { kind: "SHORT", nodes: ["CN6-4", "CN6-2", "CN7-12", "CN7-16"] },
  { kind: "SHORT", nodes: ["CN6-5", "CN7-18"] },
  { kind: "SHORT", nodes: ["CN6-8", "CN7-24"] },
  { kind: "SHORT", nodes: [nrst, "CN7-14"] },
  ...[...pads.values()].filter((nodes) => nodes.length > 1).map((nodes): ModelElement => ({ kind: "SHORT", nodes })),
  // MB1136 C-04 sheet 2. CN10-8 carries USB power even when JP5 selects E5V.
  { kind: "V", plus: "$usb", minus: gnd, value: 5 },
  { kind: "SW", a: "$usb", b: "$host", part: "USB", closed: "on" },
  // SB13/SB14 fitted. The F103 drives the target RX only when USB powers ST-LINK.
  { kind: "REG", in: "$host", out: "$stlk", gnd, value: 3.3, dropout: 0.3, imax: 0.1 },
  { kind: "GPIO", node: "$stlinktx", vddNode: "$stlk", drive: { ohms: 40 } },
  { kind: "R", a: "$stlinktx", b: "VCP-RX", value: 1 },
  { kind: "R", a: "$stlk", b: "VCP-TX", value: 40e3 },
  { kind: "REG", in: "$host", out: "CN10-8", gnd, value: 5, dropout: 0, imax: 0.5 },
  { kind: "REG", in: "CN6-8", out: "CN7-6", gnd, value: 5, dropout: 1.1, imax: 0.8 },
  { kind: "SW", a: "CN10-8", b: "CN6-5", part: "JP5", closed: "on" },
  { kind: "SW", a: "CN7-6", b: "CN6-5", part: "JP5", closed: "off" },
  { kind: "SW", a: "CN6-4", b: vdd, part: "JP6", closed: "on" },
  { kind: "REG", in: "CN6-5", out: "CN6-4", gnd, value: 3.3, dropout: 0.2, imax: 0.5 },
  { kind: "R", a: "CN7-7", b: gnd, value: 10e3 },
  { kind: "SW", a: nrst, b: gnd, part: "RESET", closed: "pressed" },
  { kind: "C", a: nrst, b: gnd, value: 100e-9, label: "C14" },
  { kind: "R", a: vdd, b: user, value: 4700, label: "R30" },
  { kind: "C", a: user, b: gnd, value: 100e-9, label: "C15" },
  { kind: "SW", a: user, b: "$b1", part: "B1", closed: "pressed" },
  { kind: "R", a: "$b1", b: gnd, value: 100, label: "R29" },
  { kind: "R", a: led, b: "$ld2", value: 510, label: "R31" },
  { kind: "D", anode: "$ld2", cathode: gnd, vf: LED_COLORS.green.vf, part: "LD2" },
  { kind: "R", a: "CN6-5", b: "$ld3", value: 1e3, label: "R32" },
  { kind: "D", anode: "$ld3", cathode: gnd, vf: LED_COLORS.red.vf, part: "LD3" },
  ...mcuModel(STM32L476RG, { vdd, gnd, nrst, pads: [...pads.values()].map(([first]) => first) }),
]

const test = "tests/sim/nucleo-l476rg.test.ts"
const peripheralTest = "tests/firmware/stm32l476.test.ts"
export const nucleoL476rg: ComponentDef = {
  id: "nucleo-l476rg", name: "Nucleo-L476RG", description: "STM32L476RG",
  keywords: ["STM32", "STM32L4", "STM32L476RG", "STM32L476RGT6", "Nucleo-64", "MB1136", "Cortex-M4", "ST-LINK"],
  board: { vendor: "STMicroelectronics", mcu: "STM32L476RG", mhz: 80, volts: 3.3, tags: ["ST-LINK", "ADC + DMA"], photo: "nucleo-l476rg.png", core: "Cortex-M4F", memory: "1 MB / 128 KB", onBoard: ["LD2 LED", "USER button", "ST-LINK"], alias: "Nucleo-64", printed: "MB1136" } as PlacedBoard,
  category: "boards", icon: BoardIcon, prefix: "U", width: 32, height: 39,
  body: art.shapes().concat(port.body), pins, model, pinsAreSockets: true, hideIdle: true,
  parts: [
    port.part,
    { type: "switch", id: "JP5", label: "JP5 power", x: 19.45, y: 17.82, span: 1, initial: { on: true },
      throws: { on: { x: 20.45, y: 17.82 }, off: { x: 18.45, y: 17.82 } } },
    { type: "switch", id: "JP6", label: "JP6 IDD", x: 15.5, y: 20.48, span: 1, initial: { on: true } },
    { type: "button", id: "B1", label: "USER", ...controls.b1, size: 2.25, pin: user, mcu: "PC13", printed: true },
    { type: "button", id: "RESET", label: "RESET", ...controls.b2, size: 2.25, pin: nrst, mcu: "NRST", printed: true },
    { type: "led", id: "LD2", label: "LD2", ...controls.ld2, color: "#22c55e", pin: led, mcu: "PA5", printed: true },
    { type: "led", id: "LD3", label: "LD3", ...controls.ld3, color: "#ef4444", printed: true },
  ],
  chip: STM32L476RG.id, mcuPower: vdd, mcuVbat: "CN7-33", mcuReset: nrst, mcuBoot0: "CN7-7",
  mcuClocks: { hse: null, lse: { hz: 32768, kind: "crystal", startup: 2 } },
  info: { LD2: "PA5 / D13, active high", B1: "PC13, active low", "Virtual COM port": "USART2 on PA2/PA3", Firmware: "Load an externally built ELF" },
  datasheet: {
    maker: "STMicroelectronics",
    docs: [DOCS["st-um1724"], DOCS["st-mb1136-sch"], DOCS["st-ds10198"], DOCS["st-rm0351"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { max: 80e6 }, cite: { doc: "st-ds10198", page: 1, at: "Features" } },
      { kind: "flash", value: { typ: 1048576 }, cite: { doc: "st-ds10198", at: "Table 2" } },
      { kind: "ram", value: { typ: 131072 }, cite: { doc: "st-ds10198", page: 1, at: "Features" } },
      { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 4 }, cite: { page: 53, at: "Table 23" }, limitCite: { doc: "st-ds10198", page: 110, at: "Table 20" } },
      { kind: "input", value: { typ: 5 }, cite: { page: 53, at: "Table 23" } },
      { kind: "ioPins", value: { typ: 51 }, cite: { doc: "st-ds10198", at: "Table 2" } },
    ],
    modelled: [
      { what: "MSI and 80 MHz PLL", test },
      { what: "Arduino and Morpho GPIO", test },
      { what: "Green LED LD2 on PA5", test },
      { what: "USER and RESET buttons", test },
      { what: "JP5 and JP6 power jumpers", test },
      { what: "ST-LINK virtual COM port", test },
      { what: "ADC1 scanning and TIM2 PWM", test },
      { what: "I²C1 EEPROM and SPI1 loopback", test },
      { what: "DMA1 and DMA2 channels", test: peripheralTest },
      { what: "Simultaneous ADC1 and ADC2 sampling", test: peripheralTest },
      { what: "DAC outputs on PA4/PA5", test: peripheralTest },
      { what: "Flash page erase and programming", test: peripheralTest },
    ],
    notModelled: [
      { what: "ST-LINK debug and SWD protocol" }, { what: "Target USB and SDMMC" },
      { what: "ADC differential and interleaved modes" }, { what: "Analog comparator and op-amp blocks" },
      { what: "Flash option programming and ECC" }, { what: "Solder bridge changes" },
    ],
  },
}

export const defs: ComponentDef[] = [nucleoL476rg]
