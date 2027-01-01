import { RP2350A_CYW43439 } from "@/mcu/rp2350/chip"
import { boardDef, count, horizontal, vertical, type BoardPart, type BoardPin } from "../boards/board-def"
import layout from "../boards/pico-2-w"
import { DOCS } from "../datasheets/docs"
import { BoardIcon } from "../icons"
import type { ComponentDef, Datasheet, ModelElement } from "../types"
import { LED_COLORS } from "./basic"
import { pad, pins as pico2Pins } from "./pico-2"

const pins: BoardPin[] = pico2Pins.map((p) => (p.label === "3V3" ? { ...p, note: "The RT6154A's 3.3 V output" } : p))
const parts: BoardPart[] = [
  { type: "usb", id: "USB", label: "USB", side: "top", connector: "micro-b", initial: { on: true } },
  { type: "button", id: "BOOTSEL", label: "BOOTSEL", printed: true },
  { type: "led", id: "LED", label: "LED", color: LED_COLORS.green.css, printed: true, mcu: "WL_GPIO0" },
]

const at = (label: string) => pins.filter((p) => p.label === label).map((p) => p.id)
const GND = at("GND")[0]
const V33 = at("3V3")[0]
const VSYS = at("VSYS")[0]
const VBUS = at("VBUS")[0]
const VREF = at("ADC_VREF")[0]
const ENABLE = at("3V3_EN")[0]
const RUN = at("RUN")[0]
const BOOTSEL = "$BOOTSEL"
const LED = "$WL_GPIO0"
const SMPS = "$WL_GPIO1"
const VBUS_SENSE = "$WL_GPIO2"
const VSYS_SENSE = "$GPIO29"

const e = RP2350A_CYW43439.electrical
const RT6154A = { volts: 3.3, imax: 3, enOn: 1.2, enOff: 0.4, buckBoost: { eff: 0.9, on: 1.7, off: 1.6, ilim: 2.6 } }
const MBR120VLS = { vf: 0.24, rs: 0.1, current: 1, voltage: 20 }
const RADIO_PAD = { ohms: 200, voltage: 3.63 }
const PASSIVE = 100e3
const line = (node: string): ModelElement => ({ kind: "GPIO", node, vddNode: V33, drive: { ohms: RADIO_PAD.ohms }, limits: { voltage: RADIO_PAD.voltage, fail: "short" } })

const model: ModelElement[] = [
  { kind: "SHORT", nodes: [...at("GND"), ...at("AGND")] },
  { kind: "GND", node: GND },
  { kind: "V", plus: "$host", minus: GND, value: 5, label: "USB VBUS (the host port)" },
  { kind: "SW", a: "$host", b: VBUS, part: "USB", closed: "on", label: "USB cable" },
  { kind: "D", anode: VBUS, cathode: VSYS, vf: MBR120VLS.vf, rs: MBR120VLS.rs, limits: { current: MBR120VLS.current, voltage: MBR120VLS.voltage, fail: "short", fatal: false }, label: "D1 MBR120VLSFT1G" },
  { kind: "R", a: VSYS, b: ENABLE, value: PASSIVE, label: "R2" },
  { kind: "REG", in: VSYS, out: V33, gnd: GND, value: RT6154A.volts, imax: RT6154A.imax, en: ENABLE, enOn: RT6154A.enOn, enOff: RT6154A.enOff, buckBoost: RT6154A.buckBoost, label: "U2 RT6154AGQW" },
  { kind: "C", a: VSYS, b: GND, value: 47e-6, label: "C1" },
  { kind: "C", a: V33, b: GND, value: 94e-6, label: "C2 and C21" },
  { kind: "R", a: V33, b: VREF, value: 201, label: "R7 and R9" },
  { kind: "C", a: VREF, b: GND, value: 2.2e-6, label: "C13" },
  { kind: "R", a: VBUS, b: VBUS_SENSE, value: 10e3, label: "R10" },
  { kind: "R", a: VBUS_SENSE, b: GND, value: 10e3, label: "R1" },
  { kind: "R", a: VSYS, b: VSYS_SENSE, value: 20e3, label: "R5" },
  { kind: "R", a: VSYS_SENSE, b: GND, value: 10e3, label: "R6" },
  { kind: "R", a: SMPS, b: GND, value: PASSIVE, label: "R8" },
  { kind: "R", a: LED, b: "$led", value: 470, label: "R3" },
  { kind: "D", anode: "$led", cathode: GND, vf: LED_COLORS.green.vf, part: "LED", label: "D2 LED" },
  { kind: "R", a: V33, b: RUN, value: e.runPullUp, label: "RUN pull-up, inside the RP2350" },
  ...[at("SWCLK")[0], at("SWDIO")[0]].map((b): ModelElement => ({ kind: "R", a: V33, b, value: e.pullUpOhms, label: "SWD pull-up, inside the RP2350" })),
  { kind: "R", a: BOOTSEL, b: GND, value: 10e3, hidden: true },
  { kind: "SW", a: V33, b: BOOTSEL, part: "BOOTSEL", closed: "pressed", label: "SW1 BOOTSEL" },
  { kind: "R", a: V33, b: GND, value: e.vdd / e.run, live: "$idd", supply: true, limits: { voltage: e.vddMax, fail: "short" }, label: "RP2350 supply" },
  ...pins.flatMap((p) => (p.mcu ? [pad(p.id, p.mcu)] : [])),
  pad(VSYS_SENSE, "GPIO29"),
  ...[LED, SMPS, VBUS_SENSE].map(line),
]

