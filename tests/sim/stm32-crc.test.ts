/**
 * The CRC calculation unit on the bus of each STM32 line: CRC-32/MPEG-2 over 32-bit words on
 * F4 (RM0090 §4.3, RM0383 §4.3, RM0368 §4.3), with the F7's programmable polynomial, initial
 * value, data width and bit reversal (RM0385 §6). Reference values: ST's PDM filter licence
 * check (0xF407A5C2 → 0xB5E8B5CD), and the CRC catalogue's check value for "123456789".
 */
import { describe, expect, it } from "vitest"
import { STM32F401CC, STM32F407VG, STM32F411CE, STM32F429ZI, STM32F746IG, type ChipProfile } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"

const RCC_AHB1ENR = 0x40023830
const CRCEN = 1 << 12
const DR = 0x40023000
const IDR = 0x40023004
const CR = 0x40023008
const INIT = 0x40023010
const POL = 0x40023014

function soc(chip: ChipProfile, clocked = true) {
  const mcu = new Stm32(chip)
  if (clocked) mcu.bus.write(RCC_AHB1ENR, mcu.bus.read(RCC_AHB1ENR, 4) | CRCEN, 4)
  const w = (a: number, v: number, size: 1 | 2 | 4 = 4) => mcu.bus.write(a, v >>> 0, size)
  const r = (a: number) => mcu.bus.read(a, 4) >>> 0
  return { mcu, w, r }
}

describe.each([STM32F401CC, STM32F411CE, STM32F407VG, STM32F429ZI, STM32F746IG])("CRC unit, $id", (chip) => {
  it("passes ST's PDM-filter check: RESET, then 0xF407A5C2 gives 0xB5E8B5CD", () => {
    const { w, r } = soc(chip)
    w(CR, 1)
    w(DR, 0xf407a5c2)
    expect(r(DR).toString(16)).toBe("b5e8b5cd")
  })

  it("accumulates words and reloads 0xFFFFFFFF on RESET; IDR keeps a byte", () => {
    const { w, r } = soc(chip)
    w(CR, 1)
    expect(r(DR).toString(16), "after RESET").toBe("ffffffff")
    w(DR, 0x12345678)
    expect(r(DR).toString(16), "one word").toBe("df8a8a2b")
    expect(r(CR) & 1, "RESET clears itself").toBe(0)
    w(IDR, 0x1a5)
    expect(r(IDR), "IDR is 8 bits").toBe(0xa5)
  })

  it("does nothing while its AHB1 clock is off", () => {
    const { w, r } = soc(chip, false)
    w(CR, 1)
    w(DR, 0xf407a5c2)
    expect(r(DR)).toBe(0)
  })
})

describe("CRC unit, F7 extras (RM0385 §6.4)", () => {
  it("byte writes feed 8 bits: CRC-32/MPEG-2 of '123456789' is 0x0376E6E7", () => {
    const { w, r } = soc(STM32F746IG)
    w(CR, 1)
    for (const c of "123456789") w(DR, c.charCodeAt(0), 1)
    expect(r(DR).toString(16)).toBe("376e6e7")
  })

  it("REV_IN by byte + REV_OUT give the reflected CRC-32 (Ethernet/zip): '123456789' → 0xCBF43926 after the final XOR", () => {
    const { w, r } = soc(STM32F746IG)
    w(CR, (1 << 5) | (1 << 7) | 1)
    for (const c of "123456789") w(DR, c.charCodeAt(0), 1)
    expect(((r(DR) ^ 0xffffffff) >>> 0).toString(16)).toBe("cbf43926")
  })

  it("a 16-bit polynomial with its own initial value: CRC-16/CCITT-FALSE of '123456789' is 0x29B1", () => {
    const { w, r } = soc(STM32F746IG)
    w(POL, 0x1021)
    w(INIT, 0xffff)
    w(CR, (1 << 3) | 1) // POLYSIZE 01 = 16 bits, RESET
    for (const c of "123456789") w(DR, c.charCodeAt(0), 1)
    expect(r(DR).toString(16)).toBe("29b1")
  })
})
