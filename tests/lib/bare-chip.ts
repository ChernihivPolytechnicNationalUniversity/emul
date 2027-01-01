import { getDef } from "@/schematic/registry"
import type { PlacedObject } from "@/schematic/types"
import { boardBench } from "./board-bench"

type Bench = ReturnType<typeof boardBench>
export type Wire = readonly [from: string, to: string]

/**
 * A bare chip on a sheet with the parts of its maker's minimal circuit, each wire as "part.pin", "3V3" or "GND";
 * the chip itself is "U". `without` leaves wires out by their first end, and `also` adds some.
 */
export function minimalCircuit(def: string, folder: string, parts: Record<string, readonly [def: string, props?: Record<string, string>]>, wires: readonly Wire[], image?: string | Uint8Array) {
  const at = (without: readonly string[] = [], also: readonly Wire[] = []) => {
    const b: Bench = boardBench(def, folder, image)
    const placed = new Map<string, PlacedObject>([["U", b.board]])
    Object.entries(parts).forEach(([name, [part, props]], i) => placed.set(name, b.place(part, 30 + 14 * (i % 4), 14 * Math.floor(i / 4), props)))
    placed.set("3V3", b.place("supply", -20, 0, { value: "+3V3", voltage: "3.3 V" }))
    placed.set("GND", b.place("ground", -20, 20))
    const end = (name: string): [PlacedObject, string] => {
      const [object, pin] = name.split(".")
      return [placed.get(object)!, pin ?? (object === "GND" ? "GND" : "V")]
    }
    const real = (name: string) => {
      const [object, pin] = end(name)
      if (!getDef(object.def)!.pins.some((p) => p.id === pin)) throw new Error(`${name} is no pin of ${object.def}`)
      return [object, pin] as const
    }
    for (const [from, to] of [...wires.filter(([from]) => !without.includes(from)), ...also]) b.wire(...real(from), ...real(to))
    return { ...b, part: (name: string) => placed.get(name)! }
  }
  return at
}

/** Hardware design with RP2350, figure 15, by its own part names. */
export const RP2350_PARTS = {
  L1: ["inductor", { value: "3.3 µH" }], C7: ["capacitor", { value: "4.7 µF" }], C6: ["capacitor", { value: "4.7 µF" }], C9: ["capacitor", { value: "4.7 µF" }],
  R3: ["resistor", { value: "33 Ω" }], X1: ["crystal", { value: "12 MHz" }], R2: ["resistor", { value: "1 kΩ" }], C3: ["capacitor", { value: "15 pF" }], C4: ["capacitor", { value: "15 pF" }],
  R6: ["resistor", { value: "1 kΩ" }], SW1: ["pushbutton"], U3: ["w25q128jv"], R9: ["resistor", { value: "470 Ω" }], D1: ["led"],
} as const
export const RP2350_WIRES: Wire[] = [
  ["U.IOVDD", "3V3"], ["U.QSPI_IOVDD", "3V3"], ["U.USB_OTP_VDD", "3V3"], ["U.ADC_AVDD", "3V3"], ["U.VREG_VIN", "3V3"], ["U.GND", "GND"], ["U.VREG_PGND", "GND"],
  ["C6.1", "3V3"], ["C6.2", "GND"], ["R3.1", "3V3"], ["R3.2", "U.VREG_AVDD"], ["C9.1", "U.VREG_AVDD"], ["C9.2", "GND"],
  ["L1.1", "U.VREG_LX"], ["L1.2", "U.DVDD"], ["U.VREG_FB", "U.DVDD"], ["C7.1", "U.DVDD"], ["C7.2", "GND"],
  ["X1.1", "U.XIN"], ["X1.2", "R2.1"], ["R2.2", "U.XOUT"], ["C3.1", "X1.1"], ["C3.2", "GND"], ["C4.1", "X1.2"], ["C4.2", "GND"],
  ["U.GPIO25", "R9.1"], ["R9.2", "D1.1"], ["D1.2", "GND"],
  ["R6.1", "U.QSPI_SS"], ["R6.2", "SW1.1"], ["SW1.2", "GND"],
]
export const RP2350_FLASH: Wire[] = [
  ["U3.CS", "U.QSPI_SS"], ["U3.CLK", "U.QSPI_SCLK"], ["U3.IO0", "U.QSPI_SD0"], ["U3.IO1", "U.QSPI_SD1"], ["U3.IO2", "U.QSPI_SD2"], ["U3.IO3", "U.QSPI_SD3"], ["U3.VCC", "3V3"], ["U3.GND", "GND"],
]

export const BL616_LAMP = { R9: ["resistor", { value: "5.1 kΩ" }], D4: ["led"] } as const
export const BL616_LAMP_WIRES: Wire[] = [["D4.1", "3V3"], ["D4.2", "R9.1"], ["R9.2", "U.GPIO27"]]
/** BL616 datasheet 2.5, figure 7.1, with the values of the M0S schematic. */
export const BL616_PARTS = {
  L1: ["inductor", { value: "2.2 µH" }], C15: ["capacitor", { value: "4.7 µF" }], C7: ["capacitor", { value: "2.2 µF" }], C5: ["capacitor", { value: "4.7 µF" }], C11: ["capacitor", { value: "2.2 µF" }],
  Y1: ["crystal", { value: "40 MHz" }], R2: ["resistor", { value: "33 kΩ" }], C16: ["capacitor", { value: "100 nF" }], R4: ["resistor", { value: "33 kΩ" }], ...BL616_LAMP,
} as const
const BL616_RAILS = ["AVDD33_AON", "PVDD33_DCDC", "VDDIO1", "VDDIO2", "VDDIO_USB", "AVDD33_RF1", "AVDD33_RF2", "AVDD33_RF3"]
export const BL616_WIRES: Wire[] = [
  ...BL616_RAILS.map((rail): Wire => [`U.${rail}`, "3V3"]), ["U.GND", "GND"],
  ["L1.1", "U.SW_DCDC"], ["L1.2", "U.DCDC_OUT"], ["C15.1", "U.DCDC_OUT"], ["C15.2", "GND"], ["U.AVDD18_RF", "U.DCDC_OUT"], ["U.AVDD15_RF1", "U.AVDD15_RF2"], ["C11.1", "U.AVDD15_RF1"], ["C11.2", "GND"],
  ["C7.1", "U.DVDD11"], ["C7.2", "GND"], ["C5.1", "U.VDD18_FLASH"], ["C5.2", "GND"],
  ["Y1.1", "U.XTAL_IN"], ["Y1.2", "U.XTAL_OUT"], ["R2.1", "3V3"], ["R2.2", "U.CHIP_EN"], ["C16.1", "U.CHIP_EN"], ["C16.2", "GND"], ["R4.1", "U.GPIO2"], ["R4.2", "GND"], ...BL616_LAMP_WIRES,
]
