import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { Rp2350 } from "@/mcu/rp2350/mcu"
import type { UsbEvent } from "@/usb/host"
import { CLOCKS, idleChip, put, run, word } from "../lib/rp2350"

const USB = 0x50110000
const DPRAM = 0x50100000
const MAIN_CTRL = USB + 0x40
const SOF_RD = USB + 0x48
const SIE_CTRL = USB + 0x4c
const SIE_STATUS = USB + 0x50
const BUFF_STATUS = USB + 0x58
const SHOULD_HANDLE = USB + 0x5c
const STALL_ARM = USB + 0x68
const MUXING = USB + 0x74
const POWER = USB + 0x78
const INTE = USB + 0x90
const INTS = USB + 0x98
const CLEAR = 0x3000
const FULL = 1 << 15
const DATA1 = 1 << 13
const STALL = 1 << 11
const AVAILABLE = 1 << 10
const BULK = 2 << 26
const ENABLED = 1 << 31
const DOUBLE = 1 << 30
const EACH = 1 << 29
const PAIR = 1 << 28
const SEQUENCE_ERROR = 31
const SETUP = 1 << 17
const RESET = 1 << 19
const ADDRESS = 7

const bytes = (...v: number[]) => Uint8Array.from(v)
const control = (ep: number, out = false) => DPRAM + 8 * ep + (out ? 4 : 0)
const buffer = (ep: number, out = false) => DPRAM + 0x80 + 8 * ep + (out ? 4 : 0)

function onBus() {
  const m = idleChip()
  put(m, CLOCKS + 0x60, 0x860)
  put(m, MUXING, 9)
  put(m, POWER, 0xc)
  put(m, MAIN_CTRL, 1)
  put(m, SIE_CTRL, (1 << 29) | (1 << 16))
  m.setVbus(true)
  m.usb.busReset(true)
  m.usb.busReset(false)
  put(m, USB, ADDRESS)
  return m
}

describe("rp2350 usb device", () => {
  it("tells of a bus reset and a SETUP packet, and files its eight bytes (RP2350 datasheet, §12.7.3.8.1)", () => {
    const m = onBus()
    expect(word(m, SIE_STATUS) & RESET).toBe(RESET)
    put(m, SIE_STATUS + CLEAR, RESET)
    put(m, INTE, 1 << 16)
    expect(m.usb.setup(ADDRESS, bytes(0x80, 6, 0, 1, 0, 0, 18, 0))).toBe("ack")
    expect([word(m, DPRAM), word(m, DPRAM + 4), word(m, INTS)]).toEqual([0x01000680, 0x00120000, 1 << 16])
    put(m, SIE_STATUS + CLEAR, SETUP)
    expect(word(m, SIE_STATUS) & (SETUP | RESET)).toBe(0)
    expect(m.usb.setup(ADDRESS + 1, bytes(0, 0, 0, 0, 0, 0, 0, 0))).toBe("error")
  })

  it("answers IN with NAK until a buffer is available, then with its data once (§12.7.3.8.2)", () => {
    const m = onBus()
    put(m, control(1), ENABLED | EACH | BULK | 0x180)
    put(m, DPRAM + 0x180, 0x04030201)
    put(m, buffer(1), FULL | DATA1 | 3)
    expect(m.usb.inToken(ADDRESS, 1)).toEqual({ kind: "nak" })
    put(m, buffer(1), FULL | DATA1 | AVAILABLE | 3)
    expect(m.usb.inToken(ADDRESS, 1)).toEqual({ kind: "data", data: bytes(1, 2, 3), pid: 1 })
    expect([word(m, buffer(1)), word(m, BUFF_STATUS)]).toEqual([DATA1 | 3, 1 << 2])
    expect(m.usb.inToken(ADDRESS, 1)).toEqual({ kind: "nak" })
    expect(m.usb.inToken(ADDRESS, 3)).toEqual({ kind: "error" })
  })

  it("files OUT data with its length and flags one with the wrong toggle (§12.7.3.8.3)", () => {
    const m = onBus()
    put(m, control(1, true), ENABLED | EACH | BULK | 0x1c0)
    put(m, buffer(1, true), AVAILABLE | 64)
    expect(m.usb.outToken(ADDRESS, 1, bytes(9, 8, 7), 0)).toBe("ack")
    expect([word(m, buffer(1, true)), word(m, DPRAM + 0x1c0) & 0xffffff]).toEqual([FULL | 3, 0x070809])
    expect(m.usb.outToken(ADDRESS, 1, bytes(1), 1)).toBe("nak")
    expect(word(m, SIE_STATUS) >>> SEQUENCE_ERROR).toBe(0)
    put(m, buffer(1, true), DATA1 | AVAILABLE | 64)
    m.usb.outToken(ADDRESS, 1, bytes(5), 0)
    expect(word(m, SIE_STATUS) >>> SEQUENCE_ERROR).toBe(1)
    expect(word(m, buffer(1, true)) & FULL).toBe(0)
  })

  it("stalls an endpoint by its buffer, and endpoint 0 only when armed (§12.7.3.7.4)", () => {
    const m = onBus()
    put(m, control(1), ENABLED | EACH | BULK | 0x180)
    put(m, buffer(1), STALL)
    expect(m.usb.inToken(ADDRESS, 1)).toEqual({ kind: "stall" })
    put(m, buffer(0), STALL)
    expect(m.usb.inToken(ADDRESS, 0)).toEqual({ kind: "nak" })
    put(m, STALL_ARM, 1)
    expect(m.usb.inToken(ADDRESS, 0)).toEqual({ kind: "stall" })
    m.usb.setup(ADDRESS, bytes(0x80, 6, 0, 1, 0, 0, 18, 0))
    expect(word(m, STALL_ARM)).toBe(0)
  })

  it("takes the two buffers of a double-buffered endpoint in turn (§12.7.3.7.3)", () => {
    const filled = (interrupts: number) => {
      const m = onBus()
      put(m, control(2), ENABLED | DOUBLE | interrupts | BULK | 0x200)
      put(m, DPRAM + 0x200, 0xaa)
      put(m, DPRAM + 0x240, 0xbb)
      put(m, buffer(2), ((FULL | DATA1 | AVAILABLE | 1) << 16) | FULL | AVAILABLE | 1)
      return m
    }
    const m = filled(EACH)
    expect(m.usb.inToken(ADDRESS, 2)).toEqual({ kind: "data", data: bytes(0xaa), pid: 0 })
    expect([word(m, BUFF_STATUS), word(m, SHOULD_HANDLE)]).toEqual([1 << 4, 0])
    expect(m.usb.inToken(ADDRESS, 2)).toEqual({ kind: "data", data: bytes(0xbb), pid: 1 })
    expect(word(m, SHOULD_HANDLE)).toBe(1 << 4)
    const p = filled(PAIR)
    p.usb.inToken(ADDRESS, 2)
    expect(word(p, BUFF_STATUS)).toBe(0)
    p.usb.inToken(ADDRESS, 2)
    expect(word(p, BUFF_STATUS)).toBe(1 << 4)
  })

  it("counts frames of a millisecond from the reset on (table 1311, SOF_RD)", () => {
    const m = onBus()
    put(m, INTE, 1 << 17)
    run(m, 2.5e-3)
    expect(word(m, INTS)).toBe(1 << 17)
    expect(word(m, SOF_RD)).toBe(2)
    expect(word(m, INTS)).toBe(0)
  })
})

