import type { BlProfile } from "@/mcu/bl616/chip"
import type { ModelElement, NodeRef } from "./types"

/** The GPIOs the QFN-40 package brings out, with their pins (BL616 datasheet 2.5, table 3.1). */
export const BL616_GPIO: Readonly<Record<number, number>> = { 0: 4, 1: 5, 2: 6, 3: 7, 10: 9, 11: 10, 12: 11, 13: 12, 14: 13, 15: 14, 16: 15, 17: 16, 20: 27, 21: 28, 22: 29, 27: 31, 28: 32, 29: 33, 30: 34 }
const ADC: Readonly<Record<number, number>> = { 0: 9, 1: 8, 2: 2, 3: 3, 10: 7, 12: 6, 13: 5, 14: 4, 20: 0, 27: 10 }
const CARD: Readonly<Record<number, string>> = { 10: "SDH DAT1", 11: "SDH DAT0", 12: "SDH CLK", 13: "SDH CMD", 14: "SDH DAT3", 15: "SDH DAT2" }

/** What a GPIO can carry (BL616 datasheet 2.5, table 3.1); a UART signal goes to any of them. */
export function blFunctions(n: number): string {
  return [
    ...(n in ADC ? [`ADC CH${ADC[n]}`] : []),
    `SPI ${["SS", "SCLK", "MISO", "MOSI"][n & 3]}`,
    `I2C0/1 ${n & 1 ? "SDA" : "SCL"}`,
    `PWM CH${n & 3}`,
    `I2S ${["BCLK", "FS", "DI", "DO"][n & 3]}`,
    ...(n in CARD ? [CARD[n]] : []),
    ...(n === 16 ? ["XTAL32K_IN"] : n === 17 ? ["XTAL32K_OUT"] : []),
    `JTAG ${["TMS", "TCK", "TDO", "TDI"][n & 3]}`,
    "any UART signal",
  ].join(" / ")
}

/** A GPIO pad of a BL616 on the rail `vdd` (BL616 datasheet 2.5, tables 5.1 and 5.3). */
export function blPad({ electrical: e }: BlProfile, vdd: NodeRef, node: NodeRef, n: number): ModelElement {
  return {
    kind: "GPIO",
    node,
    vddNode: vdd,
    drive: { ohms: e.outputOhms },
    pull: (e.pullUpOhms + e.pullDownOhms) / 2,
    limits: { current: e.pinCurrentMax, voltage: e.tolerantPins.includes(n) ? e.tolerantVoltageMax : e.pinVoltageMax, fail: "short" },
  }
}

/** The supply load of a BL616 behind one rail. */
export const blLoad = ({ electrical: e }: BlProfile, vdd: NodeRef, gnd: NodeRef): ModelElement => ({ kind: "R", a: vdd, b: gnd, value: e.vdd / e.run, live: "$idd", supply: true, limits: { voltage: e.vddMax, fail: "short" }, label: "BL616 supply" })

/** CHIP_EN and the boot pin GPIO2 as the M0S module holds them (M0S schematic 1.0: R2, C16, R4). */
export const m0sPulls = (vdd: NodeRef, gnd: NodeRef, enable: NodeRef, boot: NodeRef): ModelElement[] => [
  { kind: "R", a: vdd, b: enable, value: 33e3, label: "R2 of the module" },
  { kind: "C", a: enable, b: gnd, value: 100e-9, label: "C16 of the module" },
  { kind: "R", a: boot, b: gnd, value: 33e3, label: "R4 of the module" },
]
