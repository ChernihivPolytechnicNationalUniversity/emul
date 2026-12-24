import { CpuIcon } from "lucide-react"
import { builder } from "../builder"
import { esp8266Sketch } from "../projects"

export const nodemcuWebLamp = {
  id: "nodemcu-web-lamp",
  name: "NodeMCU Wi-Fi lamp",
  description: "The board joins the Wi-Fi and serves a page with a button that switches the LED on D5; the page opens in the Browser tab.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("WebLamp") }],
  build(grid: number) {
    const { doc, place, wire } = builder(grid)
    const u = place("nodemcu-devkit", 0, 0)
    const r = place("resistor", 15, 9, { value: "220 Ω", power: "0.25" })
    const led = place("led", 21, 9, { value: "red", imax: "20 mA" })
    const gnd = place("ground", 26, 13)
    wire(u, "J2-8", r, "1")
    wire(r, "2", led, "1")
    wire(led, "2", gnd, "GND", [[27, 10]])
    return doc
  },
}
