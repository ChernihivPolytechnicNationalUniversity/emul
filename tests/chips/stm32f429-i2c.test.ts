/** @module-tag needs-hal */
/**
 * I²C master: firmware/hal/Src/i2c.c on the F429 model with a 24C02 model (src/sim/digital.ts)
 * on PB8/PB9 through a two-line wired-AND bus; the HAL's memory writes, acknowledge polling and
 * reads must all land. The same EEPROM written and read by DMA (RM0090 §27.3.7, RM0390 §24.3.8).
 */
import { beforeAll, describe, expect, it } from "vitest"
import { STM32F405RG, STM32F429ZI, STM32F446RE } from "@/mcu/chip"
import { type Stm32, Stm32F429, parsePad } from "@/mcu/stm32f429"
import { Eeprom24 } from "@/sim/digital"
import { bareStm32 } from "../lib/bare-stm32"
import { buffer, hal } from "../lib/firmware"

const SCL = parsePad("PB8")!
const SDA = parsePad("PB9")!
const key = (p: { port: number; pin: number }) => p.port * 16 + p.pin

function eepromBus(mcu: Stm32) {
  mcu.yieldOnOutput = true
  /** The bus: two open-drain lines with pull-ups, the MCU and the EEPROM as drivers. */
  const eeprom = new Eeprom24("U2", { value: "24C02" })
  const drivers = { scl: { mcu: null as boolean | null }, sda: { mcu: null as boolean | null, mem: null as boolean | null } }
  const level = { scl: true, sda: true }
  const sclRises: number[] = []
  const bits: boolean[] = []
  function resolve(time: number) {
    // Deliveries re-enter here (the EEPROM answers an edge at once), so re-read after each.
    for (;;) {
      const scl = drivers.scl.mcu !== false
      const sda = drivers.sda.mcu !== false && drivers.sda.mem !== false
      if (scl !== level.scl) {
        level.scl = scl
        if (scl) {
          sclRises.push(time)
          bits.push(level.sda)
        }
        mcu.setPadAt(SCL, scl, time)
        eeprom.input("SCL", scl, time)
        drain(time)
      } else if (sda !== level.sda) {
        level.sda = sda
        mcu.setPadAt(SDA, sda, time)
        eeprom.input("SDA", sda, time)
        drain(time)
      } else return
    }
  }
  function drain(time: number) {
    while (eeprom.out.length) {
      const e = eeprom.out.shift()!
      if (e.pin === "SDA") drivers.sda.mem = e.level
      resolve(time)
    }
  }
  function run(seconds: number) {
    const end = mcu.time + seconds
    while (mcu.time < end && mcu.running) {
      if (!mcu.runUntil(end)) break
      for (const e of mcu.digitalOut) {
        if (key(e.pad) === key(SCL)) drivers.scl.mcu = e.level
        else if (key(e.pad) === key(SDA)) drivers.sda.mcu = e.level
        resolve(e.time)
      }
      mcu.digitalOut.length = 0
    }
  }
  return { eeprom, sclRises, bits, run }
}

describe("I2C1 master on the F429 with a 24C02", () => {
  const mcu = new Stm32F429()
  mcu.load(buffer(hal("i2c.elf")), "i2c.elf")
  const word = (name: string) => mcu.bus.read32(mcu.firmware!.symbols.find((s) => s.name === name)!.value)

  const { eeprom, sclRises, run } = eepromBus(mcu)

  /** One run: the greeting written and verified, then half a second of the counter; what each check needs of it. */
  const at = { phase: 0, counter: 0, greeting: "", writes: 0 }
  beforeAll(() => {
    mcu.setPad(SCL, true)
    mcu.setPad(SDA, true)
    run(0.04)
    at.phase = word("phase")
    at.counter = word("counter")
    const { bytes, writes } = eeprom.snapshot()
    at.greeting = String.fromCharCode(...bytes.slice(0, 14))
    at.writes = writes
    run(0.5)
  })

  it("keeps the core running without HAL errors or unmodelled features", () => {
    expect.soft(mcu.cpu.halted?.message).toBeUndefined()
    expect.soft(mcu.running).toBe(true)
    expect.soft(word("errors"), "HAL errors").toBe(0)
    expect.soft(mcu.unmodelled.summary(), "unmodelled").toEqual([])
  })

  it("sets CCR for 100 kHz and clocks SCL at it inside a byte", () => {
    // 45 MHz / (2 × 100 kHz) = 225.
    expect.soft(mcu.i2c.find((x) => x.spec.name === "I2C1")!.get("CCR") & 0xfff, "CCR").toBe(225)
    expect.soft(((sclRises[19] - sclRises[10]) / 9) * 1e6, "SCL period (µs)").toBeNear(10, 0.3)
  })

  it("leaves the greeting in the EEPROM and reads it back", () => {
    expect.soft(at.phase, "phase (3 = counter loop)").toBe(3)
    expect.soft(word("verified"), "read-back matched").toBe(1)
    expect.soft(at.greeting).toBe("Hello, EEPROM!")
    expect.soft(at.writes, "page writes: 2 pages + the counter").toBeNear(15 + 1, 2)
  })

  it("sees NACKs while acknowledge polling", () => {
    expect(word("polls")).toBeGreaterThan(0)
  })

  it("stores a counter at byte 0x40 about every 105 ms", () => {
    expect.soft(word("counter") - at.counter, "steps in 0.5 s").toBeNear(5, 1)
    expect.soft(eeprom.snapshot().bytes[0x40], "EEPROM byte 0x40").toBe(word("counter"))
  })
})

