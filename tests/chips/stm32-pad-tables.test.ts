/**
 * Alternate-function pads against each datasheet's own table, transcribed cell by cell into tests/data:
 * DS8626 Rev 12 Table 9 (F405/F407, all 140 port pins), DS10314 Rev 8 and DS10086 Rev 5 Table 9 (F411CE and
 * F401CC/CE, the 36 port pins of the UFQFPN48), DS10916 Rev 5 Table 12 (F746IG).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STM32F401CC, STM32F401CE, STM32F405RG, STM32F407VG, STM32F411CE, STM32F429ZI, STM32F746IG, STM32F767ZI } from "@/mcu/chip"
import { padName } from "@/mcu/pads"
import { adcPad, DAC_PADS } from "@/mcu/periph/adc"
import { canPads } from "@/mcu/periph/can"
import { I2C_SPECS, i2cPads } from "@/mcu/periph/i2c"
import { WKUP_V2 } from "@/mcu/periph/misc"
import { OTG_FS_PADS } from "@/mcu/periph/otgfs"
import { i2sPads, SPI_SPECS, spiPads } from "@/mcu/periph/spi"
import { timAuxPads, timPads } from "@/mcu/periph/tim"
import { Stm32 } from "@/mcu/stm32f429"
import { LTDC_PADS } from "@/sim/display"

type AfRow = { pin: string; af: Record<string, string> }
type PinRow = { port_pin: string | null; additional_functions: string[] }
type Pad = { port: number; pin: number; af: number }

const table = <Row>(path: string): Row[] => JSON.parse(readFileSync(join(import.meta.dirname, "..", "data", path), "utf8"))
const at = (pad: string, af: number) => `${pad}@${af}`
const sorted = (items: Iterable<string>) => [...new Set(items)].sort()

const PACKAGES = [
  { chip: STM32F405RG, source: "DS8626 Table 9", rows: table<AfRow>("ds8626/ds8626-rev12-af.json"), bondedOnly: false },
  { chip: STM32F407VG, source: "DS8626 Table 9", rows: table<AfRow>("ds8626/ds8626-rev12-af.json"), bondedOnly: false },
  { chip: STM32F411CE, source: "DS10314 Table 9", rows: table<AfRow>("ds10314/ds10314-rev8-af-ufqfpn48.json"), bondedOnly: true },
  { chip: STM32F401CC, source: "DS10086 Table 9", rows: table<AfRow>("ds10086/ds10086-rev5-af-ufqfpn48.json"), bondedOnly: true },
  { chip: STM32F401CE, source: "DS10086 Table 9", rows: table<AfRow>("ds10086/ds10086-rev5-af-ufqfpn48.json"), bondedOnly: true },
  { chip: STM32F746IG, source: "DS10916 Table 12", rows: table<AfRow>("ds10916/ds10916-rev5-af.json"), bondedOnly: false },
  { chip: STM32F767ZI, source: "DS11532 Table 13 pp. 89–98, RM0410 pp. 78–80, 185–194, 231–236, 1218, 1347", rows: table<AfRow>("ds11532/ds11532-rev9-af-lqfp144.json"), bondedOnly: false },
]
type Package = (typeof PACKAGES)[number]

const FAMILIES = [
  { all: /^US?ART\d_/, modelled: /_(TX|RX)$/, notModelled: /_(CK|CTS|RTS)$/ },
  { all: /^SPI\d_/, modelled: /_(NSS|SCK|MISO|MOSI)$/, notModelled: null },
  { all: /^I2C\d_/, modelled: /_(SCL|SDA)$/, notModelled: /_SMBA$/ },
  { all: /^TIM\d+_/, modelled: /_(CH[1-4]N?|ETR|BKIN2?)$/, notModelled: null },
]
/** On the F4 I2S2 and I2S3 work (RM0090 §28.2.2); I2S1/4/5, the full-duplex I2Sx_ext pads and I2S_CKIN do not. */
const I2S = { all: /^I2S/, modelled: /^I2S[23]_(CK|WS|SD|MCK)$/, notModelled: /^I2S[145]_|ext_SD$|_CKIN$/ }
const LTDC = { all: /^LCD_/, modelled: /_([RGB][0-7]|CLK|HSYNC|VSYNC|DE)$/, notModelled: null }
const F767 = [
  LTDC,
  { all: /^CAN\d_/, modelled: /_(TX|RX)$/, notModelled: null },
  { all: /^LPTIM1_/, modelled: /_(IN1|IN2|OUT|ETR)$/, notModelled: null },
  { all: /^OTG_FS_/, modelled: /_(DM|DP)$/, notModelled: /_(ID|SOF)$/ },
]

