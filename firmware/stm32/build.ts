/**
 * STM32 test programs of this folder, built by the build service's own code
 * (backend/worker/src/build.ts) with the worker's toolchain and HAL, in the emul-stm32 image
 * (firmware/stm32/Dockerfile): `pnpm firmware-stm32`. ELFs land in firmware/stm32/build/.
 *
 *   onewire-uart   DS18B20 over USART1 in half-duplex on a Black Pill (tests/sim/ds18b20-boards.test.ts)
 *   usb-cdc        CubeMX-style USB CDC on a Black Pill, ST's device library (tests/sim/usb-otgfs.test.ts);
 *                  -50mhz / -48m5: PLLQ off 48 MHz; -vbus: VBUS sensing on (PA9 is free on the board)
 *   tinyusb-cdc-hid TinyUSB 0.21.0's DWC2 driver on a Black Pill: CDC port + HID keyboard (tests/sim/usb-tinyusb.test.ts)
 *   usb-cdc-f746   the same CDC program on the Open746I-C's Core746I, 48 MHz from PLLSAI P (tests/sim/usb-otgfs-f746.test.ts,
 *                  usb-bench-open746.test.ts); -pllq: CK48MSEL left at PLLQ (50 MHz); -42mhz: PLLSAI P at 42 MHz;
 *                  -vbus: VBUS sensing on (PA9 needs the module's OTG JMP VBUS cap)
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

type Program = {
  name: string
  /** The folder the sources are in, when it is not `name`. */
  dir?: string
  target: string
  /** `#define`s put ahead of the program's own .c files: one folder, several builds. */
  defines?: Record<string, string>
  /** ST's USB device library and the classes it uses, as CubeMX copies them into Middlewares/. */
  usbd?: string[]
}

const PROGRAMS: Program[] = [
  { name: "onewire-uart", target: "stm32f411ce" },
  { name: "usb-cdc", target: "stm32f411ce", usbd: ["CDC"] },
  { name: "usb-cdc-50mhz", dir: "usb-cdc", target: "stm32f411ce", usbd: ["CDC"], defines: { USB_CLOCK: "1" } },
  { name: "usb-cdc-48m5", dir: "usb-cdc", target: "stm32f411ce", usbd: ["CDC"], defines: { USB_CLOCK: "2" } },
  { name: "usb-cdc-vbus", dir: "usb-cdc", target: "stm32f411ce", usbd: ["CDC"], defines: { VBUS_SENSING: "1" } },
  { name: "tinyusb-cdc-hid", target: "stm32f411ce" },
  { name: "usb-cdc-f746", target: "stm32f746ig", usbd: ["CDC"] },
  { name: "usb-cdc-f746-pllq", dir: "usb-cdc-f746", target: "stm32f746ig", usbd: ["CDC"], defines: { USB_CLOCK: "1" } },
  { name: "usb-cdc-f746-42mhz", dir: "usb-cdc-f746", target: "stm32f746ig", usbd: ["CDC"], defines: { USB_CLOCK: "2" } },
  { name: "usb-cdc-f746-vbus", dir: "usb-cdc-f746", target: "stm32f746ig", usbd: ["CDC"], defines: { VBUS_SENSING: "1" } },
]
const USBD_ROOT = process.env.USBD_ROOT ?? "/opt/st/usbd"
const MIDDLEWARE = "Middlewares/ST/STM32_USB_Device_Library"

/** Every file under `dir`, with paths relative to it. */
function walk(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), path.join(prefix, e.name)) : [path.join(prefix, e.name)]))
}

/** The library's core and the named classes, without ST's *_template files (the project has its own). */
function usbdFiles(classes: string[]): { path: string; content: string }[] {
  const dirs = [["Core", "Core"], ...classes.map((c) => [path.join("Class", c), path.join("Class", c)])]
  return dirs.flatMap(([from, to]) =>
    walk(path.join(USBD_ROOT, from))
      .filter((f) => /\.(c|h)$/.test(f) && !f.includes("template"))
      .map((f) => ({ path: path.join(MIDDLEWARE, to, f), content: readFileSync(path.join(USBD_ROOT, from, f), "utf8") })),
  )
}

process.env.ST_ROOT ??= "/opt/st"
process.env.HAL_ROOT ??= "/opt/hal"
process.env.TARGETS_DIR ??= path.join(import.meta.dirname, "..", "..", "backend", "worker", "targets")
const { build } = await import("../../backend/worker/src/build.ts")

const here = import.meta.dirname
const out = path.join(here, "build")
mkdirSync(out, { recursive: true })
let failed = 0
for (const p of PROGRAMS) {
  const dir = path.join(here, p.dir ?? p.name)
  const head = Object.entries(p.defines ?? {})
    .map(([k, v]) => `#define ${k} ${v}\n`)
    .join("")
  const files = walk(dir).map((f) => ({ path: f, content: (/\.c$/.test(f) ? head : "") + readFileSync(path.join(dir, f), "utf8") }))
  if (p.usbd) files.push(...usbdFiles(p.usbd))
  const result = await build(p.target, files, { opt: "-O2" })
  writeFileSync(path.join(out, `${p.name}.log`), result.log)
  if (!result.ok) {
    failed++
    console.log(`✗ ${p.name}: ${result.error}\n${result.log}`)
    continue
  }
  writeFileSync(path.join(out, `${p.name}.elf`), result.elf!)
  console.log(`✓ ${p.name}: ${result.elf!.length} B`)
}
process.exit(failed ? 1 : 0)
