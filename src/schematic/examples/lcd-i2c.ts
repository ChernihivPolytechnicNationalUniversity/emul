import { CpuIcon } from "lucide-react"
import { i2c } from "../code/circuit"
import { example } from "../example"
import { nucleoApp } from "../projects"

/**
 * A 16 × 2 character LCD on its PCF8574 I²C backpack: firmware/hal/Src/lcd-i2c.c on I2C1
 * (PB8 SCL / D15, PB9 SDA / D14) at 100 kHz to the backpack at 0x27. The HD44780 is
 * initialised by instruction in 4-bit mode, line 1 greets, line 2 counts seconds. The module
 * runs on the board's +5V; its own 4.7 kΩ pull-ups hold SDA and SCL at 5 V, which PB8/PB9
 * take as five-volt-tolerant pads driven open-drain — no external pull-ups or level shifter.
 * Select the display to see its DDRAM and the busy-flag and bus-timing checks.
 */
export const nucleoLcdI2c = example({
  id: "nucleo-lcd-i2c",
  name: "Nucleo I²C LCD 1602",
  description: "I2C1 at 100 kHz to a 1602 LCD on a PCF8574 backpack (0x27): HD44780 4-bit initialisation by instruction, a greeting and a seconds counter. The module runs on +5V with its own pull-ups.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("lcd-i2c") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    // SCL (D15) has to cross SDA (D14): the backpack's pin order is the opposite one.
    const lcd = c.part("lcd-1602-i2c", { at: [41, 9] })
    c.join(i2c(u.pin("D15"), u.pin("D14")), i2c(lcd.pin("SCL"), lcd.pin("SDA")), { scl: [{ x: 36 }, { y: 15 }] })
    // +5V and GND leave from the far side, over the top of the board above the USB cable,
    // nested so they do not cross.
    c.wire(u.pin("+5V"), lcd.pin("VCC"), [{ x: -2 }, { y: -8 }, { x: 38 }, { y: 13 }])
    c.wire(u.pin("CN8-11"), lcd.pin("GND"), [{ x: -3 }, { y: -9 }, { x: 39 }, { y: 12 }])
  },
})
