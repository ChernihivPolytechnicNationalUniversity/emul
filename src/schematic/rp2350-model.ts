import type { RpProfile } from "@/mcu/rp2350/chip"
import type { ModelElement, NodeRef } from "./types"

const isAnalog = (name: string) => /^GPIO2[6-9]$/.test(name)

/** A GPIO pad of an RP2350 on the rail `vdd` (RP2350 datasheet, tables 1680 and 1683). */
export function rpPad({ electrical: e }: RpProfile, vdd: NodeRef, node: NodeRef, name: string): ModelElement {
  return {
    kind: "GPIO",
    node,
    vddNode: vdd,
    drive: { ohms: e.outputOhms[1].low, byStrength: e.outputOhms },
    pull: (e.pullUpOhms + e.pullDownOhms) / 2,
    limits: { voltage: isAnalog(name) ? e.vdd + e.analogPinAboveVdd : e.pinVoltageMax, fail: "short" },
  }
}

type Rp2350Nodes = {
  gnd: NodeRef; iovdd: NodeRef; dvdd: NodeRef; qspi: NodeRef; usb: NodeRef; adc: NodeRef
  vregIn: NodeRef; vregAnalog: NodeRef; vregGround: NodeRef; vregSwitch: NodeRef; vregFeedback: NodeRef
  run: NodeRef; debug: readonly NodeRef[]; oscillator: readonly NodeRef[]
  usbData: readonly NodeRef[]
  qspiUp: readonly NodeRef[]; qspiDown: readonly NodeRef[]
}

const SWITCH_OHMS = 1
/** The switch to ground takes current back from the coil, which the averaged converter does not. */
const SINKS_ABOVE = 1.2
/** The solver's step overshoots into the coil's capacitor at power-up where the real control loop does not: this long is not held against the chip. */
const CORE_OVERSHOOT = { seconds: 1e-3, surgeVoltage: 2 }
/** RP2350 datasheet, §2.2: VREG_AVDD draws about 200 µA. */
const ANALOG_AMPS = 200e-6
/** What the core takes at 150 MHz, whose drop across the switch the real converter makes up for. */
const CORE_AMPS = 0.025
const OPEN_SUPPLY_OHMS = 1e6
const INPUT_OHMS = 10e6
/** RP2350 datasheet, table 1684: the pull-downs of the USB pins. */
const USB_PULL_DOWN = 15e3

/** The die of a bare RP2350 between its supply pins: the converter, averaged over its switching, the core's load and the pulls. */
export function rpDie({ electrical: e }: RpProfile, at: Rp2350Nodes): ModelElement[] {
  const pull = (a: NodeRef, b: NodeRef, value: number): ModelElement => ({ kind: "R", a, b, value, hidden: true })
  const rail = (node: NodeRef, volts = e.vddMax, value = OPEN_SUPPLY_OHMS): ModelElement => ({ kind: "R", a: node, b: at.gnd, value, hidden: true, limits: { voltage: volts, fail: "short" } })
  return [
    { kind: "GND", node: at.gnd },
    pull(at.vregGround, at.gnd, SWITCH_OHMS),
    { kind: "REG", in: at.vregIn, out: "$lx", gnd: at.gnd, value: e.core.volts + SWITCH_OHMS * CORE_AMPS, imax: 0.3, en: at.vregAnalog, enOn: 1.1, enOff: 0.87, buckBoost: { eff: e.core.efficiency, on: 1.1, off: 0.87, ilim: 0.5 }, label: "Core regulator" },
    { kind: "D", anode: at.gnd, cathode: at.vregSwitch, zener: SINKS_ABOVE, hidden: true },
    { kind: "R", a: "$lx", b: at.vregSwitch, value: SWITCH_OHMS, hidden: true },
    { kind: "R", a: at.dvdd, b: at.gnd, value: (e.core.volts * e.core.volts) / (e.vdd * e.run * e.core.efficiency), live: "$core", supply: true, limits: { voltage: e.core.voltsMax, fail: "short", overstress: CORE_OVERSHOOT }, label: "Core supply" },
    rail(at.iovdd),
    rail(at.qspi),
    rail(at.usb),
    rail(at.adc),
    rail(at.vregIn, 5.5),
    rail(at.vregAnalog, e.vddMax, e.vdd / ANALOG_AMPS),
    pull(at.vregFeedback, at.gnd, INPUT_OHMS),
    { kind: "R", a: at.iovdd, b: at.run, value: e.runPullUp, label: "RUN pull-up", hidden: true },
    ...at.debug.map((node) => pull(at.iovdd, node, e.pullUpOhms)),
    ...at.oscillator.map((node) => pull(node, at.gnd, INPUT_OHMS)),
    ...at.usbData.map((node) => pull(node, at.gnd, USB_PULL_DOWN)),
    ...at.qspiUp.map((node) => pull(at.qspi, node, e.pullUpOhms)),
    ...at.qspiDown.map((node) => pull(node, at.gnd, e.pullDownOhms)),
  ]
}
