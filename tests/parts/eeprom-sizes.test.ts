/** Every 24Cxx the inspector offers on its Microchip sheet, p. 1 (DS21711, 21709, 21708, 21710, 21703, 21713, 21189, 21191, 21203): bytes, page, address bytes, the 5 ms write. */
import { describe, expect, it } from "vitest"
import { Eeprom24 } from "@/sim/digital"
import { getDef } from "@/schematic/registry"
import { I2cTestMaster } from "../lib/i2c-master"

const PARTS: Record<string, { bytes: number; page: number; addressBytes: 1 | 2 }> = {
  "24C01": { bytes: 128, page: 8, addressBytes: 1 },
  "24C02": { bytes: 256, page: 8, addressBytes: 1 },
  "24C04": { bytes: 512, page: 16, addressBytes: 1 },
  "24C08": { bytes: 1024, page: 16, addressBytes: 1 },
  "24C16": { bytes: 2048, page: 16, addressBytes: 1 },
  "24C32": { bytes: 4096, page: 32, addressBytes: 2 },
  "24C64": { bytes: 8192, page: 32, addressBytes: 2 },
  "24C128": { bytes: 16384, page: 64, addressBytes: 2 },
  "24C256": { bytes: 32768, page: 64, addressBytes: 2 },
}

/** The part on a bus, addressed the way its size asks for: the block in the device address, or two address bytes. */
function bus(value: string) {
  const { addressBytes } = PARTS[value]
  const eeprom = new Eeprom24("U1", { value })
  const m = new I2cTestMaster(eeprom)
  const select = (at: number) => {
    m.start()
    const answered = m.write((0x50 | (addressBytes === 1 ? at >> 8 : 0)) << 1)
    if (addressBytes === 2) m.write(at >> 8)
    m.write(at & 0xff)
    return answered
  }
  const write = (at: number, bytes: number[]) => {
    const answered = select(at)
    for (const b of bytes) m.write(b)
    m.stop()
    return answered
  }
  const read = (at: number) => {
    select(at)
    m.start()
    m.write(((0x50 | (addressBytes === 1 ? at >> 8 : 0)) << 1) | 1)
    const byte = m.read(false)
    m.stop()
    return byte
  }
  return { eeprom, m, write, read }
}

describe("24Cxx EEPROM sizes", () => {
  it("are all here", () => {
    const { options } = getDef("eeprom-24c")!.fields!.find((f) => f.key === "value") as { options: { value: string }[] }
    expect(options.map((o) => o.value).sort()).toEqual(Object.keys(PARTS).sort())
  })

  it.each(Object.entries(PARTS))("%s has its bytes, wraps a write inside its page and is busy for 5 ms", (value, { bytes, page }) => {
    const { eeprom, m, write, read } = bus(value)
    expect(eeprom.snapshot().bytes, "bytes").toHaveLength(bytes)
    const last = bytes - page
    write(last, Array.from({ length: page + 1 }, (_, k) => k + 1))
    m.wait(4e-3)
    expect.soft(write(0, []), "answers inside its 5 ms write").toBe(false)
    m.wait(1.5e-3)
    expect.soft(read(last), "the byte past the page lands on its first").toBe(page + 1)
    expect.soft(read(bytes - 1), "the last byte of the last page").toBe(page)
    expect.soft(read(last - 1), "the page before is untouched").toBe(0xff)
  })

  it("WP high keeps what is written", () => {
    const { eeprom, m, write, read } = bus("24C02")
    write(0, [0x11])
    m.wait(6e-3)
    eeprom.input("WP", true, m.time)
    write(0, [0x22])
    m.wait(6e-3)
    expect(read(0)).toBe(0x11)
  })
})
