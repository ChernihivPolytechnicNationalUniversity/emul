import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { assert } from "vitest"
import type { ChipProfile } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"
import type { UsbEvent } from "@/usb/host"
import { buffer, FIRMWARE } from "./firmware"

/** An image of firmware/stm32 (`pnpm firmware-stm32`) or firmware/stm32duino (`pnpm firmware-stm32duino`). */
export function stm32Build(name: string): Buffer {
  const path = join(FIRMWARE, "stm32", "build", name)
  if (!existsSync(path)) throw new Error(`${path} is missing — build it with \`pnpm ${name.startsWith("stm32duino") ? "firmware-stm32duino" : "firmware-stm32"}\``)
  return readFileSync(path)
}

/** A bare chip running a USB device's firmware, its cable in a PC. */
export function usbDevice(chip: ChipProfile, crystalHz: number, image: string, plugged = true) {
  const mcu = new Stm32(chip)
  mcu.setClockSources({ hz: crystalHz, kind: "crystal", startup: 0 }, null)
  mcu.load(buffer(stm32Build(image)), image)
  const plug = (on: boolean) => mcu.usbCommand({ kind: "vbus", on })
  if (plugged) plug(true)
  const events: UsbEvent[] = []
  const transcript = () => mcu.usbHost.transcript.join("\n")
  return {
    mcu,
    events,
    plug,
    transcript,
    run(seconds: number) {
      const end = mcu.time + seconds
      while (mcu.time < end - 1e-9) {
        mcu.runUntil(Math.min(end, mcu.time + 0.01))
        events.push(...mcu.drainUsbEvents())
      }
    },
    /** What the device's CDC port has sent the PC. */
    text: () => new TextDecoder().decode(Uint8Array.from(events.flatMap((e) => (e.kind === "cdc" && e.fn === 0 ? [...e.data] : [])))),
    open: (dtr: boolean, rts: boolean, baud = 115200) => mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr, rts, coding: { baud, stopBits: 0, parity: 0, dataBits: 8 } }),
    lines: (dtr: boolean, rts: boolean) => mcu.usbCommand({ kind: "cdc-lines", fn: 0, dtr, rts }),
    send: (text: string) => mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode(text) }),
    enumerated() {
      const done = events.find((e) => e.kind === "enumerated")
      assert(done, transcript())
      return done
    },
    failed() {
      const failure = events.find((e) => e.kind === "failed")
      assert(failure, transcript())
      return failure
    },
  }
}
