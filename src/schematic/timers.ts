import { CpuIcon, TimerIcon } from "lucide-react"
import { groundedNucleo } from "./examples/blocks"
import { example } from "./example"
import { nucleoApp } from "./projects"

export const ne555Flasher = example({
  id: "ne555-flasher",
  name: "NE555 flasher",
  description: "A 555 astable at about 1 Hz from a 9 V battery: RA 10 kΩ, RB 68 kΩ, 10 µF. OUT drives two LEDs in turn, one to ground and one from VCC. Select the timer to read its frequency and duty.",
  icon: TimerIcon,
  circuit(c) {
    const bat = c.part("battery", { at: [0, 12], props: { chem: "alkaline", cells: "6", capacity: "0.6 Ah" } })
    const u = c.part("ne555", { at: [24, 11] })
    const ra = c.part("resistor", { at: [11, 5], rotation: 90, props: { value: "10 kΩ" } })
    const rb = c.part("resistor", { at: [11, 16], rotation: 90, props: { value: "68 kΩ" } })
    const timer = c.part("capacitor-polarized", { at: [11, 23], rotation: 90, props: { value: "10 µF", vmax: "16 V" } })
    const cc = c.part("capacitor", { at: [30, 22], rotation: 90, props: { value: "10 nF" } })
    const r1 = c.part("resistor", { at: [38, 18], rotation: 90, props: { value: "470 Ω" } })
    const led1 = c.part("led", { at: [38, 24], rotation: 90, props: { value: "red" } })
    const r2 = c.part("resistor", { at: [38, 1], rotation: 90, props: { value: "470 Ω" } })
    const led2 = c.part("led", { at: [38, 7], rotation: 90, props: { value: "green" } })
    const rail = [1, 12, 31, 39].map((x) => c.node(x, 0))
    const dis = c.node(12, 14)
    const timing = c.node(12, 22)
    const trig = c.node(23, 18)
    const out = c.node(39, 16)
    c.chain(...rail)
    c.wire(bat.pin("+"), rail[0])
    c.wire(bat.pin("-"), c.ground(1, 18))
    c.wire(rail[1], ra.pin("1"))
    c.chain(ra.pin("2"), dis, rb.pin("1"))
    c.wire(dis, u.pin("DIS"))
    c.chain(rb.pin("2"), timing, timer.pin("+"))
    c.wire(timer.pin("−"), c.ground(12, 30))
    c.wire(timing, trig)
    c.wire(u.pin("THRES"), trig)
    c.wire(trig, u.pin("TRIG"))
    c.wire(rail[2], u.pin("VCC"))
    c.wire(u.pin("VCC"), u.pin("RESET"))
    c.wire(u.pin("GND"), c.ground(28, 23))
    c.wire(u.pin("CTRL"), cc.pin("1"))
    c.wire(cc.pin("2"), c.ground(31, 29))
    c.wire(u.pin("OUT"), out)
    c.wire(out, r1.pin("1"))
    c.wire(r1.pin("2"), led1.pin("A"))
    c.wire(led1.pin("K"), c.ground(39, 31))
    c.wire(rail[3], r2.pin("1"))
    c.wire(r2.pin("2"), led2.pin("A"))
    c.wire(led2.pin("K"), out)
  },
})

export const nucleoShiftRegister = example({
  id: "nucleo-74hc595",
  name: "Nucleo + 74HC595 running light",
  description: "SPI1 shifts one lit bit into a 74HC595 every 125 ms: SCK on SRCLK, MOSI on SER, PD14 latches it on RCLK. Eight LEDs through 330 Ω on QA–QH, the chip on the board's 3.3 V.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("shift") }],
  circuit(c) {
    const n = groundedNucleo(c)
    const u = c.part("hc595", { at: [43, 13] })
    const supply = c.node(42, 11)
    const vcc = c.node(47, 11)
    c.wire(n.pin("+3V3"), supply, [{ x: -2 }, { y: -9 }, { x: 42 }])
    c.wire(supply, vcc)
    c.wire(vcc, u.pin("VCC"))
    c.wire(supply, u.pin("SRCLR"), [[42, 18]])
    c.wire(n.pin("D13"), u.pin("SRCLK"))
    c.wire(n.pin("D11"), u.pin("SER"), [{ x: 36 }, { y: 15 }])
    c.wire(n.pin("D10"), u.pin("RCLK"))
    c.wire(u.pin("OE"), c.ground(42, 24))
    c.wire(u.pin("GND"), c.ground(47, 28))
    const outputs = ["QA", "QB", "QC", "QD", "QE", "QF", "QG", "QH"] as const
    const turns = [53, 54, 55, 56, 57, 56, 55, 54]
    const bus = outputs.map((_, k) => c.node(75, 5 + 4 * k))
    outputs.forEach((q, k) => {
      const y = 5 + 4 * k
      const r = c.part("resistor", { at: [61, y - 1], props: { value: "330 Ω" } })
      const led = c.part("led", { at: [68, y - 1], props: { value: "red" } })
      c.wire(u.pin(q), r.pin("1"), [{ x: turns[k] }, { y }])
      c.wire(r.pin("2"), led.pin("A"))
      c.wire(led.pin("K"), bus[k])
    })
    c.chain(...bus)
    c.wire(bus[bus.length - 1], c.ground(75, 36))
    c.free(u.pin("QH'"))
  },
})
