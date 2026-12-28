/** @module-tag slow */
/** @module-tag needs-stm32duino */
/**
 * An Arduino sketch on a Black Pill F411 with STM32duino 3.0.0 (ST's Arduino core) and "USB
 * support: CDC (generic Serial supersede U(S)ART)": Serial is the board's own USB, through the
 * core's copy of ST's device library and HAL PCD, its own clock setup and USB IRQ handling.
 * firmware/stm32duino/usb-serial (`pnpm firmware-stm32duino`).
 */
import { describe, expect, it } from "vitest"
import { STM32F411CE } from "@/mcu/chip"
import { usbDevice } from "../lib/usb-device"

const blackPill = () => usbDevice(STM32F411CE, 25e6, "stm32duino-usb-serial.elf")

describe("USB OTG FS device under STM32duino's Serial", () => {
  it("enumerates as the core's CDC device and cdc_acm binds", () => {
    const b = blackPill()
    b.run(1)
    const { device } = b.enumerated()
    expect.soft(device.vid).toBe(0x0483)
    expect.soft(device.functions.map((f) => f.kind)).toEqual(["cdc"])
    expect.soft(b.events.filter((e) => e.kind === "failed")).toEqual([])
    expect.soft(b.mcu.unmodelled.summary(), "registers the core touched that are not modelled").toEqual([])
  })

  it("follows DTR in `if (Serial)`, echoes, and gives DTR to the sketch", () => {
    const b = blackPill()
    b.run(1)
    b.open(false, false)
    b.run(0.5)
    expect.soft(b.text(), "no DTR: Serial is false, no ticks").not.toMatch(/tick/)
    b.lines(true, true)
    b.run(0.5)
    expect.soft(b.text()).toMatch(/tick 0\r\ntick 1\r\n/)
    b.send("arduino?")
    b.run(0.05)
    expect.soft(b.text()).toContain("ARDUINOdtr 1\r\n")
  })
})
