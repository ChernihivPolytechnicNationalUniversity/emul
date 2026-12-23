import { BatteryMediumIcon, CircleDashedIcon, CpuIcon, NetworkIcon, ZapIcon } from "lucide-react"
import { i2c, module, port, spi, uart } from "./code/circuit"
import { need } from "./registry"
import { systemExam } from "./exam"
import { transistorLogic } from "./logic"
import { ne555Flasher, nucleoShiftRegister } from "./timers"
import { metronome } from "./metronome"
import { buzzerExamples } from "./buzzers"
import { example, type Example } from "./example"
import { ledWithResistor, mainsRectifier, standWithScreen } from "./examples/blocks"
import { nucleoSevenSeg } from "./examples/sevenseg"
import { nucleoKeypad } from "./examples/keypad"
import { nucleoEncoder } from "./examples/encoder"
import { nucleoServo } from "./examples/servo"
import { nucleoLcdI2c } from "./examples/lcd-i2c"
import { nucleoOled } from "./examples/oled"
import { nanoDimmer } from "./examples/nano-dimmer"
import { nanoDs18b20 } from "./examples/nano-ds18b20"
import { opampExamples } from "./examples/opamp"
import { blackpillBlink, blackpillTinyusb, blackpillF401ccBlink, blackpillF401ceBlink, discoveryAudio, discoveryRunningLight, discoveryTilt, h405Blink, netduinoBlink } from "./examples/discovery"
import { lab1Project, lab1RunningLightProject, lcdProject, nucleoApp } from "./projects"

export type { Example } from "./example"

/**
 * Mains → transformer → bridge rectifier → filter capacitor → load.
 * D1/D2 feed the + corner, D3/D4 return from the − corner.
 */
const powerSupply = example({
  id: "power-supply",
  name: "Basic power supply",
  description: "230 V mains, 12 V transformer, bridge rectifier, 1000 µF filter and an LED load.",
  icon: ZapIcon,
  circuit(c) {
    const mains = c.use(mainsRectifier, { at: [0, 0] })
    const filter = c.part("capacitor-polarized", { at: [26, 2], rotation: 90, props: { value: "1000 µF", vmax: "25 V" } })
    const load = c.part("resistor", { at: [30, 2], rotation: 90, props: { value: "1 kΩ", power: "0.5" } })
    const r = c.part("resistor", { at: [34, 2], rotation: 90, props: { value: "1 kΩ", power: "0.25" } })
    const led = c.part("led", { at: [34, 6], rotation: 90, props: { value: "green" } })
    const gnd = c.ground(17, 13)

    // + corner out to the filter and the load.
    c.wire(mains.plus, filter.pin("+"), [[17, 1], [27, 1]])
    c.wire(filter.pin("+"), load.pin("1"), [[27, 1], [31, 1]])
    c.wire(load.pin("1"), r.pin("1"), [[31, 1], [35, 1]])
    c.touch(r.pin("2"), led.pin("A"))
    // − corner down to ground, and the returns along it.
    c.wire(mains.minus, gnd)
    c.wire(filter.pin("−"), gnd)
    c.wire(load.pin("2"), filter.pin("−"), [[31, 7], [27, 7]])
    c.wire(led.pin("K"), load.pin("2"))
  },
})

const sineIntoResistor = module({
  name: "leg",
  settings: { freq: "100 Hz", phase: "0" },
  ports: {},
  build(c, { freq, phase }) {
    const src = c.part("ac-source", { at: [0, 2], props: { value: "1 V", freq, phase, offset: "0 V", rint: "1 Ω", imax: "1 A" } })
    const r = c.part("resistor", { at: [3, 3], rotation: 90, props: { value: "1 kΩ", power: "0.25" } })
    const gnd = c.ground(3, 9)
    c.wire(src.pin("+"), r.pin("1"), [[1, 1], [4, 1]])
    c.wire(r.pin("2"), gnd, [[4, 8], [3, 8]])
    c.wire(src.pin("-"), gnd, [[1, 8], [3, 8]])
    return {}
  },
})

/**
 * Two pairs of sine sources for the oscilloscope's XY mode: equal frequencies a quarter
 * period apart trace a circle, a 3:2 ratio the classic Lissajous knot. Probe one source of a
 * pair, hold it, probe the other, switch the scope to XY.
 */
const lissajous = example({
  id: "lissajous",
  name: "Lissajous figures",
  description: "Sine pairs for the oscilloscope's XY mode: 100 Hz against 100 Hz at 90° draws a circle, 300 Hz against 200 Hz a knot.",
  icon: CircleDashedIcon,
  circuit(c) {
    c.use(sineIntoResistor, { at: [0, 0] })
    c.use(sineIntoResistor, { at: [8, 0], settings: { phase: "90" } })
    c.use(sineIntoResistor, { at: [20, 0], settings: { freq: "300 Hz" } })
    c.use(sineIntoResistor, { at: [28, 0], settings: { freq: "200 Hz" } })
  },
})

