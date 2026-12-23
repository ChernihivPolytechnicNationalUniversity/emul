import { CpuIcon } from "lucide-react"
import { i2c } from "../code/circuit"
import { example } from "../example"
import { nucleoApp } from "../projects"

/**
 * A 0.96" SSD1306 OLED (128 × 64) on I²C: firmware/hal/Src/oled.c on I2C1 (PB8 SCL / D15,
 * PB9 SDA / D14) at 400 kHz to the module at 0x3C. Adafruit's init sequence, a 1 KB
 * framebuffer in RAM drawn with a 5 × 7 font — a frame, "Hello, OLED!" and a seconds counter —
 * sent whole once a second. The module runs on the board's +3V3: its regulator makes the
 * controller's 3.3 V either way and its own 10 kΩ pull-ups go to that rail, so from +3V3 the
 * whole bus sits on the MCU's own supply. No external pull-ups.
 */
export const nucleoOled = example({
  id: "nucleo-oled",
  name: "Nucleo I²C OLED 128×64",
  description: "I2C1 at 400 kHz to an SSD1306 OLED (0x3C): Adafruit's init, a 1 KB framebuffer with a 5 × 7 font — frame, greeting and a seconds counter — sent once a second. The module runs on +3V3 with its own pull-ups.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("oled") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    // The module sits above the right header with its pins on top. SCL (D15) and SDA (D14)
    // come round the module's right side; the two pin orders are opposite, so SDA crosses SCL once.
    const oled = c.part("oled-ssd1306-i2c", { at: [38, 2] })
    c.join(i2c(u.pin("D15"), u.pin("D14")), i2c(oled.pin("SCL"), oled.pin("SDA")), {
      scl: [{ x: 52 }, { y: -1 }, { x: 45 }],
      sda: [{ x: 53 }, { y: -2 }, { x: 47 }],
    })
    // +3V3 from the far side, over the top of the board above the USB cable.
    c.wire(u.pin("+3V3"), oled.pin("VCC"), [{ x: -2 }, { y: -9 }, { x: 43 }])
    c.wire(oled.pin("GND"), c.ground(36, 1), [{ y: 0 }, { x: 36 }])
  },
})
