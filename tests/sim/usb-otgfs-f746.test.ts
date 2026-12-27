/** @module-tag needs-stm32 */
/**
 * USB OTG FS on the F746 in device mode: firmware/stm32/usb-cdc-f746, the CubeMX CDC device for
 * the Open746I-C's Core746I (8 MHz HSE, 200 MHz SYSCLK) with ST's USB device library v2.11.6 on
 * the F7 HAL's PCD (`pnpm firmware-stm32`). At 200 MHz no PLLQ divides the 400 MHz VCO to 48 MHz,
 * so the 48 MHz clock comes from PLLSAI's P output through RCC_DCKCFGR2.CK48MSEL (RM0385
 * §5.3.25): left at PLLQ, or with PLLSAI set wrong, the PC gets nothing and the core says why.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STM32F746IG } from "@/mcu/chip"
import type { ClockSource } from "@/mcu/periph/rcc"
import { Stm32 } from "@/mcu/stm32f429"
import type { UsbEvent } from "@/usb/host"

const BUILD = join(__dirname, "..", "..", "firmware", "stm32", "build")
/** The Core746I's crystal (open746i-c.ts mcuClocks). */
const HSE: ClockSource = { hz: 8e6, kind: "crystal", startup: 0 }
const CODING = { baud: 115200, stopBits: 0, parity: 0, dataBits: 8 } as const

function elf(name: string): ArrayBuffer {
  const file = join(BUILD, `${name}.elf`)
  if (!existsSync(file)) throw new Error(`${file} missing: run pnpm firmware-stm32`)
  const b = readFileSync(file)
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
}

function core746(image: string, plugged = true) {
  const mcu = new Stm32(STM32F746IG)
  mcu.setClockSources(HSE, null)
  mcu.load(elf(image), `${image}.elf`)
  if (plugged) mcu.usbCommand({ kind: "vbus", on: true })
  const events: UsbEvent[] = []
  const run = (seconds: number) => {
    const end = mcu.time + seconds
    while (mcu.time < end - 1e-9) {
      mcu.runUntil(Math.min(end, mcu.time + 0.01))
      events.push(...mcu.drainUsbEvents())
    }
  }
  const text = (fn = 0) =>
    new TextDecoder().decode(
      Uint8Array.from(events.flatMap((e) => (e.kind === "cdc" && e.fn === fn ? [...e.data] : []))),
    )
  return { mcu, events, run, text }
}

describe("USB OTG FS device on the F746: CubeMX CDC, 48 MHz from PLLSAI P", () => {
  it("runs at 200 MHz with PLL48CLK from PLLSAI P at 48 MHz, and the F7 HAL touches nothing unmodelled", () => {
    const b = core746("usb-cdc-f746")
    b.run(0.4)
    expect.soft(b.mcu.clocks.sysclk).toBe(200e6)
    expect.soft(b.mcu.rcc.pll48Source()).toBe("PLLSAI P")
    expect.soft(b.mcu.rcc.pll48Hz()).toBe(48e6)
    expect.soft(b.mcu.rcc.pllOutput().q, "PLLQ is off 48 MHz: the reason for the mux").toBe(50e6)
    expect.soft(b.mcu.otg.status().problems).toEqual([])
    expect.soft(b.mcu.unmodelled.summary()).toEqual([])
  })

  it("enumerates as Linux sees it: STM32 Virtual ComPort, 0483:5740, cdc_acm bound", () => {
    const b = core746("usb-cdc-f746")
    b.run(0.6)
    const failed = b.events.find((e) => e.kind === "failed")
    expect(failed, b.mcu.usbHost.transcript.join("\n")).toBeUndefined()
    const done = b.events.find((e) => e.kind === "enumerated")
    expect(done, b.mcu.usbHost.transcript.join("\n")).toBeDefined()
    if (done?.kind !== "enumerated") return
    const d = done.device
    expect.soft(d.vid).toBe(0x0483)
    expect.soft(d.pid).toBe(0x5740)
    expect.soft(d.product).toBe("STM32 Virtual ComPort")
    expect.soft(d.serial).toMatch(/^[0-9A-F]{12}$/)
    expect.soft(d.functions.map((f) => f.kind)).toEqual(["cdc"])
    expect.soft(done.time).toBeLessThan(0.3)
  })

  it("prints while the PC holds DTR, echoes upper-cased, and a long write arrives whole", () => {
    const b = core746("usb-cdc-f746")
    b.run(0.5)
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: true, rts: true, coding: CODING })
    b.run(0.5)
    expect.soft(b.text()).toMatch(/^tick 0\r\ntick 1\r\n/)
    b.mcu.usbCommand({ kind: "cdc-lines", fn: 0, dtr: false, rts: false })
    b.run(0.05)
    const before = b.text().length
    const sent = "the quick brown fox jumps over the lazy dog ".repeat(8)
    b.mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode(`${sent}?`) })
    b.run(0.3)
    expect.soft(b.text().slice(before)).toBe(`${sent.toUpperCase()}baud 115200 dtr 0 rts 0\r\n`)
  })

  it("CK48MSEL left at PLLQ, 400 MHz / 8 = 50 MHz: nothing gets through, and the problem points to PLLSAI P", () => {
    const b = core746("usb-cdc-f746-pllq")
    b.run(1)
    const failed = b.events.find((e) => e.kind === "failed")
    expect(failed?.kind === "failed" ? failed.linux : null).toBe("device descriptor read/64, error -71")
    expect.soft(failed?.kind === "failed" ? failed.windows : null).toMatch(/Device Descriptor Request Failed/)
    expect.soft(b.mcu.rcc.pll48Source()).toBe("PLLQ")
    expect.soft(b.mcu.otg.status().problems.join(" ")).toMatch(/PLL48CLK from PLLQ is 50\.000 MHz \(4\.17 %\).*nothing gets through; PLLSAI P can give 48 MHz instead \(RCC_DCKCFGR2\.CK48MSEL = 1\)/)
  })

  it("PLLSAI P at 42 MHz (PLLSAIN 168): nothing gets through, the problem names PLLSAI P", () => {
    const b = core746("usb-cdc-f746-42mhz")
    b.run(1)
    const failed = b.events.find((e) => e.kind === "failed")
    expect(failed?.kind === "failed" ? failed.linux : null).toBe("device descriptor read/64, error -71")
    expect.soft(b.mcu.otg.status().problems.join(" ")).toMatch(/PLL48CLK from PLLSAI P is 42\.000 MHz \(-12\.50 %\).*nothing gets through$/)
  })

  it("VBUS sensing on with PA9 free (the OTG JMP's VBUS cap empty, as shipped): no pull-up, the PC sees nothing", () => {
    const b = core746("usb-cdc-f746-vbus")
    b.run(0.5)
    expect.soft(b.events).toEqual([])
    expect.soft(b.mcu.otg.attached()).toBe(false)
    expect.soft(b.mcu.otg.status().problems.join(" ")).toMatch(/VBUS sensing is on but PA9 is at 0\.0 V/)
  })

  it("VBUS sensing on with PA9 at the cable's 5 V: the same image connects", () => {
    const b = core746("usb-cdc-f746-vbus", false)
    b.mcu.analogRead = (pad) => (pad.port === 0 && pad.pin === 9 ? 5 : null)
    b.mcu.usbCommand({ kind: "vbus", on: true })
    b.run(0.6)
    expect(b.events.some((e) => e.kind === "enumerated"), b.mcu.usbHost.transcript.join("\n")).toBe(true)
  })
})
