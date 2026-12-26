/** @module-tag slow */
/** @module-tag needs-stm32duino */
/**
 * An Arduino sketch on a Black Pill F411 with STM32duino 3.0.0 (ST's Arduino core) and "USB
 * support: CDC (generic Serial supersede U(S)ART)": Serial is the board's own USB, through the
 * core's copy of ST's device library and HAL PCD, its own clock setup and USB IRQ handling.
 * firmware/stm32duino/usb-serial (`pnpm firmware-stm32duino`).
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STM32F411CE } from "@/mcu/chip"
import type { ClockSource } from "@/mcu/periph/rcc"
import { Stm32 } from "@/mcu/stm32f429"
import type { UsbEvent } from "@/usb/host"

const ELF = join(__dirname, "..", "..", "firmware", "stm32", "build", "stm32duino-usb-serial.elf")
const HSE: ClockSource = { hz: 25e6, kind: "crystal", startup: 0 }
const CODING = { baud: 115200, stopBits: 0, parity: 0, dataBits: 8 } as const

function blackPill() {
  if (!existsSync(ELF)) throw new Error(`${ELF} missing: run pnpm firmware-stm32duino`)
  const b = readFileSync(ELF)
  const mcu = new Stm32(STM32F411CE)
  mcu.setClockSources(HSE, null)
  mcu.load(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), "usb-serial.ino.elf")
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

describe("USB OTG FS device: STM32duino Serial over USB on a Black Pill F411", () => {
  it("enumerates as the core's CDC device and cdc_acm binds", () => {
    const b = blackPill()
    b.run(1)
    expect(b.events.find((e) => e.kind === "failed"), b.transcript()).toBeUndefined()
    const done = b.events.find((e) => e.kind === "enumerated")
    expect(done, `${b.transcript()}\n${JSON.stringify(b.mcu.usbStatus())}`).toBeDefined()
    if (done?.kind !== "enumerated") return
    expect.soft(done.device.vid).toBe(0x0483)
    expect.soft(done.device.functions.map((f) => f.kind)).toEqual(["cdc"])
    expect.soft(b.mcu.unmodelled.summary(), "registers the core touched that are not modelled").toEqual([])
  })

  it("`if (Serial)` follows DTR: ticks only with the port open with DTR; echo and Serial.dtr()", () => {
    const b = blackPill()
    b.run(1)
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: false, rts: false, coding: CODING })
    b.run(0.5)
    expect.soft(b.text(), "no DTR: Serial is false, no ticks").not.toMatch(/tick/)
    b.mcu.usbCommand({ kind: "cdc-lines", fn: 0, dtr: true, rts: true })
    b.run(0.5)
    expect.soft(b.text()).toMatch(/tick 0\r\ntick 1\r\n/)
    b.mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode("arduino?") })
    b.run(0.05)
    expect.soft(b.text()).toContain("ARDUINOdtr 1\r\n")
  })
})
