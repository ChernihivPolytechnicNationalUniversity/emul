import { RP2350A_BARE, RP2354A, type RpProfile } from "@/mcu/rp2350/chip"
import { DOCS } from "../datasheets/docs"
import { mcuSymbol } from "../ic-symbol"
import { ChipIcon } from "../icons"
import { rpDie, rpPad } from "../rp2350-model"
import type { Claim, ComponentDef, Datasheet, McuFlash, PinKind } from "../types"

const WIDTH = 16

/** RP2350 datasheet, tables 1674 to 1679: the QFN-60 column. */
const GPIO_AT = [2, 3, 4, 5, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19, 27, 28, 29, 31, 32, 33, 34, 35, 36, 37, 40, 41, 42, 43]
const FIRST_ANALOG = 26
const PADS: Record<string, { n: readonly number[]; note?: string; kind?: PinKind }> = {
  IOVDD: { n: [1, 11, 20, 30, 38, 45], note: "Supply of the GPIO pins, 1.62–3.63 V: pins 1, 11, 20, 30, 38 and 45" },
  QSPI_IOVDD: { n: [54], note: "Supply of the QSPI pins: the voltage of the flash" },
  USB_OTP_VDD: { n: [53], note: "3.3 V for the USB pins and the fuses. Needed without USB too" },
  ADC_AVDD: { n: [44], note: "Supply and reference of the ADC, 3.3 V" },
  VREG_AVDD: { n: [46], note: "3.3 V for the core regulator's control and the power-on reset, through 33 Ω and 4.7 µF" },
  VREG_VIN: { n: [49], note: "Input of the core regulator, 2.7–5.5 V" },
  DVDD: { n: [6, 23, 39], note: "Supply of the core, 1.1 V: pins 6, 23 and 39. More than 1.21 V destroys the chip" },
  GND: { n: [61], note: "The pad under the chip", kind: "gnd" },
  VREG_PGND: { n: [47], note: "Ground of the core regulator", kind: "gnd" },
  VREG_LX: { n: [48], note: "The regulator's switch: a 3.3 µH coil from here to DVDD" },
  VREG_FB: { n: [50], note: "The regulator measures DVDD here. To ground when DVDD has a supply of its own" },
  XIN: { n: [21], note: "12 MHz crystal, or a clock signal" },
  XOUT: { n: [22], note: "The other side of the crystal, through 1 kΩ" },
  RUN: { n: [26], note: "Low holds the chip in reset; pulled up inside" },
  SWCLK: { n: [24], note: "Serial wire debug, pulled up inside" },
  SWDIO: { n: [25], note: "Serial wire debug, pulled up inside" },
  USB_DP: { n: [52], note: "USB D+, through 27 Ω" },
  USB_DM: { n: [51], note: "USB D−, through 27 Ω" },
  QSPI_SS: { n: [60], note: "Chip select of the flash. Low at reset starts the USB bootloader" },
  QSPI_SCLK: { n: [56], note: "Clock of the flash" },
  QSPI_SD0: { n: [57], note: "Flash data 0, its DI" },
  QSPI_SD1: { n: [59], note: "Flash data 1, its DO" },
  QSPI_SD2: { n: [58], note: "Flash data 2, its WP" },
  QSPI_SD3: { n: [55], note: "Flash data 3, its HOLD" },
}
const INSIDE_NOTES: Record<string, string> = {
  QSPI_IOVDD: "3.3 V for the QSPI pins and the flash in the package",
  QSPI_SS: "Chip select of the flash in the package. Low at reset starts the USB bootloader",
  QSPI_SCLK: "On the flash in the package too: leave it open",
  QSPI_SD0: "On the flash in the package too: leave it open",
  QSPI_SD1: "On the flash in the package too: leave it open",
  QSPI_SD2: "On the flash in the package too: leave it open",
  QSPI_SD3: "On the flash in the package too: leave it open",
}

const CLOCKS: Record<number, string> = { 12: "GPIN0", 13: "GPOUT0", 14: "GPIN1", 15: "GPOUT1", 20: "GPIN0", 21: "GPOUT0", 22: "GPIN1", 23: "GPOUT1", 24: "GPOUT2", 25: "GPOUT3" }
/** RP2350 datasheet, table 3. */
export function gpioFunctions(n: number): string {
  const uart = ((n + 4) >> 3) & 1
  return [
    ...(n >= FIRST_ANALOG ? [`ADC${n - FIRST_ANALOG}`] : []),
    `SPI${(n >> 3) & 1} ${["RX", "CSn", "SCK", "TX"][n & 3]}`,
    `UART${uart} ${["TX", "RX", "CTS or TX", "RTS or RX"][n & 3]}`,
    `I2C${(n >> 1) & 1} ${n & 1 ? "SCL" : "SDA"}`,
    `PWM${(n >> 1) & 7} ${n & 1 ? "B" : "A"}`,
    ...(n >= 12 && n < 20 ? ["HSTX"] : []),
    ...(n in CLOCKS ? [`CLOCK ${CLOCKS[n]}`] : []),
    ...([0, 8, 19].includes(n) ? ["QMI CS1n"] : []),
    "PIO",
  ].join(" / ")
}

