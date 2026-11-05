/**
 * The analyser's second decoder layer (src/components/logic/meaning.ts): rows of the frame table
 * read as the device they address reads them — SSD1306 commands with their arguments even split
 * over transactions, an EEPROM's address counter and its ACK polling, an HD44780's nibbles through
 * a PCF8574 from the init on, a DS18B20 temperature with its CRC, ST accelerometer registers, the
 * ENC28J60's banked registers.
 */
import { describe, expect, it } from "vitest"
import { describeAll, type StackId } from "@/components/logic/meaning"
import type { Packet } from "@/components/logic/frame-log"
import { crc8 } from "@/sim/onewire"

let id = 1
const i2c = (type: "Write" | "Read", addr: number, data: number[], flags: string[] = ["ACK"]): Packet => ({ id: id++, start: 0, end: 0, protocol: "i2c", type, addr, data, flags: flags.map((text) => ({ text, tone: "ok" })), frames: [] })
const texts = (protocol: Packet["protocol"], stack: StackId, ps: Packet[]) => describeAll(protocol, stack, ps).map((m) => m?.text ?? null)

describe("SSD1306", () => {
  it("names commands with their arguments, a command split over transactions too, and counts GDDRAM bytes", () => {
    const out = texts("i2c", "auto", [
      i2c("Write", 0x3c, [0x00, 0xae, 0xd5, 0x80, 0xa8, 0x3f]),
      // Adafruit's way: one command byte per transaction, the argument in the next.
      i2c("Write", 0x3c, [0x00, 0x8d]),
      i2c("Write", 0x3c, [0x00, 0x14]),
      i2c("Write", 0x3c, [0x80, 0x21, 0x80, 0x00, 0x80, 0x7f]),
      i2c("Write", 0x3c, [0x40, ...new Array(16).fill(0xff)]),
    ])
    expect(out).toEqual(["Display OFF; Clock div 1, osc 8; Multiplex 1/64", "Charge pump …", "Charge pump on", "Columns 0–127", "GDDRAM ← 16 B"])
  })
})

describe("24Cxx EEPROM", () => {
  it("follows the address counter through writes and reads, reads the busy NACK as ACK polling", () => {
    const out = texts("i2c", "auto", [
      i2c("Write", 0x50, [0x10, 0xde, 0xad]),
      i2c("Write", 0x50, [], ["NACK addr"]),
      i2c("Write", 0x50, [0x10]),
      i2c("Read", 0x50, [0xde, 0xad], ["NACK last"]),
      i2c("Read", 0x50, [0x00], ["NACK last"]),
      // The upper block of a 24C04 answers at 0x51: the same chip, the same counter.
      i2c("Write", 0x51, [0x00, 0x42]),
    ])
    expect(out).toEqual(["write 2 B @ 0x0010: DE AD", "busy: write cycle (ACK polling)", "address → 0x0010", "read 2 B @ 0x0010: DE AD", "read 1 B @ 0x0012: 00", "write 1 B @ 0x0100: 42"])
  })

  it("takes two address bytes on a 24C32 and up", () => {
    expect(texts("i2c", "eeprom2", [i2c("Write", 0x50, [0x01, 0x23, 0x55]), i2c("Read", 0x50, [0x55])])).toEqual(["write 1 B @ 0x0123: 55", "read 1 B @ 0x0124: 55"])
  })
})

describe("HD44780 via PCF8574", () => {
  // LiquidCrystal_I2C: each nibble as port with E high, then with E low; backlight bit set.
  const BL = 0x08
  const strobe = (nibble: number, rs: boolean) => {
    const v = (nibble << 4) | BL | (rs ? 1 : 0)
    return [v | 0x04, v]
  }
  const byte = (b: number, rs: boolean) => [...strobe(b >> 4, rs), ...strobe(b & 15, rs)]

  it("reads the init, the commands and the text, across transactions", () => {
    const out = texts("i2c", "auto", [
      i2c("Write", 0x27, [BL]),
      i2c("Write", 0x27, strobe(3, false)),
      i2c("Write", 0x27, strobe(3, false)),
      i2c("Write", 0x27, [...strobe(3, false), ...strobe(2, false)]),
      i2c("Write", 0x27, [...byte(0x28, false), ...byte(0x0c, false), ...byte(0x01, false)]),
      i2c("Write", 0x27, [...byte(0xc0, false), ...[..."Hi"].flatMap((c) => byte(c.charCodeAt(0), true))]),
      // The first half of the next byte only: its meaning waits for the second.
      i2c("Write", 0x27, strobe(0x4, true)),
      i2c("Write", 0x27, strobe(0x1, true)),
      i2c("Write", 0x27, [0x00]),
    ])
    expect(out).toEqual([null, "Init: 8-bit", "Init: 8-bit", "Init: 8-bit; Init: → 4-bit", "Function 4-bit, 2 lines, 5×8; Display on, cursor off, blink off; Clear", 'Cursor row 1 col 0; "Hi"', null, '"A"', "backlight off"])
  })

  it("finds its feet when the capture begins between the two halves of a byte", () => {
    // The low half of 'k', then a cursor command and "ok": the stray half pairs wrong only until RS changes.
    const out = texts("i2c", "lcd", [i2c("Write", 0x27, [BL, ...strobe(0xb, true), ...byte(0xc0, false), ...byte(0x6f, true), ...byte(0x6b, true)])])
    expect(out).toEqual(['(resync); Cursor row 1 col 0; "ok"'])
  })
})

