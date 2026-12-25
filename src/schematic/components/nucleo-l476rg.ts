import { STM32L476RG } from "@/mcu/chip"
import { boardDef, count, vertical, type BoardPart, type BoardPin } from "../boards/board-def"
import layout from "../boards/nucleo-l476rg"
import { DOCS } from "../datasheets/docs"
import { BoardIcon } from "../icons"
import { mcuModel } from "../mcu-model"
import type { ComponentDef, Datasheet, Limits, ModelElement, PinKind, PropField, Side } from "../types"
import { LED_COLORS } from "./basic"

type Row = [pin: number, label: string, mcu?: string, fn?: string, note?: string]

const CN7_OUTER: Row[] = [
  [1, "PC10", "PC10"],
  [3, "PC12", "PC12"],
  [5, "VDD", undefined, undefined, "The MCU's supply, behind JP6"],
  [7, "BOOT0", undefined, undefined, "R33 10 kΩ holds it low; a jumper to VDD on CN7-5 sets it high"],
  [9, "NC"],
  [11, "NC"],
  [13, "PA13", "PA13", "SWDIO", "Shared with the ST-LINK"],
  [15, "PA14", "PA14", "SWCLK", "Shared with the ST-LINK"],
  [17, "PA15", "PA15"],
  [19, "GND"],
  [21, "PB7", "PB7"],
  [23, "PC13", "PC13", undefined, "B1 USER through SB17, low when pressed"],
  [25, "PC14", undefined, "OSC32_IN", "Not connected: SB49 is open, PC14 goes to the crystal X2"],
  [27, "PC15", undefined, "OSC32_OUT", "Not connected: SB48 is open, PC15 goes to the crystal X2"],
  [29, "PH0", "PH0"],
  [31, "PH1", "PH1"],
  [33, "VBAT", undefined, undefined, "Joined to VDD by SB45"],
  [35, "PC2", "PC2"],
  [37, "PC3", "PC3"],
]
const CN7_INNER: Row[] = [
  [2, "PC11", "PC11"],
  [4, "PD2", "PD2"],
  [6, "E5V", undefined, "5V in", "External 5 V, 4.75–5.25 V, with JP5 on E5V; VIN's regulator feeds it too"],
  [8, "GND"],
  [10, "NC"],
  [12, "IOREF", undefined, "3.3V ref"],
  [14, "RESET", "NRST", "RESET"],
  [16, "+3V3", undefined, "3.3V in/out"],
  [18, "+5V", undefined, "5V out"],
  [20, "GND"],
  [22, "GND"],
  [24, "VIN", undefined, "Power in"],
  [26, "NC"],
  [28, "PA0", "PA0"],
  [30, "PA1", "PA1"],
  [32, "PA4", "PA4"],
  [34, "PB0", "PB0"],
  [36, "PC1", "PC1", undefined, "PB9 instead with SB46 closed and SB56 open"],
  [38, "PC0", "PC0", undefined, "PB8 instead with SB52 closed and SB51 open"],
]
const CN10_INNER: Row[] = [
  [1, "PC9", "PC9"],
  [3, "PB8", "PB8"],
  [5, "PB9", "PB9"],
  [7, "AVDD"],
  [9, "GND"],
  [11, "PA5", "PA5", undefined, "LD2 through SB21 and R31"],
  [13, "PA6", "PA6"],
  [15, "PA7", "PA7"],
  [17, "PB6", "PB6"],
  [19, "PC7", "PC7"],
  [21, "PA9", "PA9"],
  [23, "PA8", "PA8"],
  [25, "PB10", "PB10"],
  [27, "PB4", "PB4"],
  [29, "PB5", "PB5"],
  [31, "PB3", "PB3", undefined, "SWO of the ST-LINK through SB15"],
  [33, "PA10", "PA10"],
  [35, "PA2", undefined, "USART2_TX", "Open: SB63 joins it to PA2, which SB13 gives to the ST-LINK"],
  [37, "PA3", undefined, "USART2_RX", "Open: SB62 joins it to PA3, which SB14 gives to the ST-LINK"],
]
const CN10_OUTER: Row[] = [
  [2, "PC8", "PC8"],
  [4, "PC6", "PC6"],
  [6, "PC5", "PC5"],
  [8, "U5V", undefined, "5V of CN1", "The USB connector's 5 V, present before +5V"],
  [10, "NC"],
  [12, "PA12", "PA12"],
  [14, "PA11", "PA11"],
  [16, "PB12", "PB12"],
  [18, "PB11", "PB11"],
  [20, "GND"],
  [22, "PB2", "PB2"],
  [24, "PB1", "PB1"],
  [26, "PB15", "PB15"],
  [28, "PB14", "PB14"],
  [30, "PB13", "PB13"],
  [32, "AGND"],
  [34, "PC4", "PC4"],
  [36, "NC"],
  [38, "NC"],
]
const CN6: Row[] = [
  [1, "NC"],
  [2, "IOREF", undefined, "3.3V ref"],
  [3, "RESET", "NRST", "RESET"],
  [4, "+3V3", undefined, "3.3V in/out"],
  [5, "+5V", undefined, "5V out"],
  [6, "GND"],
  [7, "GND"],
  [8, "VIN", undefined, "Power in"],
]
const CN8: Row[] = [
  [1, "A0", "PA0", "ADC12_IN5"],
  [2, "A1", "PA1", "ADC12_IN6"],
  [3, "A2", "PA4", "ADC12_IN9"],
  [4, "A3", "PB0", "ADC12_IN15"],
  [5, "A4", "PC1", "ADC123_IN2", "PB9 (I2C1_SDA) instead with SB46 closed and SB56 open"],
  [6, "A5", "PC0", "ADC123_IN1", "PB8 (I2C1_SCL) instead with SB52 closed and SB51 open"],
]
const CN5: Row[] = [
  [10, "D15", "PB8", "I2C1_SCL"],
  [9, "D14", "PB9", "I2C1_SDA"],
  [8, "AREF", undefined, "AVDD"],
  [7, "GND"],
  [6, "D13", "PA5", "SPI1_SCK", "LD2 through SB21 and R31"],
  [5, "D12", "PA6", "SPI1_MISO"],
  [4, "D11", "PA7", "TIM17_CH1 or SPI1_MOSI"],
  [3, "D10", "PB6", "TIM4_CH1 or SPI1_CS"],
  [2, "D9", "PC7", "TIM3_CH2"],
  [1, "D8", "PA9"],
]
const CN9: Row[] = [
  [8, "D7", "PA8"],
  [7, "D6", "PB10", "TIM2_CH3"],
  [6, "D5", "PB4", "TIM3_CH1"],
  [5, "D4", "PB5"],
  [4, "D3", "PB3", "TIM2_CH2"],
  [3, "D2", "PA10"],
  [2, "D1", undefined, "USART2_TX", "Open: SB63 joins it to PA2, which SB13 gives to the ST-LINK"],
  [1, "D0", undefined, "USART2_RX", "Open: SB62 joins it to PA3, which SB14 gives to the ST-LINK"],
]

