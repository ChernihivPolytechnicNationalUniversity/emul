import { describe, expect, it } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { asks, idleChip, put, run, selectPin, word } from "../lib/bl616"
import { i2cTarget, OpenDrain, runBus } from "../lib/rp2350-bus"

const DMA = 0x2000c000
const STATUS = 0x00
const TC = 0x04
const TC_CLEAR = 0x08
const ERRORS = 0x0c
const ERROR_CLEAR = 0x10
const RAW_TC = 0x14
const RAW_ERROR = 0x18
const ENABLED = 0x1c
const SOFT_SINGLE = 0x24
const SOFT_LAST_SINGLE = 0x2c
const TOP = 0x30
const [SOURCE, DESTINATION, LIST, CONTROL, CHANNEL] = [0x00, 0x04, 0x08, 0x0c, 0x10]
const RAM = 0x22fc1000
const OUT = 0x22fc2000
const LISTS = 0x22fc3000
const IRQ_DMA = 31
const EN = 1
const TC_MASKED = 1 << 15
const HALT = 1 << 18
const SI = 1 << 26
const DI = 1 << 27
const I = 0x80000000
const MIN_MODE = 1 << 14
const ADD_MODE = 1 << 17
const M2P = 1 << 11
const P2M = 2 << 11
const P2M_BY_PERIPHERAL = 6 << 11
const SPI = 0x2000a200
const UART0 = 0x2000a000
const I2C0 = 0x2000a300
const GPIO_TX = 9
const REQUEST = { UART0_TX: 1, I2C0_RX: 6, SPI_RX: 10, SPI_TX: 11 }

const width = (source: number, destination: number) => (source << 18) | (destination << 21)
const burst = (source: number, destination: number) => (source << 12) | (destination << 15)
const channel = (n: number) => DMA + 0x100 * (n + 1)
const reg = (m: Bl616, at: number) => word(m, DMA + at)
const bytes = (m: Bl616, at: number, count: number) => Array.from({ length: count }, (_, n) => m.read(at + n, 1))
const fill = (m: Bl616, at: number, count: number) => {
  for (let n = 0; n < count; n++) m.write(at + n, (n * 7 + 1) & 255, 1)
}

function controller() {
  const m = idleChip()
  put(m, DMA + TOP, EN)
  return m
}
function begin(m: Bl616, n: number, source: number, destination: number, control: number, config: number, list = 0) {
  const c = channel(n)
  put(m, c + SOURCE, source)
  put(m, c + DESTINATION, destination)
  put(m, c + LIST, list)
  put(m, c + CONTROL, control)
  put(m, c + CHANNEL, config | EN)
}