/**
 * The seven-resistor bridge from the sketch: R4 ∥ R1 from A to the left corner, R2 to the
 * right corner, R3 bridging the two, R6 and R7 down to the bottom corner and R5 out to B.
 * Unbalanced, so no pair of arms reduces: every drop has to come out of the node equations.
 */
const bridge = example({
  id: "bridge",
  name: "Resistor bridge",
  description: "Unbalanced seven-resistor bridge across 12 V, with R3 bridging the two arms.",
  icon: NetworkIcon,
  circuit(c) {
    // Designators follow the sketch rather than the order the parts are placed in.
    const r1 = c.part("resistor", { ref: "R1", at: [14, 3], rotation: 315, props: { value: "1 kΩ", power: "0.25" } })
    const r2 = c.part("resistor", { ref: "R2", at: [17, 3], rotation: 225, props: { value: "2.2 kΩ", power: "0.25" } })
    const r6 = c.part("resistor", { ref: "R6", at: [14, 6], rotation: 225, props: { value: "3.3 kΩ", power: "0.25" } })
    const r7 = c.part("resistor", { ref: "R7", at: [17, 6], rotation: 315, props: { value: "680 Ω", power: "0.25" } })
    const r3 = c.part("resistor", { ref: "R3", at: [15, 5], props: { value: "4.7 kΩ", power: "0.25" } })
    const r4 = c.part("resistor", { ref: "R4", at: [4, 1], rotation: 90, props: { value: "1.5 kΩ", power: "0.25" } })
    const r5 = c.part("resistor", { ref: "R5", at: [8, 11], props: { value: "470 Ω", power: "0.25" } })
    // A is the top rail: the supply, R4 and the top corner of the bridge are one node.
    c.wire(c.supply(5, -2, 12), r4.pin("1"))
    c.wire(r4.pin("1"), r1.pin("2"), [[5, 0], [17, 0]])
    c.touch(r1.pin("2"), r2.pin("2"))
    // Left corner.
    c.wire(r4.pin("2"), r1.pin("1"), [[5, 6]])
    c.touch(r1.pin("1"), r6.pin("2"))
    c.wire(r1.pin("1"), r3.pin("1"))
    // Right corner.
    c.touch(r2.pin("1"), r7.pin("2"))
    c.wire(r3.pin("2"), r7.pin("2"))
    // Bottom corner out through R5 to B, which is ground.
    c.touch(r6.pin("1"), r7.pin("1"))
    c.wire(r6.pin("1"), r5.pin("2"), [[17, 12]])
    c.wire(r5.pin("1"), c.ground(5, 14), [[5, 12]])
  },
})

/** Two AA cells through a switch into an LED: select the battery while it runs to watch the charge and the time left. */
const batteryLife = example({
  id: "battery-life",
  name: "Battery life",
  description: "Two AA alkalines lighting a red LED through 100 Ω. The inspector shows the charge and how long the cells will last; try a CR2032 or a flat pack.",
  icon: BatteryMediumIcon,
  circuit(c) {
    const bat = c.part("battery", { at: [2, 4], props: { chem: "alkaline", cells: "2", capacity: "2.5 Ah", soc: "100" } })
    const sw = c.part("switch", { at: [6, 2] })
    const r = c.part("resistor", { at: [12, 2], props: { value: "100 Ω", power: "0.25" } })
    const led = c.part("led", { at: [18, 2], props: { value: "red" } })
    const gnd = c.ground(24, 11)
    c.wire(bat.pin("+"), sw.pin("1"), [[3, 3]])
    c.wire(sw.pin("2"), r.pin("1"))
    c.wire(r.pin("2"), led.pin("A"))
    c.wire(led.pin("K"), gnd, [[24, 3]])
    c.wire(bat.pin("-"), gnd, [[3, 10], [24, 10]])
  },
})

