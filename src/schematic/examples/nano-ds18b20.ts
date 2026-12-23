/**
 * A DS18B20 on an Arduino Nano, as DallasTemperature's own Simple example wires it: DQ on D2 with
 * a 4.7 kΩ pull-up to 5 V, the sensor powered from 5 V. firmware/arduino/examples/ds18b20 is the
 * library's examples/Simple/Simple.ino at v4.0.6 (MIT), unmodified; the USB serial prints the
 * reading every ~2 s at 9600 baud. Set the temperature in the inspector's Sensor section.
 */
import { CpuIcon } from "lucide-react"
import { uart } from "../code/circuit"
import { example } from "../example"
import { arduinoSketch } from "../projects"

export const nanoDs18b20 = example({
  id: "nano-ds18b20",
  name: "Arduino Nano DS18B20 thermometer",
  description: "DallasTemperature's Simple example: a DS18B20 on D2 with a 4.7 kΩ pull-up, the reading printed over the USB serial.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: arduinoSketch("ds18b20") }],
  circuit(c) {
    const u = c.part("arduino-nano", { at: [0, 0] })
    // The two USB-serial pins stand either side of the plug: each wire goes straight up and across
    // to the terminal, TX the higher so the two never cross.
    const term = c.part("serial-terminal", { at: [12, -10], props: { baud: "9600" } })
    c.join(uart(u.pin("TX"), u.pin("RX")), uart(term.pin("TX"), term.pin("RX")), { tx: [{ y: -9 }], rx: [{ y: -7 }] })
    // The pull-up stands between DQ and VDD.
    const ds = c.part("ds18b20", { at: [16, 6], props: { temperature: "22" } })
    const r = c.part("resistor", { at: [21, 4], rotation: 90, props: { value: "4.7 kΩ", power: "0.25" } })
    const gnd = c.ground(15, 10)
    const boardGround = c.ground(-2, 16)
    // D2 comes round below the sensor so it never runs past GND's lead.
    c.wire(u.pin("D2"), ds.pin("DQ"), [{ x: 13 }, { y: 12 }, { x: 18 }])
    c.wire(ds.pin("GND"), gnd, [{ y: 10 }])
    c.wire(u.pin("J2-2"), boardGround, [{ x: -2 }])
    c.wire(r.pin("2"), ds.pin("DQ"))
    c.wire(r.pin("1"), ds.pin("VDD"))
    c.wire(u.pin("5V"), ds.pin("VDD"), [{ x: -1 }, { y: 22 }, { x: 19 }])
  },
})
