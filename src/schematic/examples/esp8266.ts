import { CpuIcon } from "lucide-react"
import { builder } from "../builder"
import type { Example } from "../examples"
import { esp8266Sketch } from "../projects"
import type { PlacedObject } from "../types"

type Bends = [number, number][]

function bench(grid: number) {
  const b = builder(grid)
  const ohms = (value: string, x: number, y: number, rotation?: 90) => b.place("resistor", x, y, { value, power: "0.25" }, rotation)
  const grounded = (part: PlacedObject, pin: string, x: number, y: number, bends: Bends = []) => b.wire(part, pin, b.place("ground", x, y), "GND", bends)
  return { ...b, ohms, grounded }
}

const RED = { value: "red", imax: "20 mA" }
const BENCH_5V = { value: "5 V", rint: "0.1 Ω", imax: "3 A" }

export const espRadar: Example = {
  id: "esp-radar",
  name: "NodeMCU Wi-Fi radar",
  description: "A servo sweeps, an HC-SR04 measures, the OLED and a page on the board's own web server draw the radar, and the ring turns from green to red as something comes near. Move the sensor's Distance slider and watch the echoes move.",
  icon: CpuIcon,
  opens: "browser",
  projects: [{ ref: "U1", load: esp8266Sketch("Radar") }],
  build(grid) {
    const { doc, place, wire, ohms, grounded } = bench(grid)
    const u = place("nodemcu-devkit", 0, 0)
    const display = place("oled-ssd1306-i2c", 18, -6, { address: "0x3C", colour: "blue" })
    const servo = place("servo-sg90", 36, -5)
    const sonar = place("hc-sr04", 20, 6)
    const series = ohms("1 kΩ", 22, 18)
    const shunt = ohms("2 kΩ", 16, 21, 90)
    const ring = place("led-ring-12", 50, 6, { value: "WS2812B-V5" })
    const source = place("dc-source", 66, 0, BENCH_5V)
    wire(u, "J2-2", display, "SCL", [[12, 4], [12, -9], [25, -9]])
    wire(u, "J2-3", display, "SDA", [[13, 5], [13, -10], [27, -10]])
    wire(u, "J2-6", display, "VCC", [[14, 8], [14, -8], [23, -8]])
    grounded(display, "GND", 15, -6, [[21, -7], [16, -7]])
    wire(u, "J2-5", servo, "SIG", [[16, 7], [16, 4], [35, 4], [35, -1]])
    wire(u, "J2-8", sonar, "TRIG", [[16, 10], [16, 16], [29, 16]])
    wire(sonar, "ECHO", series, "2", [[30, 19]])
    wire(series, "1", u, "J2-9", [[15, 19], [15, 11]])
    wire(shunt, "1", u, "J2-9", [[17, 19], [15, 19], [15, 11]])
    grounded(shunt, "2", 16, 27)
    wire(u, "J2-10", ring, "DIN", [[13, 12], [13, 20], [47, 20], [47, 12]])
    wire(source, "+", servo, "VCC", [[67, -8], [32, -8], [32, -2]])
    wire(source, "+", sonar, "VCC", [[67, -8], [46, -8], [46, 15], [28, 15]])
    wire(source, "+", ring, "VDD", [[67, -8], [56, -8]])
    grounded(servo, "GND", 32, 0, [[33, -3]])
    grounded(sonar, "GND", 36, 17, [[31, 17]])
    grounded(ring, "GND", 55, 20)
    grounded(source, "-", 66, 6)
    grounded(u, "J2-14", 10, 20, [[11, 16]])
    return doc
  },
}

export const espDistance: Example = {
  id: "esp-distance",
  name: "NodeMCU distance meter",
  description: "An HC-SR04 on 5 V measures the distance; 1 kΩ and 2 kΩ bring its echo down to the 3.3 V that D5 takes. The Computer tab shows the readings.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("Distance") }],
  build(grid) {
    const { doc, place, wire, ohms, grounded } = bench(grid)
    const u = place("nodemcu-devkit", 0, 0)
    const sonar = place("hc-sr04", 20, -4)
    const series = ohms("1 kΩ", 22, 13)
    const shunt = ohms("2 kΩ", 16, 20, 90)
    wire(u, "J1-15", sonar, "VCC", [[-3, 17], [-3, -1], [17, -1], [17, 8], [28, 8]])
    wire(u, "J2-9", sonar, "TRIG", [[29, 11]])
    wire(sonar, "ECHO", series, "2", [[30, 14]])
    wire(series, "1", u, "J2-8", [[18, 14], [18, 10]])
    wire(shunt, "1", u, "J2-8", [[18, 14], [18, 10]])
    grounded(shunt, "2", 17, 27)
    grounded(sonar, "GND", 34, 8, [[31, 7], [35, 7]])
    grounded(u, "J2-14", 13, 20, [[14, 16]])
    return doc
  },
}