const chargeBoostChips = example({
  id: "charge-boost-chips",
  name: "Li-ion charger + boost from chips",
  description: "The LX-LCBST's circuit from bare chips: TP4056 at 1 A (R_PROG 1.2 kΩ) with CHRG/STDBY LEDs, DW03 on the cell, MT3608 with 22 µH, an SS34 and 75k/10k for 5.1 V into 100 Ω. SW1 is the USB plug.",
  icon: BatteryMediumIcon,
  circuit(c) {
    const usb = c.part("dc-source", { at: [0, 3], props: { value: "5 V", rint: "0.15 Ω", imax: "3 A" } })
    const plug = c.part("switch", { at: [3, 1] })
    const u1 = c.part("tp4056", { at: [10, 0] })
    const rprog = c.part("resistor", { at: [4, 7], props: { value: "1.2 kΩ" } })
    const r2 = c.part("resistor", { at: [10, -6], props: { value: "1 kΩ" } })
    const led1 = c.part("led", { at: [14, -6], props: { value: "red" } })
    const r3 = c.part("resistor", { at: [10, -3], props: { value: "1 kΩ" } })
    const led2 = c.part("led", { at: [14, -3], props: { value: "blue" } })
    const bat = c.part("battery", { at: [24, 4], props: { chem: "li-ion", cells: "1", capacity: "2 Ah", soc: "50" } })
    const u2 = c.part("dw03", { at: [22, 11] })
    const u3 = c.part("mt3608", { at: [36, 4] })
    const l1 = c.part("inductor", { at: [38, 0], props: { value: "22 µH", imax: "3 A" } })
    const d1 = c.part("diode", { at: [46, 4], props: { value: "SS34", vf: "0.3", imax: "3 A", vrev: "40 V" } })
    const r4 = c.part("resistor", { at: [46, 7], props: { value: "75 kΩ" } })
    const r5 = c.part("resistor", { at: [46, 10], props: { value: "10 kΩ" } })
    const sw = c.part("switch", { at: [52, 4], states: { SW: { on: true } } })
    const load = c.part("resistor", { at: [56, 4], props: { value: "100 Ω", power: "0.5" } })
    c.wire(usb.pin("+"), plug.pin("1"))
    c.wire(usb.pin("-"), c.ground(1, 9))
    c.wire(plug.pin("2"), u1.pin("VCC"))
    c.wire(u1.pin("VCC"), u1.pin("CE"))
    c.wire(u1.pin("TEMP"), rprog.pin("1"))
    c.wire(u1.pin("PROG"), rprog.pin("2"))
    c.wire(rprog.pin("1"), c.ground(4, 10))
    c.wire(u1.pin("GND"), c.ground(15, 10))
    c.wire(r2.pin("1"), r3.pin("1"))
    c.wire(r3.pin("1"), u1.pin("VCC"))
    c.touch(r2.pin("2"), led1.pin("A"))
    c.touch(r3.pin("2"), led2.pin("A"))
    c.wire(led1.pin("K"), u1.pin("CHRG"))
    c.wire(led2.pin("K"), u1.pin("STDBY"))
    c.wire(u1.pin("BAT"), bat.pin("+"))
    c.wire(bat.pin("+"), u2.pin("VDD"), [[28, 4], [28, 9], [26, 9]])
    c.wire(bat.pin("-"), u2.pin("GND"))
    c.wire(u2.pin("VM"), c.ground(29, 17))
    c.wire(bat.pin("+"), u3.pin("IN"))
    c.wire(u3.pin("IN"), u3.pin("EN"))
    c.wire(u3.pin("IN"), l1.pin("1"))
    c.wire(l1.pin("2"), u3.pin("SW"))
    c.wire(u3.pin("SW"), d1.pin("A"))
    c.wire(u3.pin("FB"), r4.pin("1"))
    c.wire(r4.pin("2"), d1.pin("K"))
    c.wire(u3.pin("FB"), r5.pin("1"))
    c.wire(r5.pin("2"), c.ground(51, 13))
    c.wire(u3.pin("GND"), c.ground(41, 12))
    c.wire(d1.pin("K"), sw.pin("1"))
    c.touch(sw.pin("2"), load.pin("1"))
    c.wire(load.pin("2"), c.ground(61, 7))
  },
})

const chargeBoost = example({
  id: "charge-boost",
  name: "Li-ion charger + boost",
  description: "An 18650 on an LX-LCBST module (TP4056 + DW03 + MT3608), 5 V into 100 Ω. Plug the USB-C in to charge; short the output or run the cell flat to see the protection.",
  icon: BatteryMediumIcon,
  circuit(c) {
    const mod = c.part("lx-lcbst", { at: [8, 6] })
    const bat = c.part("battery", { at: [22, 0], props: { chem: "li-ion", cells: "1", capacity: "2 Ah", soc: "50" } })
    const sw = c.part("switch", { at: [0, 1], states: { SW: { on: true } } })
    const load = c.part("resistor", { at: [6, 1], props: { value: "100 Ω", power: "0.5" } })
    c.wire(bat.pin("+"), mod.pin("B+"), [[23, -1], [16, -1]])
    c.wire(bat.pin("-"), mod.pin("B-"), [[23, 5], [19, 5]])
    c.wire(mod.pin("VO+"), sw.pin("1"), [[10, 4], [-1, 4], [-1, 2]])
    c.wire(sw.pin("2"), load.pin("1"))
    c.wire(load.pin("2"), mod.pin("VO-"), [[13, 2]])
    c.free(mod.pin("IN+"), mod.pin("IN−"))
  },
})

