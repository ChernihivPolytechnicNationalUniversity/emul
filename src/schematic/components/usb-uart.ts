/**
 * USB-UART adapters: the breakout boards students buy to talk to a bare chip, a Pro Mini or a
 * second UART. Plugged in, the PC gets one more serial port (listed with the boards' own in the
 * Computer tab) with no terminal on the bench: the adapter IS the PC's end of the line.
 *
 * Each is drawn as the board most sold under its chip, to scale (1 cell = 2.54 mm, the header's
 * pitch), from top-view photos of the real boards (2026-11-05):
 * - CH340G "HW-597": USB-A plug, six pins 5V, VCC, 3V3, TXD, RXD, GND (printed on the back only);
 *   the jumper cap sits on the header itself, VCC to 5V or to 3V3, and ships on 3V3. No DTR.
 * - CP2102 six-pin: USB-A plug, DTR, RXD, TXD, +5V, GND, 3V3; no jumper, I/O always 3.3 V.
 * - FT232RL red: header on the far side from its mini-USB, DTR, RX, TX, VCC, CTS, GND (the FTDI
 *   cable's order); a separate three-pin jumper picks VCCIO and the VCC pin, 5V as shipped.
 * Every board: VBUS straight to its 5 V rail, a power LED on it, TX and RX LEDs on the lines.
 * DTR# resets nothing by itself: wired through 100 nF to a Pro Mini's RESET it is the auto-reset.
 */
import { UsbUartIcon } from "../icons"
import { LED_COLORS } from "./basic"
import { DOCS } from "../datasheets/docs"
import type { BodyShape, Claim, ComponentDef, Datasheet, ModelElement, PartDef, PinDef, Side } from "../types"

/** USB VBUS from a PC's port. */
const VBUS = 5
/** Millimetres to cells. */
const mm = (v: number) => Math.round((v / 2.54) * 100) / 100
/** The LEDs' resistors: 1.5 kΩ ("152") as read off the CH340G board's photo, taken for all three. */
const LED_OHMS = 1.5e3

type Rail = "5V" | "VCC" | "3V3"
type At = { x: number; y: number }

type Bridge = {
  id: string
  chip: string
  name: string
  description: string
  keywords: string[]
  record: Datasheet
  /** Header pins, first to last along the edge; `label` when the board prints another name. */
  header: { id: string; label?: string; kind: PinDef["kind"]; note: string }[]
  /** Which edge the header is on; the USB end is the other one. */
  headerSide: "left" | "right"
  /** The board's outline without the plug, mm. */
  pcb: { w: number; h: number }
  /** A USB-A plug reaching `reach` mm past the board's end, or a mini-B receptacle on its edge. */
  plug: { kind: "usb-a" | "mini-b"; reach: number; width: number }
  /** The jumper that picks the I/O rail: its middle pin (cells, from the board's corner). */
  jumper?: { at: At; shipsOn5V: boolean }
  /** Cells from the board's top-left corner. */
  chipBox: At & { w: number; h: number }
  crystal?: At & { w: number; h: number }
  leds: { PWR: At; TXL: At; RXL: At }
  /** Pads drawn but not brought out (the FT232RL's side rows). */
  pads?: At[]
  /** Operating supply current at `supplyVolts`, drawn from `supplyRail`. */
  supply: number
  supplyVolts: number
  supplyRail: Rail
  /** A push-pull output's high side (VOH drop over IOH) and an input's pull-up, ohms. */
  outOhms: number
  pullUp: number
  /** The board's 3.3 V: the chip's own regulator. */
  v3: { imax: number; dropout: number; label: string }
  /** Absolute maximum on a UART pin, volts. */
  pinMax: number
}

/** The node behind each rail: a pin when the header brings it out, else the board's own. */
const railNode = (b: Bridge, rail: Rail) => (b.header.some((p) => p.id === rail) ? rail : `$${rail.toLowerCase()}`)
/** The I/O rail: what the jumper picks, or the 3.3 V a board without one runs on. */
const vio = (b: Bridge) => (b.jumper ? railNode(b, "VCC") : railNode(b, "3V3"))
const has = (b: Bridge, pin: string) => b.header.some((p) => p.id === pin)

