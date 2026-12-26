import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { LxCpu, type LxBus, type LxSystem } from "@/mcu/esp8266/cpu"
import { decode, format, type Insn } from "@/mcu/esp8266/decode"
import { compileBlock, type LxMemory } from "@/mcu/esp8266/jit"
import { Esp8266, RESET } from "@/mcu/esp8266/mcu"
import { inspectorAfterBoot } from "../lib/esp8266"

const build = path.resolve(import.meta.dirname, "../../firmware/esp8266/build")
const STRAP = 1 << 15
const image = (name: string) => path.join(build, `${name}.ino.elf`)
const built = ["Blink", "Compute", "Periph", "Buses", "Wireless", "Resets"].every((n) => existsSync(image(n)))

function boot(name: string, compiled = true) {
  const m = new Esp8266()
  m.cpu.compiled = compiled
  const b = readFileSync(image(name))
  m.load(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
  m.gpio.wired = STRAP
  m.gpio.setExternal(15, false)
  return m
}
const after = (m: Esp8266, pin: number, time: number) => m.edges.filter((e) => e.pin === pin && e.time > time)

describe("LX106 decoder against objdump", () => {
  it.each([
    [0x40100097, 0xf0c112, "addi a1, a1, -16"],
    [0x4010009d, 0xfffc21, "l32r a2, 40100090"],
    [0x401000a8, 0x008dc5, "call0 40100988"],
    [0x401002a6, 0x74c020, "extui a12, a2, 0, 8"],
    [0x401002be, 0x1732c7, "bltu a2, a12, 401002d9"],
    [0x401002d9, 0x1bbc66, "bnei a12, 16, 401002f8"],
    [0x401002e4, 0x6d8c, "beqz.n a13, 401002ee"],
    [0x401002ee, 0xe47c, "movi.n a4, -2"],
    [0x40105452, 0x0becf7, "bbsi a12, 15, 40105461"],
    [0x40224982, 0x112240, "slli a2, a2, 12"],
  ])("%s", (pc, word, text) => expect(format(decode(word, pc))).toBe(text))
})

describe("LX106 shifts", () => {
  const system: LxSystem = { interrupts: () => 0, clearInterrupts: () => {}, setInterrupts: () => {}, ccompareWritten: () => {} }
  const run = (words: number[], regs: Record<number, number>) => {
    const bus: LxBus = { read: () => 0, write: () => {}, fetch: (a) => words[a / 3] }
    const c = new LxCpu(bus, system)
    for (const [k, v] of Object.entries(regs)) c.a[Number(k)] = v
    for (let i = 0; i < words.length; i++) c.step()
    return c
  }
  const SSL_A2 = 0x401200
  const SSR_A2 = 0x400200
  const SLL_A4_A3 = 0xa14300
  const SRL_A4_A3 = 0x914030
  const SRA_A4_A3 = 0xb14030
  it.each([0, 1, 31])("by %i", (n) => {
    const x = 0x87654321 | 0
    expect(run([SSL_A2, SLL_A4_A3], { 2: n, 3: x }).a[4]).toBe(x << n)
    expect(run([SSR_A2, SRL_A4_A3], { 2: n, 3: x }).a[4]).toBe((x >>> n) | 0)
    expect(run([SSR_A2, SRA_A4_A3], { 2: n, 3: x }).a[4]).toBe(x >> n)
  })
})

describe("compiled blocks", () => {
  it("a call into code the compiler cannot take still leaves the block at the call's target", () => {
    const start = 0x40200000
    const target = 0x40200100
    const call = { op: "call0", pc: start, len: 3, r: 0, s: 0, t: 0, imm: target }
    const unknown = { op: "rsil", pc: target, len: 3, r: 0, s: 0, t: 0, imm: 0 }
    const block = compileBlock(start, (pc) => (pc === start ? call : unknown) as Insn, start + 0x1000)!
    const cpu = { cycles: 10, instructions: 0, pc: start, limit: 1000 } as LxCpu
    const a = new Int32Array(16)
    block.run(cpu, a, {} as LxMemory)
    expect([cpu.pc, cpu.cycles, cpu.instructions, a[0]]).toEqual([target, 13, 1, start + 3])
  })
})

describe.skipIf(!built)("Arduino core 3.1.2 sketches", () => {
  it("Blink has no inspector warnings after five seconds", () => {
    expect(inspectorAfterBoot(readFileSync(image("Blink")))).toEqual([])
  })
  it("Buses reports only the hardware chip-select timing of its SPI transfer", () => {
    expect(inspectorAfterBoot(readFileSync(image("Buses")))).toEqual([{ block: "SPI CS setup/hold timing", reads: 0, writes: 1 }])
  })
  it("a run always reaches its end time, even one rounding step past a cycle", () => {
    const m = boot("Blink")
    const next = (x: number) => {
      const f = new Float64Array([x])
      new BigInt64Array(f.buffer)[0] += 1n
      return f[0]
    }
    let short = 0
    for (let n = 1; n <= 20000; n++) {
      const end = next((n * 101) / 80e6)
      m.runUntil(end)
      if (m.time < end) short++
    }
    expect(short).toBe(0)
  })
  it("Blink toggles GPIO2 every 100 ms after the ROM's boot line", () => {
    const m = boot("Blink")
    m.runUntil(1.1)
    expect(m.cpu.halted).toBeNull()
    expect(m.serial).toContain("rst cause:1, boot mode:(3,")
    expect(m.serial).toContain("setup\r\nblink\r\nblink\r\n")
    const led = after(m, 2, 0.4)
    expect(led.length).toBeGreaterThanOrEqual(6)
    for (let i = 1; i < led.length; i++) expect(led[i].time - led[i - 1].time).toBeCloseTo(0.1, 3)
  })
  it("the UART keeps its bit times while the ROM erases flash, so a terminal reads the first line whole", () => {
    const m = boot("Blink")
    m.runUntil(0.5)
    const tx = m.edges.filter((e) => e.pin === 1)
    const sdk = tx.filter((e) => e.time > 0.2 && e.time < 0.25)
    const gaps = sdk.slice(1).map((e, i) => e.time - sdk[i].time)
    expect(sdk.length).toBeGreaterThan(200)
    expect(Math.min(...gaps)).toBeGreaterThan(13e-6)
    const bit = 1 / 115200
    const level = (t: number) => tx.findLast((e) => e.time <= t)?.drive !== "low"
    let text = ""
    for (let t = 0.15; t < 0.49; ) {
      const start = level(t) ? tx.find((e) => e.time > t && e.drive === "low")?.time : t
      if (start === undefined) break
      let byte = 0
      for (let i = 0; i < 8; i++) if (level(start + (i + 1.5) * bit)) byte |= 1 << i
      text += String.fromCharCode(byte)
      t = start + 9.5 * bit
    }
    expect(text).toContain("setup\r\nblink\r\n")
  })
  it("arithmetic, printf and digitalRead", () => {
    const m = boot("Compute")
    m.runUntil(0.35)
    for (const line of ["5.500", "-0.4375", "1.5000", "-12727", "-48", "41237113", "1428571428", "pin 1"]) expect(m.serial).toContain(`${line}\r\n`)
    expect(m.serial).toContain("00042 beef ok 3.14\n")
    m.gpio.wired |= 1 << 5
    m.gpio.setExternal(5, false)
    m.runUntil(0.4)
    expect(m.cpu.halted).toBeNull()
    expect(m.gpio.drive[4]).toBe("low")
  })
  it("PWM, tone, pin interrupts and a received byte", () => {
    const m = boot("Periph")
    m.analogVolts = 0.5
    m.runUntil(0.4)
    m.gpio.wired |= (1 << 5) | (1 << 3)
    m.gpio.setExternal(3, true)
    for (let i = 0; i < 6; i++) {
      m.gpio.setExternal(5, i % 2 === 1)
      m.runUntil(0.41 + i * 0.01)
    }
    m.runUntil(0.5)
    const frame = [0, ...Array.from({ length: 8 }, (_, i) => (0x5a >> i) & 1), 1]
    frame.forEach((v, i) => m.setPadAt(3, v === 1, 0.5 + i / 9600))
    m.runUntil(0.55)
    expect(m.serial).toContain("ready 512\r\nedges 1\r\nedges 2\r\nedges 3\r\ngot Z\r\n")
    const pwm = after(m, 4, 0.4)
    const rise = pwm.findIndex((e) => e.drive === "high")
    expect(pwm[rise + 1].time - pwm[rise].time).toBeCloseTo(256 / 1023 / 1000, 5)
    expect(pwm[rise + 2].time - pwm[rise].time).toBeCloseTo(1e-3, 5)
    const tone = after(m, 14, 0.4)
    expect(tone[2].time - tone[0].time).toBeCloseTo(500e-6, 6)
  })
  it.each([[0, 0], [0.1, 102], [0.75, 768], [1.1, 1024]])("analogRead at %f V gives %i", (volts, code) => {
    const m = boot("Periph")
    m.analogVolts = volts
    m.runUntil(0.3)
    expect(m.serial).toContain(`ready ${code}\r\n`)
  })
  it("EEPROM survives a reset, SPI clocks at 1 MHz, an empty I²C bus reports a NACK", () => {
    const m = boot("Buses")
    m.runUntil(0.6)
    expect(m.serial).toContain("commit ok\r\nA5\r\n0\r\n2\r\n4194304\r\n80\r\ndone\r\n")
    const clk = after(m, 14, 0).filter((e) => e.drive === "high")
    expect(clk.at(-1)!.time - clk.at(-2)!.time).toBeCloseTo(1e-6, 8)
    const written = m.flash.slice(0x3fb000, 0x3fc000)
    expect(written.includes(0xa5)).toBe(true)
    m.reset(RESET.EXTERNAL)
    expect(m.flash.slice(0x3fb000, 0x3fc000)).toEqual(written)
  })
  it("the Wi-Fi stack starts, scans an empty air and does not connect", () => {
    const m = boot("Wireless")
    m.runUntil(4.6)
    expect(m.cpu.halted).toBeNull()
    expect(m.serial).toContain("5C:CF:7F:12:34:56\r\nnetworks 0\r\nstatus 7\r\n")
  })
  it("GPIO0 low at reset waits for an upload", () => {
    const m = boot("Blink")
    m.gpio.wired |= 1
    m.gpio.setExternal(0, false)
    m.runUntil(0.5)
    expect(m.bootMode).toBe(1)
    expect(m.serial).not.toContain("setup")
  })
  it.each(["Blink", "Compute", "Periph", "Buses", "Wireless"])("%s: compiled blocks leave the same state as the interpreter", (name) => {
    const [a, b] = [true, false].map((compiled) => {
      const m = boot(name, compiled)
      m.runUntil(0.33)
      return m
    })
    expect(a.cpu.cycles).toBe(b.cpu.cycles)
    expect(a.cpu.pc).toBe(b.cpu.pc)
    expect([...a.cpu.a]).toEqual([...b.cpu.a])
    expect(a.edges).toEqual(b.edges)
    expect(Buffer.compare(a.dram, b.dram)).toBe(0)
    expect(Buffer.compare(a.iram, b.iram)).toBe(0)
  })
})

describe("ESP8266 flash images", () => {
  const image = () => {
    const code = [0x06, 0xff, 0xff, 0x00]
    const app = [0xe9, 1, 2, 0x40, 0, 0, 0x10, 0x40, 0, 0, 0x10, 0x40, 4, 0, 0, 0, ...code]
    while (app.length % 16 !== 15) app.push(0)
    app.push(code.reduce((a, b) => a ^ b, 0xef))
    return new Uint8Array(app)
  }
  it("loads the segments and keeps the image in flash", () => {
    const m = new Esp8266()
    m.load(image().buffer, "app.bin")
    expect(m.firmware!.entry).toBe(0x40100000)
    expect(m.read(0x40100000, 4)).toBe(0x00ffff06)
    expect([...m.flash.slice(0, 4)]).toEqual([0xe9, 1, 2, 0x40])
  })
  it("refuses a damaged or foreign file", () => {
    const bad = image()
    bad[17] ^= 1
    expect(() => new Esp8266().load(bad.buffer, "app.bin")).toThrow("checksum")
    expect(() => new Esp8266().load(new Uint8Array(64).buffer, "app.bin")).toThrow("0xE9")
    expect(() => new Esp8266().load(image().slice(0, 18).buffer, "app.bin")).toThrow("cut short")
  })
})

describe.skipIf(!built)("ESP8266 resets", () => {
  it("restart, both watchdogs, an exception and deep sleep each report their own reason", () => {
    const m = boot("Resets")
    const at: number[] = []
    const run = (until: number) => {
      while (m.time < until) {
        const n = m.resets
        m.runUntil(m.time + 0.01)
        if (m.resets !== n) at.push(m.time)
      }
    }
    run(13)
    expect(m.cpu.halted).toBeNull()
    expect([...m.serial.matchAll(/step (\d) reason (\d)/g)].map((x) => `${x[1]}:${x[2]}`)).toEqual(["0:0", "1:4", "2:3", "3:1", "4:2"])
    expect(m.serial).toContain("Soft WDT reset")
    expect(m.serial).toContain("rst cause:4")
    expect(at).toHaveLength(4)
    expect(at[1] - at[0]).toBeGreaterThan(3)
    expect(at[1] - at[0]).toBeLessThan(3.5)
    expect(at[2] - at[1]).toBeGreaterThan(8)
    expect(at[2] - at[1]).toBeLessThan(8.8)
    expect(m.rtc.deepSleep).toBe(true)
    expect(m.gpio.drive[16]).toBe("low")
    const text = m.serial.length
    m.reset(RESET.EXTERNAL)
    m.reset(RESET.EXTERNAL)
    m.gpio.setExternal(15, false)
    m.runUntil(0.4)
    expect(m.serial.slice(m.serial.length >= text ? text : 0)).toMatch(/rst cause:5[^]*step 5 reason 5/)
    m.runUntil(4)
    m.reset(RESET.EXTERNAL)
    expect(m.resetReason).toBe(RESET.EXTERNAL)
    m.gpio.setExternal(15, false)
    m.runUntil(0.4)
    expect(m.serial).toMatch(/rst cause:2[^]*step 6 reason 6/)
  })
})

describe.skipIf(!built)("fast-forward of an idle loop", () => {
  const state = (m: Esp8266) => ({ cycles: m.cpu.cycles, instructions: m.cpu.instructions, pc: m.cpu.pc, a: [...m.cpu.a], sr: [...m.cpu.sr], ps: m.cpu.ps, serial: m.serial, edges: m.edges, dram: Buffer.from(m.dram).toString("base64") })
  it.each([
    ["Buses", true],
    ["Resets", false],
    ["Blink", false],
  ])("%s ends up in the same state to the byte and the cycle", (name, idles) => {
    const plain = boot(name)
    plain.idle.enabled = false
    const fast = boot(name)
    fast.debug({ op: "breakpoints", list: [] })
    fast.debug({ op: "catch", faults: true })
    for (let t = 0.05; t < 0.8; t += 0.0531) {
      plain.runUntil(t)
      fast.runUntil(t)
      expect(state(fast)).toEqual(state(plain))
    }
    expect(plain.idle.skipped).toBe(0)
    if (idles) expect(fast.idle.skipped / fast.cpu.cycles).toBeGreaterThan(0.4)
  })
  it.skipIf(!existsSync(image("Signal")))("a sketch that waits by millis() keeps every edge, and stays exact under a scope", () => {
    const [plain, fast, exact] = [boot("Signal"), boot("Signal"), boot("Signal")]
    plain.idle.enabled = false
    exact.idle.exact = true
    for (const m of [plain, fast, exact]) m.runUntil(1)
    expect(fast.idle.skipped / fast.cpu.cycles).toBeGreaterThan(0.2)
    expect(fast.serial).toBe(plain.serial)
    expect(fast.edges.map((e) => e.pin)).toEqual(plain.edges.map((e) => e.pin))
    expect(Math.max(0, ...fast.edges.map((e, i) => Math.abs(e.time - plain.edges[i].time)))).toBeLessThan(10e-6)
    expect(state(exact)).toEqual(state(plain))
  })
})