/**
 * The Arduino "blink" wiring on a Nucleo-144: D13 through 220 Ω into an LED to GND. The board
 * runs the HAL blink firmware (firmware/hal): LD1 and D13 toggle every 500 ms, LD2 every
 * 100 ms, the USER button toggles LD3 through EXTI.
 */
export const nucleoBlink = example({
  id: "nucleo-blink",
  name: "Nucleo blink",
  description: "Nucleo-144 running the STM32 HAL blink firmware, with an external LED on D13 through 220 Ω.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("main") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    const led = c.use(ledWithResistor, { at: [37, 16] })
    const gnd = c.ground(51, 18)
    c.wire(u.pin("D13"), led.anode)
    c.wire(led.cathode, gnd)
    // Board ground is CN7 pin 8, right above D13; its return runs over the top of the load.
    c.wire(u.pin("CN7-8"), gnd, [{ x: 35 }, { y: 14 }, { x: 51 }])
  },
})

/**
 * A signal source without a timer: the square firmware (firmware/hal/Src/square.c) bit-bangs
 * 1 kHz on D13 and 250 Hz on D33, timed by the DWT cycle counter at 180 MHz. Probe either pin
 * and open the oscilloscope.
 */
export const nucleoSquare = example({
  id: "nucleo-square",
  name: "Nucleo signal generator",
  description: "STM32 firmware bit-banging 1 kHz on D13 and 250 Hz on D33 into resistive loads — probe them with the oscilloscope.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("square") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    const r1 = c.part("resistor", { at: [37, 16], props: { value: "1 kΩ", power: "0.25" } })
    const r2 = c.part("resistor", { at: [37, 38], props: { value: "10 kΩ", power: "0.25" } })
    const gnd = c.ground(45, 44)
    c.wire(u.pin("D13"), r1.pin("1"))
    c.wire(u.pin("D33"), r2.pin("1"))
    c.wire(r1.pin("2"), gnd, [[45, 17]])
    c.wire(r2.pin("2"), gnd, [[45, 39]])
  },
})

/**
 * The university teaching stand for lab 1: a bare STM32F746IGT6 with four LEDs (L1..L4 on
 * PB6, PB7, PH4, PI8 through 1 kΩ, as on the Open746I-C) and a five-way joystick (A/B on PG2/PG3, C/D on PD4/PD5,
 * centre on PI11) that pulls the pins to ground against the internal pull-ups. The firmware
 * is the STM32CubeIDE project as handed out: it steps the LEDs on and off 1/2/3/4 s apart.
 * The 8 MHz crystal on PH0/PH1 (with its load capacitors) is what lets its HSE start: take
 * it off and the firmware stops in Error_Handler waiting for HSERDY, as the real stand would.
 */
/**
 * The same lab on the stand itself: the Waveshare Open746I-C with the Core746I module, whose
 * USER LEDs and joystick are exactly the pins the firmware drives. Nothing to wire — the board
 * is the circuit; the module's USB powers it, the USART1 USB is there for the serial port.
 */
export const lab1Board = example({
  id: "lab1-open746i-c",
  name: "Open746I-C: LED staircase",
  description: "The Waveshare Open746I-C running the LED staircase the lab starts from — the CubeIDE project as handed out — on its own LEDs and joystick.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: lab1Project }],
  circuit(c) {
    c.part("open746i-c", { at: [0, 0] })
  },
})

/**
 * Lab 1 as completed for variant 1, on the same board: a running light — one LED lit at a time,
 * stepping along the row and wrapping. The joystick drives it through EXTI, each edge restarting a
 * 20 ms TIM7 window before the lines are read: C runs it one way, B the other, A adds a second to
 * the dwell and D takes one off (1…5 s), the centre stops it. The core runs at 50 MHz from the
 * board's 8 MHz crystal through the PLL.
 */
export const lab1RunningLight = example({
  id: "lab1-running-light",
  name: "Lab 1: running light",
  description: "The lab as completed for variant 1 on the Open746I-C: one LED runs along the row; joystick C and B set the direction, A and D the dwell (1–5 s), the centre stops it.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: lab1RunningLightProject }],
  circuit(c) {
    c.part("open746i-c", { at: [0, 0] })
  },
})