function geometry(b: Bridge) {
  const pcbW = mm(b.pcb.w)
  const pcbH = mm(b.pcb.h)
  const H = b.header.length + 1
  const plugLeft = b.headerSide === "right"
  // A USB-A plug sticks out past the board's USB end; the header's pins sit on the other edge.
  const pcbX = plugLeft && b.plug.kind === "usb-a" ? mm(b.plug.reach) : 0
  const W = Math.ceil(pcbX + pcbW)
  return { H, W, pcbX, pcbW, pcbH, top: (H - pcbH) / 2, plugLeft }
}

function pinsOf(b: Bridge): PinDef[] {
  const { W } = geometry(b)
  const side: Side = b.headerSide
  return b.header.map((p, i) => ({
    id: p.id,
    label: p.label ?? p.id,
    x: side === "right" ? W : 0,
    y: i + 1,
    side,
    labelAt: side === "right" ? "left" : "right",
    kind: p.kind,
    note: p.note,
    ...(p.id === "TXD" ? { hostSerial: "out" as const, hostChip: b.chip, hostDtrResets: false, ...(has(b, "DTR") ? { hostDtr: "DTR" } : {}) } : p.id === "RXD" ? { hostSerial: "in" as const } : {}),
  }))
}

function bodyOf(b: Bridge): BodyShape[] {
  const { H, W, pcbX, pcbW, pcbH, top, plugLeft } = geometry(b)
  const plugW = mm(b.plug.width)
  const reach = mm(b.plug.reach)
  const shapes: BodyShape[] = [{ type: "rect", x: pcbX, y: top, w: pcbW, h: pcbH, rx: 0.2, fill: "board" }]
  // A USB-A plug's steel shell past the board's end, with its two windows; a mini-B receptacle is the USB part's own drawing.
  if (b.plug.kind === "usb-a") {
    shapes.push({ type: "rect", x: plugLeft ? 0 : W - reach, y: H / 2 - plugW / 2, w: reach, h: plugW, rx: 0.1, fill: "connector" })
    const wx = plugLeft ? 1 : W - 1.5
    for (const dy of [-0.55, 0.55]) shapes.push({ type: "rect", x: wx, y: H / 2 + dy - 0.2, w: 0.5, h: 0.4, fill: "board" })
  }
  if (b.crystal) shapes.push({ type: "rect", x: b.crystal.x + pcbX, y: b.crystal.y + top, w: b.crystal.w, h: b.crystal.h, rx: b.crystal.h / 2, fill: "connector" })
  for (const pad of b.pads ?? []) shapes.push({ type: "circle", cx: pad.x + pcbX, cy: pad.y + top, r: 0.22 })
  const c = b.chipBox
  shapes.push(
    { type: "rect", x: c.x + pcbX, y: c.y + top, w: c.w, h: c.h, rx: 0.08, fill: "chip" },
    { type: "text", x: c.x + pcbX + c.w / 2, y: c.y + top + c.h / 2 + 0.12, text: b.chip, size: Math.min(0.34, c.w / 6), inverse: true },
    { type: "text", x: pcbX + pcbW / 2, y: top - 0.25, text: "{ref}", size: 0.3, muted: true },
  )
  return shapes
}

function partsOf(b: Bridge): PartDef[] {
  const { H, W, pcbX, top, plugLeft } = geometry(b)
  const parts: PartDef[] = [
    { type: "usb", id: "USB", label: "USB", x: plugLeft ? 0 : W, y: H / 2, side: plugLeft ? "left" : "right", initial: { on: true } },
    ...(["PWR", "TXL", "RXL"] as const).map((id): PartDef => ({ type: "led", id, label: id === "PWR" ? "PWR" : id === "TXL" ? "TX" : "RX", x: b.leds[id].x + pcbX, y: b.leds[id].y + top, color: id === "PWR" ? "red" : "green" })),
  ]
  if (b.jumper) {
    // The cap on VCC, thrown to the 5 V pin above it or the 3.3 V pin below it.
    const x = b.jumper.at.x + pcbX
    const y = b.jumper.at.y + top
    parts.push({ type: "switch", id: "VIO", label: "VCC jumper: 5V (up) or 3V3 (down)", x, y, span: 1, throws: { on: { x, y: y - 1 }, off: { x, y: y + 1 } }, initial: { on: b.jumper.shipsOn5V } })
  }
  return parts
}