const gpioName = (n: number) => (n >= FIRST_ANALOG ? `GPIO${n}_ADC${n - FIRST_ANALOG}` : `GPIO${n}`)
const gpios = GPIO_AT.map((_, n) => gpioName(n))

function rp2350Chip(chip: RpProfile, about: Pick<ComponentDef, "id" | "description" | "keywords"> & { subtitle: string; notes: Record<string, string>; flash: McuFlash; quadLeast: number }): ComponentDef {
  const { subtitle, notes, flash, quadLeast, ...own } = about
  const symbol = mcuSymbol({
    width: WIDTH,
    title: chip.name,
    subtitle,
    left: [
      { names: ["IOVDD", "QSPI_IOVDD", "USB_OTP_VDD", "ADC_AVDD", "VREG_VIN"], kind: "power" },
      { names: ["VREG_AVDD"], kind: "power" },
      { names: ["VREG_LX", "VREG_FB", "DVDD"], kind: "power" },
      { names: ["GND", "VREG_PGND"], kind: "gnd" },
      { names: ["XIN", "XOUT"] },
      { names: ["RUN", "SWCLK", "SWDIO"] },
      { names: ["USB_DM", "USB_DP"] },
      { names: ["QSPI_SS", "QSPI_SCLK", "QSPI_SD0", "QSPI_SD1", "QSPI_SD2", "QSPI_SD3"] },
    ],
    right: [{ names: gpios.slice(0, 8) }, { names: gpios.slice(8, 16) }, { names: gpios.slice(16, 26) }, { names: gpios.slice(26) }],
    pin(name, kind) {
      const n = gpios.indexOf(name)
      const pad = PADS[name]
      return {
        id: n < 0 ? name : `GPIO${n}`,
        label: name,
        kind: kind ?? "digital",
        mcu: n >= 0 ? `GPIO${n}` : name.startsWith("SW") ? name : undefined,
        fn: n < 0 ? undefined : gpioFunctions(n),
        connector: "QFN-60",
        connectorPin: n < 0 ? pad.n[0] : GPIO_AT[n],
        note: n < 0 ? (notes[name] ?? pad.note) : n >= FIRST_ANALOG ? "Not 5 V tolerant" : undefined,
      }
    },
  })
  const e = chip.electrical
  return {
    ...own,
    name: chip.name,
    category: "mcus",
    icon: ChipIcon,
    prefix: "DD",
    ...symbol,
    model: [
      ...rpDie(chip, {
        gnd: "GND", iovdd: "IOVDD", dvdd: "DVDD", qspi: "QSPI_IOVDD", usb: "USB_OTP_VDD", adc: "ADC_AVDD",
        vregIn: "VREG_VIN", vregAnalog: "VREG_AVDD", vregGround: "VREG_PGND", vregSwitch: "VREG_LX", vregFeedback: "VREG_FB",
        run: "RUN", debug: ["SWCLK", "SWDIO"], oscillator: ["XIN", "XOUT"], usbData: ["USB_DP", "USB_DM"],
        qspiUp: ["QSPI_SS", "QSPI_SD2", "QSPI_SD3"], qspiDown: ["QSPI_SCLK", "QSPI_SD0", "QSPI_SD1"],
      }),
      ...symbol.pins.flatMap((p) => (p.mcu ? [rpPad(chip, "IOVDD", p.id, p.mcu)] : [])),
    ],
    hideIdle: true,
    chip: chip.id,
    mcuPower: "IOVDD",
    mcuReset: "RUN",
    mcuVref: "ADC_AVDD",
    mcuCircuit: {
      supplies: [
        { pin: "VREG_AVDD", least: 1.1, min: 3.135 },
        { pin: "USB_OTP_VDD", least: 1.62, min: 3.135 },
        { pin: "DVDD", least: 0.957, falls: 0.946, min: 1.05 },
        { pin: "VREG_VIN", min: 2.7 },
        { pin: "QSPI_IOVDD", min: quadLeast },
        { pin: "ADC_AVDD", min: 1.62 },
      ],
      coil: { from: "VREG_LX", to: "DVDD", feedback: "VREG_FB" },
      crystal: { in: "XIN", out: "XOUT", hz: [12e6] },
      flash,
      bootLow: "QSPI_SS",
    },
    info: {
      Package: "QFN-60, 7 × 7 mm",
      Cores: "Two Cortex-M33 or two Hazard3",
      Flash: "inside" in flash ? "2 MB, inside" : "external, on QSPI",
      "Core supply": "1.1 V, coil on VREG_LX",
      "Absolute maximum": `IOVDD ${e.vddMax} V`,
      "Core maximum": `DVDD ${e.core.voltsMax} V`,
      "To upload": "QSPI_SS low at reset",
    },
  }
}