/**
 * The stand with its 7" screen: Waveshare's own LCD demo (29.LCD-Display/3.display 1024x600,
 * built with GCC in firmware/lcd) brings the SDRAM up over the FMC, clears the panel red
 * through the DMA2D and writes its greeting with the BSP font, all through the LTDC at 32 MHz.
 * The module docks straight onto P15: the FFC pins touch, no wires.
 */
export const lcdDemo = example({
  id: "open746-lcd",
  name: "Open746I-C: 7\" LCD demo",
  description: "Waveshare's LCD demo on the stand: the 1024×600 panel on the LTDC with the framebuffer in the SDRAM, text drawn through the DMA2D. It sets up USART1 on PA9, so the module's OTG VBUS cap is off.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: lcdProject("display"), opt: "-O2" }],
  circuit(c) {
    standWithScreen(c)
  },
})

/**
 * The GT911 touch test from the LCD's own code pack: reset sequence on RST/INT, product id
 * and firmware version over bit-banged I²C on PD12/PD13 (printed on USART1), then crosshairs
 * that follow the finger. Press the panel.
 */
export const touchDemo = example({
  id: "open746-touch",
  name: "Open746I-C: touch test",
  description: "Waveshare's GT911 test on the stand: press the panel and crosshairs follow; the controller's id goes out on USART1, so the module's OTG VBUS cap is off (PA9 is TX).",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: lcdProject("touch"), opt: "-O2" }],
  circuit(c) {
    const u = standWithScreen(c)
    // The CP2102's side of USART1: TX and RX on the USART1 JMP's right column.
    const term = c.part("serial-terminal", { at: [34, -9], props: { baud: "115200" } })
    c.join(uart(u.pin("TXD"), u.pin("RXD")), uart(term.pin("TX"), term.pin("RX")), { rx: [{ x: 47 }, { y: -11 }, { x: 33 }, { y: -6 }] })
  },
})

/**
 * Our own demo on the stand: a cube with a photo on every face, spinning in perspective,
 * rendered in software into two framebuffers in the SDRAM and flipped through the LTDC
 * (firmware/lcd/cube, C++). The emulated core runs at a fraction of real time, so the cube
 * turns slowly here; on the board it spins at 0.87 rad/s.
 */
export const cubeDemo = example({
  id: "open746-cube",
  name: "Open746I-C: spinning cube",
  description: "A textured cube rotating on the 7\" panel: software rasteriser in C++ into double-buffered SDRAM framebuffers, scanned out by the LTDC. It sets up USART1 on PA9, so the module's OTG VBUS cap is off.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: lcdProject("cube"), opt: "-O2" }],
  circuit(c) {
    standWithScreen(c)
  },
})

const standLed = module({
  name: "led",
  settings: { left: false, led: "VD1", resistor: "R2" },
  ports: { signal: port.signal },
  build(c, { left, led: name, resistor }) {
    const r = c.part("resistor", { at: [left ? -10 : 6, -1], props: { ref: resistor, value: "1 kΩ", power: "0.25" } })
    const led = c.part("led", { at: [left ? -16 : 12, -1], rotation: left ? 180 : 0, props: { ref: name, value: "red", imax: "20 mA" } })
    c.wire(r.pin(left ? "1" : "2"), led.pin("A"))
    c.wire(led.pin("K"), c.ground(left ? -20 : 18, 0))
    return { signal: r.pin(left ? "2" : "1") }
  },
})

const standButton = module({
  name: "button",
  settings: { left: false, name: "SA2" },
  ports: { signal: port.signal },
  build(c, { left, name }) {
    const button = c.part("pushbutton", { at: [0, -1], props: { ref: name } })
    c.wire(button.pin(left ? "1" : "2"), c.ground(left ? -4 : 8, 0))
    return { signal: button.pin(left ? "2" : "1") }
  },
})

