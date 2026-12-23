import { CpuIcon } from "lucide-react"
import { uart } from "../code/circuit"
import { example } from "../example"
import { nucleoApp } from "../projects"

/**
 * Rotary encoder: firmware/hal/Src/encoder.c counts a KY-040 with TIM4 in encoder mode (x4)
 * on D29/D28 (PD12 CLK = TIM4_CH1, PD13 DT = TIM4_CH2), a detent being one full quadrature
 * cycle, and prints "pos N" on the VCP whenever the position changes; pressing the shaft (SW on
 * D42 = PE8, the pad's own pull-up — the module has none fitted) zeroes it. The module's CLK and
 * DT pull-ups run from the board's +3V3, so the pins never see more than 3.3 V.
 */
export const nucleoEncoder = example({
  id: "nucleo-encoder",
  name: "Nucleo rotary encoder",
  description: "KY-040 on TIM4 in encoder mode (D29/D28): turn the knob and the VCP prints the position in detents, press it to zero; LD1 toggles on every step.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("encoder") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    // The VCP pins stand either side of CN1; the terminal sits up and to the right, clear of
    // the USB cable, so the two wires nest.
    const term = c.part("serial-terminal", { at: [31, -9], props: { baud: "115200" }, labels: { ref: [33.5, -9.45] } })
    c.join(uart(u.pin("TX"), u.pin("RX")), uart(term.pin("TX"), term.pin("RX")), { tx: [{ y: -8 }], rx: [{ y: -6 }] })
    // The module, mirrored so its pins face CN10: SW on D42 (PE8), DT on D28 (PD13) and CLK on
    // D29 (PD12) are three straight wires.
    const ky = c.part("ky-040", { at: [39, 29], mirror: true })
    c.wire(u.pin("D42"), ky.pin("SW"))
    c.wire(u.pin("D28"), ky.pin("DT"))
    c.wire(u.pin("D29"), ky.pin("CLK"))
    // +3V3 and GND from the far side, over the top of the board above the terminal and the USB
    // cable, nested so they do not cross.
    c.wire(u.pin("+3V3"), ky.pin("+"), [{ x: -2 }, { y: -10 }, { x: 37 }, { y: 31 }])
    c.wire(u.pin("CN8-11"), ky.pin("GND"), [{ x: -3 }, { y: -11 }, { x: 38 }, { y: 30 }])
  },
})