const KEYWORDS = ["Raspberry Pi", "RP2350", "Arm", "Cortex-M33", "RISC-V", "Hazard3", "PIO", "QFN-60", "MCU", "Pico 2"]

export const rp2350a = rp2350Chip(RP2350A_BARE, {
  id: "rp2350a",
  description: "Arm/RISC-V MCU, external flash",
  keywords: ["RP2350A", ...KEYWORDS],
  subtitle: "2 × Cortex-M33 / Hazard3 · QFN-60",
  notes: {},
  flash: { supply: "QSPI_IOVDD", least: 1.62, select: "QSPI_SS", clock: "QSPI_SCLK", data: ["QSPI_SD0", "QSPI_SD1", "QSPI_SD2", "QSPI_SD3"] },
  quadLeast: 1.62,
})
export const rp2354a = rp2350Chip(RP2354A, {
  id: "rp2354a",
  description: "Arm/RISC-V MCU, 2 MB flash",
  keywords: ["RP2354A", "RP2354", ...KEYWORDS],
  subtitle: "2 × M33 / Hazard3 · 2 MB · QFN-60",
  notes: INSIDE_NOTES,
  flash: { supply: "QSPI_IOVDD", least: 2.7, inside: RP2354A.flash.bytes },
  quadLeast: 2.97,
})

export const defs: ComponentDef[] = [rp2350a, rp2354a]

const bare = "tests/chips/rp2350-bare-chips.test.ts"
const MODELLED: Claim[] = [
  { what: "Both Arm cores", test: "tests/chips/rp2350-arm.test.ts" },
  { what: "Both RISC-V cores", test: "tests/chips/rp2350-firmware.test.ts" },
  { what: "Core regulator and its coil", cite: { page: 407, at: "§6.3" }, test: bare },
  { what: "Reset below 0.957 V DVDD", cite: { page: 463, at: "Table 570" }, test: bare },
  { what: "Crystal on XIN and XOUT", test: bare },
  { what: "QSPI_SS picks the bootloader", cite: { page: 340, at: "Table 462" }, test: bare },
  { what: "Dies above 1.21 V DVDD", cite: { page: 1336, at: "Table 1680" }, test: bare },
  { what: "SWD pins", test: "tests/chips/rp2350-swd.test.ts" },
]
const record = (chip: RpProfile, extra: Pick<Datasheet, "modelled" | "notModelled">, flashAt: { page: number; at: string }): Datasheet => ({
  maker: "Raspberry Pi",
  package: "QFN-60, 7 × 7 mm",
  docs: [DOCS["raspberrypi-rp2350"], DOCS["raspberrypi-rp2350-errata"], DOCS["raspberrypi-rp2350-hardware"], DOCS["riscv-unprivileged"], ...(chip === RP2354A ? [] : [DOCS["winbond-w25q128jv"]])],
  specs: [],
  characteristics: [
    { kind: "supply", value: { min: 1.62, typ: 3.3, max: 3.63 }, limit: { max: 3.63 }, cite: { page: 1341, at: "Table 1688" }, limitCite: { page: 1336, at: "Table 1680" } },
    { kind: "clock", value: { max: 150e6 }, cite: { page: 14, at: "§1" } },
    { kind: "flash", value: chip === RP2354A ? { typ: chip.flash.bytes } : { max: chip.flash.bytes }, cite: flashAt },
    { kind: "ram", value: { typ: 520 * 1024 }, cite: { page: 14, at: "§1" } },
    { kind: "ioPins", value: { typ: 30 }, cite: { page: 14, at: "Table 1" } },
    { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: chip.electrical.pinVoltageMax }, cite: { page: 1337, at: "Table 1683" }, limitCite: { page: 1336, at: "Table 1680" } },
    { kind: "pinCurrent", value: { max: 12e-3, sym: true }, per: "pin", cite: { page: 1337, at: "Table 1683, 12 mA setting" } },
    { kind: "temperature", value: { min: -40, max: 85 }, limit: { max: 125 }, cite: { page: 1337, at: "Table 1682" }, limitCite: { page: 1336, at: "Table 1680" } },
  ],
  ...extra,
})
const NOT_MODELLED: Claim[] = [{ what: "No Arm Non-secure state" }, { what: "No BOOTSEL drive" }, { what: "No UART boot" }, { what: "No regulator ripple" }, { what: "No QSPI signals" }, { what: "No HSTX picture" }, { what: "No cable on USB pins" }, { what: "No USB host mode" }]
rp2350a.datasheet = record(RP2350A_BARE, { modelled: [{ what: "Program from an external flash", cite: { doc: "raspberrypi-rp2350-hardware", page: 11, at: "§3.1" }, test: bare }, ...MODELLED], notModelled: NOT_MODELLED }, { page: 14, at: "§1" })
rp2354a.datasheet = record(RP2354A, { modelled: [{ what: "Program from the flash inside", cite: { page: 1328, at: "§14.3" }, test: bare }, ...MODELLED], notModelled: [...NOT_MODELLED, { what: "No second flash or PSRAM" }] }, { page: 14, at: "Table 1" })