export const lab1Stand = example({
  id: "lab1-f746",
  name: "STM32F746 stand: LED staircase",
  description: "Bare STM32F746IGT6 with four LEDs and a joystick drawn around it, running the handed-out LED staircase firmware.",
  icon: CpuIcon,
  projects: [{ ref: "DD1", load: lab1Project }],
  circuit(c) {
    const width = need("stm32f746ig").width
    const dd = c.part("stm32f746ig", { at: [0, 0] })
    const row = (pin: Parameters<typeof dd.pin>[0]) => c.cell(dd.pin(pin))[1]
    // Power: +3V3 into VDD and VDDA, VSS and VSSA to ground. Stubs reach 2 cells out.
    const v33 = c.supply(-8, row("VDD") - 1, 3.3)
    const gnd = c.ground(-8, row("VSS") + 1)
    c.wire(v33, dd.pin("VDD"), [[-8, row("VDD")]])
    c.wire(v33, dd.pin("VDDA"), [[-6, row("VDD")], [-6, row("VDDA")]])
    c.wire(dd.pin("VSS"), gnd, [{ x: -8 }])
    c.wire(dd.pin("VSSA"), gnd, [[-4, row("VSS")]])
    // Reset button SA1 from NRST to ground.
    const sa1 = c.part("pushbutton", { ref: "SA1", at: [-15, row("NRST") + 1] })
    c.wire(dd.pin("NRST"), sa1.pin("2"), [{ x: -9 }, { y: row("NRST") + 2 }])
    c.wire(sa1.pin("1"), gnd, [[-17, row("NRST") + 2], [-17, row("VSS") + 1]])

    // LEDs: pin → 1 kΩ → LED → ground. L1/L2 leave port B on the left, L3/L4 ports H/I on the right.
    const leds = [["PB6", 0], ["PB7", 2], ["PH4", 0], ["PI8", 0]] as const
    leds.forEach(([pin, down], i) => {
      const left = pin.startsWith("PB")
      const { signal } = c.use(standLed, { at: [left ? 0 : width, row(pin) + down], settings: { left, led: `VD${i + 1}`, resistor: `R${i + 2}` } })
      c.wire(dd.pin(pin), signal)
    })

    // Joystick: five buttons to ground; the pins are inputs with pull-up in MX_GPIO_Init.
    const buttons = [["PG2", 0], ["PG3", 2], ["PD4", 0], ["PD5", 2], ["PI11", 0]] as const
    buttons.forEach(([pin, down], i) => {
      const left = pin.startsWith("PD")
      const { signal } = c.use(standButton, { at: [left ? -10 : width + 6, row(pin) + down], settings: { left, name: `SA${i + 2}` } })
      c.wire(dd.pin(pin), signal)
    })

    // 8 MHz crystal across OSC_IN/OSC_OUT (PH0/PH1) with 20 pF load capacitors to ground, out
    // past the LEDs on the right.
    const top = row("PH0")
    const zq = c.part("crystal", { ref: "ZQ1", at: [width + 21, top - 2], rotation: 90, props: { value: "8 MHz" } })
    const c1 = c.part("capacitor", { ref: "C1", at: [width + 24, top - 4], props: { value: "20 pF" } })
    const c2 = c.part("capacitor", { ref: "C2", at: [width + 24, top + 2], props: { value: "20 pF" } })
    const load = c.ground(width + 31, top + 4)
    c.wire(dd.pin("PH0"), zq.pin("1"), [{ x: width + 20 }, { y: top - 3 }])
    c.wire(dd.pin("PH1"), zq.pin("2"), [{ x: width + 20 }, { y: top + 3 }])
    c.wire(zq.pin("1"), c1.pin("1"))
    c.wire(zq.pin("2"), c2.pin("1"))
    c.wire(c1.pin("2"), load, [{ x: width + 31 }])
    c.wire(c2.pin("2"), load)
  },
})

/**
 * Timers: firmware/hal/Src/pwm.c. TIM3 dims LD1 (PB0 / D33) with 1 kHz PWM stepping through
 * 10…90 % duty; TIM1 puts a 20 kHz 30 % PWM on D6 (PE9) and its complement on D42 (PE8) — into
 * an external LED here; TIM2 blinks LD2 from its interrupt; TIM4 measures LD1's PWM back on
 * D26 (PB6) through the wire. Probe D6 and D33 with the oscilloscope.
 */
export const nucleoPwm = example({
  id: "nucleo-pwm",
  name: "Nucleo timers and PWM",
  description: "TIM3 PWM dimming LD1, TIM1 complementary PWM into an external LED, TIM2 interrupt blink, TIM4 input capture.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("pwm") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    const led = c.use(ledWithResistor, { at: [39, 24], settings: { resistance: "330 Ω", colour: "green" } })
    const gnd = c.ground(53, 30)
    c.wire(u.pin("D6"), led.anode)
    c.wire(led.cathode, gnd, [[51, 25], [51, 29], [53, 29]])
    // Board ground is CN10 pin 5, right below D6.
    c.wire(u.pin("CN10-5"), gnd, [{ x: 36 }, { y: 29 }, { x: 53 }])
    // TIM4 input capture on D26 (PB6) fed from LD1's PWM on D33 (PB0).
    c.wire(u.pin("D26"), u.pin("D33"), [{ x: 38 }, { y: c.cell(u.pin("D33"))[1] }])
  },
})