export const pico2W: ComponentDef = boardDef(layout, {
  id: "pico-2-w",
  name: "Raspberry Pi Pico 2 W",
  description: "RP2350 board with radio",
  keywords: ["Raspberry Pi", "Pico 2 W", "Pico 2W", "Pico W", "Pico", "RP2350", "RP2350A", "Arm", "Cortex-M33", "RISC-V", "Hazard3", "PIO", "CYW43439", "CYW43", "Wi-Fi", "Bluetooth", "Arduino"],
  board: { vendor: "Raspberry Pi", mcu: "RP2350A", mhz: 150, volts: 3.3, tags: ["breadboard", "Arm/RISC-V"], core: "2 × Cortex-M33 or Hazard3", memory: "4 MB / 520 KB", photo: "pico-2-w.webp", onBoard: ["LED", "BOOTSEL button", "Micro-USB", "Radio chip"], alias: "Pico 2 W" },
  category: "boards",
  icon: BoardIcon,
  prefix: "U",
  headers: { L: vertical(count(1, 20)), R: vertical(count(40, 21)), J2: horizontal(count(1, 3)) },
  pins,
  parts,
  model,
  nativeUsb: { part: "USB" },
  radios: ["wifi", "ble"],
  hideIdle: true,
  pinsAreSockets: true,
  chip: RP2350A_CYW43439.id,
  mcuPower: V33,
  mcuReset: RUN,
  mcuBoot0: BOOTSEL,
  mcuVref: VREF,
  mcuClocks: { hse: null, lse: null },
  info: {
    Cores: "Two Cortex-M33 or two Hazard3",
    LED: "WL_GPIO0 of the CYW43439",
    Radio: "CYW43439 on GP23–25 and GP29",
    Button: "BOOTSEL, for uploads",
    USB: "Micro-USB, serial port",
    Supply: "USB or VSYS 1.8–5.5 V",
  },
})

export const defs: ComponentDef[] = [pico2W]

const RECORD: Datasheet = {
  maker: "Raspberry Pi",
  package: "21 × 51 mm, 40 castellated pads",
  docs: [DOCS["raspberrypi-pico-2-w"], DOCS["raspberrypi-pico-2-w-sch"], DOCS["raspberrypi-rp2350"], DOCS["richtek-rt6154"]],
  specs: [],
  characteristics: [
    { kind: "input", value: { min: 1.8, max: 5.5 }, cite: { doc: "raspberrypi-pico-2-w", page: 13, at: "§2.3, VSYS" } },
    { kind: "clock", value: { max: 150e6 }, cite: { doc: "raspberrypi-pico-2-w", page: 4, at: "§1" } },
    { kind: "flash", value: { typ: RP2350A_CYW43439.flash.bytes }, cite: { doc: "raspberrypi-pico-2-w", page: 4, at: "§1" } },
    { kind: "ram", value: { typ: 520 * 1024 }, cite: { doc: "raspberrypi-pico-2-w", page: 4, at: "§1" } },
    { kind: "ioPins", value: { typ: 26 }, cite: { doc: "raspberrypi-pico-2-w", page: 4, at: "§1" } },
    { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: e.pinVoltageMax }, cite: { doc: "raspberrypi-pico-2-w", page: 5, at: "§1" }, limitCite: { doc: "raspberrypi-rp2350", page: 1336, at: "Table 1680" } },
  ],
  modelled: [
    { what: "Both Arm cores", test: "tests/chips/rp2350-arm.test.ts" },
    { what: "Both RISC-V cores", test: "tests/chips/rp2350-firmware.test.ts" },
    { what: "Radio chip and its bus", test: "tests/chips/cyw43439.test.ts" },
    { what: "LED on WL_GPIO0", test: "tests/boards/pico-2-w.test.ts" },
    { what: "VBUS and VSYS sensing", test: "tests/boards/pico-2-w.test.ts" },
    { what: "Micro-USB serial port", test: "tests/boards/board-usb.test.ts" },
    { what: "Supply from USB or VSYS", test: "tests/boards/pico-2-w.test.ts" },
  ],
  notModelled: [{ what: "No classic Bluetooth" }, { what: "No Arm Non-secure state" }, { what: "No BOOTSEL drive" }, { what: "No HSTX picture" }, { what: "No USB host mode" }],
}
pico2W.datasheet = RECORD