export const espThermometer: Example = {
  id: "esp-thermometer",
  name: "NodeMCU web thermometer",
  description: "The board reads a DS18B20 over 1-Wire and serves the temperature as a page; it opens in the Browser tab. Change the sensor's temperature and the page follows.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("Thermometer") }],
  build(grid) {
    const { doc, place, wire, ohms, grounded } = bench(grid)
    const u = place("nodemcu-devkit", 0, 0)
    const sensor = place("ds18b20", 20, -6, { temperature: "22" })
    const pullUp = ohms("4.7 kΩ", 24, 2)
    wire(u, "J2-3", sensor, "DQ", [[22, 5]])
    wire(pullUp, "1", sensor, "DQ", [[22, 3]])
    wire(u, "J2-6", pullUp, "2", [[30, 8], [30, 3]])
    wire(sensor, "VDD", pullUp, "2", [[23, 0], [30, 0]])
    grounded(sensor, "GND", 17, 0, [[21, -1], [18, -1]])
    grounded(u, "J2-14", 12, 21, [[13, 16]])
    return doc
  },
}

export const espCounter: Example = {
  id: "esp-counter",
  name: "D1 mini binary counter",
  description: "Three pins drive eight LEDs through a 74HC595: the board shifts a byte in, latches it and counts from 0 to 255.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("Counter") }],
  build(grid) {
    const { doc, place, wire, ohms, grounded } = bench(grid)
    const u = place("d1-mini", 0, 0)
    const register = place("hc595", 22, 0)
    wire(u, "L-6", register, "SER", [[-2, 9], [-2, -3], [18, -3], [18, 2]])
    wire(u, "L-5", register, "SRCLK", [[-3, 8], [-3, -4], [17, -4], [17, 4]])
    wire(u, "L-4", register, "RCLK", [[-4, 7], [-4, -5], [16, -5], [16, 7]])
    wire(u, "L-8", register, "VCC", [[-5, 11], [-5, -6], [26, -6]])
    wire(u, "L-8", register, "SRCLR", [[-5, 11], [-5, -6], [15, -6], [15, 5]])
    grounded(register, "OE", 19, 10, [[20, 8]])
    grounded(register, "GND", 25, 16)
    grounded(u, "R-7", 12, 17, [[13, 10]])
    for (const [i, output] of ["QA", "QB", "QC", "QD", "QE", "QF", "QG", "QH"].entries()) {
      const y = i * 4 - 9
      const column = i < 4 ? 31 + i : 38 - i
      const resistor = ohms("220 Ω", 36, y)
      const led = place("led", 43, y, RED)
      wire(register, output, resistor, "1", [[column, 2 + i], [column, y + 1]])
      wire(resistor, "2", led, "1")
      grounded(led, "2", 49, y + 1)
    }
    return doc
  },
}

export const espRelay: Example = {
  id: "esp-relay",
  name: "D1 mini Wi-Fi relay",
  description: "A page with a button switches a relay coil (70 Ω and 100 mH) through a 2N2222; the 1N4007 across the coil catches its kick, and the LED shows it is on. The page opens in the Browser tab.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("Relay") }],
  build(grid) {
    const { doc, place, wire, ohms, grounded } = bench(grid)
    const u = place("d1-mini", 0, 0)
    const base = ohms("1 kΩ", 15, 5)
    const switching = place("npn", 22, 4, { value: "2N2222", beta: "150", rc: "0.5 Ω", icmax: "600 mA", vcemax: "40 V", pmax: "500 mW" })
    const coilOhms = place("resistor", 28, -5, { value: "70 Ω", power: "0.5" })
    const coil = place("inductor", 28, 0, { value: "100 mH", imax: "1 A" })
    const flyback = place("diode", 40, -2, { value: "1N4007", vf: "0.7", imax: "1 A", ifsm: "30 A", vrev: "1000 V" })
    const ledOhms = ohms("1 kΩ", 28, -12)
    const led = place("led", 36, -12, RED)
    wire(u, "R-3", base, "1")
    wire(base, "2", switching, "B")
    grounded(switching, "E", 24, 10)
    wire(coil, "1", switching, "C", [[25, 1]])
    wire(coil, "2", coilOhms, "2", [[34, 1], [34, -4]])
    wire(coilOhms, "1", u, "R-8", [[13, -4], [13, 11]])
    wire(flyback, "1", switching, "C", [[37, -1], [37, 3], [25, 3]])
    wire(flyback, "2", coilOhms, "1", [[46, -1], [46, -8], [26, -8], [26, -4]])
    wire(ledOhms, "1", coilOhms, "1", [[26, -11], [26, -4]])
    wire(ledOhms, "2", led, "1")
    wire(led, "2", switching, "C", [[50, -11], [50, 3], [25, 3]])
    grounded(u, "R-7", 12, 17, [[14, 10], [14, 16], [13, 16]])
    return doc
  },
}