describe("bl616 dma", () => {
  it("copies memory between any two widths in byte order (RM 0.98 §7.4.1 and §7.5.18)", () => {
    for (const from of [0, 1, 2, 3])
      for (const into of [0, 1, 2, 3]) {
        const m = controller()
        fill(m, RAM, 64)
        begin(m, 0, RAM, OUT, (64 >> from) | width(from, into) | SI | DI | I, 0)
        expect(reg(m, ENABLED)).toBe(1)
        run(m, 1e-4)
        expect(bytes(m, OUT, 65), `${from} to ${into}`).toEqual([...bytes(m, RAM, 64), 0])
        expect(reg(m, ENABLED)).toBe(0)
        expect(reg(m, RAW_TC)).toBe(1)
        expect(word(m, channel(0) + CONTROL) & 0xfff).toBe(0)
      }
  })
  it("steps only the addresses it is told to (RM 0.98 §7.3.2)", () => {
    const m = controller()
    fill(m, RAM, 16)
    begin(m, 1, RAM, OUT, 4 | width(2, 2) | SI, 0)
    begin(m, 2, RAM, OUT + 64, 4 | width(2, 2) | DI, 0)
    run(m, 1e-4)
    expect(word(m, OUT)).toBe(word(m, RAM + 12))
    expect(word(m, OUT + 4)).toBe(0)
    expect([0, 4, 8, 12].map((o) => word(m, OUT + 64 + o))).toEqual(Array(4).fill(word(m, RAM)))
    expect(word(m, channel(1) + SOURCE)).toBe(RAM + 16)
    expect(word(m, channel(1) + DESTINATION)).toBe(OUT)
  })
  it("raises the count interrupt only where asked and unmasked (RM 0.98 §7.3.5 and §7.5.19)", () => {
    const m = controller()
    begin(m, 3, RAM, OUT, 1 | width(2, 2), 0)
    run(m, 1e-5)
    expect(reg(m, RAW_TC)).toBe(0)
    begin(m, 3, RAM, OUT, 1 | width(2, 2) | I, TC_MASKED)
    run(m, 1e-5)
    expect([reg(m, RAW_TC), reg(m, TC), reg(m, STATUS)]).toEqual([8, 0, 0])
    expect(asks(m, IRQ_DMA)).toBe(false)
    put(m, channel(3) + CHANNEL, 0)
    expect([reg(m, TC), reg(m, STATUS)]).toEqual([8, 8])
    expect(asks(m, IRQ_DMA)).toBe(true)
    put(m, DMA + TC_CLEAR, 8)
    expect([reg(m, RAW_TC), asks(m, IRQ_DMA)]).toEqual([0, false])
  })
  it("follows a linked list and counts its runs (RM 0.98 §7.3.4 and §7.5.19)", () => {
    const m = controller()
    fill(m, RAM, 96)
    const item = 8 | width(2, 2) | SI | DI
    const rows = [[RAM + 32, OUT + 100, LISTS + 16, item], [RAM + 64, OUT + 200, 0, item | I]]
    rows.flat().forEach((v, n) => put(m, LISTS + 4 * n, v))
    begin(m, 0, RAM, OUT, item, 0, LISTS)
    run(m, 1e-4)
    expect(bytes(m, OUT, 32)).toEqual(bytes(m, RAM, 32))
    expect(bytes(m, OUT + 100, 32)).toEqual(bytes(m, RAM + 32, 32))
    expect(bytes(m, OUT + 200, 32)).toEqual(bytes(m, RAM + 64, 32))
    expect(reg(m, RAW_TC)).toBe(1)
    expect((word(m, channel(0) + CHANNEL) >> 20) & 0x3ff).toBe(2)
    put(m, channel(0) + CONTROL, item)
    expect((word(m, channel(0) + CHANNEL) >> 20) & 0x3ff).toBe(0)
  })
  it("writes a last part of a word in add mode and leaves words out in minus mode (RM 0.98 §7.5.18)", () => {
    const m = controller()
    fill(m, RAM, 16)
    begin(m, 0, RAM, OUT, 5 | width(0, 2) | SI | DI, 0)
    begin(m, 1, RAM, OUT + 32, 5 | width(0, 2) | SI | DI | ADD_MODE, 0)
    begin(m, 2, RAM, OUT + 64, 2 | width(2, 0) | SI | DI | MIN_MODE | (3 << 23), 0)
    run(m, 1e-4)
    const sent = bytes(m, RAM, 8)
    expect(bytes(m, OUT, 8)).toEqual([...sent.slice(0, 4), 0, 0, 0, 0])
    expect(bytes(m, OUT + 32, 8)).toEqual([...sent.slice(0, 5), 0, 0, 0])
    expect(bytes(m, OUT + 64, 8)).toEqual([...sent.slice(0, 5), 0, 0, 0])
    expect(reg(m, ENABLED)).toBe(0)
  })
  it("ends a channel with an error where nothing answers (RM 0.98 §7.3.5, DMA_INT_ERR)", () => {
    const m = controller()
    begin(m, 2, 0x50000000, OUT, 4 | width(2, 2) | I, 0)
    run(m, 1e-5)
    expect([reg(m, RAW_ERROR), reg(m, ERRORS), reg(m, STATUS), reg(m, RAW_TC), reg(m, ENABLED)]).toEqual([4, 4, 4, 0, 0])
    expect(asks(m, IRQ_DMA)).toBe(true)
    put(m, DMA + ERROR_CLEAR, 4)
    expect(asks(m, IRQ_DMA)).toBe(false)
  })
  it("does nothing while the controller is off (RM 0.98 §7.5.13)", () => {
    const m = controller()
    put(m, DMA + TOP, 0)
    put(m, RAM, 0x1234)
    begin(m, 0, RAM, OUT, 1 | width(2, 2), 0)
    run(m, 1e-5)
    expect(word(m, OUT)).toBe(0)
    put(m, DMA + TOP, EN)
    run(m, 1e-5)
    expect(word(m, OUT)).toBe(0x1234)
  })
  it("feeds and empties the SPI FIFOs by their requests (RM 0.98 fig. 7.2 and §9.3.10)", () => {
    const m = controller()
    for (const p of [10, 11, 12, 13]) selectPin(m, p, 1)
    m.gpio.wired[10] = 1
    m.gpio.onDrive = (p, d) => p === 11 && m.gpio.setExternal(10, d === "high", null)
    put(m, 0x20000510, 0x1b00)
    fill(m, RAM, 200)
    put(m, SPI + 0x10, 0x01010101)
    put(m, SPI + 0x80, 3)
    put(m, SPI + 0x84, (3 << 16) | (3 << 24))
    begin(m, 0, RAM, SPI + 0x88, 200 | width(0, 0) | burst(1, 1) | SI, M2P | (REQUEST.SPI_TX << 6))
    begin(m, 1, SPI + 0x8c, OUT, 200 | width(0, 0) | burst(1, 1) | DI | I, P2M | (REQUEST.SPI_RX << 1))
    put(m, SPI, 1)
    run(m, 2e-5)
    expect(reg(m, ENABLED)).toBe(3)
    run(m, 1e-3)
    expect(bytes(m, OUT, 200)).toEqual(bytes(m, RAM, 200))
    expect([reg(m, ENABLED), reg(m, RAW_TC)]).toEqual([0, 2])
    expect(word(m, SPI + 0x80) & 0xf0).toBe(0)
  })
  it("keeps a UART sending without overrunning its FIFO (RM 0.98 fig. 7.2)", () => {
    const m = controller()
    put(m, UART0 + 0x80, 1)
    put(m, UART0, 0x0f05)
    begin(m, 0, RAM, UART0 + 0x88, 100 | width(0, 0) | burst(0, 0) | SI, M2P | (REQUEST.UART0_TX << 6))
    run(m, 1e-5)
    expect(word(m, UART0 + 0x84) & 63).toBeLessThan(2)
    expect(100 - (word(m, channel(0) + CONTROL) & 0xfff)).toBeLessThan(50)
    run(m, 0.2)
    expect(reg(m, ENABLED)).toBe(0)
    expect(word(m, UART0 + 0x84) & 63).toBe(32)
    expect(word(m, UART0 + 0x80) & 0xf0).toBe(0)
  })
  it("stores five bytes the I2C read as two words (RM 0.98 §11.7.2; SDK, DMA_CMD_SET_REDUCE_MODE)", () => {
    const m = controller()
    const bus = new OpenDrain(m, [11], [14])
    for (const p of [11, 14]) selectPin(m, p, 5)
    i2cTarget(m, bus, 0x50).reply = [9, 8, 7, 6, 5]
    put(m, OUT + 4, 0xffffffff)
    put(m, 0x20000180, 3 << 24)
    put(m, I2C0 + 0x80, 2)
    put(m, I2C0, (0x50 << 8) | (4 << 20) | 8 | 2 | 1)
    begin(m, 0, I2C0 + 0x8c, OUT, 2 | width(2, 0) | DI | MIN_MODE | (3 << 23) | I, P2M | (REQUEST.I2C0_RX << 1))
    runBus(m, bus, 5e-4)
    expect(bytes(m, OUT, 8)).toEqual([9, 8, 7, 6, 5, 255, 255, 255])
    expect(reg(m, RAW_TC)).toBe(1)
  })
  it("takes a request made by software, the last one ending the flow (RM 0.98 §7.5.10, §7.5.12, §7.5.19)", () => {
    const m = controller()
    fill(m, RAM, 8)
    begin(m, 0, RAM, OUT, width(0, 0) | SI | DI | I, P2M_BY_PERIPHERAL | (GPIO_TX << 1))
    run(m, 1e-5)
    expect(bytes(m, OUT, 1)).toEqual([0])
    put(m, DMA + SOFT_SINGLE, 1 << GPIO_TX)
    run(m, 1e-5)
    expect(reg(m, SOFT_SINGLE)).toBe(0)
    expect(reg(m, ENABLED)).toBe(1)
    put(m, DMA + SOFT_LAST_SINGLE, 1 << GPIO_TX)
    run(m, 1e-5)
    expect(bytes(m, OUT, 3)).toEqual([...bytes(m, RAM, 2), 0])
    expect([reg(m, ENABLED), reg(m, RAW_TC)]).toEqual([0, 1])
  })
  it("ignores the source's requests while halted (RM 0.98 §7.5.19, H)", () => {
    const m = controller()
    put(m, RAM, 0x5a)
    begin(m, 0, RAM, OUT, 1 | width(0, 0), P2M | HALT | (GPIO_TX << 1))
    put(m, DMA + SOFT_SINGLE, 1 << GPIO_TX)
    run(m, 1e-5)
    expect(word(m, OUT)).toBe(0)
    put(m, channel(0) + CHANNEL, P2M | (GPIO_TX << 1) | EN)
    run(m, 1e-5)
    expect(word(m, OUT)).toBe(0x5a)
  })
  it("wakes with its registers at the values after reset (RM 0.98 §7.5.18)", () => {
    const m = controller()
    expect(word(m, channel(0) + CONTROL)).toBe(0x0c489000)
  })
})