describe("DS18B20", () => {
  const ow = (type: string, data: number[], flags: string[] = ["presence"]): Packet => ({ id: id++, start: 0, end: 0, protocol: "onewire", type, data, flags: flags.map((text) => ({ text, tone: "ok" })), frames: [] })
  const pad = (raw: number, cfg = 0x7f) => {
    const sp = [raw & 0xff, (raw >> 8) & 0xff, 0x4b, 0x46, cfg, 0xff, 0x0c, 0x10]
    return [...sp, crc8(sp, 8)]
  }

  it("reads the temperature, the resolution and the CRC from the scratchpad", () => {
    const out = texts("onewire", "auto", [ow("SKIP ROM", [0x44]), ow("SKIP ROM", [0xbe, ...pad(0x0191)]), ow("SKIP ROM", [0xbe, ...pad(0xff5e)]), ow("SKIP ROM", [0xbe, ...pad(0x0550)])])
    expect(out).toEqual(["Convert T", "Read scratchpad: 25.0625 °C, 12-bit, CRC ok", "Read scratchpad: -10.125 °C, 12-bit, CRC ok", "Read scratchpad: 85 °C, 12-bit, CRC ok, power-on value"])
  })

  it("names the device a MATCH ROM picks, and flags a bad CRC and a bus nobody answers", () => {
    const rom = [0x28, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66]
    const bad = pad(0x0191)
    bad[8] ^= 1
    const ms = describeAll("onewire", "auto", [ow("MATCH ROM", [...rom, crc8(rom, 7), 0xbe, ...bad]), ow("Reset", [], ["no presence"])])
    expect(ms.map((m) => m?.text)).toEqual(["ROM 0x28-665544332211; Read scratchpad: 25.0625 °C, 12-bit, CRC BAD", "no device answers the reset"])
    expect(ms.map((m) => m?.tone)).toEqual(["error", "error"])
  })
})

describe("SPI devices", () => {
  const spi = (data: number[], dataIn: number[]): Packet => ({ id: id++, start: 0, end: 0, protocol: "spi", type: "Transfer", data, dataIn, flags: [], frames: [] })

  it("reads LIS3DSH and LIS302DL register access", () => {
    expect(texts("spi", "lis3dsh", [spi([0x8f, 0x00], [0xff, 0x3f]), spi([0x20, 0x67], [0, 0]), spi([0xa8, 0, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5, 6])])).toEqual(["read WHO_AM_I: 0x3F ✓", "write CTRL_REG4: 0x67", "read OUT_X_L ×6: 01 02 03 04 05 06"])
    expect(texts("spi", "lis302dl", [spi([0x8f, 0], [0, 0x3f]), spi([0xe9, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5])])).toEqual(["read WHO_AM_I: 0x3F (not this part)", "read OUT_X ×5: 01 02 03 04 05"])
  })

  it("follows the ENC28J60's bank through ECON1 and skips the MAC registers' dummy byte", () => {
    expect(
      texts("spi", "enc28j60", [
        spi([0xff], [0]),
        spi([0x5f, 0x02], [0, 0]), // write ECON1 BSEL=2
        spi([0x40 | 0x02, 0x0d], [0, 0]), // write MACON3 (bank 2)
        spi([0x02, 0, 0], [0, 0xaa, 0x0d]), // read MACON3: dummy, then the value
        spi([0xbf, 0x03], [0, 0]), // clear bits ECON1 → bank 0
        spi([0x00, 0], [0, 0x34]), // read ERDPTL
        spi([0x3a, 0, 0, 0], [0, 1, 2, 3]),
      ]),
    ).toEqual(["System reset", "write ECON1 0x02 (bank 2)", "write MACON3 0x0D", "read MACON3 = 0x0D", "clear bits ECON1 0x03 (bank 0)", "read ERDPTL = 0x34", "Read buffer 3 B: 01 02 03"])
  })
})
