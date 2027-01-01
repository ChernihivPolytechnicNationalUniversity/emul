import { boardDef, vertical, type BoardPart, type BoardPin } from "../boards/board-def"
import layout from "../boards/d1-mini"
import { ESP8266EX } from "@/mcu/esp8266/chip"
import { DOCS } from "../datasheets/docs"
import { BoardIcon } from "../icons"
import type { ComponentDef, PinKind } from "../types"
import { LED_COLORS } from "./basic"
import { ESP_RAM_BYTES } from "./esp-12e"
import { ESP_NOT_MODELLED, espBoardModel, espClaims, espSerial, espUsb } from "./esp-board"
import { MF_MSMF } from "./polyfuse"
import { schottky1n5819 } from "./schottky-1n5819"

type Row = { label: string; mcu?: string; fn?: string; note?: string }
const LEFT: Row[] = [
  { label: "RST", note: "Reset, active low: 12 kΩ to 3V3, 100 nF to ground" },
  { label: "A0", note: "0–3.2 V: through 220 kΩ and 100 kΩ to the chip's 0–1 V ADC" },
  { label: "D0", mcu: "GPIO16", fn: "WAKE", note: "Wire it to RST to wake from deep sleep. No interrupts, no PWM hardware" },
  { label: "D5", mcu: "GPIO14", fn: "HSPICLK" },
  { label: "D6", mcu: "GPIO12", fn: "HSPIMISO" },
  { label: "D7", mcu: "GPIO13", fn: "HSPIMOSI / U0CTS" },
  { label: "D8", mcu: "GPIO15", fn: "HSPICS / U0RTS", note: "A boot pin: 12 kΩ to ground, must be low at reset" },
  { label: "3V3", note: "The ME6211's 3.3 V output" },
]
const RIGHT: Row[] = [
  { label: "TX", mcu: "GPIO1", fn: "U0TXD", note: "The CH340C's RXD through 470 Ω" },
  { label: "RX", mcu: "GPIO3", fn: "U0RXD", note: "The CH340C's TXD, directly" },
  { label: "D1", mcu: "GPIO5", fn: "SCL" },
  { label: "D2", mcu: "GPIO4", fn: "SDA" },
  { label: "D3", mcu: "GPIO0", note: "A boot pin: 12 kΩ to 3V3, low at reset waits for an upload" },
  { label: "D4", mcu: "GPIO2", fn: "U1TXD", note: "The blue LED, lit when low, and a boot pin: 12 kΩ to 3V3, must be high at reset" },
  { label: "GND" },
  { label: "5V", note: "Out from USB through a Schottky diode and a 0.5 A fuse, or 5 V in" },
]

const kindOf = ({ label }: Row): PinKind => (label === "GND" ? "gnd" : label === "3V3" || label === "5V" ? "power" : label === "A0" ? "analog" : "digital")
const header = (side: "left" | "right", rows: Row[]): BoardPin[] =>
  rows.map((row, i) => ({
    id: `${side === "left" ? "L" : "R"}-${i + 1}`,
    label: row.label,
    side,
    labelAt: side === "left" ? "right" : "left",
    kind: kindOf(row),
    mcu: row.mcu,
    fn: row.fn,
    connector: "P1",
    connectorPin: side === "left" ? i + 1 : 16 - i,
    note: row.note,
    printed: true,
  }))

const pins = [...espSerial("CH340C", 0, 470), ...header("left", LEFT), ...header("right", RIGHT)]

const parts: BoardPart[] = [
  espUsb(),
  { type: "button", id: "RESET", label: "RESET", printed: true },
  { type: "led", id: "LED", label: "D4", color: LED_COLORS.blue.css, printed: true, pin: "R-6", mcu: "GPIO2" },
]

const GND = "R-7"
const V33 = "L-8"
const V5 = "R-8"
const RST = "L-1"
const F1 = MF_MSMF["MF-MSMF050"]
const e = ESP8266EX.electrical

