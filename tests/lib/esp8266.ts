import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect } from "vitest"
import { ESP8266EX, type EspProfile } from "@/mcu/esp8266/chip"
import { DEFAULT_NETWORK, type NetDoc } from "@/net/doc"
import { Esp8266Core } from "@/sim/esp8266-core"
import { FIRMWARE, buffer } from "./firmware"
import { shareAir } from "./on-air"

/** A sketch of firmware/esp8266/examples as `pnpm firmware-esp8266` built it. */
export const sketchPath = (name: string, kind: "elf" | "bin" = "elf") => join(FIRMWARE, "esp8266", "build", `${name}.ino.${kind}`)
export const sketch = (name: string) => buffer(readFileSync(sketchPath(name)))

type Image = { elf: Buffer; chip: EspProfile }

/** ESP8266 boards on one simulated air, each with a built sketch by name or an image, and the network of `doc` around them. */
export function onAir(boards: Record<string, string | Image>, doc: NetDoc = DEFAULT_NETWORK) {
  const air = shareAir(boards, doc, (image) => {
    const core = new Esp8266Core(typeof image === "string" ? ESP8266EX : image.chip)
    return { core, load: () => {
      core.mcu.gpio.wired = 1 << 15
      core.mcu.gpio.setExternal(15, false)
      core.load(typeof image === "string" ? sketch(image) : buffer(image.elf), "sketch.elf")
      core.mcu.gpio.setExternal(15, false)
    } }
  })
  /** What each board has printed; a test may clear an entry. */
  const serial = air.cores.map(() => "")
  air.cores.forEach((c, i) => (c.mcu.uarts[0].onByte = (b) => void (serial[i] += String.fromCharCode(b))))
  return { ...air, serial }
}

export function inspectorAfterBoot(elf: Buffer, chip = ESP8266EX) {
  const core = new Esp8266Core(chip)
  core.load(buffer(elf), "firmware.elf")
  core.mcu.gpio.wired = 1 << 15
  core.mcu.gpio.setExternal(15, false)
  expect(core.runUntil(5), core.mcu.cpu.halted?.message).toBe(true)
  const status = core.status()
  expect(status.time).toBeGreaterThanOrEqual(5)
  expect(status.instructions).toBeGreaterThan(0)
  return status.unmodelled
}
