/**
 * The USB to I²C/SPI adapter a hobbyist buys to be the bus master from the PC: LC Technology's
 * blue "USB conversion module" (LCT-150) on a WCH CH341A, drawn from its photos (emul-kb protocols/
 * research/analyser-adapter-boards.md): a USB-A plug on the left, about 45 × 26 mm of board, a
 * 2×8 header on the right end with, top to bottom, VCC/VCC, GND/SDA, CS0/SCL, CS1/GND, CS2/VCC,
 * SCK/TXD, MOSI/RXD, MISO/GND, and the jumper that picks 3.3 or 5 V for the lines.
 *
 * Plugged in, the Bus tab's Send… drives it (src/sim/ch341.ts): I²C transfers at 20–750 kHz
 * with the chip's own weak pull-ups on SDA and SCL (100–500 µA, about 25 kΩ: an I²C bus wants
 * its own 4.7 kΩ), SPI in mode 0. The UART pins of its other mode are drawn and not modelled.
 */
import { UsbI2cIcon } from "../icons"
import { DOCS } from "../datasheets/docs"
import type { BodyShape, ComponentDef, ModelElement, PartDef, PinDef } from "../types"

const mm = (v: number) => Math.round((v / 2.54) * 100) / 100

/** The plug past the board's left end, the board, the header's columns at its right end. */
const PLUG = 6
const BOARD_W = mm(45)
const W = Math.ceil(PLUG + BOARD_W) + 2
const H = 10
/** The header's two columns, drawn four cells apart (the real pitch is one) so each pin keeps its printed name beside it. */
const INNER_X = W - 4
const OUTER_X = W

const ROWS: [inner: string, outer: string][] = [
  ["VCC", "VCC2"],
  ["GND", "SDA"],
  ["CS0", "SCL"],
  ["CS1", "GND2"],
  ["CS2", "VCC3"],
  ["SCK", "TXD"],
  ["MOSI", "RXD"],
  ["MISO", "GND3"],
]

/** The CH341's pull-ups on SDA and SCL (and its inputs): 200 µA typical at 5 V (§6.2 IUP), about 25 kΩ. */
const PULL_UP = 5 / 200e-6
/** An output's drive: VOH VCC − 0.6 V at 4 mA (§6.2), ≈ 150 Ω. */
const OUT_OHMS = 0.6 / 4e-3

const NOTES: Record<string, string> = {
  VCC: "The lines' supply, 3.3 or 5 V by the jumper: may feed the target",
  GND: "Ground: tie it to the target's",
  SDA: "I²C data, open drain with the chip's weak pull-up (≈25 kΩ): add 4.7 kΩ for a real bus",
  SCL: "I²C clock, open drain with the chip's weak pull-up (≈25 kΩ)",
  CS0: "SPI chip select 0, active low",
  CS1: "SPI chip select 1, active low",
  CS2: "SPI chip select 2, active low",
  SCK: "SPI clock (mode 0: idles low, data read on the rising edge)",
  MOSI: "SPI data out (master out, slave in)",
  MISO: "SPI data in (master in, slave out), pulled up",
  TXD: "UART transmit, in the jumper's UART mode only: not modelled",
  RXD: "UART receive, in the jumper's UART mode only: not modelled",
}

function pins(): PinDef[] {
  const out: PinDef[] = []
  ROWS.forEach(([inner, outer], row) => {
    for (const [id, isOuter] of [
      [inner, false],
      [outer, true],
    ] as const) {
      // GND2, VCC3: more pins of the same name; CS0–CS2 keep their number.
      const base = /^(GND|VCC)\d$/.test(id) ? id.slice(0, 3) : id
      const kind = base === "GND" ? "gnd" : base === "VCC" ? "power" : "digital"
      out.push({
        id,
        label: base,
        x: isOuter ? OUTER_X : INNER_X,
        y: row + 1,
        side: isOuter ? "right" : "left",
        labelAt: isOuter ? "left" : "right",
        kind,
        stub: 1,
        connector: "2×8 header",
        connectorPin: row * 2 + (isOuter ? 2 : 1),
        note: NOTES[base] ?? NOTES[id] ?? "",
        ...(id === "SDA" ? { bus: { protocol: "i2c" as const, role: "sda" as const } } : id === "SCL" ? { bus: { protocol: "i2c" as const, role: "scl" as const } } : {}),
        ...(id === "SCK" ? { bus: { protocol: "spi" as const, role: "sck" as const } } : id === "MOSI" ? { bus: { protocol: "spi" as const, role: "mosi" as const } } : id === "MISO" ? { bus: { protocol: "spi" as const, role: "miso" as const } } : {}),
      })
    }
  })
  return out
}

function body(): BodyShape[] {
  const top = (H - mm(26)) / 2
  return [
    // The USB-A plug's shell past the board's end, with its two windows.
    { type: "rect", x: 0, y: H / 2 - mm(12) / 2, w: PLUG, h: mm(12), rx: 0.1, fill: "connector" },
    { type: "rect", x: 1, y: H / 2 - 0.75, w: 0.5, h: 0.4, fill: "board" },
    { type: "rect", x: 1, y: H / 2 + 0.35, w: 0.5, h: 0.4, fill: "board" },
    { type: "rect", x: PLUG, y: top, w: W - PLUG - 0.5, h: mm(26), rx: 0.2, fill: "board" },
    // The CH341A (SOP-28, 18 × 7.5 mm) above its 12 MHz crystal; the AMS1117 by the plug.
    { type: "rect", x: PLUG + 2.6, y: top + 1.2, w: mm(18), h: mm(7.5), rx: 0.08, fill: "chip" },
    { type: "text", x: PLUG + 2.6 + mm(18) / 2, y: top + 1.2 + mm(7.5) / 2 + 0.12, text: "CH341A", size: 0.38, inverse: true },
    { type: "rect", x: PLUG + 3.2, y: top + 5.4, w: mm(11), h: mm(4.6), rx: mm(4.6) / 2, fill: "connector" },
    { type: "rect", x: PLUG + 0.6, y: top + 5.6, w: mm(6.5), h: mm(3.5), rx: 0.08, fill: "chip" },
    { type: "text", x: PLUG + W / 2 - 3, y: top - 0.3, text: "{ref}", size: 0.3, muted: true },
  ]
}

