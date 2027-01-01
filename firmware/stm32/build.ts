/**
 * STM32 test programs of this folder, built by the build service's own code
 * (backend/worker/src/build.ts) with the worker's toolchain and HAL, in the emul-stm32 image
 * (firmware/stm32/Dockerfile): `pnpm firmware-stm32`. ELFs land in firmware/stm32/build/.
 *
 *   onewire-uart   DS18B20 over USART1 in half-duplex on a Black Pill (tests/boards/ds18b20-boards.test.ts)
 *   usb-cdc        CubeMX-style USB CDC on a Black Pill, ST's device library (tests/chips/usb-otgfs.test.ts);
 *                  -50mhz / -48m5: PLLQ off 48 MHz; -vbus: VBUS sensing on (PA9 is free on the board)
 *   tinyusb-cdc-hid TinyUSB 0.21.0's DWC2 driver on a Black Pill: CDC port + HID keyboard (tests/chips/usb-tinyusb.test.ts)
 *   olimex-disc     PC11 low on an Olimex H405 (its DISC pull-up on D+), USB never started (tests/chips/usb-olimex-disc.test.ts)
 *   libopencm3-cdc  libopencm3's own USB stack, polled, on a Black Pill (tests/chips/usb-libopencm3.test.ts): as is, it
 *                   turns VBUS sensing on and PA9 is free, so the PC sees nothing; -fix adds NOVBUSSENS
 *   usb-cdc-f746   the same CDC program on the Open746I-C's Core746I, 48 MHz from PLLSAI P (tests/chips/usb-otgfs.test.ts,
 *                  board-usb.test.ts); -pllq: CK48MSEL left at PLLQ (50 MHz); -42mhz: PLLSAI P at 42 MHz;
 *                  -vbus: VBUS sensing on (PA9 needs the module's OTG JMP VBUS cap)
 *   usb-cdc-nucleo the same CDC program on a NUCLEO-F429ZI's CN13 (8 MHz HSE bypass, 168 MHz, PLLQ 7), VBUS sensing on PA9,
 *                  and the ST-LINK's VCP on USART3 beside it (tests/boards/nucleo-usb.test.ts)
 *   usb-cdc-disco  the same CDC program on the STM32F4-Discovery's CN5: HSE 8 MHz → 168 MHz, PLLQ 7, and VBUS
 *                  sensing on PA9 as CubeMX sets it up for the board (tests/boards/discovery-usb.test.ts)
 *   serial-f746    a line and an upper-case echo on USART1 behind the Open746I-C's CP2102 (tests/boards/board-serial.test.ts)
 *   freertos-f446  FreeRTOS on a NUCLEO-F446RE at 180 MHz: tasks, queue, mutex, notification, timer, floating point in two
 *                  tasks (tests/boards/nucleo-f446re.test.ts); -tickless: configUSE_TICKLESS_IDLE
 *   eth-hello-*    a web page over Ethernet and a neighbour found and pinged, with a router or board to board: the
 *                  NUCLEO-F429ZI's own MAC on ST's HAL, the Netduino Plus 2's ENC28J60 (tests/boards/board-ethernet.test.ts)
 */
import { execFileSync } from "node:child_process"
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
  /** The FreeRTOS kernel with its Cortex-M4F port and heap_4. */
  freertos?: boolean
  /** Built by the folder's own Makefile (`make OUT=… DEFS=…`) instead of the build service: a program on another SDK. */
  make?: boolean
}