const BEHIND_AN_OPEN_BRIDGE = /^(D0|D1|PA2|PA3)$/

function kindOf(label: string, mcu?: string): PinKind {
  if (label === "GND" || label === "AGND") return "gnd"
  if (/^(\+3V3|\+5V|VDD|AVDD|AREF|IOREF|VBAT|VIN|E5V|U5V)$/.test(label)) return "power"
  if (/^A\d$/.test(label)) return "analog"
  return mcu || label === "BOOT0" || BEHIND_AN_OPEN_BRIDGE.test(label) ? "digital" : "nc"
}

const column = (connector: string, side: Side, labelAt: Side, rows: Row[]): BoardPin[] => rows.map(([pin, label, mcu, fn, note]) => ({
  id: `${connector}-${pin}`,
  label,
  side,
  labelAt,
  kind: kindOf(label, mcu),
  mcu,
  fn,
  connector,
  connectorPin: pin,
  note,
  printed: true,
}))

const pins: BoardPin[] = [
  { id: "VCP-TX", label: "TX", side: "top", labelAt: "left", kind: "digital", mcu: "PA2", signal: "STLK_RX", fn: "USART2_TX", note: "Target to host: what the board sends to the PC over the ST-LINK's USB. A terminal's RX here is the PC listening", hostSerial: "in", printed: true },
  { id: "VCP-RX", label: "RX", side: "top", labelAt: "right", kind: "digital", mcu: "PA3", signal: "STLK_TX", fn: "USART2_RX", note: "Host to target: the ST-LINK's TX, high while idle. A terminal's TX here is the PC typing over USB", hostSerial: "out", hostDriver: "$stlinktx", hostChip: "ST-LINK", printed: true },
  ...column("CN7", "left", "right", CN7_OUTER),
  ...column("CN7", "left", "right", CN7_INNER),
  ...column("CN10", "right", "left", CN10_INNER),
  ...column("CN10", "right", "left", CN10_OUTER),
  ...column("CN6", "left", "right", CN6),
  ...column("CN8", "left", "right", CN8),
  ...column("CN5", "right", "left", CN5),
  ...column("CN9", "right", "left", CN9),
  ...column("CN11", "right", "left", [[1, "GND"], [2, "GND"]]),
  ...column("CN12", "left", "right", [[1, "GND"], [2, "GND"]]),
]

