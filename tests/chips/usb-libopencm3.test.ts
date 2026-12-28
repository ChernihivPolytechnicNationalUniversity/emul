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
import { beforeAll, describe, expect, it } from "vitest"
import { STM32F411CE } from "@/mcu/chip"
import { usbDevice } from "../lib/usb-device"

const blackPill = (image: string) => usbDevice(STM32F411CE, 25e6, `${image}.elf`)

describe("USB OTG FS device under libopencm3", () => {
  it("waits for VBUS on PA9, which a Black Pill leaves free: nothing on D+, and the reason", () => {
    const b = blackPill("libopencm3-cdc")
    b.run(0.6)
    const st = b.mcu.usbStatus()
    expect.soft(st).toMatchObject({ state: "detached", pulledUp: false })
    expect.soft(b.events.some((e) => e.kind === "enumerated")).toBe(false)
    expect.soft(st.problems.join("\n")).toMatch(/VBUS sensing is on but PA9 is at 0\.0 V/)
  })

  describe("with NOVBUSSENS", () => {
    const b = blackPill("libopencm3-cdc-fix")
    beforeAll(() => b.run(0.6))

    it("enumerates as pid.codes 1209:0001, and cdc_acm binds", () => {
      const { device } = b.enumerated()
      expect.soft(device).toMatchObject({ vid: 0x1209, pid: 0x0001, manufacturer: "libopencm3" })
      expect.soft(device.functions.map((f) => f.kind)).toEqual(["cdc"])
      expect.soft(b.mcu.unmodelled.summary(), "registers libopencm3 touched that are not modelled").toEqual([])
    })

    it("echoes upper-cased from its polled loop, a long write whole, with the coding and lines the PC set", () => {
      const sent = "sphinx of black quartz, judge my vow ".repeat(6)
      b.open(true, false, 57600)
      b.run(0.05)
      b.send(`${sent}?`)
      b.run(0.15)
      expect(b.text(), b.transcript()).toBe(`${sent.toUpperCase()}baud 57600 dtr 1 rts 0\r\n`)
    })
  })
})
