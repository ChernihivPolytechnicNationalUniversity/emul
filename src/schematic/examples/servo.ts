/**
 * An SG90 micro servo on the Nucleo: firmware/hal/Src/servo.c drives TIM1 CH1 on D6 (PE9) at
 * 50 Hz, 1–2 ms pulses, sweeping the horn −90° → +90° → −90° in 15° steps every 300 ms; hold
 * B1 (USER) to park it at 0°. The servo runs from the board's +5V (CN8-9): 90 mA moving, 4 mA
 * at rest, well inside the ST-LINK USB switch's 500 mA.
 */
import { CpuIcon } from "lucide-react"
import { example } from "../example"
import { nucleoApp } from "../projects"

export const nucleoServo = example({
  id: "nucleo-servo",
  name: "Nucleo servo SG90",
  description: "TIM1 PWM on D6 at 50 Hz sweeps an SG90 servo −90° → +90° in 15° steps; hold B1 (USER) to park it at 0°.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("servo") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    // D6 runs straight into the servo's SIG. +5V leaves the far side and comes over the top of
    // the board, above the USB cable; GND goes round the servo's right and over its top so
    // neither wire crosses the other.
    const m = c.part("servo-sg90", { at: [37, 21] })
    c.wire(u.pin("D6"), m.pin("SIG"))
    c.wire(u.pin("+5V"), m.pin("+"), [{ x: -2 }, { y: -8 }, { x: 35 }, { y: 24 }])
    c.wire(u.pin("CN10-22"), m.pin("GND"), [{ x: 49 }, { y: 19 }, { x: 36 }, { y: 23 }])
  },
})
