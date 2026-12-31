/**
 * The F7 I²C register map (v2: CR2 NBYTES/AUTOEND, ISR/ICR, TXDR/RXDR, TIMINGR), driven at
 * register level the way RM0385 §30.4 describes the master sequences, against the 24C02 model
 * over a wired-AND bus. No F7 HAL is available locally, so this stands in for it.
 */
import { describe, expect, it } from "vitest"
import { I2c, I2C_SPECS } from "@/mcu/periph/i2c"
import { STM32F767ZI } from "@/mcu/chip"
import { bareStm32 } from "../lib/bare-stm32"
import { Eeprom24 } from "@/sim/digital"

const HCLK = 216e6
const PCLK = 54e6

const R = { CR1: 0x00, CR2: 0x04, TIMINGR: 0x10, ISR: 0x18, ICR: 0x1c, RXDR: 0x24, TXDR: 0x28 }
const ISR = { TXIS: 1 << 1, RXNE: 1 << 2, NACKF: 1 << 4, STOPF: 1 << 5, TC: 1 << 6, TCR: 1 << 7, BUSY: 1 << 15 }
const CR2 = { RD_WRN: 1 << 10, START: 1 << 13, STOP: 1 << 14, RELOAD: 1 << 24, AUTOEND: 1 << 25 }
const sadd = (addr7: number) => addr7 << 1
const nbytes = (n: number) => n << 16

/** The block enabled at 100 kHz with an EEPROM on its bus. */
function bus() {
  const i2c = new I2c(I2C_SPECS[0], "v2")
  i2c.setClock(PCLK, HCLK)
  const eeprom = new Eeprom24("U2", { value: "24C02" })

  let cycles = 0
  const now = () => cycles / HCLK
  const drive = { scl: true, sda: true, mem: null as boolean | null }
  const level = { scl: true, sda: true }
  const sclRises: number[] = []
  let starts = 0
  i2c.onOut = (line, lvl) => {
    if (line === "SCL") drive.scl = lvl
    else drive.sda = lvl
    resolve()
  }
  function resolve() {
    for (;;) {
      const scl = drive.scl
      const sda = drive.sda && drive.mem !== false
      if (scl !== level.scl) {
        level.scl = scl
        if (scl) sclRises.push(now())
        i2c.pinEdge("SCL", scl)
        eeprom.input("SCL", scl, now())
        drain()
      } else if (sda !== level.sda) {
        if (level.scl && !sda) starts++
        level.sda = sda
        i2c.pinEdge("SDA", sda)
        eeprom.input("SDA", sda, now())
        drain()
      } else return
    }
  }
  function drain() {
    while (eeprom.out.length) {
      const e = eeprom.out.shift()!
      if (e.pin === "SDA") drive.mem = e.level
      resolve()
    }
  }
  /** Advance until `cond` holds or `seconds` pass; the block is ticked at its own events. */
  function until(cond: () => boolean, seconds = 2e-3): boolean {
    const end = cycles + seconds * HCLK
    while (cycles < end) {
      if (cond()) return true
      const step = Math.min(i2c.cyclesUntilEvent(), 50)
      cycles += step
      i2c.tick(step)
    }
    return cond()
  }
  const wr = (off: number, v: number) => i2c.write(off, v >>> 0, 4)
  const rd = (off: number) => i2c.read(off, 4)
  const flag = (bit: number, seconds?: number) => until(() => (rd(R.ISR) & bit) !== 0, seconds)

  // 100 kHz from 54 MHz: PRESC 0xB (÷12 → 4.5 MHz, 222 ns), SCLL 0x13 (20 × 222 = 4.4 µs), SCLH 0xF (16 → 3.6 µs); CubeMX's value.
  wr(R.TIMINGR, 0xb0420f13)
  wr(R.CR1, 1)

  const pages = () => String.fromCharCode(...eeprom.snapshot().bytes.slice(0x10, 0x12))
  /** Word address 0x10 and "AB", then the EEPROM's write cycle. */
  function writeAB() {
    wr(R.CR2, sadd(0x50) | nbytes(3) | CR2.AUTOEND | CR2.START)
    expect.soft(flag(ISR.BUSY), "BUSY once START is requested").toBe(true)
    for (const b of [0x10, 0x41, 0x42]) {
      expect.soft(flag(ISR.TXIS), `TXIS before byte 0x${b.toString(16)}`).toBe(true)
      wr(R.TXDR, b)
    }
    expect.soft(flag(ISR.STOPF), "STOPF after the last byte (AUTOEND)").toBe(true)
    wr(R.ICR, ISR.STOPF)
    expect.soft(rd(R.ISR) & ISR.NACKF, "no NACK").toBe(0)
    expect.soft(until(() => (rd(R.ISR) & ISR.BUSY) === 0, 1e-4), "bus released").toBe(true)
    cycles += 6e-3 * HCLK
  }
  return { wr, rd, flag, pages, writeAB, sclRises, starts: () => starts }
}