const parts: BoardPart[] = [
  { type: "usb", id: "USB", label: "CN1 USB", side: "top", connector: "mini-b", mouth: 1.5, initial: { on: true } },
  { type: "button", id: "B1", label: "USER", mcu: "PC13", pin: "CN7-23", printed: true },
  { type: "button", id: "RESET", label: "RESET", mcu: "NRST", pin: "CN6-3", printed: true },
  { type: "led", id: "LD2", label: "LD2", color: LED_COLORS.green.css, mcu: "PA5", pin: "CN5-6", printed: true },
  { type: "led", id: "LD3", label: "LD3", color: LED_COLORS.red.css, printed: true },
  { type: "switch", id: "JP5", label: "JP5: +5V from U5V, the USB (on, as shipped), or from E5V and VIN (off)", initial: { on: true } },
  { type: "switch", id: "JP6", label: "JP6 (IDD): +3V3 ↔ the MCU's VDD (closed as shipped)", initial: { on: true } },
  { type: "switch", id: "SB1", label: "SB1: across T2, the ST-LINK's switch of the USB 5 V (open as shipped)" },
  { type: "switch", id: "SB2", label: "SB2: the 3.3 V regulator's output ↔ +3V3 (closed as shipped)", initial: { on: true } },
]

const bridge = (key: string, label: string): PropField => ({ key, label: `${label} (bottom)`, type: "select", options: [{ value: "closed", label: "Closed" }, { value: "open", label: "Open" }] })
const asShipped = { sb13: "closed", sb62: "open", a4a5: "adc", sb21: "closed", sb17: "closed", sb45: "closed", sb57: "closed" }
const fields: PropField[] = [
  bridge("sb13", "SB13, SB14: USART2 to the ST-LINK"),
  bridge("sb62", "SB62, SB63: USART2 to D0 and D1"),
  { key: "a4a5", label: "SB51, SB56 or SB46, SB52: A4 and A5 (bottom)", type: "select", options: [{ value: "adc", label: "PC1 and PC0" }, { value: "i2c", label: "PB9 and PB8" }] },
  bridge("sb21", "SB21: LD2 to D13"),
  bridge("sb17", "SB17: B1 to PC13"),
  bridge("sb45", "SB45: VBAT to VDD"),
  bridge("sb57", "SB57: AVDD to VDD"),
]
const CLOSED_OHMS = 1e-3
const OPEN_OHMS = 1e12
const link = (name: string, a: string, b: string, key: keyof typeof asShipped, closedAt = "closed"): ModelElement =>
  ({ kind: "R", a, b, value: (props) => (props[key] === closedAt ? CLOSED_OHMS : OPEN_OHMS), label: name })

const nodesOf = (test: (pin: BoardPin) => boolean) => pins.filter(test).map(({ id }) => id)
const joined = (label: string): ModelElement => ({ kind: "SHORT", nodes: nodesOf((pin) => pin.label === label) })

