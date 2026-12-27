import { CpuIcon } from "lucide-react"
import { example, type Example } from "../example"
import { esp8266Sketch } from "../projects"

const RED = { value: "red", imax: "20 mA" }
const BENCH_5V = { value: "5 V", rint: "0.1 Ω", imax: "3 A" }

export const espRadar = example({
  id: "esp-radar",
  name: "NodeMCU Wi-Fi radar",
  description: "A servo sweeps, an HC-SR04 measures, the OLED and a page on the board's own web server draw the radar, and the ring turns from green to red as something comes near. Move the sensor's Distance slider and watch the echoes move.",
  icon: CpuIcon,
  opens: "browser",
  projects: [{ ref: "U1", load: esp8266Sketch("Radar") }],
  circuit(c) {
    const u = c.part("nodemcu-devkit", { at: [0, 0] })
    const display = c.part("oled-ssd1306-i2c", { at: [18, -8], props: { address: "0x3C", colour: "blue" } })
    const servo = c.part("servo-sg90", { at: [36, -5] })
    const sonar = c.part("hc-sr04", { at: [20, 6] })
    const series = c.part("resistor", { at: [22, 18], props: { value: "1 kΩ", power: "0.25" } })
    const shunt = c.part("resistor", { at: [16, 21], rotation: 90, props: { value: "2 kΩ", power: "0.25" } })
    const ring = c.part("led-ring-12", { at: [49, 4], props: { value: "WS2812B-V5" } })
    c.free(ring.pin("DO"))
    const source = c.part("dc-source", { at: [66, 0], props: BENCH_5V })
    c.wire(u.pin("J2-2"), display.pin("SCL"), [[13, 4], [13, -11], [24, -11]])
    c.wire(u.pin("J2-3"), display.pin("SDA"), [[14, 5], [14, -12], [25, -12]])
    c.wire(u.pin("J2-6"), display.pin("VCC"), [[15, 8], [15, -10], [23, -10]])
    c.wire(display.pin("GND"), c.ground(16, -6), [[22, -9], [16, -9]])
    c.wire(u.pin("J2-5"), servo.pin("SIG"), [[16, 7], [16, 4], [35, 4], [35, -1]])
    c.wire(u.pin("J2-8"), sonar.pin("TRIG"), [[16, 10], [16, 16], [29, 16]])
    c.wire(sonar.pin("ECHO"), series.pin("2"), [[30, 19]])
    c.wire(series.pin("1"), u.pin("J2-9"), [[15, 19], [15, 11]])
    c.wire(shunt.pin("1"), u.pin("J2-9"), [[17, 19], [15, 19], [15, 11]])
    c.wire(shunt.pin("2"), c.ground(17, 27))
    c.wire(u.pin("J2-10"), ring.pin("DIN"), [[13, 12], [13, 20], [47, 20], [47, 11]])
    c.wire(source.pin("+"), servo.pin("VCC"), [[67, -8], [32, -8], [32, -2]])
    c.wire(source.pin("+"), sonar.pin("VCC"), [[67, -8], [46, -8], [46, 15], [28, 15]])
    c.wire(source.pin("+"), ring.pin("VDD"), [[67, -8], [56, -8]])
    c.wire(servo.pin("GND"), c.ground(33, 0), [[33, -3]])
    c.wire(sonar.pin("GND"), c.ground(37, 17), [[31, 17]])
    c.wire(ring.pin("GND"), c.ground(56, 20))
    c.wire(source.pin("-"), c.ground(67, 6))
    c.wire(u.pin("J2-14"), c.ground(11, 20), [[14, 16], [14, 18], [11, 18]])
  },
})