function modelOf(b: Bridge): ModelElement[] {
  const v5 = railNode(b, "5V")
  const v3 = railNode(b, "3V3")
  const io = vio(b)
  const supplyNode = b.supplyRail === "VCC" ? io : railNode(b, b.supplyRail)
  const pin = { voltage: b.pinMax, fail: "open" } as const
  const els: ModelElement[] = [
    { kind: "GND", node: "GND" },
    // The PC's port: VBUS on the board's 5 V rail while the plug is in.
    { kind: "V", plus: "$vbus", minus: "GND", value: VBUS, label: "USB VBUS (the PC's port)" },
    { kind: "SW", a: "$vbus", b: v5, part: "USB", closed: "on", label: "USB plug" },
    { kind: "REG", in: v5, out: v3, gnd: "GND", value: 3.3, dropout: b.v3.dropout, imax: b.v3.imax, label: b.v3.label },
  ]
  if (b.jumper)
    els.push(
      { kind: "SW", a: v5, b: io, part: "VIO", closed: "on", label: "VCC jumper on 5V" },
      { kind: "SW", a: v3, b: io, part: "VIO", closed: "off", label: "VCC jumper on 3V3" },
    )
  els.push(
    { kind: "R", a: supplyNode, b: "GND", value: b.supplyVolts / b.supply, label: `${b.chip} supply` },
    // The UART: TXD push-pull at the I/O rail, idling high; RXD with the chip's pull-up.
    { kind: "GPIO", node: "TXD", vddNode: io, drive: { ohms: b.outOhms }, limits: pin, label: `${b.chip} TXD` },
    { kind: "R", a: io, b: "RXD", value: b.pullUp, label: `${b.chip} RXD pull-up` },
  )
  if (has(b, "DTR")) els.push({ kind: "GPIO", node: "DTR", vddNode: io, drive: { ohms: b.outOhms }, limits: pin, label: `${b.chip} DTR#` })
  if (has(b, "CTS")) els.push({ kind: "R", a: io, b: "CTS", value: b.pullUp, label: `${b.chip} CTS# pull-up` })
  // LEDs: PWR on the 5 V rail; TX and RX from the I/O rail to their line, lit while it is low.
  els.push(
    { kind: "R", a: v5, b: "$pwrk", value: LED_OHMS, label: "PWR LED resistor" },
    { kind: "D", anode: "$pwrk", cathode: "GND", vf: LED_COLORS.red.vf, part: "PWR", label: "PWR LED" },
    { kind: "D", anode: io, cathode: "$txk", vf: LED_COLORS.green.vf, part: "TXL", label: "TX LED" },
    { kind: "R", a: "$txk", b: "TXD", value: LED_OHMS, label: "TX LED resistor" },
    { kind: "D", anode: io, cathode: "$rxk", vf: LED_COLORS.green.vf, part: "RXL", label: "RX LED" },
    { kind: "R", a: "$rxk", b: "RXD", value: LED_OHMS, label: "RX LED resistor" },
  )
  return els
}

function adapter(b: Bridge): ComponentDef {
  const { W, H } = geometry(b)
  return {
    id: b.id,
    name: b.name,
    description: b.description,
    keywords: [...b.keywords, "USB-UART", "USB-TTL", "USB serial", "adapter", "dongle", "COM port", "FTDI"],
    category: "instruments",
    icon: UsbUartIcon,
    prefix: "U",
    width: W,
    height: H,
    body: bodyOf(b),
    pins: pinsOf(b),
    parts: partsOf(b),
    model: modelOf(b),
    hideIdle: true,
    datasheet: b.record,
  }
}

const TEST = "tests/sim/usb-uart.test.ts"
const modelled = (io: string, dtr: boolean): Claim[] => [
  { what: "A PC port when plugged", test: TEST },
  { what: "Silent with the plug out", test: TEST },
  { what: io, test: TEST },
  ...(dtr ? [{ what: "DTR# on its pin", test: TEST }] : []),
  { what: "PWR, TX and RX LEDs" },
]
const notModelled: Claim[] = [{ what: "No hardware flow control" }, { what: "No USB enumeration or drivers" }, { what: "LED colours and resistors assumed" }]

