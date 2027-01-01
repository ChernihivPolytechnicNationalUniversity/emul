import { DOCS } from "../datasheets/docs"
import { icSymbol } from "../ic-symbol"
import { MemoryIcon } from "../icons"
import { W25Q_CHIPS, W25Q_LOAD } from "@/sim/w25q"
import type { ComponentDef, DocRecord, ModelElement } from "../types"

const WIDTH = 12
const TEST = "tests/parts/w25q.test.ts"
const BARE = "tests/chips/rp2350-bare-chips.test.ts"
/** JESD78 latch-up test current: the sheet gives no figure for its own pins. */
const CLAMP_AMPS = 0.1
/** W25Q128JV §9.6: 6 ns from the clock to valid data into 30 pF. */
const OUTPUT_OHMS = 100
/** What the die itself holds of its supply: assumed. */
const DIE_FARADS = 1e-9
const DATA = ["IO0", "IO1", "IO2", "IO3"]

const model: ModelElement[] = [
  { kind: "R", a: "VCC", b: "GND", value: 1e9, live: W25Q_LOAD, label: "flash supply", limits: { voltage: 4.6, fail: "short" } },
  { kind: "C", a: "VCC", b: "GND", value: DIE_FARADS, euler: true, hidden: true },
  ...["CS", "CLK"].map((node): ModelElement => ({ kind: "GPIO", node, vddNode: "VCC", gndNode: "GND", clamp: { injection: CLAMP_AMPS, rail: "VCC" } })),
  ...DATA.map((node): ModelElement => ({ kind: "GPIO", node, vddNode: "VCC", gndNode: "GND", drive: { ohms: OUTPUT_OHMS }, clamp: { injection: CLAMP_AMPS, rail: "VCC" } })),
]

type Sheet = { doc: DocRecord; page: Record<"features" | "protect" | "single" | "wide" | "program" | "suspend" | "security" | "limits" | "current" | "clock" | "times", number>; standby: number }
const SHEETS: Record<string, Sheet> = {
  W25Q128JV: { doc: DOCS["winbond-w25q128jv"], page: { features: 5, protect: 19, single: 23, wide: 24, program: 37, suspend: 43, security: 53, limits: 61, current: 63, clock: 65, times: 66 }, standby: 60e-6 },
  W25Q64JV: { doc: DOCS["winbond-w25q64jv"], page: { features: 5, protect: 19, single: 23, wide: 24, program: 36, suspend: 42, security: 52, limits: 60, current: 62, clock: 64, times: 65 }, standby: 50e-6 },
  W25Q32JV: { doc: DOCS["winbond-w25q32jv"], page: { features: 5, protect: 18, single: 22, wide: 23, program: 35, suspend: 41, security: 51, limits: 59, current: 61, clock: 63, times: 64 }, standby: 50e-6 },
  W25Q16JV: { doc: DOCS["winbond-w25q16jv"], page: { features: 5, protect: 17, single: 21, wide: 22, program: 34, suspend: 40, security: 50, limits: 58, current: 60, clock: 62, times: 63 }, standby: 50e-6 },
}