const I2C1 = 0x40005400
const DMA1 = 0x40026000
const RAM = 0x20000000
const CR1 = { PE: 1 << 0, START: 1 << 8, STOP: 1 << 9, ACK: 1 << 10 }
const CR2 = { DMAEN: 1 << 11, LAST: 1 << 12 }
const SR1 = { SB: 1 << 0, ADDR: 1 << 1, BTF: 1 << 2, RXNE: 1 << 6 }
const STREAM = { EN: 1, TO_PERIPHERAL: 1 << 6, MINC: 1 << 10, CHANNEL_1: 1 << 25 }
const RX_STREAM = 0
const TX_STREAM = 6

describe.each([["F405", STM32F405RG], ["F429", STM32F429ZI], ["F446", STM32F446RE]])("I2C1 by DMA on the %s", (_, chip) => {
  const { mcu, read, write, set, clear, reported } = bareStm32(chip)
  const { eeprom, bits, run } = eepromBus(mcu)
  const sr1 = (flag: number) => {
    for (let waited = 0; waited < 2e-3; waited += 5e-6) {
      if (read(I2C1 + 0x14) & flag) return true
      run(5e-6)
    }
    return false
  }
  const address = (byte: number) => {
    set(I2C1, CR1.START)
    expect.soft(sr1(SR1.SB), "SB").toBe(true)
    write(I2C1 + 0x10, byte)
    expect.soft(sr1(SR1.ADDR), `ADDR after 0x${byte.toString(16)}`).toBe(true)
    read(I2C1 + 0x18)
  }
  const stream = (index: number, count: number, direction: number) => {
    const s = DMA1 + 0x10 + 0x18 * index
    write(s + 4, count)
    write(s + 8, I2C1 + 0x10)
    write(s + 12, RAM)
    write(s, STREAM.CHANNEL_1 | STREAM.MINC | direction | STREAM.EN)
    return () => read(s + 4)
  }

  it("fills DR on TXE, empties it on RXNE and, with LAST, answers the last byte with a NACK", () => {
    mcu.setPad(SCL, true)
    mcu.setPad(SDA, true)
    set(0x40023830, (1 << 1) | (1 << 21))
    set(0x40023840, 1 << 21)
    run(1e-6)
    write(0x40020404, 0x300)
    write(0x40020424, 0x44)
    write(0x40020400, 0xa0000 | (read(0x40020400) & 0xfff0ffff))
    write(I2C1 + 0x04, 16)
    write(I2C1 + 0x1c, 80)
    write(I2C1 + 0x20, 17)
    write(I2C1, CR1.PE)

    const page = [0x10, 0x44, 0x4d, 0x41, 0x21]
    page.forEach((byte, i) => mcu.bus.write(RAM + i, byte, 1))
    const toSend = stream(TX_STREAM, page.length, STREAM.TO_PERIPHERAL)
    set(I2C1 + 0x04, CR2.DMAEN)
    address(0xa0)
    run(0.6e-3)
    expect.soft(toSend(), "bytes left to send").toBe(0)
    clear(I2C1 + 0x04, CR2.DMAEN)
    expect.soft(sr1(SR1.BTF), "BTF after the last byte").toBe(true)
    set(I2C1, CR1.STOP)
    run(6e-3)
    expect.soft(eeprom.snapshot().bytes.slice(0x10, 0x14), "the page").toEqual(eeprom.snapshot().bytes.constructor.from(page.slice(1)))

    address(0xa0)
    write(I2C1 + 0x10, 0x10)
    expect.soft(sr1(SR1.BTF), "word address sent").toBe(true)
    const words = () => bits.slice(10).flatMap((_, i, clocks) => (i % 9 === 8 ? [clocks[i] ? "NACK" : "ACK"] : []))
    write(RAM, 0)
    const toReceive = stream(RX_STREAM, 4, 0)
    set(I2C1 + 0x04, CR2.DMAEN | CR2.LAST)
    set(I2C1, CR1.ACK)
    bits.length = 0
    address(0xa1)
    run(1e-3)
    expect.soft(toReceive(), "bytes left to receive").toBe(0)
    expect.soft(read(RAM), "what DMA stored").toBe(0x21414d44)
    expect.soft(words(), "answers to the four bytes").toEqual(["ACK", "ACK", "ACK", "NACK"])
    set(I2C1, CR1.STOP)
    run(1e-4)

    address(0xa0)
    write(I2C1 + 0x10, 0x10)
    expect.soft(sr1(SR1.BTF), "word address sent again").toBe(true)
    write(RAM, 0)
    write(DMA1 + 0x08, 0x3f)
    const starved = stream(RX_STREAM, 4, 0)
    bits.length = 0
    address(0xa1)
    while (starved() > 2) run(5e-6)
    clear(I2C1 + 0x04, CR2.DMAEN)
    expect.soft(sr1(SR1.BTF), "SCL held with the last two bytes waiting").toBe(true)
    set(I2C1 + 0x04, CR2.DMAEN)
    run(1e-3)
    expect.soft(read(RAM), "a starved stream still stores the four bytes").toBe(0x21414d44)
    expect.soft(words(), "one byte more is clocked, 50 of 50 on brio's board (i2c.md)").toEqual(["ACK", "ACK", "ACK", "ACK", "NACK"])
    set(I2C1, CR1.STOP)
    run(1e-4)
    expect.soft(reported(), "reported").toEqual([])
  })
})
