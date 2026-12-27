import { expect } from "vitest"
import { ESP8266EX } from "@/mcu/esp8266/chip"
import { Esp8266Core } from "@/sim/esp8266-core"
import { buffer } from "./firmware"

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