function inTheDatasheet({ rows }: Package) {
  const signals = new Map<string, string[]>()
  for (const { pin, af } of rows)
    for (const [column, cell] of Object.entries(af))
      for (const signal of cell.split("/").filter((s) => s && s !== "-")) {
        const name = signal.replace(/_(Tx|Rx)$/, (suffix) => suffix.toUpperCase())
        signals.set(name, [...(signals.get(name) ?? []), at(pin, Number(column.slice(2)))])
      }
  return signals
}

function inTheEmulator({ chip, rows, bondedOnly }: Package) {
  const mcu = new Stm32(chip)
  const bonded = new Set(rows.map((r) => r.pin))
  const signals = new Map<string, string[]>()
  const put = (signal: string, pad: string, af: number) => {
    if (!bondedOnly || bonded.has(pad)) signals.set(signal, [...(signals.get(signal) ?? []), at(pad, af)])
  }
  const add = <P extends Pad>(pads: P[], signal: (pad: P) => string) => pads.forEach((p) => put(signal(p), padName(p), p.af))
  for (const { name, pads } of mcu.uartLines())
    for (const { pad, dir, af } of pads) put(`${name}_${dir.toUpperCase()}`, padName(pad), af!)
  if (chip === STM32F767ZI) {
    const { bus } = mcu
    bus.write32(0x40023830, 0xff)
    bus.write32(0x40023840, (15 << 21) | (3 << 14))
    bus.write32(0x40023844, (3 << 20) | (3 << 12))
    for (const base of [0x40013000, 0x40003800, 0x40003c00, 0x40013400, 0x40015000, 0x40015400]) bus.write32(base, 1 << 6)
    for (const base of [0x40005400, 0x40005800, 0x40005c00, 0x40006000]) bus.write32(base, 1)
    for (let af = 1; af <= 15; af++) {
      for (let gpio = 0x40020000; gpio <= 0x40021c00; gpio += 0x400) {
        bus.write32(gpio + 0x20, af * 0x11111111)
        bus.write32(gpio + 0x24, af * 0x11111111)
        bus.write32(gpio, 0xaaaaaaaa)
      }
      for (const { name, pads } of mcu.busLines())
        for (const { pad, role } of pads) put(`${name}_${role === "cs" ? "NSS" : role.toUpperCase()}`, padName(pad), af)
    }
    for (const { name } of mcu.can) {
      const { rx, tx, af } = canPads(name, chip.af)
      for (const pad of rx) put(`${name}_RX`, pad, af)
      for (const pad of tx) put(`${name}_TX`, pad, af)
    }
    for (const { pad, signal, af } of mcu.lptim!.spec.pads) put(`LPTIM1_${signal}`, pad, af)
    put("OTG_FS_DM", OTG_FS_PADS.dm, OTG_FS_PADS.af)
    put("OTG_FS_DP", OTG_FS_PADS.dp, OTG_FS_PADS.af)
  } else {
    for (const { name } of mcu.i2c) add(i2cPads(name, chip.af), (p) => `${name}_${p.line}`)
    for (const { name } of mcu.spi) {
      add(spiPads(name, chip.af), (p) => `${name}_${p.line}`)
      add(i2sPads(name, chip.af), (p) => `${name.replace("SPI", "I2S")}_${p.line}`)
    }
  }
  for (const { spec: { name } } of mcu.tim) {
    add(timPads(name, chip.af), (p) => `${name}_CH${p.channel + 1}${p.complementary ? "N" : ""}`)
    add(timAuxPads(name, chip.af), (p) => `${name}_${p.line}`)
  }
  for (const [line, pads] of Object.entries(LTDC_PADS[chip.af]))
    for (const [pad, af] of pads.map((p) => p.split("/"))) put(`LCD_${{ HS: "HSYNC", VS: "VSYNC" }[line] ?? line}`, pad, Number(af))
  const reported = mcu.unmodelled.summary().map(({ block }) => block).filter((block) => /^P[A-H]\d+ AF/.test(block))
  return { signals, reported }
}

function expectedReports({ chip, rows }: Package) {
  if (chip !== STM32F767ZI) return []
  const gaps = /^(DFSDM1_|MDIOS_|SDMMC2?_|QUADSPI_|FMC_|SAI[12]_|SPDIF_|DCMI_|HDMI-CEC|EVENTOUT|OTG_HS_|OTG_FS_SOF|I2S\d?_(MCK|CKIN)|I2C\d_SMBA|US?ART\d_(CK|CTS|RTS)|ETH_(MII|PPS))/
  return rows.flatMap(({ pin, af }) => Object.entries(af)
    .filter(([, signal]) => gaps.test(signal) && !signal.includes("RMII"))
    .map(([column, signal]) => `${pin} ${column} ${signal}`))
}

