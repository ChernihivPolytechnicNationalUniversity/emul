import { template } from "../../src/project/template"
import {
  arduinoSketch, discoveryProject, esp8266Sketch, lab1RunningLightProject, lcdProject, m0sProgram, netduinoProject, nucleoApp, nucleoF446Project,
  type ProjectLoader,
} from "../../src/schematic/projects"

const originals = import.meta.glob<string>("./data/firmware/*.{c,asm,ino}", { eager: true, query: "?raw", import: "default" })

// Read the same source files as the editor. For multi-file projects show the file
// containing the application logic. The gallery link opens the complete project.
const gallery: Record<string, ProjectLoader> = {
  "nucleo-blink": nucleoApp("main"),
  "nucleo-adc": nucleoApp("adc"),
  "nucleo-serial": nucleoApp("uart"),
  "nucleo-f446re-calculator": nucleoF446Project,
  "nucleo-f767zi-blink": async () => template("stm32f767zi"),
  "discovery-running-light": async () => template("stm32f407vg"),
  "discovery-tilt": discoveryProject("tilt"),
  "discovery-audio": discoveryProject("audio"),
  "e407-blink": async () => template("stm32f407zg"),
  "h405-blink": async () => template("stm32f405rg"),
  "nucleo-l476rg-blink": async () => template("stm32l476rg"),
  "netduino-blink": netduinoProject,
  "blackpill-blink": async () => template("stm32f411ce"),
  "blackpill-f401ce-blink": async () => template("stm32f401ce"),
  "blackpill-f401cc-blink": async () => template("stm32f401cc"),
  "lab1-running-light": lab1RunningLightProject,
  "open746-lcd": lcdProject("display"),
  "nano-dimmer": arduinoSketch("dimmer"),
  "nano-ds18b20": arduinoSketch("ds18b20"),
  "nodemcu-web-lamp": esp8266Sketch("WebLamp"),
  "m0s-web-lamp": m0sProgram("m0s-dock-lamp"),
  "esp-radar": esp8266Sketch("Radar"),
  "esp-distance": esp8266Sketch("Distance"),
  "esp-thermometer": esp8266Sketch("Thermometer"),
  "esp-counter": esp8266Sketch("Counter"),
  "esp-relay": esp8266Sketch("Relay"),
  "esp-clock": esp8266Sketch("Clock"),
  "esp-knob": esp8266Sketch("Knob"),
}

/** The bare chips run the programs of the boards they are on. */
const PROGRAM_OF: Record<string, string> = {
  "rp2350a-blink": "pico-2-blink",
  "rp2350a-boot": "pico-2-blink",
  "rp2354a-blink": "pico-2-pio",
  "bl616-blink": "m0s-dock-blink",
  "bl616-dimmer": "m0s-dock-dimmer",
  "m0s-blink": "m0s-dock-blink",
  "m0s-serial": "m0s-dock-console",
  "rp2354a-dimmer": "pico-2-dimmer",
  "w25q32jv-bus": "w25q64jv-starts",
}

/** Its library may not be given out by itself (pico-sdk, pico_btstack/LICENSE.RP). */
const BUILT_BY_THE_READER = new Set(["pico-2-w-thermometer"])

export async function lessonProgram(lesson: string, app?: string) {
  const id = PROGRAM_OF[lesson] ?? lesson
  if (app && gallery[app]) {
    const files = await gallery[app]()
    const file = files.find(f => f.path === "App/Src/lab1.cpp") ?? files.find(f => /(^|\/)main\.c$/.test(f.path) || f.path.endsWith(".ino") || f.path === "echo.c")
    if (!file) throw new Error(`No application source for ${app}`)
    return { ...file, setup: "gallery" as const, image: undefined }
  }
  const own = BUILT_BY_THE_READER.has(id)
  const image = own ? undefined : /^(pico-2|rm2)-/.test(id) ? `${id}.uf2` : id.startsWith("m0s-") ? `${id}.bin` : undefined
  for (const ext of ["c", "asm", "ino"]) {
    const content = originals[`./data/firmware/${id}.${ext}`]
    if (!content) continue
    const setup = own ? "built" : image ? "loaded" : ext === "asm" ? "pic" : ext === "ino" ? "sketch" :
      /^(atmega|arduino-)/.test(id) ? "avr" : "stm32"
    return { path: ext === "ino" ? "Blink.ino" : `main.${ext}`, content, setup, image } as const
  }
}