const GND = "CN6-6"
const V3V3 = "CN6-4"
const V5 = "CN6-5"
const VIN = "CN6-8"
const VDD = "CN7-5"
const VBAT = "CN7-33"
const AVDD = "CN5-8"
const E5V = "CN7-6"
const U5V = "CN10-8"
const NRST = "CN6-3"
const BOOT0 = "CN7-7"
const PC13 = "CN7-23"
const D13 = "CN5-6"

const USB_PORT = { volts: 5, limitAmps: 0.5 }
const LD1117S50 = { volts: 5, dropout: 0.985, rdrop: 0.14, limitAmps: 0.95, quiescentAmps: 5e-3, atInputVolts: 9.5, inputMax: 15 }
const LD39050PU33 = { volts: 3.3, rdrop: 0.4, limitAmps: 0.8, quiescentAmps: 20e-6, atInputVolts: 4.3, inputMax: 7 }
const LD3985M33 = { volts: 3.3, rdrop: 0.4, limitAmps: 0.55, quiescentAmps: 85e-6, atInputVolts: 3.8, inputMax: 6 }
const STPS2L30A = { vf: 0.251, emission: 1, rs: 0.031 }
const BAT60J = { vf: 0.28, emission: 1, rs: 0.132 }
const STS9P3LLH6_ON_OHMS = 0.018
const ST_LINK_PIN_OHMS = 40
const ST_LINK_PULL_UP_OHMS = 40e3
const burnsOpenAbove = (voltage: number): { limits: Limits } => ({ limits: { voltage, fail: "open", fatal: false } })

const sharedByBridges = new Set(["PC0", "PC1"])
const byMcu = new Map<string, string[]>()
for (const { id, mcu, hostSerial } of pins) if (mcu && mcu !== "NRST" && !hostSerial) byMcu.set(mcu, [...(byMcu.get(mcu) ?? []), id])
const headerNode = (mcu: string) => byMcu.get(mcu)![0]
const pads = ["$PA2", "$PA3", ...[...byMcu.keys()].map((mcu) => (sharedByBridges.has(mcu) ? `$${mcu}` : headerNode(mcu)))]