describe("rp2350 usb firmware", () => {
  it.each(["pico2", "pico2-arm"])("enumerates two serial ports, carries text both ways, and again after a replug (%s)", (built) => {
    const file = readFileSync(join(import.meta.dirname, "..", "data", built, "dev_multi_cdc.bin"))
    const m = new Rp2350()
    m.load(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer, "dev_multi_cdc.bin")
    const plug = (on: boolean) => {
      m.setVbus(on)
      m.usbCommand({ kind: "vbus", on })
    }
    const until = (seconds: number, wanted?: UsbEvent["kind"]) => {
      const seen: UsbEvent[] = []
      const end = m.time + seconds
      while (m.time < end && !seen.some((e) => e.kind === wanted)) {
        m.runUntil(m.time + 1e-3)
        seen.push(...m.usbHost.events.splice(0))
      }
      return seen
    }
    const text = (seen: UsbEvent[], fn: number) => new TextDecoder().decode(Uint8Array.from(seen.flatMap((e) => (e.kind === "cdc" && e.fn === fn ? [...e.data] : []))))
    const talk = (words: string) => {
      const found = until(4, "enumerated").find((e) => e.kind === "enumerated")!
      const ports = found.device.functions.filter((f) => f.kind === "cdc").map((f) => f.fn)
      for (const fn of ports) m.usbCommand({ kind: "cdc-open", fn, dtr: true, rts: true, coding: { baud: 115200, stopBits: 0, parity: 0, dataBits: 8 } })
      const first = until(0.05)
      m.usbCommand({ kind: "cdc-write", fn: ports[1], data: new TextEncoder().encode(words) })
      const seen = [...first, ...until(0.05)]
      return { ports: ports.length, log: text(seen, ports[0]), reply: text(seen, ports[1]) }
    }
    plug(true)
    const first = talk("abc")
    expect([first.ports, first.reply]).toEqual([2, "OK\r\n"])
    expect(first.log).toContain("Received on CDC 1: abc\r\n")
    plug(false)
    expect(until(0.05, "detached").map((e) => e.kind)).toContain("detached")
    plug(true)
    const second = talk("again")
    expect(second.reply).toBe("OK\r\n")
    expect(second.log).toContain("Received on CDC 1: again\r\n")
  })
})
