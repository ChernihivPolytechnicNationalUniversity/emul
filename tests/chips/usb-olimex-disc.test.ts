/** @module-tag needs-stm32 */
/**
 * An Olimex STM32-H405's DISC circuit on the bench: PC11 low turns Q4 on and R20 (1.5 kΩ) pulls D+
 * up from outside the chip. firmware/stm32/olimex-disc does only that and never starts the OTG
 * core, so the PC sees a full-speed device connect and then answer nothing — Windows' "Device
 * Descriptor Request Failed" — and the Computer tab says why. With PC11 left alone (a blink), R26
 * keeps Q3 on, Q4 off: no pull-up, no device.
 */
import { afterAll, describe, expect, it } from "vitest"
import { usbBench } from "../lib/usb-bench"

describe.each([
  ["this thread", false],
  ["a worker thread", true],
])("USB DISC pull-up of an Olimex H405, the core in %s", (_, workers) => {
  const disc = usbBench("olimex-stm32-h405", "olimex-disc.elf", workers)
  afterAll(() => disc.loop.setRunning(false))

  it("shows the PC a device that never answers when PC11 is low, and says why", async () => {
    await disc.advance(1.5)
    const usb = disc.usb()
    expect.soft(usb?.pulledUp, JSON.stringify(usb)).toBe(true)
    expect.soft(usb?.state).toBe("failed")
    expect.soft(usb?.failure?.windows).toMatch(/Device Descriptor Request Failed/)
    expect.soft(usb?.problems.join("\n")).toMatch(/The board pulls D\+ up \(PA12 at [23]\.\d V\) but the OTG FS core is not running/)
  })
})
