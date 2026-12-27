/** @module-tag slow */
/** @module-tag needs-stm32 */
/**
 * USB OTG FS under libopencm3's own stack (lib/usb/usb_f107.c, polled from the main loop, no
 * interrupt): firmware/stm32/libopencm3-cdc on a Black Pill F411 (`pnpm firmware-stm32`).
 *
 * libopencm3's usbd_init turns VBUS sensing on and never NOVBUSSENS. A Black Pill leaves PA9
 * unconnected, so on the board the core sees no B session and never pulls D+ up: the PC sees
 * nothing, and the model has to say why. With the usual one-line fix (NOVBUSSENS) it enumerates
 * and talks.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STM32F411CE } from "@/mcu/chip"
import type { ClockSource } from "@/mcu/periph/rcc"
import { Stm32 } from "@/mcu/stm32f429"
import type { UsbEvent } from "@/usb/host"

const BUILD = join(__dirname, "..", "..", "firmware", "stm32", "build")
const HSE: ClockSource = { hz: 25e6, kind: "crystal", startup: 0 }
const CODING = { baud: 57600, stopBits: 0, parity: 0, dataBits: 8 } as const

function elf(name: string): ArrayBuffer {
  const file = join(BUILD, `${name}.elf`)
  if (!existsSync(file)) throw new Error(`${file} missing: run pnpm firmware-stm32`)
  const b = readFileSync(file)
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
}

function blackPill(image: string) {
  const mcu = new Stm32(STM32F411CE)
  mcu.setClockSources(HSE, null)
  mcu.load(elf(image), `${image}.elf`)
  mcu.usbCommand({ kind: "vbus", on: true })
  const events: UsbEvent[] = []
  const run = (seconds: number) => {
    const end = mcu.time + seconds
    while (mcu.time < end - 1e-9) {
      mcu.runUntil(Math.min(end, mcu.time + 0.01))
      events.push(...mcu.drainUsbEvents())
    }
  }
  const text = () => new TextDecoder().decode(Uint8Array.from(events.flatMap((e) => (e.kind === "cdc" ? [...e.data] : []))))
  return { mcu, events, run, text, transcript: () => mcu.usbHost.transcript.join("\n") }
}

describe("USB OTG FS device: libopencm3 CDC ACM on a Black Pill F411", () => {
  it("as libopencm3 leaves it, VBUS sensing waits on PA9, which the board leaves free: nothing on D+, and the reason", () => {
    const b = blackPill("libopencm3-cdc")
    b.run(0.6)
    const st = b.mcu.usbStatus()
    expect.soft(st.state).toBe("detached")
    expect.soft(st.pulledUp).toBe(false)
    expect.soft(b.events.some((e) => e.kind === "enumerated")).toBe(false)
    expect.soft(st.problems.join("\n")).toMatch(/VBUS sensing is on but PA9 is at 0\.0 V/)
  })

  it("with NOVBUSSENS it enumerates as pid.codes 1209:0001 and cdc_acm binds", () => {
    const b = blackPill("libopencm3-cdc-fix")
    b.run(0.6)
    const done = b.events.find((e) => e.kind === "enumerated")
    expect(done, b.transcript()).toBeDefined()
    if (done?.kind !== "enumerated") return
    expect.soft(done.device.vid).toBe(0x1209)
    expect.soft(done.device.pid).toBe(0x0001)
    expect.soft(done.device.manufacturer).toBe("libopencm3")
    expect.soft(done.device.functions.map((f) => f.kind)).toEqual(["cdc"])
    expect.soft(b.mcu.unmodelled.summary(), "registers libopencm3 touched that are not modelled").toEqual([])
  })

  it("polled from the main loop: echoes upper-cased, keeps the line coding and DTR/RTS the PC set", () => {
    const b = blackPill("libopencm3-cdc-fix")
    b.run(0.6)
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: true, rts: false, coding: CODING })
    b.run(0.05)
    b.mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode("opencm3?") })
    b.run(0.05)
    expect(b.text(), b.transcript()).toBe("OPENCM3baud 57600 dtr 1 rts 0\r\n")
  })

  it("a long write comes back whole, packet by packet", () => {
    const b = blackPill("libopencm3-cdc-fix")
    b.run(0.6)
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: false, rts: false, coding: CODING })
    b.run(0.02)
    const sent = "sphinx of black quartz, judge my vow ".repeat(12)
    b.mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode(sent) })
    b.run(0.3)
    expect(b.text()).toBe(sent.toUpperCase())
  })
})
