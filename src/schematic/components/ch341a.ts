/**
 * The USB to I²C/SPI adapter a hobbyist buys to be the bus master from the PC: LC Technology's
 * blue "USB conversion module" (LCT-150) on a WCH CH341A: a USB-A plug on the left, a
 * 2×8 header on the right end with, top to bottom, VCC/VCC, GND/SDA, CS0/SCL, CS1/GND, CS2/VCC,
 * SCK/TXD, MOSI/RXD, MISO/GND, and the jumper that picks 3.3 or 5 V for the lines.
 * src/schematic/boards/modules places its parts.
 *
 * Plugged in, the Bus tab's Send… drives it (src/sim/ch341.ts): I²C transfers at 20–750 kHz
 * with the chip's own weak pull-ups on SDA and SCL (100–500 µA, about 25 kΩ: an I²C bus wants
 * its own 4.7 kΩ), SPI in mode 0. With the mode jumper on UART the chip is a serial port of the PC on TXD and RXD, and the bus lines rest.
 */
import { UsbI2cIcon } from "../icons"
import { DOCS } from "../datasheets/docs"
import { boardDef, vertical, type BoardPart, type BoardPin } from "../boards/board-def"
import { moduleLayouts } from "../boards/module-layouts"
import { smdLedColors } from "../smd-led"
import type { ComponentDef, ModelElement } from "../types"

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
  TXD: "UART transmit, with the mode jumper on UART",
  RXD: "UART receive, with the mode jumper on UART",
}

function pins(): BoardPin[] {
  const out: BoardPin[] = []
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
        side: "right",
        labelAt: isOuter ? "right" : "left",
        kind,
        connector: "2×8 header",
        connectorPin: row * 2 + (isOuter ? 2 : 1),
        note: NOTES[base] ?? NOTES[id] ?? "",
        ...(id === "TXD" ? { hostSerial: "out" as const, hostChip: "CH341A", hostDtrResets: false, hostJumper: { part: "MODE", on: false } } : id === "RXD" ? { hostSerial: "in" as const } : {}),
        ...(id === "SDA" ? { bus: { protocol: "i2c" as const, role: "sda" as const } } : id === "SCL" ? { bus: { protocol: "i2c" as const, role: "scl" as const } } : {}),
        ...(id === "SCK" ? { bus: { protocol: "spi" as const, role: "sck" as const } } : id === "MOSI" ? { bus: { protocol: "spi" as const, role: "mosi" as const } } : id === "MISO" ? { bus: { protocol: "spi" as const, role: "miso" as const } } : {}),
      })
    }
  })
  return out
}

function parts(): BoardPart[] {
  return [
    { type: "usb", id: "USB", label: "USB", side: "left", connector: "usb-a-plug", reach: 19, initial: { on: true } },
    { type: "led", id: "PWR", label: "PWR", color: smdLedColors.blue },
    { type: "led", id: "ACT", label: "ACT", color: smdLedColors.red },
    { type: "switch", id: "VIO", label: "Voltage jumper: 5V (left) or 3V3 (right)", initial: { on: false } },
    { type: "switch", id: "MODE", label: "Mode jumper: I2C/SPI (left) or UART (right)", initial: { on: true } },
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
    { kind: "R", a: "VCC", b: "RXD", value: PULL_UP, label: "CH341A RXD pull-up" },
  ]
  for (const node of ["SDA", "SCL", "SCK", "MOSI", "CS0", "CS1", "CS2", "TXD"]) els.push({ kind: "GPIO", node, vddNode: "VCC", drive: { ohms: OUT_OHMS }, limits: { voltage: 5.5, fail: "open" }, label: `CH341A ${node}` })
  return els
}

const TEST = "tests/parts/ch341a.test.ts"

export const CH341A: ComponentDef = boardDef(moduleLayouts["usb-i2c-spi-ch341a"], {
  id: "usb-i2c-spi-ch341a",
  name: "CH341A USB-I²C/SPI adapter",
  description: "The PC as bus master",
  keywords: ["CH341A", "CH341", "WCH", "LCT-150", "USB I2C", "USB SPI", "I2C adapter", "SPI adapter", "Bus Pirate", "i2c-tools", "master"],
  category: "instruments",
  icon: UsbI2cIcon,
  prefix: "U",
  headers: { P1: vertical(ROWS.map(([inner]) => inner), ROWS.map(([, outer]) => outer)) },
  soon: ["Chip supply jumper"],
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
      { what: "SPI bytes out and in", test: TEST }, { what: "SPI mode 0, CS low" },
      { what: "Weak pull-ups, voltage jumper" },
      { what: "UART mode by its jumper", test: TEST },
    ],
    notModelled: [{ what: "Activity LED stays dark" }, { what: "No 10-bit addresses" }, { what: "SPI modes 1–3 absent" }, { what: "No gaps between USB packets" }, { what: "VIL and VIH not applied" }, { what: "Chip supply jumper not modelled" }],
  },
})

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = [CH341A]
