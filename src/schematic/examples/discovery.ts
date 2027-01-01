import { CpuIcon, KeyboardIcon } from "lucide-react"
import { template } from "@/project/template"
import { i2c } from "../code/circuit"
import { example } from "../example"
import { discoveryProject, e407DisplayProject, netduinoProject, nucleoF446Project, tinyusbProject } from "../projects"

/**
 * The STM32F4-Discovery on its own, running the board's starting project (src/project/template.ts):
 * 168 MHz from the 8 MHz crystal, LD4 → LD3 → LD5 → LD6 lit in turn every 150 ms, B1 USER reversing
 * the direction.
 */
export const discoveryRunningLight = example({
  id: "discovery-running-light",
  name: "Discovery running light",
  description: "STM32F4-Discovery: the four user LEDs chase round the board, the USER button reverses them.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: async () => template("stm32f407vg") }],
  circuit(c) {
    c.part("stm32f4-discovery", { at: [0, 0] })
  },
})

/**
 * The Discovery's accelerometer (firmware/discovery/tilt): WHO_AM_I tells the LIS302DL from the
 * LIS3DSH, X/Y read every 20 ms light the LED on the side the board tips to. Tilt it with the
 * board's Roll and Pitch in the inspector.
 */
export const discoveryTilt = example({
  id: "discovery-tilt",
  name: "Discovery tilt",
  description: "STM32F4-Discovery: the on-board accelerometer over SPI; tip the board (Roll/Pitch) and the LED on that side lights.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: discoveryProject("tilt") }],
  circuit(c) {
    c.part("stm32f4-discovery", { at: [0, 0], props: { roll: "20" } })
  },
})

/**
 * The Discovery's audio chips (firmware/discovery/audio): the CS43L22 set up over I2C1 as ST's
 * driver does and fed a 400 Hz tone by I2S3 with DMA, heard on the bench's speaker; the MP45DT02
 * read by I2S2 with DMA, LD5 lighting while it is loud. Raise "Sound at the microphone" in the
 * inspector.
 */
export const discoveryAudio = example({
  id: "discovery-audio",
  name: "Discovery audio",
  description: "STM32F4-Discovery: a tone through the CS43L22 to the headphone jack, and the MP45DT02 microphone as a clap detector.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: discoveryProject("audio") }],
  circuit(c) {
    c.part("stm32f4-discovery", { at: [0, 0] })
  },
})

export const e407Blink = example({
  id: "e407-blink",
  name: "STM32-E407 blink",
  description: "Olimex STM32-E407: the green LED toggles every 500 ms, every 100 ms while WKUP is held.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: async () => template("stm32f407zg") }],
  circuit(c) {
    c.part("olimex-stm32-e407", { at: [0, 0] })
  },
})

/** The Olimex STM32-E407 as a parking display: an HC-SR04 on PD15 and PD13, a 1602 LCD on D1 and D0 (I2C1), and a page over Ethernet. */
export const e407Display = example({
  id: "e407-display",
  name: "STM32-E407 parking display",
  description: "An HC-SR04 measures the distance and an LCD draws it as a bar. The board serves a page over Ethernet, open in the Browser tab: text sent from it appears on the LCD. The log comes over USB, in the Computer tab.",
  icon: CpuIcon,
  opens: "browser",
  cabled: "U1",
  projects: [{ ref: "U1", load: e407DisplayProject }],
  circuit(c) {
    const u = c.part("olimex-stm32-e407", { at: [0, 0], states: { USB_OTG1: { on: true } } })
    const sonar = c.part("hc-sr04", { at: [47, -13] })
    const lcd = c.part("lcd-1602-i2c", { at: [48, 5] })
    c.wire(u.pin("PD-19"), lcd.pin("VCC"), [{ x: 45 }])
    c.wire(u.pin("PD-20"), lcd.pin("GND"), [{ x: 46 }])
    c.wire(u.pin("PD-19"), sonar.pin("VCC"), [{ x: 45 }, { y: -2 }])
    c.wire(u.pin("PD-20"), sonar.pin("GND"), [{ x: 46 }, { y: -1 }])
    c.wire(u.pin("PD-18"), sonar.pin("TRIG"), [{ y: -3 }])
    c.wire(u.pin("PD-16"), sonar.pin("ECHO"), [{ y: -4 }])
    c.join(i2c(u.pin("CON3-2"), u.pin("CON3-1")), i2c(lcd.pin("SCL"), lcd.pin("SDA")), { scl: [{ y: 8 }, { x: 34 }, { y: 6 }, { x: 43 }], sda: [{ y: 5 }, { x: 44 }] })
  },
})

