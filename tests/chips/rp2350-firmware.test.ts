import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { Rp2350 } from "@/mcu/rp2350/mcu"
import { A0, A1, drivePin, edgesOf, flashImage, RA, SRAM, T0, T1, T2 } from "../lib/rp2350"

function loaded(name: string) {
  const file = readFileSync(join(import.meta.dirname, "..", "data", "pico2", name))
  const m = new Rp2350()
  m.load(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer, name)
  let text = ""
  m.uarts[0].onByte = (b) => {
    text += String.fromCharCode(b)
  }
  return { m, text: () => text }
}

describe("rp2350 firmware", () => {
  it("blinks GP25 every 250 ms (pico-examples, blink.c)", () => {
    const { m } = loaded("blink.bin")
    const edges = edgesOf(m, 25)
    m.runUntil(1.2)
    expect(edges.slice(-4).map((e) => e.level)).toEqual([false, true, false, true])
    const gaps = edges.slice(-4).map((e, n, all) => (n ? e.at - all[n - 1].at : 0.25))
    for (const gap of gaps) expect(gap).toBeCloseTo(0.25, 5)
    expect(m.systemHz).toBe(150e6)
  })

  it("reports each edge on GP2 on the serial port (pico-examples, hello_gpio_irq.c)", () => {
    const { m, text } = loaded("hello_gpio_irq.bin")
    drivePin(m, 2, false)
    m.runUntil(0.02)
    expect(text()).toBe("Hello GPIO IRQ\r\n")
    drivePin(m, 2, true, 0.021)
    drivePin(m, 2, false, 0.03)
    m.runUntil(0.04)
    expect(text()).toBe("Hello GPIO IRQ\r\nGPIO 2 EDGE_RISE\r\nGPIO 2 EDGE_FALL\r\n")
    expect(m.halted).toBeNull()
  })

  it("starts the second core and hears from it through the FIFO (pico-examples, hello_multicore)", () => {
    const { m, text } = loaded("hello_multicore.bin")
    m.runUntil(0.03)
    expect(text()).toBe("Hello, multicore!\r\nIts all gone well on core 1!It's all gone well on core 0!")
    expect(m.cores[1].instructions).toBeGreaterThan(0)
  })

  it("goes back into flash by what the boot ROM leaves in boot RAM, and finds the flash's size there (RP2350 datasheet, 5.2.7 and 5.4.8.5)", () => {
    const [copy, done] = [SRAM + 0x1000, SRAM + 0x2000]
    const image = flashImage((a) => {
      a.li(T0, 0x400e0000)
      a.li(T1, copy)
      for (let word = 0; word < 64; word++) {
        a.lw(T2, 4 * word, T0)
        a.sw(T2, 4 * word, T1)
      }
      a.jalr(RA, T1)
      a.li(T0, 0x7df8)
      a.lw(T1, 0, T0)
      a.li(T2, 0xffff)
      a.words.push((T2 << 20) | (T1 << 15) | (7 << 12) | (T1 << 7) | 0x33)
      a.li(A0, 0x4446)
      a.li(A1, 0x40)
      a.jalr(RA, T1)
      a.lw(T1, 0, A0)
      a.lw(T1, 0, T1)
      a.li(T0, done + 4)
      a.sw(T1, 0, T0)
      a.li(T0, done)
      a.li(T1, 7)
      a.sw(T1, 0, T0)
      a.label("end")
      a.j("end")
    })
    const m = new Rp2350()
    m.load(new Uint8Array(image).slice().buffer, "copy.bin")
    m.runUntil(0.01)
    expect.soft(m.read(done, 4)).toBe(7)
    expect.soft((m.read(done + 4, 4) >> 8) & 15, "CS0_SIZE, 16 MB").toBe(12)
  })
})