/**
 * USART: firmware/hal/Src/uart.c prints "tick N" on the ST-LINK virtual COM port (USART3,
 * 115200 8N1) — every tenth line in Ukrainian, so bytes above 127 travel as UTF-8 — and
 * echoes what it receives with ASCII letters upper-cased. Select the terminal to read it and
 * type into it; switch its encoding to see the same bytes read differently.
 */
export const nucleoSerial = example({
  id: "nucleo-serial",
  name: "Nucleo serial console",
  description: "USART3 over the ST-LINK virtual COM port into a serial terminal: prints ticks (some in UTF-8 Ukrainian), echoes what you type upper-cased.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("uart") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    const term = c.part("serial-terminal", { at: [31, -9], props: { baud: "115200" } })
    c.join(uart(u.pin("TX"), u.pin("RX")), uart(term.pin("TX"), term.pin("RX")), { tx: [{ y: -8 }], rx: [{ y: -6 }] })
  },
})

/**
 * SPI between two boards: U1 runs firmware/hal/Src/spi.c (SPI1 master on the Arduino pins,
 * byte 0xA0+n every 10 ms, chip select bit-banged on D10), U2 runs spi-slave.c (SPI4 slave on
 * CN9 with hardware NSS, answers 0x50+n). Both cores run in lockstep so the slave's MISO bit
 * lands before the master's next clock edge. Select a board to see what its firmware counted.
 */
export const nucleoSpi = example({
  id: "nucleo-spi",
  name: "Nucleo SPI link",
  description: "Two Nucleos over SPI: master on U1 (SPI1, D13/D12/D11, chip select on D10) sends a byte every 10 ms, slave on U2 (SPI4 on CN9) answers with its count.",
  icon: CpuIcon,
  projects: [
    { ref: "U1", load: nucleoApp("spi") },
    { ref: "U2", load: nucleoApp("spi-slave") },
  ],
  circuit(c) {
    const u1 = c.part("nucleo-f429zi", { at: [0, 0] })
    const u2 = c.part("nucleo-f429zi", { at: [45, 0] })
    const master = spi(u1.pin("D13"), u1.pin("D11"), u1.pin("D12"), u1.pin("D10"))
    const slave = spi(u2.pin("D56"), u2.pin("D59"), u2.pin("D58"), u2.pin("D57"))
    // Each wire takes its own column of the gap. The chip select has to cross MISO and MOSI:
    // NSS sits between SCK and MISO on CN9.
    const through = (x: number, line: keyof typeof slave.lines) => [{ x }, { y: c.cell(slave.lines[line])[1] }]
    c.join(master, slave, { sck: through(39, "sck"), miso: through(38, "miso"), mosi: through(37, "mosi"), cs: through(36, "cs") })
  },
})

/**
 * I²C: firmware/hal/Src/i2c.c on I2C1 (PB8/PB9 = D15/D14) talks to a 24C02 with 4.7 kΩ
 * pull-ups: writes a greeting page by page with acknowledge polling, reads it back (LD1
 * when it matches), then keeps a counter at 0x40. Select the EEPROM to see its contents.
 */
export const nucleoI2c = example({
  id: "nucleo-i2c",
  name: "Nucleo I²C EEPROM",
  description: "I2C1 at 100 kHz to a 24C02: page writes with acknowledge polling, read-back check on LD1, a counter that survives resets.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("i2c") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    // The EEPROM's bus pins face D15 (SCL) and D14 (SDA); the pull-ups hang off a rail above.
    const mem = c.part("eeprom-24c", { at: [45, 10], props: { value: "24C02" } })
    const rail = c.supply(43, 1, 3.3)
    const r1 = c.part("resistor", { at: [41, 3], rotation: 90, props: { value: "4.7 kΩ", power: "0.25" }, labels: { ref: [41.45, 4.75, "end"], value: [41.45, 5.25, "end"] } })
    const r2 = c.part("resistor", { at: [43, 3], rotation: 90, props: { value: "4.7 kΩ", power: "0.25" } })
    const gnd = c.ground(48, 20)
    c.join(i2c(u.pin("D15"), u.pin("D14")), i2c(mem.pin("SCL"), mem.pin("SDA")), { scl: [{ x: 38 }, { y: 11 }], sda: [{ x: 40 }, { y: 12 }] })
    c.wire(rail, r1.pin("1"), [[43, 2], [42, 2]])
    c.wire(rail, r2.pin("1"), [[43, 2], [44, 2]])
    c.wire(r1.pin("2"), mem.pin("SCL"))
    c.wire(r2.pin("2"), mem.pin("SDA"))
    c.wire(rail, mem.pin("VCC"), [[43, 2], [48, 2]])
    c.wire(mem.pin("GND"), gnd)
    // Address straps and write protect to ground.
    c.wire(mem.pin("A0"), gnd, [[53, 11], [53, 19]])
    c.wire(mem.pin("A1"), gnd, [[53, 12]])
    c.wire(mem.pin("A2"), gnd, [[53, 13]])
    c.wire(mem.pin("WP"), gnd, [[44, 14], [44, 18], [48, 18]])
  },
})

