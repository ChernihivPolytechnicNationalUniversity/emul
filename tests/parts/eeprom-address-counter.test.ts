/**
 * The 24Cxx internal address counter on reads (Microchip 24AA02/24LC02B DS21709, §7.1 "Current
 * Address Read"): it is incremented after every byte the part sends, whether or not the master
 * acknowledges it; a current-address read after a read ended with NACK returns the next byte.
 */
import { describe, expect, it } from "vitest"
import { Eeprom24 } from "@/sim/digital"
import { I2cTestMaster } from "../lib/i2c-master"

const W = 0x50 << 1
const R = W | 1

describe("24C02 address counter", () => {
  function primed() {
    const eeprom = new Eeprom24("U1", { value: "24C02" })
    const m = new I2cTestMaster(eeprom)
    m.start()
    expect(m.write(W), "address ACK").toBe(true)
    m.write(0x10)
    for (const b of [0x41, 0x42, 0x43, 0x44]) m.write(b)
    m.stop()
    m.wait(6e-3)
    return m
  }

  it("a NACKed single-byte read still moves the counter on", () => {
    const m = primed()
    // Random read of 0x10, one byte, NACK.
    m.start()
    m.write(W)
    m.write(0x10)
    m.start()
    m.write(R)
    expect.soft(m.read(false), "byte at 0x10").toBe(0x41)
    m.stop()
    // Current-address reads: 0x11, then 0x12.
    m.start()
    m.write(R)
    expect.soft(m.read(false), "current address read → 0x11").toBe(0x42)
    m.stop()
    m.start()
    m.write(R)
    expect.soft(m.read(false), "current address read → 0x12").toBe(0x43)
    m.stop()
  })

  it("a sequential read leaves the counter after its last byte", () => {
    const m = primed()
    m.start()
    m.write(W)
    m.write(0x10)
    m.start()
    m.write(R)
    expect.soft([m.read(true), m.read(false)], "0x10, 0x11").toEqual([0x41, 0x42])
    m.stop()
    m.start()
    m.write(R)
    expect.soft(m.read(false), "current address read → 0x12").toBe(0x43)
    m.stop()
  })
})