describe("I2C v2 register map against a 24C02", () => {
  it("writes with AUTOEND, including equal-length RELOAD chunks (RM0410 p. 1227)", () => {
    const { writeAB, pages } = bus()
    writeAB()
    expect.soft(pages(), "EEPROM took 'A','B' at 0x10").toBe("AB")

    const single = bus()
    single.wr(R.CR2, sadd(0x50) | nbytes(1) | CR2.RELOAD | CR2.START)
    expect.soft(single.flag(ISR.TXIS), "word address").toBe(true)
    single.wr(R.TXDR, 0x10)
    expect.soft(single.flag(ISR.TCR), "address sent").toBe(true)
    single.wr(R.CR2, sadd(0x50) | nbytes(1) | CR2.AUTOEND)
    expect.soft(single.flag(ISR.TXIS), "one more byte").toBe(true)
    single.wr(R.TXDR, 0x41)
    expect.soft(single.flag(ISR.STOPF), "AUTOEND after reload").toBe(true)
    expect.soft(single.pages()[0], "single-byte write at 0x10").toBe("A")
  })

  it("clocks SCL from TIMINGR and locks timing with PE on F767 (RM0410 pp. 1218–1219, 1224)", () => {
    const { writeAB, sclRises } = bus()
    const { set, write, read } = bareStm32(STM32F767ZI)
    const i2c = 0x40005400
    set(0x40023840, 1 << 21)
    write(i2c + R.TIMINGR, 0x00303d5b)
    write(i2c + R.CR1, 1)
    write(i2c + R.TIMINGR, 0x00300102)
    write(i2c + R.CR1, 0x1f03)
    expect.soft(read(i2c + R.TIMINGR), "TIMINGR locked").toBe(0x00303d5b)
    expect.soft(read(i2c + R.CR1), "ANFOFF and DNF locked, TXIE writable").toBe(3)
    write(i2c + R.CR1, 0)
    write(i2c + R.CR1, 0x1f00)
    expect.soft(read(i2c + R.CR1), "filters writable with PE clear").toBe(0x1f00)
    writeAB()
    const period = sclRises.length > 12 ? (sclRises[11] - sclRises[2]) / 9 : 0
    expect(period * 1e6, "(SCLL+1 + SCLH+1) × 222 ns and three I2CCLK periods to see each edge").toBeNear(8 + 6 / 54, 0.02)
  })

  it("reads 2 bytes after a word address and a repeated START", () => {
    const { wr, rd, flag, writeAB, starts } = bus()
    writeAB()
    wr(R.CR2, sadd(0x50) | nbytes(1) | CR2.START)
    expect.soft(flag(ISR.TXIS), "TXIS for the word address").toBe(true)
    wr(R.TXDR, 0x10)
    expect.soft(flag(ISR.TC), "TC: transfer complete, clock stretched").toBe(true)
    const startsBefore = starts()
    wr(R.CR2, sadd(0x50) | CR2.RD_WRN | nbytes(2) | CR2.AUTOEND | CR2.START)
    const got: number[] = []
    for (let i = 0; i < 2; i++) {
      expect.soft(flag(ISR.RXNE), `RXNE for byte ${i}`).toBe(true)
      got.push(rd(R.RXDR))
    }
    expect.soft(starts() - startsBefore, "a repeated START was generated").toBe(1)
    expect.soft(String.fromCharCode(...got), "read back").toBe("AB")
    expect.soft(flag(ISR.STOPF), "STOPF after AUTOEND").toBe(true)
    wr(R.ICR, ISR.STOPF)
  })

  it("sets NACKF and an automatic STOP for a missing device", () => {
    const { wr, rd, flag } = bus()
    wr(R.CR2, sadd(0x51) | nbytes(1) | CR2.AUTOEND | CR2.START)
    expect.soft(flag(ISR.NACKF), "NACKF").toBe(true)
    expect.soft(flag(ISR.STOPF), "STOPF").toBe(true)
    wr(R.ICR, ISR.NACKF | ISR.STOPF)
    expect.soft(rd(R.ISR) & (ISR.NACKF | ISR.STOPF), "ISR clear again").toBe(0)
  })
})