export const espClock: Example = {
  id: "esp-clock",
  name: "ESP-01 OLED clock",
  description: "An ESP-01 on its own 3.3 V regulator counts minutes and seconds on an I²C OLED wired to IO0 and IO2, whose pull-ups also hold the boot pins high. The button starts it over.",
  icon: CpuIcon,
  projects: [{ ref: "DD1", load: esp8266Sketch("Clock") }],
  build(grid) {
    const { doc, place, wire, ohms, grounded } = bench(grid)
    const u = place("esp-01", 0, 0)
    const source = place("dc-source", -40, 2, BENCH_5V)
    const regulator = place("ncp1117", -34, 0, { vout: "3.3" })
    const bulk = place("capacitor-polarized", -20, 8, { value: "100 µF", vmax: "16 V", vrev: "1.5 V" })
    const bypass = place("capacitor", -20, 12, { value: "100 nF", vmax: "50 V" })
    const enable = ohms("10 kΩ", -10, 7)
    const reset = ohms("10 kΩ", -10, 12)
    const restart = place("pushbutton", -10, 17)
    const display = place("oled-ssd1306-i2c", 20, 14)
    wire(source, "+", regulator, "IN", [[-39, 1]])
    grounded(source, "-", -40, 9)
    grounded(regulator, "GND", -31, 6)
    wire(regulator, "OUT", u, "VCC", [[-14, 1], [-14, 4]])
    wire(bulk, "1", regulator, "OUT", [[-24, 9], [-24, 1]])
    wire(bypass, "1", regulator, "OUT", [[-24, 13], [-24, 1]])
    grounded(bulk, "2", -16, 10)
    grounded(bypass, "2", -16, 14)
    wire(enable, "1", regulator, "OUT", [[-13, 8], [-13, 1]])
    wire(reset, "1", regulator, "OUT", [[-13, 13], [-13, 1]])
    wire(enable, "2", u, "EN")
    wire(reset, "2", u, "RST", [[-3, 13], [-3, 9]])
    wire(restart, "2", u, "RST", [[-3, 18], [-3, 9]])
    grounded(restart, "1", -13, 19)
    grounded(u, "GND", -5, 6)
    wire(display, "VCC", regulator, "OUT", [[25, -3], [-14, -3], [-14, 1]])
    grounded(display, "GND", 19, 10, [[23, 9], [20, 9]])
    wire(u, "IO0", display, "SDA", [[29, 7]])
    wire(u, "IO2", display, "SCL", [[27, 8]])
    return doc
  },
}

export const espKnob: Example = {
  id: "esp-knob",
  name: "NodeMCU servo knob",
  description: "The potentiometer on A0 sets the angle of an SG90 on D2: 1 ms pulses at one end, 2 ms at the other. The servo has a 5 V source of its own, with the grounds joined.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("Knob") }],
  build(grid) {
    const { doc, place, wire, grounded } = bench(grid)
    const u = place("nodemcu-devkit", 0, 0)
    const knob = place("potentiometer", -12, 3, { value: "10 kΩ", pos: "0.5", power: "0.25" })
    const servo = place("servo-sg90", 24, 4)
    const source = place("dc-source", 18, 12, BENCH_5V)
    const common = place("ground", 21, 20)
    wire(knob, "W", u, "J1-1", [[-10, 1], [-1, 1], [-1, 3]])
    wire(knob, "2", u, "J1-11", [[-5, 4], [-5, 13]])
    grounded(knob, "1", -13, 8)
    wire(servo, "SIG", u, "J2-3", [[16, 8], [16, 5]])
    wire(source, "+", servo, "VCC", [[19, 7]])
    wire(servo, "GND", common, "GND", [[22, 6]])
    wire(source, "-", common, "GND", [[19, 18], [22, 18]])
    grounded(u, "J2-14", 13, 20, [[14, 16]])
    return doc
  },
}

export const esp8266Examples: Example[] = [espRadar, espKnob, espDistance, espThermometer, espCounter, espRelay, espClock]
