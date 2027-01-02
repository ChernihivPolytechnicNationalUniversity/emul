import { boardDef, count, vertical, type BoardPart, type BoardPin } from "../boards/board-def"
import layout from "../boards/nodemcu-devkit"
import { ESP8266EX } from "@/mcu/esp8266/chip"
import { DOCS } from "../datasheets/docs"
import { BoardIcon } from "../icons"
import type { ComponentDef, Datasheet, ModelElement, PinKind } from "../types"
import { LED_COLORS } from "./basic"
import { espSerial, espUsb, S8050 } from "./esp-board"
import { ESP_RAM_BYTES, espMcuModel, moduleLed } from "./esp-12e"
import { ncp1117Element } from "./power-ics"
import { schottky1n5819 } from "./schottky-1n5819"

type Row = { label: string; kind?: PinKind; mcu?: string; fn?: string; note?: string }

const J1: Row[] = [
  { label: "A0", note: "0–3.2 V: through 220 kΩ (R13) and 100 kΩ (R14) to the chip's 0–1 V ADC" },
  { label: "RSV", mcu: "ADC0", note: "The ADC pin itself, 0–1 V, behind the A0 divider" },
  { label: "RSV", kind: "nc", note: "Not connected" },
  { label: "SD3", mcu: "GPIO10", fn: "SPIWP", note: "Shared with the module's flash" },
  { label: "SD2", mcu: "GPIO9", fn: "SPIHD", note: "Shared with the module's flash" },
  { label: "SD1", mcu: "GPIO8", fn: "SPIMOSI", note: "The module's flash: leave it alone" },
  { label: "CMD", mcu: "GPIO11", fn: "SPICS0", note: "The module's flash: leave it alone" },
  { label: "SD0", mcu: "GPIO7", fn: "SPIMISO", note: "The module's flash: leave it alone" },
  { label: "CLK", mcu: "GPIO6", fn: "SPICLK", note: "The module's flash: leave it alone" },
  { label: "GND" },
  { label: "3V3", note: "The NCP1117's 3.3 V output" },
  { label: "EN", note: "CHIP_EN, 12 kΩ (R3) to 3V3: low turns the chip off" },
  { label: "RST", note: "Reset, active low: 12 kΩ (R4) to 3V3, 100 nF (C1) to ground" },
  { label: "GND" },
  { label: "Vin", note: "5 V in, or out from USB through D1" },
]
const J2: Row[] = [
  { label: "D0", mcu: "GPIO16", fn: "WAKE", note: "The blue LED through 470 Ω (R9), lit when low. No interrupts, no PWM hardware" },
  { label: "D1", mcu: "GPIO5", fn: "SCL" },
  { label: "D2", mcu: "GPIO4", fn: "SDA" },
  { label: "D3", mcu: "GPIO0", note: "The FLASH button and a boot pin: 12 kΩ (R1) to 3V3, low at reset waits for an upload" },
  { label: "D4", mcu: "GPIO2", fn: "U1TXD", note: "The module's LED, lit when low, and a boot pin: 12 kΩ (R2) to 3V3, must be high at reset" },
  { label: "3V3", note: "The NCP1117's 3.3 V output" },
  { label: "GND" },
  { label: "D5", mcu: "GPIO14", fn: "HSPICLK" },
  { label: "D6", mcu: "GPIO12", fn: "HSPIMISO" },
  { label: "D7", mcu: "GPIO13", fn: "HSPIMOSI / U0CTS" },
  { label: "D8", mcu: "GPIO15", fn: "HSPICS / U0RTS", note: "A boot pin: 12 kΩ (R5) to ground, must be low at reset" },
  { label: "RX", mcu: "GPIO3", fn: "U0RXD", note: "The CP2102's TXD through 470 Ω (R6)" },
  { label: "TX", mcu: "GPIO1", fn: "U0TXD", note: "The CP2102's RXD" },
  { label: "GND" },
  { label: "3V3", note: "The NCP1117's 3.3 V output" },
]

const kindOf = ({ label, mcu, kind }: Row): PinKind => kind ?? (label === "GND" ? "gnd" : /^(3V3|Vin)$/.test(label) ? "power" : label === "A0" || mcu === "ADC0" ? "analog" : "digital")

const header = (connector: "J1" | "J2", rows: Row[]): BoardPin[] =>
  rows.map((row, i) => ({
    id: `${connector}-${i + 1}`,
    label: row.label,
    side: connector === "J1" ? "left" : "right",
    labelAt: connector === "J1" ? "right" : "left",
    kind: kindOf(row),
    mcu: row.mcu,
    fn: row.fn,
    connector,
    connectorPin: i + 1,
    note: row.note,
    printed: true,
  }))

const pins = [...espSerial("CP2102", 470, 0), ...header("J1", J1), ...header("J2", J2)]