export const espDistance = example({
  id: "esp-distance",
  name: "NodeMCU distance meter",
  description: "An HC-SR04 on 5 V measures the distance; 1 kΩ and 2 kΩ bring its echo down to the 3.3 V that D5 takes. The Computer tab shows the readings.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("Distance") }],
  circuit(c) {
    const u = c.part("nodemcu-devkit", { at: [0, 0] })
    const sonar = c.part("hc-sr04", { at: [20, -4] })
    const series = c.part("resistor", { at: [22, 13], props: { value: "1 kΩ", power: "0.25" } })
    const shunt = c.part("resistor", { at: [16, 20], rotation: 90, props: { value: "2 kΩ", power: "0.25" } })
    c.wire(u.pin("J1-15"), sonar.pin("VCC"), [[-3, 17], [-3, -1], [17, -1], [17, 8], [28, 8]])
    c.wire(u.pin("J2-9"), sonar.pin("TRIG"), [[29, 11]])
    c.wire(sonar.pin("ECHO"), series.pin("2"), [[30, 14]])
    c.wire(series.pin("1"), u.pin("J2-8"), [[18, 14], [18, 10]])
    c.wire(shunt.pin("1"), u.pin("J2-8"), [[18, 14], [18, 10]])
    c.wire(shunt.pin("2"), c.ground(18, 27))
    c.wire(sonar.pin("GND"), c.ground(35, 8), [[31, 7], [35, 7]])
    c.wire(u.pin("J2-14"), c.ground(14, 20), [[14, 16]])
  },
})

export const espThermometer = example({
  id: "esp-thermometer",
  name: "NodeMCU web thermometer",
  description: "The board reads a DS18B20 over 1-Wire and serves the temperature as a page; it opens in the Browser tab. Change the sensor's temperature and the page follows.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("Thermometer") }],
  circuit(c) {
    const u = c.part("nodemcu-devkit", { at: [0, 0] })
    const sensor = c.part("ds18b20", { at: [20, -6], props: { temperature: "22" } })
    const pullUp = c.part("resistor", { at: [24, 2], props: { value: "4.7 kΩ", power: "0.25" } })
    c.wire(u.pin("J2-3"), sensor.pin("DQ"), [[22, 5]])
    c.wire(pullUp.pin("1"), sensor.pin("DQ"), [[22, 3]])
    c.wire(u.pin("J2-6"), pullUp.pin("2"), [[30, 8], [30, 3]])
    c.wire(sensor.pin("VDD"), pullUp.pin("2"), [[23, 0], [30, 0]])
    c.wire(sensor.pin("GND"), c.ground(18, 0), [[21, -1], [18, -1]])
    c.wire(u.pin("J2-14"), c.ground(13, 21), [[13, 16]])
  },
})

export const espCounter = example({
  id: "esp-counter",
  name: "D1 mini binary counter",
  description: "Three pins drive eight LEDs through a 74HC595: the board shifts a byte in, latches it and counts from 0 to 255.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("Counter") }],
  circuit(c) {
    const u = c.part("d1-mini", { at: [0, 0] })
    const register = c.part("hc595", { at: [22, 0] })
    c.wire(u.pin("L-6"), register.pin("SER"), [[-2, 9], [-2, -3], [18, -3], [18, 2]])
    c.wire(u.pin("L-5"), register.pin("SRCLK"), [[-3, 8], [-3, -4], [17, -4], [17, 4]])
    c.wire(u.pin("L-4"), register.pin("RCLK"), [[-4, 7], [-4, -5], [16, -5], [16, 7]])
    c.wire(u.pin("L-8"), register.pin("VCC"), [[-5, 11], [-5, -6], [26, -6]])
    c.wire(u.pin("L-8"), register.pin("SRCLR"), [[-5, 11], [-5, -6], [15, -6], [15, 5]])
    c.wire(register.pin("OE"), c.ground(20, 10), [[20, 8]])
    c.wire(register.pin("GND"), c.ground(26, 16))
    c.wire(u.pin("R-7"), c.ground(13, 17), [[13, 10]])
    c.free(register.pin("QHS"))
    for (const [i, output] of (["QA", "QB", "QC", "QD", "QE", "QF", "QG", "QH"] as const).entries()) {
      const y = i * 4 - 9
      const column = i < 4 ? 31 + i : 38 - i
      const resistor = c.part("resistor", { at: [36, y], props: { value: "220 Ω", power: "0.25" } })
      const led = c.part("led", { at: [43, y], props: RED })
      c.wire(register.pin(output), resistor.pin("1"), [[column, 2 + i], [column, y + 1]])
      c.wire(resistor.pin("2"), led.pin("1"))
      c.wire(led.pin("2"), c.ground(50, y + 1))
    }
  },
})