/**
 * CH340G (WCH CH340DS1 version 3D) on the "HW-597": one supply for core and I/O, the jumper's rail
 * (VCC); 7 mA typical at 5 V (§6.2, p. 8). Outputs hold VCC − 0.6 V at 2 mA (≈ 300 Ω up); inputs
 * with the built-in pull-up source 150 µA typical at 5 V (≈ 33 kΩ). Pins take VCC + 0.5 V at most
 * (§6.1). The board has no regulator: its 3V3 is the chip's V3, which the datasheet gives no load
 * current; sellers rate it about 50 mA (an assumption). Board 28.7 × 17 mm, plug 17 mm.
 */
const CH340G: Bridge = {
  id: "usb-uart-ch340g",
  chip: "CH340G",
  name: "CH340G USB-UART adapter",
  description: "USB to 5/3.3 V UART",
  keywords: ["CH340G", "CH340", "CH341", "WCH", "HW-597"],
  header: [
    { id: "5V", kind: "power", note: "USB VBUS, straight from the PC's port. The jumper's upper pin" },
    { id: "VCC", kind: "power", note: "The I/O supply: the jumper ties it to 5V above or 3V3 below (3V3 as shipped)" },
    { id: "3V3", kind: "power", note: "The CH340G's V3: about 50 mA, by the sellers. The jumper's lower pin" },
    { id: "TXD", kind: "digital", note: "What the PC sends: to the target's RX. Idles high at VCC" },
    { id: "RXD", kind: "digital", note: "What the PC hears: from the target's TX. Pulled up, so an unwired RXD reads idle" },
    { id: "GND", kind: "gnd", note: "Ground: tie it to the target's, or nothing the adapter sends means anything" },
  ],
  headerSide: "right",
  pcb: { w: 28.7, h: 17 },
  plug: { kind: "usb-a", reach: 17, width: 12 },
  // The cap rides on the header: VCC (pin 2) to 5V (pin 1) or 3V3 (pin 3).
  // Drawn just inside the header's names, level with VCC; the real cap rides on pins 1–3.
  jumper: { at: { x: 9.3, y: 2 - (7 - mm(17)) / 2 }, shipsOn5V: false },
  // SOP-16 (10 × 6 mm) above the HC-49S 12 MHz crystal (11 × 4.6 mm); the LEDs in a column by the header.
  chipBox: { x: 3.6, y: 0.6, w: mm(10), h: mm(6) },
  crystal: { x: 3.4, y: 4.3, w: mm(11), h: mm(4.6) },
  leds: { PWR: { x: 8.3, y: 1.4 }, TXL: { x: 8.3, y: 3.4 }, RXL: { x: 8.3, y: 5.4 } },
  supply: 7e-3,
  supplyVolts: 5,
  supplyRail: "VCC",
  outOhms: 0.6 / 2e-3,
  pullUp: 5 / 150e-6,
  v3: { imax: 50e-3, dropout: 1.1, label: "CH340G V3" },
  pinMax: 5.5,
  record: {
    maker: "WCH",
    docs: [DOCS["wch-ch340ds1"]],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: 4.0, typ: 5, max: 5.3 }, limit: { max: 6.0 }, cite: { page: 8, at: "§6.2" }, limitCite: { page: 8, at: "§6.1 Absolute maximum ratings" } },
      { kind: "supplyCurrent", value: { typ: 7e-3, max: 20e-3 }, at: [{ supply: 5 }], cite: { page: 8, at: "§6.2 ICC" } },
      { kind: "outputHigh", value: { min: { rail: "VCC", offset: -0.6 } }, at: [{ supply: 5 }], cite: { page: 8, at: "§6.2 VOH" } },
      { kind: "inputHigh", value: { min: 2.3 }, at: [{ supply: 5 }], cite: { page: 8, at: "§6.2 VIH" } },
      { kind: "inputLow", value: { max: 0.9 }, at: [{ supply: 5 }], cite: { page: 8, at: "§6.2 VIL" } },
    ],
    modelled: modelled("Jumper picks the I/O level", false),
    notModelled: [...notModelled, { what: "V3 load current assumed", cite: { page: 10, at: "§7.1" } }, { what: "Pin limit fixed, 5.5 V", cite: { page: 8, at: "§6.1" } }, { what: "Baud divisor error ignored", cite: { page: 7, at: "§5.4" } }],
  },
}

