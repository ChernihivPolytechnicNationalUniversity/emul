/**
 * An Arduino Nano dimmer: firmware/arduino/examples/dimmer reads a 10 kΩ pot's wiper on A0 and
 * writes a quarter of it to D9 (Timer1 PWM, 490 Hz) into 220 Ω and a red LED; the USB serial
 * prints the reading and the duty cycle at 9600 baud. The board runs from its USB connector.
 */
import { CpuIcon } from "lucide-react"
import { uart } from "../code/circuit"
import { example } from "../example"
import { arduinoSketch } from "../projects"
import { ledWithResistor } from "./blocks"

export const nanoDimmer = example({
  id: "nano-dimmer",
  name: "Arduino Nano dimmer",
  description: "A pot on A0 sets an LED's brightness on D9 through analogWrite; the USB serial prints the reading and the duty cycle.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: arduinoSketch("dimmer") }],
  circuit(c) {
    const u = c.part("arduino-nano", { at: [0, 0] })
    // The two USB-serial pins stand either side of the plug: each wire goes straight up and across
    // to the terminal, TX the higher so the two never cross.
    const term = c.part("serial-terminal", { at: [12, -10], props: { baud: "9600" } })
    c.join(uart(u.pin("TX"), u.pin("RX")), uart(term.pin("TX"), term.pin("RX")), { tx: [{ y: -9 }], rx: [{ y: -7 }] })
    const pot = c.part("potentiometer", { at: [-9, 7], props: { pos: "0.5" } })
    const potGround = c.ground(-5, 10)
    const boardGround = c.ground(-2, 16)
    c.wire(u.pin("A0"), pot.pin("W"), [{ x: -7 }])
    c.wire(u.pin("5V"), pot.pin("1"), [{ x: -11 }, { y: 8 }])
    c.wire(pot.pin("2"), potGround)
    c.wire(u.pin("J2-2"), boardGround, [{ x: -2 }])
    const led = c.use(ledWithResistor, { at: [14, 4] })
    c.wire(u.pin("D9"), led.anode)
    c.wire(led.cathode, c.ground(26, 8), [{ x: 26 }])
  },
})
