import type { SourceFile } from "emul-shared/source"

/**
 * The example firmware as source projects, straight from `firmware/`: an example places a
 * board and hands it these files, the student reads them in the editor and hits Compile.
 * Each loader is a dynamic import, so no example's sources come with the page.
 */
export type ProjectLoader = () => Promise<SourceFile[]>

// Vite reads these options at build time, so they are spelled out at each glob. Outside Vite
// (the test scripts under tsx import the examples too) the call throws: then there is no code
// to load, which those scripts never ask for. (`typeof import.meta.glob` is no test: a built
// bundle has the calls replaced and the property gone.)
type Raw = Record<string, () => Promise<string>>
const glob = (load: () => Raw): Raw => {
  try {
    return load()
  } catch {
    return {}
  }
}

const calculator = glob(() => import.meta.glob("../../firmware/nucleo-f446re/*.{c,h}", { query: "?raw", import: "default" }) as Raw)
const halApps = glob(() => import.meta.glob("../../firmware/hal/Src/{main,square,pwm,uart,i2c,adc,spi,spi-slave,shift,ws2812,melody,sevenseg,keypad,encoder,servo,lcd-i2c,oled}.c", { query: "?raw", import: "default" }) as Raw)
const lab1 = glob(() => import.meta.glob("../../firmware/lab1/Core/{Inc,Src}/*.{c,h}", { query: "?raw", import: "default" }) as Raw)
const lab1RunningLightFiles = glob(() => import.meta.glob("../../firmware/lab1-running-light/{Core,App}/{Inc,Src}/*.{c,cpp,h}", { query: "?raw", import: "default" }) as Raw)
const lcd = glob(() => import.meta.glob("../../firmware/lcd/{display,touch,cube}/{Src,Inc,BSP,Fonts}/*.{c,cpp,h}", { query: "?raw", import: "default" }) as Raw)
const cubeTexture = glob(() => import.meta.glob("../../firmware/lcd/cube/texture.c", { query: "?raw", import: "default" }) as Raw)
const sketches = glob(() => import.meta.glob("../../firmware/arduino/examples/*/*.{ino,h,cpp}", { query: "?raw", import: "default" }) as Raw)
const espSketches = glob(() => import.meta.glob("../../firmware/esp8266/examples/{WebLamp,Radar,Distance,Thermometer,Counter,Relay,Clock,Knob}/*.{ino,h}", { query: "?raw", import: "default" }) as Raw)
const m0sPrograms = glob(() => import.meta.glob("../../site/src/data/firmware/m0s-dock-lamp.c", { query: "?raw", import: "default" }) as Raw)
const netduino = glob(() => import.meta.glob("../../firmware/netduino/Core/{Inc,Src}/*.{c,h}", { query: "?raw", import: "default" }) as Raw)
const discovery = glob(() => import.meta.glob("../../firmware/discovery/*/Core/{Inc,Src}/*.{c,h}", { query: "?raw", import: "default" }) as Raw)
const tinyusb = glob(() => import.meta.glob("../../firmware/stm32/tinyusb-cdc-hid/*.{c,h}", { query: "?raw", import: "default" }) as Raw)
const ethernet = glob(() => import.meta.glob(["../../firmware/stm32/eth-display/*.{c,h}", "../../firmware/stm32/eth-hello/net.{c,h}"], { query: "?raw", import: "default" }) as Raw)
const retarget = glob(() => import.meta.glob("../../firmware/lcd/retarget.c", { query: "?raw", import: "default" }) as Raw)

const MAIN_H = '#ifndef MAIN_H\n#define MAIN_H\n\n#include "stm32f4xx_hal.h"\n\n#endif /* MAIN_H */\n'

/** One of the Nucleo HAL apps, laid out as CubeIDE would: the app as `Core/Src/main.c`. */
export const nucleoApp =
  (name: string): ProjectLoader =>
  async () => {
    const load = halApps[`../../firmware/hal/Src/${name}.c`]
    if (!load) throw new Error(`no such firmware app: ${name}`)
    return [
      { path: "Core/Inc/main.h", content: MAIN_H },
      { path: "Core/Src/main.c", content: await load() },
    ]
  }

/** Files of a glob under `prefix`, with the rest of each path kept as the project's. */
async function under(files: Raw, prefix: string): Promise<SourceFile[]> {
  const out: SourceFile[] = []
  for (const [key, load] of Object.entries(files)) {
    if (!key.startsWith(prefix)) continue
    out.push({ path: key.slice(prefix.length), content: await load() })
  }
  return out
}

export const nucleoF446Project: ProjectLoader = () => under(calculator, "../../firmware/nucleo-f446re/")

/** The Netduino Plus 2 example (`firmware/netduino`): Core/ with its own hal_conf for the 25 MHz HSE. */
export const netduinoProject: ProjectLoader = () => under(netduino, "../../firmware/netduino/")

/**
 * TinyUSB 0.21.0 on a Black Pill (`firmware/stm32/tinyusb-cdc-hid`): a CDC port and a keyboard. The
 * build service brings TinyUSB in for a program that includes tusb.h; the project has its
 * tusb_config.h, descriptors and main, as TinyUSB's own examples do.
 */
export const tinyusbProject: ProjectLoader = () => under(tinyusb, "../../firmware/stm32/tinyusb-cdc-hid/")

/** The STM32-E407's parking display (`firmware/stm32/eth-display`) with the small network of `eth-hello` beside it. */
export const e407DisplayProject: ProjectLoader = async () => (await Promise.all(["eth-display", "eth-hello"].map((dir) => under(ethernet, `../../firmware/stm32/${dir}/`)))).flat()

/** One of the STM32F4-Discovery examples (`firmware/discovery/<name>`), Core/ only. */
export const discoveryProject =
  (name: string): ProjectLoader =>
  () =>
    under(discovery, `../../firmware/discovery/${name}/`)

/** The lab's CubeIDE project (`firmware/lab1`), Core/ only. */
export const lab1Project: ProjectLoader = () => under(lab1, "../../firmware/lab1/")

/** The lab as completed for variant 1 (`firmware/lab1-running-light`): the CubeMX Core/ and the App/ that drives it. */
export const lab1RunningLightProject: ProjectLoader = () => under(lab1RunningLightFiles, "../../firmware/lab1-running-light/")

/**
 * One of the Open746I-C demos (`firmware/lcd/<name>`) with printf retargeted to USART1; the
 * demo's own hal_conf.h stays home, the build service's has every module on.
 */
export const lcdProject = (name: "display" | "touch" | "cube"): ProjectLoader => async () => {
  const files = (await under(lcd, `../../firmware/lcd/${name}/`)).filter((f) => !f.path.endsWith("stm32f7xx_hal_conf.h"))
  files.push({ path: "Src/retarget.c", content: await retarget["../../firmware/lcd/retarget.c"]!() })
  if (name === "cube") files.push({ path: "texture.c", content: await cubeTexture["../../firmware/lcd/cube/texture.c"]!() })
  return files
}

/** One of the Arduino sketches (`firmware/arduino/examples/<name>`), its files as the sketch folder has them. */
export const arduinoSketch = (name: string): ProjectLoader => () => under(sketches, `../../firmware/arduino/examples/${name}/`)

export const esp8266Sketch = (name: string): ProjectLoader => () => under(espSketches, `../../firmware/esp8266/examples/${name}/`)

/** A program of the M0S Dock's docs page (`site/src/data/firmware/<name>.c`), made with the maker's SDK. */
export const m0sProgram = (name: string): ProjectLoader => async () => [{ path: "main.c", content: await m0sPrograms[`../../site/src/data/firmware/${name}.c`]!() }]