export const d1Mini: ComponentDef = boardDef(layout, {
  id: "d1-mini",
  name: "D1 mini",
  board: { vendor: "LOLIN (WEMOS)", mcu: "ESP8266EX", mhz: 80, volts: 3.3, tags: ["breadboard", "Wi-Fi"], core: "Xtensa LX106", memory: "4 MB / 80 KB", photo: "d1-mini.webp", onBoard: ["USB serial", "LED"] },
  description: "LOLIN D1 mini board, ESP8266",
  keywords: ["D1 mini", "WEMOS", "WeMos", "LOLIN", "ESP8266", "ESP8266EX", "CH340C", "CH340", "Wi-Fi", "WiFi", "Arduino", "IoT"],
  category: "boards",
  icon: BoardIcon,
  prefix: "U",
  headers: { L: vertical(LEFT.map((_, i) => `L-${i + 1}`)), R: vertical(RIGHT.map((_, i) => `R-${i + 1}`)) },
  pins,
  parts,
  model: [
    { kind: "V", plus: "$vbus", minus: GND, value: 5, label: "USB VBUS (the host port)" },
    { kind: "SW", a: "$vbus", b: "$vusb", part: "USB", closed: "on", label: "USB cable" },
    ...schottky1n5819("$vusb", "$fused"),
    { kind: "R", a: "$fused", b: V5, value: F1.rmin, ptc: { hold: F1.hold, trip: F1.trip, at: F1.at, within: F1.within, pd: F1.pd }, limits: { voltage: F1.vmax, current: F1.imax, fail: "open" }, label: "F1" },
    { kind: "REG", in: V5, out: V33, gnd: GND, value: 3.3, rdrop: 1.3, imax: 0.5, limits: { voltage: 6.5, fail: "open" }, label: "U1 ME6211" },
    { kind: "C", a: V5, b: GND, value: 11e-6, label: "5V capacitors" },
    { kind: "C", a: V33, b: GND, value: 11e-6, label: "3V3 capacitors" },
    { kind: "SW", a: RST, b: GND, part: "RESET", closed: "pressed", label: "RESET" },
    ...espBoardModel({ pins, v33: V33, gnd: GND, a0: "L-2", rst: RST, chip: "CH340C", rxOhms: 0, txOhms: 470, pull: 12e3, rstFarads: 100e-9, base: { ohms: 4.7e3, label: "UMH3N" }, ledOhms: 1e3 }),
  ],
  hideIdle: true,
  pinsAreSockets: true,
  chip: ESP8266EX.id,
  radios: ["wifi"],
  mcuPower: V33,
  mcuReset: RST,
  mcuClocks: { hse: null, lse: null },
  info: { Power: "USB, or 5V pin", "USB serial": "CH340C on RX/TX", "Boot pins": "D3, D4 high, D8 low", "Analog input": "A0, 0–3.2 V" },
  datasheet: {
    maker: "LOLIN (WEMOS)",
    docs: [DOCS["lolin-d1-mini"], DOCS["lolin-d1-mini-sch"], DOCS["espressif-esp8266ex"], DOCS["wch-ch340ds1"], DOCS["microne-me6211"], DOCS["arduino-esp8266-ld"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { typ: 80e6 }, cite: { doc: "espressif-esp8266ex", page: 12, at: "§3.1.1" } },
      { kind: "flash", value: { typ: ESP8266EX.flash.bytes }, cite: { doc: "lolin-d1-mini-sch", page: 1 } },
      { kind: "ram", value: { typ: ESP_RAM_BYTES }, cite: { doc: "arduino-esp8266-ld", at: "dram0_0_seg" } },
      { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 3.6 }, cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" }, limitCite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
      { kind: "input", value: { typ: 5, max: 6 }, cite: { doc: "microne-me6211", page: 1 } },
      { kind: "ioPins", value: { typ: 11 }, cite: { doc: "lolin-d1-mini", at: "Technical specs" } },
      { kind: "pinCurrent", value: { max: e.pinCurrentMax }, per: "pin", cite: { doc: "espressif-esp8266ex", page: 24, at: "Table 5-1" } },
    ],
    modelled: [...espClaims("lolin-d1-mini-sch", "tests/boards/esp-boards.test.ts"), { what: "ME6211 and the LED", cite: { doc: "lolin-d1-mini-sch", page: 1 }, test: "tests/boards/esp-boards.test.ts" }],
    notModelled: [...ESP_NOT_MODELLED, { what: "F1 taken for an MF-MSMF050" }, { what: "No sleep jumper" }],
  },
})
export const defs: ComponentDef[] = [d1Mini]