describe("STM32 alternate-function pads", () => {
  it.each(PACKAGES)("$chip.name routes the pads and AF numbers in $source", (pack) => {
    const datasheet = inTheDatasheet(pack)
    const { signals: emulated, reported } = inTheEmulator(pack)
    expect.soft(sorted(reported), "pins named in the inspector").toEqual(sorted(expectedReports(pack)))
    const signals = sorted([...datasheet.keys(), ...emulated.keys()])
    const wrong: string[] = []
    const extra = pack.chip === STM32F767ZI ? F767 : [pack.chip === STM32F746IG ? LTDC : I2S]
    for (const { all, modelled, notModelled } of [...FAMILIES, ...extra]) {
      const family = signals.filter((s) => all.test(s))
      expect(family.filter((s) => modelled.test(s)), `signals of ${all}`).not.toEqual([])
      for (const signal of family) {
        const [ours, theirs] = [emulated, datasheet].map((side) => sorted(side.get(signal) ?? []).join(" "))
        if (modelled.test(signal) ? ours !== theirs : !notModelled?.test(signal)) wrong.push(`${signal}: ${ours || "nowhere"}, in the datasheet ${theirs || "nowhere"}`)
      }
    }
    expect.soft(wrong, "pad and AF differences").toEqual([])
  })

  it("the UFQFPN48 bonds 36 port pins without PB11, whose pin 22 is VCAP_1 (Table 8)", () => {
    for (const { chip, rows } of PACKAGES.filter((p) => p.bondedOnly)) {
      const pins = new Set(rows.map((r) => r.pin))
      expect([pins.size, pins.has("PB11")], chip.name).toEqual([36, false])
    }
  })

  it("the F429 differs from the F746 only where DS10916 does", () => {
    const [f4, f7] = [STM32F429ZI.af, STM32F746IG.af]
    const names = (list: Pad[]) => sorted(list.map((p) => at(padName(p), p.af)))
    const only = (specs: { name: string }[], pads: (name: string, map: typeof f4) => Pad[], a: typeof f4, b: typeof f4) =>
      specs.flatMap(({ name }) => names(pads(name, a)).filter((p) => !names(pads(name, b)).includes(p)).map((p) => `${name} ${p}`))
    expect(only(SPI_SPECS, spiPads, f4, f7)).toEqual(["SPI1 PD7@5", "SPI1 PG10@5", "SPI1 PG11@5", "SPI1 PG9@5"])
    expect(only(SPI_SPECS, spiPads, f7, f4)).toEqual(["SPI3 PB2@7"])
    expect(only(I2C_SPECS, i2cPads, f4, f7)).toEqual(["I2C2 PB3@9", "I2C3 PB4@9"])
    expect(LTDC_PADS[f4].B3).not.toContain("PD10/14")
    expect(LTDC_PADS[f4].B4).not.toContain("PE12/14")
  })
})

describe("STM32F746IG pins against DS10916 Table 10", () => {
  const pins = table<PinRow>("ds10916/ds10916-rev5-pins.json")
  const bonded = new Set(pins.map((p) => p.port_pin))
  const additional = new Map(pins.flatMap((p) => (p.port_pin ? p.additional_functions.map((f) => [f, p.port_pin!] as const) : [])))

  it("bonds every modelled pad out on the LQFP176 but the LTDC's on PI12–PI15, PJ and PK", () => {
    const emulated = [...inTheEmulator(PACKAGES.find((p) => p.chip === STM32F746IG)!).signals]
    const missing = emulated.flatMap(([signal, pads]) => pads.map((p) => p.split("@")[0]).filter((pad) => !bonded.has(pad)).map((pad) => `${signal} ${pad}`))
    expect(missing.filter((entry) => !/^LCD_\w+ P(I1[2-5]|J\d+|K\d+)$/.test(entry))).toEqual([])
  })

  it("puts ADC1–3 channels 0–15 on the pads ADCx_INn names", () => {
    const expected: Record<string, string> = {}
    for (const [f, pad] of additional) {
      const [, adcs, channel] = /^ADC(\d+)_IN(\d+)$/.exec(f) ?? [, "", ""]
      for (const adc of adcs) expected[`ADC${adc}_IN${channel}`] = pad
    }
    const actual: Record<string, string> = {}
    for (const adc of [1, 2, 3])
      for (let channel = 0; channel < 16; channel++) {
        const pad = adcPad(adc, channel)
        if (pad) actual[`ADC${adc}_IN${channel}`] = padName(pad)
      }
    expect(actual).toEqual(expected)
  })

  it("puts the DAC outputs and WKUP1–6 on their pads, in RM0385's order", () => {
    expect(DAC_PADS).toEqual([additional.get("DAC_OUT1"), additional.get("DAC_OUT2")])
    expect(WKUP_V2.map((key) => padName({ port: key >> 4, pin: key & 15 }))).toEqual([1, 2, 3, 4, 5, 6].map((n) => additional.get(`WKUP${n}`)))
  })
})
