import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { ESP8266_REGISTERS } from "@/debug/esp8266-registers.gen"
import { Esp8266 } from "@/mcu/esp8266/mcu"

const file = path.resolve(import.meta.dirname, "../../firmware/esp8266/build/Sound.ino.elf")
const DATA = 3
const WS = 2
const BCK = 15
const IN = 12
const MARK = 5

function board(heard: number) {
  const m = new Esp8266()
  const b = readFileSync(file)
  m.load(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
  m.gpio.wired = (1 << 15) | (1 << IN)
  m.gpio.setExternal(15, false)
  m.gpio.edgesHeard = heard
  const note = m.gpio.onDrive
  m.gpio.onDrive = (pin, drive) => {
    note(pin, drive)
    if (pin === DATA) m.gpio.setExternal(IN, drive === "high")
  }
  return m
}

describe.skipIf(!existsSync(file))("I²S", () => {
  let m: Esp8266
  let up: number
  let down: number
  beforeAll(() => {
    m = board((1 << DATA) | (1 << WS) | (1 << BCK))
    for (let t = 0.005; t < 1.5 && !m.serial.includes("end\r"); t += 0.005) m.runUntil(t)
    const marks = m.edges.filter((e) => e.pin === MARK).map((e) => e.time)
    up = marks.at(-2)!
    down = marks.at(-1)!
  })

  it("runs the core's own driver at the rate it asks for", () => {
    expect(m.cpu.halted).toBeNull()
    expect(m.serial).toContain("begin\r\nrate 43859\nrate 8000\n")
    const rate = (from: number, to: number) => {
      const rises = m.edges.filter((e) => e.pin === BCK && e.drive === "high" && e.time > from && e.time < to)
      return (rises.length - 1) / (rises.at(-1)!.time - rises[0].time) / 32
    }
    expect(rate(up - 0.03, up - 0.01)).toBeCloseTo(160e6 / 32 / 2 / 57, 0)
    expect(rate(up + 0.02, down - 0.01)).toBeCloseTo(8000, 0)
  })

  it("puts each word on the wire: right while WS is high, left while it is low, a clock late, sampled on the rising edge", () => {
    const from = up + 0.02
    const levels: Record<number, boolean> = { [DATA]: false, [WS]: false, [BCK]: false }
    const bits: { ws: boolean; data: boolean }[] = []
    for (const e of m.edges) {
      if (!(e.pin in levels)) continue
      levels[e.pin] = e.drive === "high"
      if (e.pin === BCK && e.drive === "high" && e.time > from && e.time < down - 0.01) bits.push({ ws: levels[WS], data: levels[DATA] })
    }
    const words: { right: number; left: number }[] = []
    let i = bits.findIndex((b, k) => k > 0 && b.ws && !bits[k - 1].ws)
    for (; i + 33 < bits.length; i += 32) {
      const value = (at: number) => bits.slice(at, at + 16).reduce((v, b) => (v << 1) | (b.data ? 1 : 0), 0)
      expect(bits.slice(i, i + 32).map((b) => b.ws)).toEqual(Array.from({ length: 32 }, (_, k) => k < 16))
      words.push({ right: value(i + 1), left: value(i + 17) })
    }
    expect(words.length).toBeGreaterThan(100)
    words.forEach((w, k) => {
      expect(w.right).toBe(0x4000 | (w.left & 0xff))
      if (k) expect(w.left).toBe(words[k - 1].left + 1)
    })
  })

  it("receives what its own output sends when the two are wired together", () => {
    expect(m.serial).toContain("good 100 ")
    expect(m.serial).toContain("end\r\n")
  })

  it("keeps the same time and serial output when nobody listens to the pins", () => {
    const quiet = board(0)
    for (let t = 0.005; t < 1.5 && !quiet.serial.includes("end\r"); t += 0.005) quiet.runUntil(t)
    const sent = (x: Esp8266) => Number(/sent (\d+)/.exec(x.serial)![1])
    expect(Math.abs(sent(quiet) - sent(m))).toBeLessThan(5)
    expect(quiet.edges.filter((e) => e.pin === BCK).length).toBeLessThan(20)
  })
})

describe.skipIf(!existsSync(file))("the registers a debugger reads", () => {
  const block = (name: string) => {
    const p = ESP8266_REGISTERS.peripherals.find((x) => x.name === name)!
    return { base: p.base, registers: ESP8266_REGISTERS.types[p.type].registers }
  }
  const value = (m: Esp8266, name: string, register: string, field?: string) => {
    const { base, registers } = block(name)
    const r = registers.find((x) => x.name === register)!
    const [{ bytes, invalid }] = m.inspect({ ranges: [{ addr: base + r.offset, size: 4 }] }).memory
    expect(invalid).toBeUndefined()
    const v = new DataView(bytes.buffer).getUint32(0, true)
    const f = r.fields?.find((x) => x.name === field)
    return field ? Math.floor(v / 2 ** f!.pos) % 2 ** f!.width : v
  }

  it("lie where the driver writes them", () => {
    const at = (name: string, register: string) => block(name).base + block(name).registers.find((r) => r.name === register)!.offset
    expect([at("I2S", "conf"), at("I2S", "fifo_conf"), at("SLC", "rx_link"), at("GPIO", "pin[0]"), at("GPIO", "sigma_delta"), at("IO_MUX", "gpio2"), at("FRC2", "alarm"), at("UART0", "conf0")]).toEqual([0x60000e08, 0x60000e20, 0x60000b24, 0x60000328, 0x60000368, 0x60000838, 0x60000630, 0x60000020])
  })

  it("show the running I²S and take nothing from it", () => {
    const m = board(0)
    for (let t = 0.005; t < 1 && !m.serial.includes("rate 43859"); t += 0.005) m.runUntil(t)
    m.runUntil(m.time + 0.01)
    expect(value(m, "I2S", "conf", "tx_start")).toBe(1)
    expect(value(m, "I2S", "conf", "clkm_div_num") * value(m, "I2S", "conf", "bck_div_num")).toBe(114)
    expect(value(m, "IO_MUX", "u0rxd", "func_low_bit")).toBe(1)
    const noted = m.unmodelled.size
    for (const p of ESP8266_REGISTERS.peripherals) m.inspect({ ranges: [{ addr: p.base, size: ESP8266_REGISTERS.types[p.type].size }] })
    expect(m.unmodelled.size).toBe(noted)
    for (let t = m.time; t < 1.5 && !m.serial.includes("end\r"); t += 0.005) m.runUntil(t)
    expect(m.serial).toContain("end\r\n")
  })
})
