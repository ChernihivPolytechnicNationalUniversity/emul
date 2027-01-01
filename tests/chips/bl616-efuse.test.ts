import { describe, expect, it } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { RESET } from "@/mcu/bl616/mcu"
import { asks, idleChip, put, run, word } from "../lib/bl616"

const EFUSE = 0x20056000
const CONTROL = EFUSE + 0x800
const MAC_LOW = 0x14, MAC_HIGH = 0x18, KEY0 = 0x1c, USER = 0x5c, LOCKS = 0x7c
const KEY = (0xbf << 8) | (1 << 18)
const [LOADED, BUSY, BURNS, TRIGGER, POWERED, DONE, DONE_CLEAR] = [2, 1 << 2, 1 << 3, 1 << 4, 1 << 16, 1 << 20, 1 << 21]
const IRQ_EFUSE = 42
const at = (m: Bl616, o: number) => word(m, EFUSE + o)
function load(m: Bl616) {
  for (let o = 0; o < 512; o += 4) put(m, EFUSE + o, 0)
  put(m, CONTROL, KEY | DONE_CLEAR)
  put(m, CONTROL, KEY | TRIGGER)
  run(m, 1e-3)
}
function burn(m: Bl616, o: number, v: number) {
  for (let w = 0; w < 512; w += 4) put(m, EFUSE + w, 0)
  put(m, EFUSE + o, v)
  put(m, CONTROL, KEY | DONE_CLEAR)
  put(m, CONTROL, KEY | POWERED | BURNS)
  put(m, CONTROL, KEY | POWERED | BURNS | TRIGGER)
}

describe("bl616 fuses", () => {
  it("holds a QFN40 chip with 4 MB of flash and an address with a true check (SDK bl616_ef_cfg.c)", () => {
    const m = idleChip()
    load(m)
    expect(word(m, CONTROL) & (LOADED | BUSY | DONE)).toBe(LOADED | DONE)
    expect(asks(m, IRQ_EFUSE)).toBe(true)
    const high = at(m, MAC_HIGH)
    expect({ package: (high >>> 22) & 3, psram: (high >>> 24) & 3, flash: (high >>> 26) & 7 }).toEqual({ package: 0, psram: 0, flash: 2 })
    const address = [at(m, MAC_LOW), high & 0xffff].map((v) => v.toString(2).replaceAll("0", "").length)
    expect((high >>> 16) & 63, "the zeros of the address").toBe(48 - address[0] - address[1])
  })

  it("burns ones for good, one pulse of 12 µs each, and nothing under a lock (SDK bflb_ef_ctrl.c, ef_data_reg.h)", () => {
    const m = idleChip()
    burn(m, USER, 0xf0)
    run(m, 40e-6)
    expect(word(m, CONTROL) & BUSY, "after 40 µs of four pulses").toBe(BUSY)
    run(m, 40e-6)
    expect(word(m, CONTROL) & BUSY, "after 80 µs").toBe(0)
    burn(m, USER, 0x0f)
    run(m, 1e-3)
    m.reset(RESET.PIN)
    run(m, 0.01)
    expect(at(m, USER), "both burnings, after a reset").toBe(0xff)
    const [writeLock, readLock] = [1 << 21, 1 << 27]
    burn(m, KEY0, 0x1234)
    run(m, 1e-3)
    burn(m, LOCKS, writeLock | readLock)
    run(m, 1e-3)
    burn(m, USER, 0xff00)
    run(m, 1e-3)
    load(m)
    expect([at(m, USER), at(m, KEY0)], "the locked word as it was, the key hidden").toEqual([0xff, 0])
    put(m, EFUSE + USER, 0xff0000)
    put(m, CONTROL, POWERED | BURNS | TRIGGER)
    run(m, 1e-3)
    load(m)
    expect(at(m, USER), "without the protection code").toBe(0xff)
  })
})
