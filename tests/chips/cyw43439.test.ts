import { describe, expect, it } from "vitest"
import { Cyw43439 } from "@/mcu/cyw43/chip"

const F0 = 0
const F1 = 1
const F2 = 2
const CONTROL = 0
const TEST = 0x14
const F1_DELAY = 0x1d
const STATUS = 8
const CLOCK = 0x1000e
const CORES = 0x18100000
const ARM = 0x3000

/** The host's side of the bus, a bit at a time: data taken on the rising edge, read before the falling one (pico-sdk, cyw43_bus_pio_spi.pio, spi_gap01_sample0). */
function radio() {
  let time = 0
  const missing: string[] = []
  const chip = new Cyw43439(() => time, Uint8Array.of(2, 0, 0, 0, 0, 1))
  chip.onUnsupported = (what) => missing.push(what)
  const wait = (seconds: number) => {
    const end = time + seconds
    while (chip.due <= end) {
      time = chip.due
      chip.run()
    }
    time = end
  }
  const transfer = (out: number[], count = 0) => {
    chip.setSelected(true)
    for (const byte of out)
      for (let bit = 7; bit >= 0; bit--) {
        chip.setClock(false, ((byte >> bit) & 1) === 1)
        chip.setClock(true, ((byte >> bit) & 1) === 1)
      }
    chip.setClock(false, false)
    chip.setClock(true, false)
    const back = Array.from({ length: count }, () => {
      let byte = 0
      for (let bit = 0; bit < 8; bit++) {
        byte = (byte << 1) | (chip.line ? 1 : 0)
        chip.setClock(false, false)
        chip.setClock(true, false)
      }
      return byte
    })
    chip.setSelected(false)
    chip.setClock(false, false)
    return back
  }
  const little = (v: number, bytes = 4) => Array.from({ length: bytes }, (_, n) => (v >>> (8 * n)) & 255)
  const command = (write: boolean, fn: number, addr: number, length: number) => little((write ? 0x80000000 : 0) | 0x40000000 | (fn << 28) | (addr << 11) | length)
  const swapped = (b: number[]) => [b[1], b[0], b[3], b[2]]
  const word = (b: number[]) => (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0
  const read = (fn: number, addr: number, length = 4) => transfer(command(false, fn, addr, length), (fn === F1 ? 16 : 0) + ((length + 3) & ~3)).slice(fn === F1 ? 16 : 0)
  const write = (fn: number, addr: number, data: number[]) => void transfer([...command(true, fn, addr, data.length), ...data, ...little(0, (4 - (data.length & 3)) & 3)])
  const window = (addr: number) => [8, 16, 24].forEach((shift, n) => write(F1, 0x1000a + n, [(addr >>> shift) & (n ? 255 : 0x80)]))
  const store = (addr: number, data: number[]) => {
    window(addr)
    write(F1, 0x8000 | (addr & 0x7fff), data)
  }
  const on = () => {
    chip.setPower(true)
    wait(0.25)
    transfer([...swapped(command(true, F0, CONTROL, 4)), ...swapped(little(0x000204b3))])
    write(F0, F1_DELAY, [16])
  }
  const boot = () => {
    on()
    store(0, [0, 0, 0, 0, 0x65, 0x14, 0, 0])
    store(0x80000 - 4, little(0xff3c00c3))
    store(CORES + ARM + 0x408, [1])
    store(CORES + ARM + 0x800, [0])
    wait(0.1)
  }
  const ask = (set: boolean, number: number, body: number[]) => {
    const size = 12 + 16 + body.length
    write(F2, 0, [...little(size, 2), ...little(~size, 2), 0, 0, 0, 12, 0, 0, 0, 0, ...little(number), ...little(body.length), ...little(0x70000 | (set ? 2 : 0)), ...little(0), ...body])
    wait(0.01)
    const status = word(read(F0, STATUS))
    expect(status & 0x100, "a packet waits").toBe(0x100)
    const reply = read(F2, 0, (status >>> 9) & 0x7ff)
    return { flags: word(reply.slice(20)), error: word(reply.slice(24)) | 0, data: reply.slice(28) }
  }
  const named = (name: string, data: number[] = []) => [...new TextEncoder().encode(name), 0, ...data]
  return { chip, missing, wait, transfer, command, swapped, word, read, write, on, boot, ask, named, little }
}

describe("cyw43439", () => {
  it("answers with its test pattern in 16-bit words at first and in 32-bit words once told to (cyw43_spi.h, TEST_PATTERN)", () => {
    const r = radio()
    r.chip.setPower(true)
    r.wait(0.25)
    expect.soft(r.word(r.swapped(r.transfer(r.swapped(r.command(false, F0, TEST, 4)), 4)))).toBe(0xfeedbead)
    r.on()
    expect.soft(r.word(r.read(F0, TEST))).toBe(0xfeedbead)
    r.chip.setPower(false)
    expect.soft(r.transfer(r.swapped(r.command(false, F0, TEST, 4)), 4), "without its supply").toEqual([0, 0, 0, 0])
  })

  it("starts its firmware only with the settings in the memory's end (cyw43_ll.c, cyw43_ll_bus_init)", () => {
    const bare = radio()
    bare.on()
    bare.write(F1, 0x1000a, [0, 0, 0x18])
    bare.write(F1, 0x1000b, [0x10])
    bare.write(F1, 0x8000 | (ARM + 0x408), [1])
    bare.write(F1, 0x8000 | (ARM + 0x800), [0])
    bare.wait(1)
    expect.soft(bare.read(F1, CLOCK, 1)[0] & 0x80, "HT clock").toBe(0)
    const loaded = radio()
    loaded.boot()
    expect.soft(loaded.read(F1, CLOCK, 1)[0] & 0x80, "HT clock").toBe(0x80)
    expect.soft(loaded.word(loaded.read(F0, STATUS)) & 0x20, "STATUS_F2_RX_READY").toBe(0x20)
  })

  it("keeps a setting, drives its lines, and refuses a variable it does not know (cyw43_ll.c, cyw43_ll_gpio_set)", () => {
    const r = radio()
    r.boot()
    expect.soft(r.ask(true, 263, r.named("gpioout", [...r.little(5), ...r.little(1)]))).toMatchObject({ flags: 0x70002, error: 0 })
    expect.soft(r.word(r.ask(false, 262, r.named("ccgpioin", [0, 0, 0, 0])).data)).toBe(1)
    expect.soft(r.ask(true, 86, r.little(2)).error).toBe(0)
    expect.soft(r.word(r.ask(false, 85, r.little(0)).data)).toBe(2)
    expect.soft(r.missing).toEqual([])
    expect.soft(r.ask(true, 263, r.named("nothing", r.little(1)))).toMatchObject({ flags: 0x70003, error: -23 })
    expect.soft(r.missing).toHaveLength(1)
  })
})