const parts: BoardPart[] = [
  espUsb(),
  { type: "button", id: "RST", label: "RST", printed: true },
  { type: "button", id: "FLASH", label: "FLASH", printed: true },
  { type: "led", id: "LED1", label: "D0", color: LED_COLORS.blue.css, printed: true, pin: "J2-1", mcu: "GPIO16" },
  { type: "led", id: "LED2", label: "D4", color: LED_COLORS.blue.css, printed: true, pin: "J2-5", mcu: "GPIO2" },
]

const byLabel = (label: string) => pins.filter((p) => p.label === label).map((p) => p.id)
const nodeOf = (mcu: string) => pins.find((p) => p.mcu === mcu)!.id
const GND = "J1-10"
const V33 = "J1-11"
const VIN = "J1-15"
const EN = "J1-12"
const RST = "J1-13"
const A0 = "J1-1"
const ADC = "J1-2"

const PULL = 12e3
const SERIES = 470
const VBUS = 5
const CP2102 = { supply: 20e-3, outOhms: 0.7 / 3e-3, pullUp: 3.3 / 25e-6 }

const e = ESP8266EX.electrical
const model: ModelElement[] = [
  { kind: "SHORT", nodes: byLabel("GND") },
  { kind: "GND", node: GND },
  { kind: "SHORT", nodes: byLabel("3V3") },
  { kind: "V", plus: "$vbus", minus: GND, value: VBUS, label: "USB VBUS (the host port)" },
  { kind: "SW", a: "$vbus", b: "$vusb", part: "USB", closed: "on", label: "USB cable" },
  ...schottky1n5819("$vusb", VIN),
  ncp1117Element({ in: VIN, out: V33, gnd: GND }, 3.3, "U4 NCP1117ST33"),
  { kind: "R", a: V33, b: GND, value: 3.3 / CP2102.supply, label: "CP2102 supply" },
  { kind: "GPIO", node: "VCP-RX", vddNode: V33, drive: { ohms: CP2102.outOhms }, label: "CP2102 TXD" },
  { kind: "R", a: "VCP-RX", b: nodeOf("GPIO3"), value: SERIES, label: "R6" },
  { kind: "SHORT", nodes: ["VCP-TX", nodeOf("GPIO1")] },
  { kind: "R", a: V33, b: "VCP-TX", value: CP2102.pullUp, label: "CP2102 RXD pull-up" },
  { kind: "GPIO", node: "$dtr", vddNode: V33, drive: { ohms: CP2102.outOhms }, label: "CP2102 DTR" },
  { kind: "GPIO", node: "$rts", vddNode: V33, drive: { ohms: CP2102.outOhms }, label: "CP2102 RTS" },
  { kind: "R", a: "$dtr", b: "$vt1b", value: PULL, label: "R7" },
  { kind: "R", a: "$rts", b: "$vt2b", value: PULL, label: "R8" },
  { kind: "Q", polarity: "npn", b: "$vt1b", c: RST, e: "$rts", ...S8050, label: "VT1 S8050" },
  { kind: "Q", polarity: "npn", b: "$vt2b", c: nodeOf("GPIO0"), e: "$dtr", ...S8050, label: "VT2 S8050" },
  { kind: "R", a: V33, b: nodeOf("GPIO0"), value: PULL, label: "R1" },
  { kind: "R", a: V33, b: nodeOf("GPIO2"), value: PULL, label: "R2" },
  { kind: "R", a: V33, b: EN, value: PULL, label: "R3" },
  { kind: "R", a: V33, b: RST, value: PULL, label: "R4" },
  { kind: "R", a: nodeOf("GPIO15"), b: GND, value: PULL, label: "R5" },
  { kind: "C", a: RST, b: GND, value: 100e-9, label: "C1" },
  { kind: "C", a: V33, b: GND, value: 100e-6, label: "C2" },
  { kind: "C", a: V33, b: GND, value: 10e-6, label: "C3" },
  { kind: "C", a: V33, b: GND, value: 100e-9, label: "C4" },
  { kind: "C", a: V33, b: GND, value: 10e-6, label: "C8" },
  { kind: "C", a: "$vusb", b: GND, value: 10e-6, label: "C5" },
  { kind: "C", a: "$vusb", b: GND, value: 100e-9, label: "C6" },
  { kind: "C", a: VIN, b: GND, value: 10e-6, label: "C7" },
  { kind: "R", a: RST, b: "$s1", value: SERIES, label: "R11" },
  { kind: "SW", a: "$s1", b: GND, part: "RST", closed: "pressed", label: "S1 RST" },
  { kind: "R", a: nodeOf("GPIO0"), b: "$s2", value: SERIES, label: "R12" },
  { kind: "SW", a: "$s2", b: GND, part: "FLASH", closed: "pressed", label: "S2 FLASH" },
  { kind: "R", a: V33, b: "$led1", value: SERIES, label: "R9" },
  { kind: "D", anode: "$led1", cathode: nodeOf("GPIO16"), vf: LED_COLORS.blue.vf, part: "LED1", label: "LED1" },
  ...moduleLed(V33, nodeOf("GPIO2"), "LED2"),
  { kind: "R", a: A0, b: ADC, value: 220e3, label: "R13" },
  { kind: "R", a: ADC, b: GND, value: 100e3, label: "R14" },
  ...espMcuModel(ESP8266EX, { vdd: V33, gnd: GND, adc: ADC, pads: pins.filter((p) => p.mcu?.startsWith("GPIO")).map((p) => p.id) }),
]