export const espRelay = example({
  id: "esp-relay",
  name: "D1 mini Wi-Fi relay",
  description: "A page with a button switches a relay coil (70 Ω and 100 mH) through a 2N2222; the 1N4007 across the coil catches its kick, and the LED shows it is on. The page opens in the Browser tab.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("Relay") }],
  circuit(c) {
    const u = c.part("d1-mini", { at: [0, 0] })
    const base = c.part("resistor", { at: [15, 5], props: { value: "1 kΩ", power: "0.25" } })
    const switching = c.part("npn", { at: [22, 4], props: { value: "2N2222", beta: "150", rc: "0.5 Ω", icmax: "600 mA", vcemax: "40 V", pmax: "500 mW" } })
    const coilOhms = c.part("resistor", { at: [28, -5], props: { value: "70 Ω", power: "0.5" } })
    const coil = c.part("inductor", { at: [28, 0], props: { value: "100 mH", imax: "1 A" } })
    const flyback = c.part("diode", { at: [40, -2], props: { value: "1N4007", vf: "0.7", imax: "1 A", ifsm: "30 A", vrev: "1000 V" } })
    const ledOhms = c.part("resistor", { at: [28, -12], props: { value: "1 kΩ", power: "0.25" } })
    const led = c.part("led", { at: [36, -12], props: RED })
    c.wire(u.pin("R-3"), base.pin("1"))
    c.wire(base.pin("2"), switching.pin("B"))
    c.wire(switching.pin("E"), c.ground(25, 10))
    c.wire(coil.pin("1"), switching.pin("C"), [[25, 1]])
    c.wire(coil.pin("2"), coilOhms.pin("2"), [[34, 1], [34, -4]])
    c.wire(coilOhms.pin("1"), u.pin("R-8"), [[13, -4], [13, 11]])
    c.wire(flyback.pin("1"), switching.pin("C"), [[37, -1], [37, 3], [25, 3]])
    c.wire(flyback.pin("2"), coilOhms.pin("1"), [[46, -1], [46, -8], [26, -8], [26, -4]])
    c.wire(ledOhms.pin("1"), coilOhms.pin("1"), [[26, -11], [26, -4]])
    c.wire(ledOhms.pin("2"), led.pin("1"))
    c.wire(led.pin("2"), switching.pin("C"), [[50, -11], [50, 3], [25, 3]])
    c.wire(u.pin("R-7"), c.ground(13, 17), [[14, 10], [14, 16], [13, 16]])
  },
})