/** The Olimex STM32-H405 running its starting project: STAT (PC12) blinks, faster while BUT (PA0) is held. */
export const h405Blink = example({
  id: "h405-blink",
  name: "STM32-H405 blink",
  description: "Olimex STM32-H405: the STAT LED toggles every 500 ms, every 100 ms while BUT is held.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: async () => template("stm32f405rg") }],
  circuit(c) {
    c.part("olimex-stm32-h405", { at: [0, 0] })
  },
})

/**
 * The Netduino Plus 2 (firmware/netduino): 168 MHz from its 25 MHz crystal, the blue LED blinking
 * (faster while BTN is held), the header power switched on, the ENC28J60 powered, clocked from MCO1,
 * and its revision read back over SPI1.
 */
export const netduinoBlink = example({
  id: "netduino-blink",
  name: "Netduino Plus 2 blink",
  description: "Netduino Plus 2: the blue LED blinks, BTN speeds it up; the header rails and the ENC28J60 are switched on.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: netduinoProject }],
  circuit(c) {
    c.part("netduino-plus-2", { at: [0, 0] })
  },
})

/** The WeAct Black Pill running its starting project: 100 MHz from the 25 MHz crystal, C13 (PC13) blinks, faster while KEY (PA0) is held. */
export const blackpillBlink = example({
  id: "blackpill-blink",
  name: "Black Pill blink",
  description: "WeAct Black Pill F411: the C13 LED blinks every 500 ms, every 100 ms while KEY is held.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: async () => template("stm32f411ce") }],
  circuit(c) {
    c.part("weact-blackpill-f411", { at: [0, 0] })
  },
})

/**
 * The Black Pill as a USB device of its own with TinyUSB: one cable, and the PC gets a COM port that
 * ticks and echoes and a keyboard that types "hi" when KEY is pressed; the PC's Caps Lock is the C13 LED.
 */
export const blackpillTinyusb = example({
  id: "blackpill-tinyusb",
  name: "Black Pill USB keyboard + serial (TinyUSB)",
  description: "WeAct Black Pill F411 with TinyUSB: a CDC port and a HID keyboard on its own USB-C. KEY types “hi”, Caps Lock on the PC lights C13.",
  icon: KeyboardIcon,
  projects: [{ ref: "U1", load: tinyusbProject, opt: "-O2" }],
  circuit(c) {
    c.part("weact-blackpill-f411", { at: [0, 0] })
  },
})

/** The WeAct Black Pill with an STM32F401CCU6 running its starting project: 84 MHz from the 25 MHz crystal, C13 blinks, faster while KEY is held. */
export const blackpillF401ccBlink = example({
  id: "blackpill-f401cc-blink",
  name: "Black Pill F401CC blink",
  description: "WeAct Black Pill F401CC: the C13 LED blinks every 500 ms, every 100 ms while KEY is held.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: async () => template("stm32f401cc") }],
  circuit(c) {
    c.part("weact-blackpill-f401cc", { at: [0, 0] })
  },
})

/** The WeAct Black Pill with an STM32F401CEU6 running its starting project. */
export const blackpillF401ceBlink = example({
  id: "blackpill-f401ce-blink",
  name: "Black Pill F401CE blink",
  description: "WeAct Black Pill F401CE: the C13 LED blinks every 500 ms, every 100 ms while KEY is held.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: async () => template("stm32f401ce") }],
  circuit(c) {
    c.part("weact-blackpill-f401ce", { at: [0, 0] })
  },
})

export const nucleoF767Blink = example({
  id: "nucleo-f767zi-blink",
  name: "Nucleo-F767ZI blink",
  description: "LD1, LD2 and LD3 light in turn. Hold B1 to speed up. The virtual COM port prints each LED name at 115200 baud.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: async () => template("stm32f767zi") }],
  circuit(c) {
    c.part("nucleo-f767zi", { at: [0, 0] })
  },
})

export const nucleoF446Calculator = example({
  id: "nucleo-f446re-calculator",
  name: "Nucleo-F446RE calculator",
  description: "Open the virtual COM port at 115200 baud. Type 6*7 and press Enter. LD2 blinks while the clock switches from 16 to 180 MHz.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoF446Project, opt: "-O2" }],
  circuit(c) {
    c.part("nucleo-f446re", { at: [0, 0] })
  },
})

export const nucleoL476Blink = example({
  id: "nucleo-l476rg-blink",
  name: "Nucleo-L476RG blink",
  description: "LD2 toggles every 500 ms. Hold B1 USER to shorten the interval to 100 ms.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: async () => template("stm32l476rg") }],
  circuit(c) {
    c.part("nucleo-l476rg", { at: [0, 0] })
  },
})
