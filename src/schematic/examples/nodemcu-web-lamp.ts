import { CpuIcon } from "lucide-react"
import { example } from "../example"
import { esp8266Sketch } from "../projects"

export const nodemcuWebLamp = example({
  id: "nodemcu-web-lamp",
  name: "NodeMCU Wi-Fi lamp",
  description: "The board joins the Wi-Fi and serves a page with a button that switches the LED on D5; the page opens in the Browser tab.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: esp8266Sketch("WebLamp") }],
  circuit(c) {
    const u = c.part("nodemcu-devkit", { at: [0, 0] })
    const r = c.part("resistor", { at: [15, 9], props: { value: "220 Ω", power: "0.25" } })
    const led = c.part("led", { at: [21, 9], props: { value: "red", imax: "20 mA" } })
    const gnd = c.part("ground", { at: [26, 13] })
    c.wire(u.pin("J1-10"), c.ground(-2, 13), [{ x: -2 }])
    c.wire(u.pin("J2-8"), r.pin("1"))
    c.wire(r.pin("2"), led.pin("1"))
    c.wire(led.pin("2"), gnd.pin("GND"), [[27, 10]])
  },
})