export const nodemcu: ComponentDef = boardDef(layout, {
  id: "nodemcu-devkit",
  name: "NodeMCU",
  board: { vendor: "NodeMCU", mcu: "ESP8266EX", mhz: 80, volts: 3.3, tags: ["breadboard", "Wi-Fi"], core: "Xtensa LX106", memory: "4 MB / 80 KB", photo: "nodemcu-devkit.webp", onBoard: ["USB serial"] },
  description: "NodeMCU DevKit 1.0 board, ESP8266",
  keywords: ["NodeMCU", "ESP8266", "ESP8266EX", "ESP-12E", "DevKit", "Amica", "CP2102", "Wi-Fi", "WiFi", "Espressif", "Arduino", "Lua", "IoT"],
  category: "boards",
  icon: BoardIcon,
  prefix: "U",
  headers: { J1: vertical(count(1, 15)), J2: vertical(count(1, 15)) },
  pins,
  parts,
  model,
  hideIdle: true,
  pinsAreSockets: true,
  chip: ESP8266EX.id,
  radios: ["wifi"],
  mcuPower: V33,
  mcuReset: RST,
  mcuEnable: EN,
  mcuClocks: { hse: null, lse: null },
  info: {
    Power: "USB, or 5 V Vin",
    "USB serial": "CP2102 on RX/TX",
    "Boot pins": "D3, D4 high, D8 low",
    "Analog input": "A0, 0–3.2 V",
  },
})

export const defs: ComponentDef[] = [nodemcu]

const RECORDS: Record<string, Datasheet> = {
  "nodemcu-devkit": {
    maker: "NodeMCU",
    docs: [DOCS["nodemcu-devkit-manual"], DOCS["nodemcu-devkit-sch"], DOCS["ai-thinker-esp-12e"], DOCS["espressif-esp8266ex"], DOCS["silabs-cp2102"], DOCS["arduino-esp8266-ld"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { typ: 80e6 }, cite: { doc: "ai-thinker-esp-12e", page: 11, at: "§4.1" } },
      { kind: "flash", value: { typ: ESP8266EX.flash.bytes }, cite: { doc: "ai-thinker-esp-12e", page: 11, at: "§4.2.2" } },
      { kind: "ram", value: { typ: ESP_RAM_BYTES }, cite: { doc: "arduino-esp8266-ld", at: "dram0_0_seg" } },
      { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 3.6 }, cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" }, limitCite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
      { kind: "input", value: { typ: 5, max: 5 }, cite: { doc: "nodemcu-devkit-manual", page: 2, at: "Item 8" } },
      { kind: "ioPins", value: { typ: 11 }, cite: { doc: "nodemcu-devkit-sch", page: 5 } },
      { kind: "pinCurrent", value: { max: e.pinCurrentMax }, per: "pin", cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
    ],
    modelled: [
      { what: "Sketch runs through vendor SDK", test: "tests/chips/esp8266.test.ts" },
      { what: "Wi-Fi joins the bench router", test: "tests/boards/board-wifi.test.ts" },
      { what: "Boot pins, RST, EN, FLASH", cite: { doc: "nodemcu-devkit-sch", page: 6 }, test: "tests/boards/nodemcu.test.ts" },
      { what: "CP2102 serial, DTR/RTS reset", cite: { doc: "nodemcu-devkit-sch", page: 3 }, test: "tests/boards/nodemcu.test.ts" },
      { what: "Watchdog, restart and deep sleep", test: "tests/chips/esp8266.test.ts" },
      { what: "A0 through its divider", cite: { doc: "nodemcu-devkit-sch", page: 7 }, test: "tests/boards/nodemcu.test.ts" },
      { what: "D1, NCP1117 and both LEDs", cite: { doc: "nodemcu-devkit-sch", page: 4 }, test: "tests/boards/nodemcu.test.ts" },
    ],
    notModelled: [{ what: "No uploads over USB" }, { what: "No flash bus on GPIO6–GPIO11" }, { what: "Instruction timing is approximate" }, { what: "No current peaks on transmit" }, { what: "No I²S slave mode" }],
  },
}
for (const def of defs) def.datasheet ??= RECORDS[def.id]