function parts(): PartDef[] {
  const x = PLUG + 1.6
  const y = H - 1.6
  return [
    { type: "usb", id: "USB", label: "USB", x: 0, y: H / 2, side: "left", initial: { on: true } },
    { type: "led", id: "PWR", label: "PWR", x: PLUG + 9.6, y: 1.1, color: "blue" },
    { type: "led", id: "ACT", label: "ACT", x: PLUG + 10.8, y: 1.1, color: "red" },
    // The voltage jumper: up 5 V, down 3.3 V (as hpaluch sets it for 3.3 V parts).
    { type: "switch", id: "VIO", label: "Voltage jumper: 5V (up) or 3V3 (down)", x, y, span: 1, throws: { on: { x, y: y - 1 }, off: { x, y: y + 1 } }, initial: { on: false } },
  ]
}

function model(): ModelElement[] {
  const els: ModelElement[] = [
    { kind: "GND", node: "GND" },
    { kind: "SHORT", nodes: ["GND", "GND2", "GND3"] },
    { kind: "SHORT", nodes: ["VCC", "VCC2", "VCC3"] },
    { kind: "V", plus: "$vbus", minus: "GND", value: 5, label: "USB VBUS (the PC's port)" },
    { kind: "SW", a: "$vbus", b: "$5v", part: "USB", closed: "on", label: "USB plug" },
    { kind: "REG", in: "$5v", out: "$3v3", gnd: "GND", value: 3.3, dropout: 1.1, imax: 0.8, label: "AMS1117-3.3" },
    { kind: "SW", a: "$5v", b: "VCC", part: "VIO", closed: "on", label: "Voltage jumper on 5V" },
    { kind: "SW", a: "$3v3", b: "VCC", part: "VIO", closed: "off", label: "Voltage jumper on 3V3" },
    { kind: "R", a: "VCC", b: "GND", value: 5 / 12e-3, label: "CH341A supply (12 mA typical)" },
    { kind: "R", a: "$5v", b: "$pwrk", value: 1e3, label: "PWR LED resistor" },
    { kind: "D", anode: "$pwrk", cathode: "GND", vf: 2.9, part: "PWR", label: "PWR LED" },
    { kind: "R", a: "VCC", b: "SDA", value: PULL_UP, label: "CH341A SDA pull-up" },
    { kind: "R", a: "VCC", b: "SCL", value: PULL_UP, label: "CH341A SCL pull-up" },
    { kind: "R", a: "VCC", b: "MISO", value: PULL_UP, label: "CH341A MISO pull-up" },
  ]
  for (const node of ["SDA", "SCL", "SCK", "MOSI", "CS0", "CS1", "CS2"]) els.push({ kind: "GPIO", node, vddNode: "VCC", drive: { ohms: OUT_OHMS }, limits: { voltage: 5.5, fail: "open" }, label: `CH341A ${node}` })
  return els
}

const TEST = "tests/sim/ch341a.test.ts"

export const CH341A: ComponentDef = {
  id: "usb-i2c-spi-ch341a",
  name: "CH341A USB-I²C/SPI adapter",
  description: "The PC as bus master",
  keywords: ["CH341A", "CH341", "WCH", "LCT-150", "USB I2C", "USB SPI", "I2C adapter", "SPI adapter", "Bus Pirate", "i2c-tools", "master"],
  category: "instruments",
  icon: UsbI2cIcon,
  prefix: "U",
  width: W,
  height: H,
  body: body(),
  pins: pins(),
  parts: parts(),
  model: model(),
  hideIdle: true,
  datasheet: {
    maker: "WCH",
    docs: [DOCS["wch-ch341ds1"], DOCS["hpaluch-lc-ch341a"]],
    specs: [],
    characteristics: [
      { kind: "busClock", value: { min: 20e3, max: 750e3 }, cite: { at: "§5.4 I2C speed: 20/100/400/750 kHz" } },
      { kind: "inputHigh", value: { min: 2.0 }, cite: { at: "§6.2 VIH" } },
      { kind: "inputLow", value: { max: 0.7 }, cite: { at: "§6.2 VIL" } },
      { kind: "supply", value: { min: 3.3, max: 5 }, cite: { at: "§6.2 VCC" } },
    ],
    modelled: [
      { what: "I²C writes, reads, repeated START", test: TEST },
      { what: "ACK and NACK reported", test: TEST },
      { what: "Clock stretching waited out", test: TEST },
      { what: "SPI mode 0, CS low", test: TEST },
      { what: "Weak pull-ups, voltage jumper" },
    ],
    notModelled: [{ what: "UART mode not modelled" }, { what: "No 10-bit addresses" }, { what: "SPI modes 1–3 absent" }, { what: "USB packet gaps simplified" }],
  },
}

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = [CH341A]