/**
 * CP2102 (Silicon Labs CP2102/9 rev 1.8) on the six-pin board with DTR: REGIN 5 V into its own
 * 3.3 V regulator, which also feeds the 3V3 pin (100 mA in all, Table 6); outputs hold VDD − 0.7 V
 * at 3 mA (≈ 233 Ω up); inputs taken with 25 µA pull-ups (Table 4 gives it as leakage; the
 * Open746I-C's CP2102 takes the same); I/O to 5.8 V (Table 2). Board 26 × 15.5 mm, plug 16 mm.
 */
const CP2102: Bridge = {
  id: "usb-uart-cp2102",
  chip: "CP2102",
  name: "CP2102 USB-UART adapter",
  description: "USB to 3.3 V UART",
  keywords: ["CP2102", "CP2104", "Silicon Labs", "HW-598"],
  header: [
    { id: "DTR", kind: "digital", note: "DTR# output, low while the PC asserts DTR. Through 100 nF to a Pro Mini's RESET, it is the Arduino auto-reset" },
    { id: "RXD", kind: "digital", note: "What the PC hears: from the target's TX. 5 V tolerant" },
    { id: "TXD", kind: "digital", note: "What the PC sends: to the target's RX. Idles high at 3.3 V" },
    { id: "5V", label: "+5V", kind: "power", note: "USB VBUS, straight from the PC's port" },
    { id: "GND", kind: "gnd", note: "Ground: tie it to the target's" },
    { id: "3V3", kind: "power", note: "The CP2102's regulator: 100 mA, its own draw included" },
  ],
  headerSide: "right",
  pcb: { w: 26, h: 15.5 },
  plug: { kind: "usb-a", reach: 16, width: 12 },
  chipBox: { x: 4.4, y: 2.1, w: 2, h: 2 },
  leds: { PWR: { x: 1.2, y: 1.2 }, TXL: { x: 7.4, y: 2.0 }, RXL: { x: 7.4, y: 4.2 } },
  supply: 20e-3,
  supplyVolts: 3.3,
  supplyRail: "3V3",
  outOhms: 0.7 / 3e-3,
  pullUp: 3.3 / 25e-6,
  v3: { imax: 100e-3, dropout: 0.3, label: "CP2102 regulator" },
  pinMax: 5.8,
  record: {
    maker: "Silicon Labs",
    docs: [DOCS["silabs-cp2102"]],
    specs: [],
    characteristics: [
      { kind: "input", value: { min: 4.0, max: 5.25 }, cite: { page: 9, at: "Table 6, VREGIN" } },
      { kind: "ioLevel", value: { min: 3.0, typ: 3.3, max: 3.6 }, limit: { max: 5.8 }, cite: { page: 9, at: "Table 6, VDD" }, limitCite: { page: 6, at: "Table 2" } },
      { kind: "supplyCurrent", value: { typ: 20e-3, max: 26e-3 }, cite: { page: 7, at: "Table 3" } },
      { kind: "outputHigh", value: { min: { rail: "VDD", offset: -0.7 } }, cite: { page: 8, at: "Table 4, IOH = −3 mA" } },
      { kind: "inputHigh", value: { min: 2.0 }, cite: { page: 8, at: "Table 4" } },
      { kind: "inputLow", value: { max: 0.8 }, cite: { page: 8, at: "Table 4" } },
    ],
    modelled: modelled("3.3 V I/O, regulator output", true),
    notModelled: [...notModelled, { what: "Input pull-up from leakage", cite: { page: 8, at: "Table 4" } }, { what: "Back-side pads not brought out" }],
  },
}