const model: ModelElement[] = [
  { kind: "SHORT", nodes: nodesOf((pin) => pin.kind === "gnd") },
  { kind: "GND", node: GND },
  { kind: "SHORT", nodes: nodesOf((pin) => pin.label === "+3V3" || pin.label === "IOREF") },
  { kind: "SHORT", nodes: [AVDD, "CN10-7"] },
  ...["+5V", "VIN", "RESET"].map(joined),
  ...[...byMcu.values()].filter((nodes) => nodes.length > 1).map((nodes): ModelElement => ({ kind: "SHORT", nodes })),
  { kind: "SHORT", nodes: ["CN9-2", "CN10-35"] },
  { kind: "SHORT", nodes: ["CN9-1", "CN10-37"] },

  { kind: "V", plus: "$usb", minus: GND, value: USB_PORT.volts },
  { kind: "SW", a: "$usb", b: "$cable", part: "USB", closed: "on" },
  { kind: "REG", in: "$cable", out: U5V, gnd: GND, value: USB_PORT.volts, dropout: 0, imax: USB_PORT.limitAmps, label: "USB port" },
  { kind: "R", a: U5V, b: "$usb5v", value: STS9P3LLH6_ON_OHMS, label: "T2" },
  { kind: "SW", a: U5V, b: "$usb5v", part: "SB1", closed: "on" },
  { kind: "SW", a: "$usb5v", b: V5, part: "JP5", closed: "on" },
  { kind: "SW", a: E5V, b: V5, part: "JP5", closed: "off" },
  { kind: "REG", in: VIN, out: "$vin5v", gnd: GND, value: LD1117S50.volts, dropout: LD1117S50.dropout, rdrop: LD1117S50.rdrop, imax: LD1117S50.limitAmps, gq: LD1117S50.quiescentAmps / LD1117S50.atInputVolts, ...burnsOpenAbove(LD1117S50.inputMax), label: "U3 LD1117S50" },
  { kind: "D", anode: "$vin5v", cathode: E5V, ...STPS2L30A, label: "D4 STPS2L30A" },
  { kind: "R", a: E5V, b: GND, value: 2.7e3 + 4.7e3, label: "R7 + R4" },
  { kind: "REG", in: V5, out: "$u4", gnd: GND, value: LD39050PU33.volts, rdrop: LD39050PU33.rdrop, imax: LD39050PU33.limitAmps, gq: LD39050PU33.quiescentAmps / LD39050PU33.atInputVolts, ...burnsOpenAbove(LD39050PU33.inputMax), label: "U4 LD39050PU33" },
  { kind: "SW", a: "$u4", b: V3V3, part: "SB2", closed: "on" },
  { kind: "R", a: V3V3, b: GND, value: 4.7e3 + 4.7e3, label: "R23 + R27" },
  { kind: "SW", a: V3V3, b: VDD, part: "JP6", closed: "on" },
  link("SB45", VDD, VBAT, "sb45"),
  link("SB57", VDD, AVDD, "sb57"),
  { kind: "R", a: V5, b: "$ld3", value: 1e3, label: "R32" },
  { kind: "D", anode: "$ld3", cathode: GND, vf: LED_COLORS.red.vf, part: "LD3" },

  { kind: "D", anode: U5V, cathode: "$u1in", ...BAT60J, label: "D2 BAT60J" },
  { kind: "D", anode: E5V, cathode: "$u1in", ...BAT60J, label: "D3 BAT60J" },
  { kind: "REG", in: "$u1in", out: "$stlink3v3", gnd: GND, value: LD3985M33.volts, rdrop: LD3985M33.rdrop, imax: LD3985M33.limitAmps, gq: LD3985M33.quiescentAmps / LD3985M33.atInputVolts, ...burnsOpenAbove(LD3985M33.inputMax), label: "U1 LD3985M33" },
  { kind: "GPIO", node: "$stlinktx", vddNode: "$stlink3v3", drive: { ohms: ST_LINK_PIN_OHMS } },
  { kind: "R", a: "$stlinktx", b: "VCP-RX", value: 1 },
  { kind: "R", a: "$stlink3v3", b: "VCP-TX", value: ST_LINK_PULL_UP_OHMS },
  link("SB13", "$PA2", "VCP-TX", "sb13"),
  link("SB14", "$PA3", "VCP-RX", "sb13"),
  link("SB63", "$PA2", "CN9-2", "sb62"),
  link("SB62", "$PA3", "CN9-1", "sb62"),
  link("SB56", "$PC1", "CN8-5", "a4a5", "adc"),
  link("SB51", "$PC0", "CN8-6", "a4a5", "adc"),
  link("SB46", headerNode("PB9"), "CN8-5", "a4a5", "i2c"),
  link("SB52", headerNode("PB8"), "CN8-6", "a4a5", "i2c"),

  { kind: "R", a: BOOT0, b: GND, value: 10e3, label: "R33" },
  { kind: "SW", a: NRST, b: GND, part: "RESET", closed: "pressed" },
  { kind: "C", a: NRST, b: GND, value: 100e-9, label: "C14" },
  link("SB17", "$b1", PC13, "sb17"),
  { kind: "R", a: VDD, b: "$b1", value: 4.7e3, label: "R30" },
  { kind: "SW", a: "$b1", b: GND, part: "B1", closed: "pressed" },
  { kind: "C", a: "$b1", b: "$c15", value: 100e-9, label: "C15" },
  { kind: "R", a: "$c15", b: GND, value: 100, label: "R29" },
  link("SB21", D13, "$r31", "sb21"),
  { kind: "R", a: "$r31", b: "$ld2", value: 510, label: "R31" },
  { kind: "D", anode: "$ld2", cathode: GND, vf: LED_COLORS.green.vf, part: "LD2" },

  ...mcuModel(STM32L476RG, { vdd: VDD, gnd: GND, nrst: NRST, pads }),
]

