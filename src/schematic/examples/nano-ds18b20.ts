/**
 * A DS18B20 on an Arduino Nano, as DallasTemperature's own Simple example wires it: DQ on D2 with
 * a 4.7 kΩ pull-up to 5 V, the sensor powered from 5 V. firmware/arduino/examples/ds18b20 is the
 * library's examples/Simple/Simple.ino at v4.0.6 (MIT), unmodified; the USB serial prints the
 * reading every ~2 s at 9600 baud. Set the temperature in the inspector's Sensor section.
 */
import { CpuIcon } from "lucide-react"
import { builder } from "../builder"
import { arduinoSketch } from "../projects"

export const nanoDs18b20 = {
  id: "nano-ds18b20",
  name: "Arduino Nano DS18B20 thermometer",
  description: "DallasTemperature's Simple example: a DS18B20 on D2 with a 4.7 kΩ pull-up, the reading printed over the USB serial.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: arduinoSketch("ds18b20") }],
  build(grid: number) {
    const { doc, place, wire } = builder(grid)
    const u = place("arduino-nano", 0, 0)
    const term = place("serial-terminal", 10, -8, { baud: "9600" })
    wire(u, "VCP-TX", term, "RX", [[2, -7]])
    wire(u, "VCP-RX", term, "TX", [[6, -5]])
    // Right header: D2 (J1-5) ends at (8,-2); left header: 5V (J2-4) at (0,13), GND (J2-2) at (0,15).
    // The sensor's leads end at GND (15,9), DQ (16,9), VDD (17,9); the pull-up stands between DQ and VDD.
    const ds = place("ds18b20", 14, 6, { temperature: "22" })
    const r = place("resistor", 19, 4, { value: "4.7 kΩ", power: "0.25" }, 90)
    const gnd = place("ground", 12, 10)
    const gBoard = place("ground", -3, 16)
    // D2 comes round below the sensor so it never runs past GND's lead.
    wire(u, "J1-5", ds, "DQ", [[11, -2], [11, 12], [16, 12]])
    wire(ds, "GND", gnd, "GND", [[15, 10]])
    wire(u, "J2-2", gBoard, "GND", [[-2, 15]])
    wire(r, "2", ds, "DQ")
    wire(r, "1", ds, "VDD")
    wire(u, "J2-4", ds, "VDD", [[-1, 13], [-1, 18], [17, 18]])
    return doc
  },
}
