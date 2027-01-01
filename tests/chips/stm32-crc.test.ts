/**
 * The CRC calculation unit on the bus of each STM32 line: CRC-32/MPEG-2 over 32-bit words on
 * F4 (RM0090 §4.3, RM0383 §4.3, RM0368 §4.3), with the F7's programmable polynomial, initial
 * value, data width and bit reversal (RM0385 §6). Reference values: ST's PDM filter licence
 * check (0xF407A5C2 → 0xB5E8B5CD), and the CRC catalogue's check values for "123456789".
 */
import { describe, expect, it } from "vitest"
import { STM32F401CC, STM32F407VG, STM32F411CE, STM32F429ZI, STM32F446RE, STM32F746IG, type ChipProfile } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"
import { bareStm32 } from "../lib/bare-stm32"

const CHIPS = [STM32F401CC, STM32F411CE, STM32F407VG, STM32F429ZI, STM32F446RE, STM32F746IG]
const RCC_AHB1ENR = 0x40023830
const CRCEN = 1 << 12
const DR = 0x40023000
const IDR = 0x40023004
const CR = 0x40023008
const INIT = 0x40023010
const POL = 0x40023014
const RESET = 1

function unit(chip: ChipProfile, clocked = true) {
  const { bus } = new Stm32(chip)
  if (clocked) bus.write(RCC_AHB1ENR, bus.read(RCC_AHB1ENR, 4) | CRCEN, 4)
  return {
    write: (addr: number, value: number, size: 1 | 4 = 4) => bus.write(addr, value >>> 0, size),
    read: (addr: number) => bus.read(addr, 4) >>> 0,
  }
}

describe("STM32 CRC unit", () => {
  it("passes ST's PDM-filter check, accumulates words and reloads 0xFFFFFFFF on RESET", () => {
    for (const chip of CHIPS) {
      const { read, write } = unit(chip)
      write(CR, RESET)
      expect.soft(read(DR), `${chip.name}: after RESET`).toBe(0xffffffff)
      write(DR, 0xf407a5c2)
      expect.soft(read(DR).toString(16), chip.name).toBe("b5e8b5cd")
      write(CR, RESET)
      write(DR, 0x12345678)
      expect.soft(read(DR).toString(16), `${chip.name}: another word`).toBe("df8a8a2b")
      expect.soft(read(CR) & RESET, `${chip.name}: RESET clears itself`).toBe(0)
      write(IDR, 0x1a5)
      expect.soft(read(IDR), `${chip.name}: IDR is 8 bits`).toBe(0xa5)
    }

    // github.com/uliano/brio docs/stm32f4/crc.md "THE RESET LANDS ONE READ LATE", measured on a NUCLEO-F446RE.
    const resetCrc = 0x6008, writeWord = 0x6013, readR4 = 0x6814, readR5 = 0x6815, nop = 0xbf00
    for (const [what, code, values, reports] of [
      ["a word at once is lost", [resetCrc, writeWord, readR4, readR5], [0xffffffff, 0xffffffff], 1],
      ["a word one instruction later counts", [resetCrc, nop, writeWord, readR4, readR5], [0xdf8a8a2b, 0xdf8a8a2b], 0],
      ["a read at once returns the old value", [resetCrc, readR4, readR5], [0xb5e8b5cd, 0xffffffff], 1],
    ] as const) {
      const { mcu, write, set, reported } = bareStm32(STM32F446RE)
      const { cpu } = mcu
      set(RCC_AHB1ENR, CRCEN)
      write(DR, 0xf407a5c2)
      code.forEach((half, i) => mcu.bus.write16(0x20001000 + 2 * i, half))
      for (const [register, value] of [RESET, CR, DR, 0x12345678].entries()) cpu.r[register] = value
      cpu.sleeping = false
      cpu.pc = 0x20001000
      for (let i = 0; i < code.length; i++) cpu.step()
      expect.soft([...cpu.r.slice(4, 6)], what).toEqual(values)
      expect.soft(reported().filter((report) => report.includes("CRC_CR.RESET")), `${what}: reports`).toHaveLength(reports)
    }
  })

  it("does nothing while its AHB1 clock is off", () => {
    for (const chip of CHIPS) {
      const { read, write } = unit(chip, false)
      write(CR, RESET)
      write(DR, 0xf407a5c2)
      expect.soft(read(DR), chip.name).toBe(0)
    }
  })

  it("gives the catalogue's CRC of \"123456789\" for each width, reversal and polynomial of the F7", () => {
    const REV_IN_BY_BYTE_REV_OUT = (1 << 5) | (1 << 7)
    const POLYSIZE_16 = 1 << 3
    for (const [name, cr, set, finalXor, check] of [
      ["CRC-32/MPEG-2", 0, [], 0, 0x0376e6e7],
      ["CRC-32 of Ethernet and zip", REV_IN_BY_BYTE_REV_OUT, [], 0xffffffff, 0xcbf43926],
      ["CRC-16/CCITT-FALSE", POLYSIZE_16, [[POL, 0x1021], [INIT, 0xffff]], 0, 0x29b1],
    ] as const) {
      const { read, write } = unit(STM32F746IG)
      for (const [addr, value] of set) write(addr, value)
      write(CR, cr | RESET)
      for (const c of "123456789") write(DR, c.charCodeAt(0), 1)
      expect.soft(((read(DR) ^ finalXor) >>> 0).toString(16), name).toBe(check.toString(16))
    }
  })
})