export const nucleoL476rg: ComponentDef = boardDef(layout, {
  id: "nucleo-l476rg",
  name: "Nucleo-L476RG",
  board: { vendor: "STMicroelectronics", mcu: "STM32L476RG", mhz: 80, volts: 3.3, tags: ["ST-LINK"], photo: "nucleo-l476rg.webp", core: "Cortex-M4F", memory: "1 MB / 128 KB", onBoard: ["ST-LINK", "LED", "user button"], alias: "Nucleo-64", printed: "MB1136" },
  description: "STM32L476RG",
  keywords: ["STM32", "STM32L4", "STM32L476RG", "STM32L476RGT6", "NUCLEO-L476RG", "Nucleo", "Nucleo-64", "MB1136", "ST-LINK", "Cortex-M4"],
  category: "boards",
  icon: BoardIcon,
  prefix: "U",
  defaults: asShipped,
  fields,
  headers: {
    CN5: vertical(count(10, 1)),
    CN6: vertical(count(1, 8)),
    CN7: vertical(count(1, 37, 2), count(2, 38, 2)),
    CN8: vertical(count(1, 6)),
    CN9: vertical(count(8, 1)),
    CN10: vertical(count(1, 37, 2), count(2, 38, 2)),
    CN11: vertical([2, 1]),
    CN12: vertical([2, 1]),
  },
  soon: ["ST-LINK/V2-1 with SWD", "LD1 COM"],
  pins,
  parts,
  model,
  hideIdle: true,
  pinsAreSockets: true,
  chip: STM32L476RG.id,
  mcuPower: VDD,
  mcuReset: NRST,
  mcuBoot0: BOOT0,
  mcuVbat: VBAT,
  mcuVref: AVDD,
  mcuVdda: AVDD,
  mcuClocks: { hse: null, lse: { hz: 32768, kind: "crystal", startup: 2 } },
  info: {
    "Virtual COM port": "USART2 on PA2/PA3",
    "User LED": "LD2 on PA5, active high",
    "User button": "B1 on PC13, active low",
    "Solder bridges": "SB1, SB2 on top, others below",
  },
})

export const defs: ComponentDef[] = [nucleoL476rg]

const test = "tests/sim/nucleo-l476rg.test.ts"
const peripheralTest = "tests/firmware/stm32l476.test.ts"
const RECORDS: Record<string, Datasheet> = {
  "nucleo-l476rg": {
    maker: "STMicroelectronics",
    docs: [DOCS["st-um1724"], DOCS["st-mb1136-sch"], DOCS["st-ds10198"], DOCS["st-rm0351"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { max: 80e6 }, cite: { doc: "st-ds10198", page: 1, at: "Features" } },
      { kind: "flash", value: { typ: 1048576 }, cite: { doc: "st-ds10198", page: 15, at: "Table 2" } },
      { kind: "ram", value: { typ: 131072 }, cite: { doc: "st-ds10198", page: 1, at: "Features" } },
      { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 4 }, cite: { page: 53, at: "Table 23" }, limitCite: { doc: "st-ds10198", page: 111, at: "Table 20" } },
      { kind: "input", value: { min: 7, max: 12 }, cite: { page: 22, at: "Table 7 VIN" } },
      { kind: "ioPins", value: { typ: 51 }, cite: { doc: "st-ds10198", page: 16, at: "Table 2" } },
    ],
    modelled: [
      { what: "MSI and 80 MHz PLL", test },
      { what: "Header pins and solder bridges", test },
      { what: "Green LED LD2 on PA5", test },
      { what: "USER and RESET buttons", test },
      { what: "USB, VIN and E5V supply, JP5, JP6", test },
      { what: "ST-LINK virtual COM port", test },
      { what: "ADC1 scanning and TIM2 PWM", test },
      { what: "I²C1 EEPROM and SPI1 loopback", test },
      { what: "DMA1 and DMA2 channels", test: peripheralTest },
      { what: "Simultaneous ADC1 and ADC2 sampling", test: peripheralTest },
      { what: "DAC outputs on PA4/PA5", test: peripheralTest },
      { what: "Flash page erase and programming", test: peripheralTest },
    ],
    notModelled: [
      { what: "ST-LINK debug and SWD protocol" }, { what: "ST-LINK lamp LD1" },
      { what: "JP1 and the USB current request" }, { what: "Target USB and SDMMC" },
      { what: "ADC differential and interleaved modes" }, { what: "Analog comparator and op-amp blocks" },
      { what: "Flash option programming and ECC" }, { what: "Regulator thermal shutdown" },
    ],
  },
}
for (const def of defs) def.datasheet ??= RECORDS[def.id]