export const espClock = example({
  id: "esp-clock",
  name: "ESP-01 OLED clock",
  description: "An ESP-01 on its own 3.3 V regulator counts minutes and seconds on an I²C OLED wired to IO0 and IO2, whose pull-ups also hold the boot pins high. The button starts it over.",
  icon: CpuIcon,
  projects: [{ ref: "DD1", load: esp8266Sketch("Clock") }],
  circuit(c) {
    const u = c.part("esp-01", { at: [0, 0] })
    const source = c.part("dc-source", { at: [-40, 2], props: BENCH_5V })
    const regulator = c.part("ncp1117", { at: [-34, 0], props: { vout: "3.3" } })
    const bulk = c.part("capacitor-polarized", { at: [-20, 8], props: { value: "100 µF", vmax: "16 V", vrev: "1.5 V" } })
    const bypass = c.part("capacitor", { at: [-20, 12], props: { value: "100 nF", vmax: "50 V" } })
    const enable = c.part("resistor", { at: [-10, 7], props: { value: "10 kΩ", power: "0.25" } })
    const reset = c.part("resistor", { at: [-10, 12], props: { value: "10 kΩ", power: "0.25" } })
    const restart = c.part("pushbutton", { at: [-10, 17] })
    const display = c.part("oled-ssd1306-i2c", { at: [20, 14] })
    c.wire(source.pin("+"), regulator.pin("IN"), [[-39, 1]])
    c.wire(source.pin("-"), c.ground(-39, 9))
    c.wire(regulator.pin("GND"), c.ground(-30, 6))
    c.wire(regulator.pin("OUT"), u.pin("VCC"), [[-14, 1], [-14, 4]])
    c.wire(bulk.pin("1"), regulator.pin("OUT"), [[-24, 9], [-24, 1]])
    c.wire(bypass.pin("1"), regulator.pin("OUT"), [[-24, 13], [-24, 1]])
    c.wire(bulk.pin("2"), c.ground(-15, 10))
    c.wire(bypass.pin("2"), c.ground(-15, 14))
    c.wire(enable.pin("1"), regulator.pin("OUT"), [[-13, 8], [-13, 1]])
    c.wire(reset.pin("1"), regulator.pin("OUT"), [[-13, 13], [-13, 1]])
    c.wire(enable.pin("2"), u.pin("EN"))
    c.wire(reset.pin("2"), u.pin("RST"), [[-3, 13], [-3, 9]])
    c.wire(restart.pin("2"), u.pin("RST"), [[-3, 18], [-3, 9]])
    c.wire(restart.pin("1"), c.ground(-12, 19))
    c.wire(u.pin("GND"), c.ground(-4, 6))
    c.wire(display.pin("VCC"), regulator.pin("OUT"), [[25, -3], [-14, -3], [-14, 1]])
    c.wire(display.pin("GND"), c.ground(20, 10), [[24, 9], [20, 9]])
    c.wire(u.pin("IO0"), display.pin("SDA"), [[27, 7]])
    c.wire(u.pin("IO2"), display.pin("SCL"), [[26, 8]])
  },
})

export const espKnob = example({
  id: "esp-knob",
  name: "NodeMCU servo knob",
  description: "The potentiometer on A0 sets the angle of an SG90 on D2: 1 ms pulses at one end, 2 ms at the other. The servo has a 5 V source of its own, with the grounds joined.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("Knob") }],
  circuit(c) {
    const u = c.part("nodemcu-devkit", { at: [0, 0] })
    const knob = c.part("potentiometer", { at: [-12, 3], props: { value: "10 kΩ", pos: "0.5", power: "0.25" } })
    const servo = c.part("servo-sg90", { at: [24, 4] })
    const source = c.part("dc-source", { at: [18, 12], props: BENCH_5V })
    const common = c.part("ground", { at: [21, 20] })
    c.wire(knob.pin("W"), u.pin("J1-1"), [[-10, 1], [-2, 1], [-2, 3]])
    c.wire(knob.pin("2"), u.pin("J1-11"), [[-5, 4], [-5, 13]])
    c.wire(knob.pin("1"), c.ground(-12, 8))
    c.wire(servo.pin("SIG"), u.pin("J2-3"), [[16, 8], [16, 5]])
    c.wire(source.pin("+"), servo.pin("VCC"), [[19, 7]])
    c.wire(servo.pin("GND"), common.pin("GND"), [[22, 6]])
    c.wire(source.pin("-"), common.pin("GND"), [[19, 18], [22, 18]])
    c.wire(u.pin("J2-14"), c.ground(14, 20), [[14, 16]])
  },
})

export const esp8266Examples: Example[] = [espRadar, espKnob, espDistance, espThermometer, espCounter, espRelay, espClock]