/**
 * Addressable LEDs: firmware/hal/Src/ws2812.c sends 8 pixels every 20 ms with TIM1 CH1 PWM on D6
 * (PE9) and its compare DMA loading each bit's pulse width. The stick runs from the board's
 * +5V; its WS2812B-V5s take the 3.3 V data (VIH 2.7 V). Switch the part to the 2013 WS2812B
 * (VIH 0.7 × 5 V = 3.5 V) and the inspector shows the data ignored — the classic level-shift trap.
 */
export const nucleoWs2812 = example({
  id: "nucleo-ws2812",
  name: "Nucleo WS2812 stick",
  description: "TIM1 PWM + DMA sends GRB frames to an 8-LED WS2812B-V5 stick on D6; try the 2013 WS2812B to see 3.3 V data fall short of VIH.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("ws2812") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    // The stick's DIN faces D6, its 5V is on top and its GND below; +5V comes from the board's far side.
    const stick = c.part("led-stick-8", { at: [37, 23], props: { value: "WS2812B-V5" } })
    c.wire(u.pin("D6"), stick.pin("DIN"))
    c.wire(u.pin("+5V"), stick.pin("5V"), [{ x: -2 }, { y: -9 }, { x: 44 }])
    c.wire(u.pin("CN10-22"), stick.pin("GND"), [{ x: 44 }])
    c.free(stick.pin("DOUT"))
  },
})

/**
 * ADC and DAC: firmware/hal/Src/adc.c reads a potentiometer on A0 every 10 ms and sets LD1's
 * PWM duty from it; DAC1 on D24 plays a 50 Hz sine from a table through TIM6 + DMA into a
 * red LED (probe D24 with the scope to see the wave).
 */
export const nucleoAdc = example({
  id: "nucleo-adc",
  name: "Nucleo ADC and DAC",
  description: "Potentiometer on A0 read by ADC1 dims LD1 through PWM; DAC1 on D24 plays a 50 Hz sine (TIM6 + DMA) into an LED — probe it.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("adc") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    // Pin 1 is on the rail, so the wiper voltage is 3.3 V × (1 − position).
    const pot = c.part("potentiometer", { at: [-12, 24], props: { value: "10 kΩ", pos: "0.7", power: "0.25" } })
    c.wire(u.pin("A0"), pot.pin("W"), [{ x: -2 }, { y: 22 }, { x: -10 }])
    c.wire(u.pin("+3V3"), pot.pin("1"), [{ x: -14 }])
    c.wire(pot.pin("2"), c.ground(-7, 28), [[-7, 25]])
    // D24 (DAC1) → 1 kΩ → red LED → ground.
    const led = c.use(ledWithResistor, { at: [38, 20], settings: { resistance: "1 kΩ" } })
    c.wire(u.pin("D24"), led.anode)
    c.wire(led.cathode, c.ground(51, 22), [[51, 21]])
  },
})

export const examples: Example[] = [nucleoBlink, nucleoSquare, nucleoPwm, nucleoSerial, nucleoSpi, nucleoI2c, nucleoShiftRegister, nucleoWs2812, nucleoAdc, nucleoSevenSeg, nucleoKeypad, nucleoEncoder, nucleoServo, nucleoLcdI2c, nucleoOled, discoveryRunningLight, discoveryTilt, discoveryAudio, h405Blink, netduinoBlink, blackpillBlink, blackpillTinyusb, blackpillF401ccBlink, blackpillF401ceBlink, nanoDimmer, nanoDs18b20, lab1Board, lab1RunningLight, lcdDemo, touchDemo, cubeDemo, lab1Stand, powerSupply, batteryLife, chargeBoost, chargeBoostChips, ne555Flasher, ...opampExamples, metronome, ...buzzerExamples, systemExam, transistorLogic, lissajous, bridge]

/** The example a first visit opens, programmed and running: the README's hero circuit. */
export const showcase = nucleoShiftRegister

/** Short names for links (`/?example=running-light`); every example's own id works as well. */
const SLUGS: Record<string, Example> = { "running-light": nucleoShiftRegister, blink: nucleoBlink }

export const exampleBySlug = (slug: string): Example | undefined => SLUGS[slug] ?? examples.find((e) => e.id === slug)