const flash = (part: string): ComponentDef => {
  const { doc, page, standby } = SHEETS[part]
  const { bytes, read, erase } = W25Q_CHIPS[part]
  const size = `${bytes / 0x100000} MB`
  const at50 = read.find(([hz]) => hz === 50e6)![1]
  return {
    id: part.toLowerCase(),
    name: part,
    description: `SPI flash memory, ${size}`,
    keywords: [part.slice(0, -2), `${part}SSIQ`, "W25Q", "Winbond", "QSPI", "SPI", "NOR", "flash", "memory", "storage", "SOIC-8", size],
    category: "ics",
    icon: MemoryIcon,
    prefix: "U",
    defaults: { order: "IQ" },
    fields: [{ key: "order", label: "Version", type: "select", options: [{ value: "IQ", label: "IQ · quad on" }, { value: "IM", label: "IM · quad off" }] }],
    ...icSymbol({
      title: part, subtitle: `SPI flash · ${size}`, width: WIDTH, height: 7, fields: ["ref"],
      left: [
        { id: "CS", bus: { protocol: "spi", role: "cs" }, label: "/CS", at: 1, number: 1, note: "Chip select, low to talk to it" },
        { id: "CLK", bus: { protocol: "spi", role: "sck" }, at: 2, number: 6, note: "Clock" },
        { id: "IO0", bus: { protocol: "spi", role: "mosi" }, label: "DI/IO0", at: 3, number: 5, note: "Data in, or data 0" },
        { id: "IO1", bus: { protocol: "spi", role: "miso" }, label: "DO/IO1", at: 4, number: 2, note: "Data out, or data 1" },
        { id: "IO2", label: "/WP/IO2", at: 5, number: 3, note: "Write protect, or data 2" },
        { id: "IO3", label: "/HOLD/IO3", at: 6, number: 7, note: "Hold, or data 3" },
      ],
      right: [
        { id: "VCC", at: 1, kind: "power", number: 8, note: "2.7–3.6 V" },
        { id: "GND", at: 6, kind: "gnd", number: 4, note: "Ground" },
      ],
    }),
    model,
    flashChip: { bytes, supply: "VCC", ground: "GND", least: 2.7, select: "CS", clock: "CLK", data: ["IO0", "IO1", "IO2", "IO3"] },
    info: {
      Package: "SOIC-8, 208 mil",
      Supply: "2.7–3.6 V",
      Bus: "SPI, dual and quad",
      Page: "256 bytes",
      Sector: "4 KB",
      "Chip erase": `${erase} s`,
    },
    datasheet: {
      maker: "Winbond",
      package: "SOIC-8, 208 mil",
      docs: [doc, DOCS["raspberrypi-rp2350-hardware"]],
      specs: [],
      characteristics: [
        { kind: "supply", value: { min: 2.7, max: 3.6 }, limit: { max: 4.6 }, cite: { page: page.limits, at: "§9.2" }, limitCite: { page: page.limits, at: "§9.1" } },
        { kind: "flash", value: { typ: bytes }, cite: { page: page.features, at: "§1" } },
        { kind: "busClock", value: { max: 133e6 }, cite: { page: page.clock, at: "§9.6" } },
        { kind: "supplyCurrent", value: { typ: at50, max: 15e-3 }, cite: { page: page.current, at: "ICC3, 50 MHz" } },
        { kind: "quiescent", value: { typ: 10e-6, max: standby }, cite: { page: page.current, at: "ICC1" } },
        { kind: "pinVoltage", limit: { min: { rail: "GND", offset: -0.6 }, max: { rail: "VCC", offset: 0.4 } }, cite: { page: page.limits, at: "§9.1" } },
        { kind: "temperature", value: { min: -40, max: 85 }, cite: { page: page.limits, at: "§9.2" } },
      ],
      modelled: [
        { what: "All commands of its sheet", cite: { page: page.single, at: "§8.1" }, test: TEST },
        { what: "Dual and quad data lines", cite: { page: page.wide, at: "§8.1" }, test: TEST },
        { what: "Page writes, 0.4 ms each", cite: { page: page.program, at: "§8.2" }, test: TEST },
        { what: "Erases, 45 ms and up", cite: { page: page.times, at: "§9.6" }, test: TEST },
        { what: "Protect bits and block locks", cite: { page: page.protect, at: "§7.1" }, test: TEST },
        { what: "Suspend, resume, sleep, reset", cite: { page: page.suspend, at: "§8.2" }, test: TEST },
        { what: "Three security registers", cite: { page: page.security, at: "§8.2" }, test: TEST },
        { what: "Supply current by activity", cite: { page: page.current, at: "§9.4" }, test: TEST },
        { what: "Keeps bytes through power-off", test: TEST },
        { what: "Program memory of an RP2350", cite: { doc: "raspberrypi-rp2350-hardware", page: 11, at: "§3.1" }, test: BARE },
        { what: "Dies above 4.6 V", cite: { page: page.limits, at: "§9.1" }, test: BARE },
      ],
      notModelled: [
        { what: "No signals from an RP2350A" },
        { what: "SFDP table of nine words" },
        { what: "Typical times, no spread" },
        { what: "No wear after many erases" },
        { what: "No 6 ns output delay" },
      ],
    },
  }
}

export const defs: ComponentDef[] = Object.keys(SHEETS).map(flash)