const PROGRAMS: Program[] = [
  { name: "onewire-uart", target: "stm32f411ce" },
  { name: "usb-cdc", target: "stm32f411ce", usbd: ["CDC"] },
  { name: "usb-cdc-50mhz", dir: "usb-cdc", target: "stm32f411ce", usbd: ["CDC"], defines: { USB_CLOCK: "1" } },
  { name: "usb-cdc-48m5", dir: "usb-cdc", target: "stm32f411ce", usbd: ["CDC"], defines: { USB_CLOCK: "2" } },
  { name: "usb-cdc-vbus", dir: "usb-cdc", target: "stm32f411ce", usbd: ["CDC"], defines: { VBUS_SENSING: "1" } },
  { name: "tinyusb-cdc-hid", target: "stm32f411ce" },
  { name: "olimex-disc", target: "stm32f405rg" },
  { name: "libopencm3-cdc", target: "stm32f411ce", make: true },
  { name: "libopencm3-cdc-fix", dir: "libopencm3-cdc", target: "stm32f411ce", make: true, defines: { FIX_VBUS: "1" } },
  { name: "usb-cdc-f746", target: "stm32f746ig", usbd: ["CDC"] },
  { name: "usb-cdc-f746-pllq", dir: "usb-cdc-f746", target: "stm32f746ig", usbd: ["CDC"], defines: { USB_CLOCK: "1" } },
  { name: "usb-cdc-f746-42mhz", dir: "usb-cdc-f746", target: "stm32f746ig", usbd: ["CDC"], defines: { USB_CLOCK: "2" } },
  { name: "usb-cdc-f746-vbus", dir: "usb-cdc-f746", target: "stm32f746ig", usbd: ["CDC"], defines: { VBUS_SENSING: "1" } },
  { name: "usb-cdc-nucleo", target: "stm32f429zi", usbd: ["CDC"] },
  { name: "usb-cdc-f767", dir: "usb-cdc-nucleo", target: "stm32f767zi", usbd: ["CDC"] },
  { name: "usb-cdc-disco", target: "stm32f407vg", usbd: ["CDC"] },
  { name: "usb-cdc-olimex", dir: "usb-cdc-disco", target: "stm32f405rg", usbd: ["CDC"], defines: { NO_VBUS_SENSING: "1" } },
  { name: "usb-cdc-e407", dir: "usb-cdc-disco", target: "stm32f407zg", usbd: ["CDC"], defines: { HSE_MHZ: "12" } },
  { name: "usb-cdc-netduino", dir: "usb-cdc-disco", target: "stm32f405rg", usbd: ["CDC"], defines: { HSE_MHZ: "25" } },
  { name: "usb-cdc-f401", dir: "usb-cdc", target: "stm32f401cc", usbd: ["CDC"], defines: { USB_CLOCK: "3" } },
  { name: "freertos-f446", target: "stm32f446re", freertos: true },
  { name: "freertos-f446-tickless", dir: "freertos-f446", target: "stm32f446re", freertos: true, defines: { TICKLESS: "1" } },
  { name: "serial-f746", target: "stm32f746ig" },
  { name: "eth-hello-nucleo", dir: "eth-hello", target: "stm32f429zi" },
  { name: "eth-hello-f767", dir: "eth-hello", target: "stm32f767zi" },
  { name: "eth-hello-e407", dir: "eth-hello", target: "stm32f407zg", defines: { OLIMEX_E407: "1" } },
  { name: "eth-hello-netduino", dir: "eth-hello", target: "stm32f405rg" },
  { name: "l476-clocks", dir: "l476-hal", target: "stm32l476rg", defines: { CLOCKS: "1" } },
  { name: "l476-button", dir: "l476-hal", target: "stm32l476rg", defines: { BUTTON: "1" } },
  { name: "l476-analog", dir: "l476-hal", target: "stm32l476rg", defines: { ANALOG: "1" } },
  { name: "l476-eeprom", dir: "l476-hal", target: "stm32l476rg", defines: { EEPROM: "1" } },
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

const FREERTOS_ROOT = process.env.FREERTOS_ROOT ?? "/opt/freertos"
const FREERTOS_SOURCES = ["list.c", "queue.c", "tasks.c", "timers.c", "portable/GCC/ARM_CM4F/port.c", "portable/GCC/ARM_CM4F/portmacro.h", "portable/MemMang/heap_4.c"]

function freertosFiles(head: string): { path: string; content: string }[] {
  const headers = readdirSync(path.join(FREERTOS_ROOT, "include")).filter((f) => f.endsWith(".h")).map((f) => `include/${f}`)
  return [...FREERTOS_SOURCES, ...headers].map((f) => ({
    path: path.join("Middlewares/Third_Party/FreeRTOS/Source", f),
    content: (f.endsWith(".c") ? head : "") + readFileSync(path.join(FREERTOS_ROOT, f), "utf8"),
  }))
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
  if (p.make) {
    const defs = Object.entries(p.defines ?? {})
      .map(([k, v]) => `-D${k}=${v}`)
      .join(" ")
    const elf = path.join(out, `${p.name}.elf`)
    try {
      const log = execFileSync("make", ["-C", dir, "-B", `OUT=${elf}`, `DEFS=${defs}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      writeFileSync(path.join(out, `${p.name}.log`), log)
      console.log(`✓ ${p.name}: ${readFileSync(elf).length} B`)
    } catch (e) {
      failed++
      const err = e as { stdout?: string; stderr?: string }
      console.log(`✗ ${p.name}\n${err.stdout ?? ""}${err.stderr ?? ""}`)
    }
    continue
  }
  const head = Object.entries(p.defines ?? {})
    .map(([k, v]) => `#define ${k} ${v}\n`)
    .join("")
  const files = walk(dir).map((f) => ({ path: f, content: (/\.c$/.test(f) ? head : "") + readFileSync(path.join(dir, f), "utf8") }))
  if (p.usbd) files.push(...usbdFiles(p.usbd))
  if (p.freertos) files.push(...freertosFiles(head))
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