/**
 * FT232RL (FTDI DS_FT232R v2.16) on the red mini-USB board: the core on VBUS (15 mA, Table 5.2),
 * VCCIO on the jumper's rail; a UART output holds 4.1 V at 2 mA on 5 V VCCIO (≈ 450 Ω up, Table
 * 5.3), inputs have 200 kΩ pull-ups; 3V3OUT gives 50 mA; inputs take VCC + 0.5 V (Table 5.1).
 * The same figures as the Nano's FT232RL. Board 35 × 18 mm, header on the far side from the USB.
 */
const FT232RL: Bridge = {
  id: "usb-uart-ft232rl",
  chip: "FT232RL",
  name: "FT232RL USB-UART adapter",
  description: "USB to 5/3.3 V UART",
  keywords: ["FT232RL", "FT232", "FTDI Basic"],
  header: [
    { id: "DTR", kind: "digital", note: "DTR# output, low while the PC asserts DTR. Through 100 nF to a Pro Mini's RESET, it is the Arduino auto-reset" },
    { id: "RXD", label: "RX", kind: "digital", note: "What the PC hears: from the target's TX" },
    { id: "TXD", label: "TX", kind: "digital", note: "What the PC sends: to the target's RX. Idles high at VCCIO" },
    { id: "VCC", kind: "power", note: "The jumper's rail: 5 V (as shipped) or 3.3 V from 3V3OUT, also the I/O level" },
    { id: "CTS", kind: "digital", note: "CTS# input, pulled up: hardware flow control, which the PC's port here does not use" },
    { id: "GND", kind: "gnd", note: "Ground: tie it to the target's" },
  ],
  headerSide: "left",
  pcb: { w: 35, h: 18 },
  plug: { kind: "mini-b", reach: 2.6, width: 7.7 },
  // The jumper block between the header's names and the chip; SSOP-28 (10.2 × 5.3 mm); TX and RX LEDs past it.
  jumper: { at: { x: 2.6, y: 3.1 }, shipsOn5V: true },
  chipBox: { x: 3.4, y: 2.0, w: mm(10.2), h: mm(5.3) },
  leds: { PWR: { x: 12.6, y: 0.6 }, TXL: { x: 8.3, y: 2.3 }, RXL: { x: 9.3, y: 2.3 } },
  pads: [...Array.from({ length: 8 }, (_, i) => ({ x: 2.4 + i * 1.08, y: 0.75 })), ...Array.from({ length: 9 }, (_, i) => ({ x: 2.4 + i * 1.08, y: 6.35 }))],
  supply: 15e-3,
  supplyVolts: 5,
  supplyRail: "5V",
  outOhms: (5 - 4.1) / 2e-3,
  pullUp: 200e3,
  v3: { imax: 50e-3, dropout: 0.4, label: "FT232RL 3V3OUT" },
  pinMax: 5.5,
  record: {
    maker: "FTDI",
    docs: [DOCS["ftdi-ds-ft232r"]],
    specs: [],
    characteristics: [
      { kind: "supply", value: { min: 4.0, max: 5.25 }, limit: { max: 6.0 }, cite: { page: 15, at: "Table 5.2, VCC" }, limitCite: { page: 15, at: "Table 5.1" } },
      { kind: "ioLevel", value: { min: 1.8, max: 5.25 }, cite: { page: 15, at: "Table 5.2, VCCIO" } },
      { kind: "supplyCurrent", value: { typ: 15e-3 }, cite: { page: 15, at: "Table 5.2" } },
      { kind: "outputHigh", value: { min: 3.2, typ: 4.1, max: 4.9 }, at: [{ supply: 5 }], cite: { page: 15, at: "Table 5.3, 2 mA" } },
      { kind: "threshold", value: { min: 1.0, typ: 1.2, max: 1.5 }, cite: { page: 15, at: "Table 5.3" } },
    ],
    modelled: modelled("Jumper picks the I/O level", true),
    notModelled: [...notModelled, { what: "Side pad rows unused" }, { what: "3.3 V drive strength simplified", cite: { page: 16, at: "Table 5.4" } }],
  },
}

/** This file's parts, in palette order: the catalogue loads them from here. */
export const defs: ComponentDef[] = [CH340G, CP2102, FT232RL].map(adapter)
