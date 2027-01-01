import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { Bl616 } from "@/mcu/bl616/mcu"
import type { Pid, UsbEvent } from "@/usb/host"
import { idleChip, put, run, word } from "../lib/bl616"

const USB = 0x20072000
const PDS_USB = 0x2000e500
const PDS_PHY = 0x2000e504
const GATES = 0x20000584
const RAM = 0x62fd0000
const OTG = USB + 0x80
const DEVICE = USB + 0x100
const ADDRESS = USB + 0x104
const FRAME = USB + 0x10c
const PHY = USB + 0x114
const CX = USB + 0x120
const GROUPS = USB + 0x140
const CX_EVENTS = USB + 0x144
const FIFO_EVENTS = USB + 0x148
const BUS_EVENTS = USB + 0x14c
const GOT_EMPTY = USB + 0x150
const SENT_EMPTY = USB + 0x154
const IN1 = USB + 0x160
const OUT1 = USB + 0x180
const BYTES0 = USB + 0x1b0
const DMA_FIFO = USB + 0x1c0
const DMA_CONTROL = USB + 0x1c8
const DMA_ADDRESS = USB + 0x1cc
const CX_PORT = USB + 0x1d0
const VDMA_CX = USB + 0x300
const VDMA_F0 = USB + 0x308
const VDMA_DONE = USB + 0x328
const VDMA_ON = USB + 0x330

const SETUP = 1
const COMMAND_END = 8
const RESET = 1
const SUSPEND = 2
const RESUME = 4
const DONE = 1
const STALL = 4
const EMPTY = 0x20
const EP_STALL = 1 << 11
const EP_RESTART = 1 << 12
const SEND_EMPTY = 1 << 15
const FULL_SPEED = 0x200
const ENABLED = 0x24
const BULK = 2
const DOUBLE = 1 << 2
const FIFO_ON = 1 << 5
const TO_FIFO = 2
const START = 1

const bytes = (...v: number[]) => Uint8Array.from(v)
const counted = (n: number) => Uint8Array.from({ length: n }, (_, i) => i & 255)
const GET_DEVICE = bytes(0x80, 6, 0, 1, 0, 0, 18, 0)
const file = () => {
  const b = readFileSync(join(import.meta.dirname, "..", "data", "m0s", "m0s_usb_cdc.bin"))
  return Uint8Array.from(b).buffer
}
const fill = (m: Bl616, data: Uint8Array, at = RAM) => data.forEach((b, n) => m.write(at + n, b, 1))
const taken = (m: Bl616, n: number, at = RAM) => Uint8Array.from({ length: n }, (_, i) => m.read(at + i, 1))

/** The controller as bflb_usb_phy_init and usb_dc_init leave it. */
function powered(mode = FULL_SPEED) {
  const m = idleChip()
  put(m, GATES, word(m, GATES) | (1 << 13))
  put(m, PDS_PHY, 0x41)
  put(m, PDS_USB, 0x20)
  put(m, PDS_USB, 0x22)
  run(m, 3e-3)
  put(m, PDS_USB, 0x23)
  put(m, DEVICE, ENABLED | mode)
  put(m, VDMA_ON, 1)
  put(m, PHY, 0)
  return m
}
function onBus(mode = FULL_SPEED) {
  const m = powered(mode)
  m.setVbus(true)
  m.usb.busReset(true)
  run(m, 0.01)
  m.usb.busReset(false)
  return m
}
/** Endpoint 1 both ways on FIFO 0. */
function configured(blocks = 0, size = 64) {
  const m = onBus()
  put(m, USB + 0x1a0, 0xffffff00)
  put(m, USB + 0x1a8, 0x0f0f0f21)
  put(m, USB + 0x1ac, FIFO_ON | BULK | blocks)
  put(m, IN1, size)
  put(m, OUT1, size)
  put(m, ADDRESS, 0x80 | 7)
  return m
}
function vdma(m: Bl616, channel: number, length: number, direction: number, at = RAM) {
  put(m, channel + 4, at)
  put(m, channel, (length << 8) | direction | START)
  run(m, 2e-5)
}
const left = (m: Bl616, channel: number) => (word(m, channel) >>> 8) & 0x1ffff

describe("bl616 usb device", () => {
  it("pulls D+ up once the PHY is powered, clocked for 1.2 ms, enabled and plugged (bflb_usb_v2.c, bflb_usb_phy_init)", () => {
    const m = powered()
    expect(m.usb.attached()).toBe(true)
    put(m, PHY, 1)
    expect(m.usb.attached()).toBe(false)
    put(m, PHY, 0)
    put(m, PDS_PHY, 0x01)
    expect(m.usb.attached()).toBe(false)
    put(m, PDS_PHY, 0x41)
    run(m, 1.1e-3)
    expect(m.usb.attached()).toBe(false)
    run(m, 0.2e-3)
    expect(m.usb.attached()).toBe(true)
  })

  it("tells of a bus reset, forgets its address and counts frames of a millisecond (usb_v2_reg.h, DEV_ISG2, DEV_SFN)", () => {
    const m = onBus()
    expect(word(m, BUS_EVENTS) & RESET).toBe(RESET)
    put(m, BUS_EVENTS, RESET)
    expect(word(m, BUS_EVENTS) & RESET).toBe(0)
    put(m, ADDRESS, 7)
    run(m, 2.5e-3)
    expect(word(m, FRAME)).toBe(2)
    m.usb.busReset(true)
    run(m, 0.01)
    expect(word(m, ADDRESS)).toBe(0)
  })

  it("chirps to high speed unless forced to full, and counts microframes (USB 2.0, §7.1.7.5)", () => {
    const full = onBus()
    expect([full.usb.highSpeed(), (word(full, OTG) >>> 22) & 3]).toEqual([false, 0])
    const high = onBus(0)
    expect([high.usb.highSpeed(), (word(high, OTG) >>> 22) & 3, word(high, DEVICE) & 0x40]).toEqual([true, 2, 0x40])
    run(high, 1.3e-3)
    expect(word(high, FRAME)).toBe(1 | (2 << 11))
  })

  it("hands over a SETUP packet by its DMA or its port, and then drops the flag (bflb_usb_v2.c, USBD_IRQHandler)", () => {
    const m = onBus()
    expect(m.usb.setup(0, GET_DEVICE)).toBe("ack")
    expect([word(m, CX_EVENTS) & SETUP, word(m, GROUPS) & 1]).toEqual([SETUP, 1])
    vdma(m, VDMA_CX, 8, 0)
    expect(taken(m, 8)).toEqual(GET_DEVICE)
    expect([word(m, VDMA_CX) & START, word(m, VDMA_DONE), word(m, CX_EVENTS) & SETUP]).toEqual([0, 1, 0])
    put(m, VDMA_DONE, 1)
    expect(word(m, VDMA_DONE)).toBe(0)
    m.usb.setup(0, GET_DEVICE)
    put(m, DMA_FIFO, 16)
    expect([word(m, CX_PORT), word(m, CX_PORT)]).toEqual([0x01000680, 0x00120000])
    expect(m.usb.setup(5, GET_DEVICE)).toBe("error")
  })

  it("sends a control read in 64-byte packets, a last empty one, and ends with the status stage (USB 2.0, §8.5.3)", () => {
    const m = onBus()
    m.usb.setup(0, bytes(0x80, 6, 0, 2, 0, 0, 255, 0))
    vdma(m, VDMA_CX, 8, 0)
    expect(m.usb.inToken(0, 0)).toEqual({ kind: "nak" })
    fill(m, counted(128))
    vdma(m, VDMA_CX, 128, TO_FIFO)
    expect([left(m, VDMA_CX), word(m, CX) & EMPTY]).toEqual([64, 0])
    expect(m.usb.inToken(0, 0)).toEqual({ kind: "data", data: counted(64), pid: 1 })
    run(m, 1e-5)
    expect(left(m, VDMA_CX)).toBe(0)
    expect(m.usb.inToken(0, 0)).toEqual({ kind: "data", data: counted(128).slice(64), pid: 0 })
    expect(m.usb.inToken(0, 0)).toEqual({ kind: "nak" })
    expect(m.usb.outToken(0, 0, bytes(), 1)).toBe("nak")
    put(m, CX, DONE)
    expect(m.usb.inToken(0, 0)).toEqual({ kind: "data", data: bytes(), pid: 1 })
    expect(m.usb.outToken(0, 0, bytes(), 1)).toBe("ack")
    expect(word(m, CX_EVENTS) & COMMAND_END).toBe(COMMAND_END)
  })

  it("takes a control write into memory, and refuses a second packet until the first is read (USB 2.0, §8.5.3)", () => {
    const m = onBus()
    m.usb.setup(0, bytes(0x21, 0x20, 0, 0, 0, 0, 71, 0))
    expect(m.usb.outToken(0, 0, counted(64), 1)).toBe("nak")
    vdma(m, VDMA_CX, 8, 0)
    expect(m.usb.outToken(0, 0, counted(64), 1)).toBe("ack")
    expect(m.usb.outToken(0, 0, bytes(1, 2, 3, 4, 5, 6, 7), 0)).toBe("nak")
    vdma(m, VDMA_CX, 64, 0)
    expect(taken(m, 64)).toEqual(counted(64))
    expect(m.usb.outToken(0, 0, bytes(1, 2, 3, 4, 5, 6, 7), 0)).toBe("ack")
    vdma(m, VDMA_CX, 64, 0)
    expect([left(m, VDMA_CX), word(m, VDMA_CX) & START]).toEqual([57, 0])
    put(m, CX, DONE)
    expect(m.usb.inToken(0, 0)).toEqual({ kind: "data", data: bytes(), pid: 1 })
  })

  it("takes a new address only after the status stage (USB 2.0, §9.4.6)", () => {
    const m = onBus()
    m.usb.setup(0, bytes(0, 5, 7, 0, 0, 0, 0, 0))
    vdma(m, VDMA_CX, 8, 0)
    put(m, ADDRESS, 7)
    expect(m.usb.inToken(7, 0)).toEqual({ kind: "error" })
    put(m, CX, DONE)
    expect(m.usb.inToken(0, 0)).toEqual({ kind: "data", data: bytes(), pid: 1 })
    expect([m.usb.setup(0, GET_DEVICE), m.usb.setup(7, GET_DEVICE)]).toEqual(["error", "ack"])
  })

  it("ignores control transfers after an OUT request stalled without CX_DONE (bflb_usb_v2.c, usbd_ep_set_stall)", () => {
    const refused = (answer: number) => {
      const m = onBus()
      m.usb.setup(0, bytes(0x21, 0x0a, 0, 0, 0, 0, 0, 0))
      vdma(m, VDMA_CX, 8, 0)
      put(m, CX, answer)
      return m
    }
    const right = refused(STALL | DONE)
    expect([right.usb.inToken(0, 0).kind, right.usb.setup(0, GET_DEVICE), word(right, CX) & STALL]).toEqual(["stall", "ack", 0])
    const wrong = refused(STALL)
    expect([wrong.usb.inToken(0, 0).kind, wrong.usb.setup(0, GET_DEVICE)]).toEqual(["stall", "error"])
    wrong.usb.busReset(true)
    run(wrong, 0.01)
    wrong.usb.busReset(false)
    expect(wrong.usb.setup(0, GET_DEVICE)).toBe("ack")
  })

  it("cuts an IN transfer into packets that take turns between DATA0 and DATA1 (usb_v2_reg.h, DEV_INMPS1, VDMA_F0PS1)", () => {
    const m = configured()
    expect(m.usb.inToken(7, 1)).toEqual({ kind: "nak" })
    fill(m, counted(100))
    vdma(m, VDMA_F0, 100, TO_FIFO)
    expect([left(m, VDMA_F0), word(m, VDMA_DONE)]).toEqual([36, 0])
    expect(m.usb.inToken(7, 1)).toEqual({ kind: "data", data: counted(64), pid: 0 })
    run(m, 1e-5)
    expect([left(m, VDMA_F0), word(m, VDMA_DONE)]).toEqual([0, 2])
    expect(m.usb.inToken(7, 1)).toEqual({ kind: "data", data: counted(100).slice(64), pid: 1 })
    expect(m.usb.inToken(7, 1)).toEqual({ kind: "nak" })
    expect(m.usb.inToken(7, 2)).toEqual({ kind: "error" })
  })

  it("ends an OUT transfer at a short packet and leaves the count of what did not come (bflb_usb_vdma_get_remain_size)", () => {
    const m = configured()
    vdma(m, VDMA_F0, 512, 0)
    expect(m.usb.outToken(7, 1, counted(64), 0)).toBe("ack")
    run(m, 1e-5)
    expect([left(m, VDMA_F0), word(m, VDMA_F0) & START]).toEqual([448, START])
    expect(m.usb.outToken(7, 1, bytes(9, 8, 7), 0)).toBe("ack")
    expect(m.usb.outToken(7, 1, bytes(9, 8, 7), 1)).toBe("ack")
    run(m, 1e-5)
    expect([left(m, VDMA_F0), word(m, VDMA_F0) & START, word(m, VDMA_DONE)]).toEqual([445, 0, 2])
    expect(taken(m, 67)).toEqual(Uint8Array.from([...counted(64), 9, 8, 7]))
  })

  it("holds one packet in a single FIFO and two in a double one (usb_v2_reg.h, DEV_FCFG BLKNO)", () => {
    const accepted = (blocks: number) => {
      const m = configured(blocks)
      return [0, 1, 0].map((pid) => m.usb.outToken(7, 1, counted(64), pid as Pid))
    }
    expect(accepted(0)).toEqual(["ack", "nak", "ack"])
    expect(accepted(DOUBLE)).toEqual(["ack", "ack", "nak"])
    const m = configured(DOUBLE)
    m.usb.outToken(7, 1, counted(64), 0)
    m.usb.outToken(7, 1, bytes(1), 1)
    expect([word(m, BYTES0), word(m, FIFO_EVENTS) & 3]).toEqual([64, 1])
    vdma(m, VDMA_F0, 64, 0)
    expect([word(m, BYTES0), word(m, FIFO_EVENTS) & 3]).toEqual([1, 3])
    put(m, BYTES0, 1 << 12)
    expect([word(m, BYTES0), word(m, BYTES0) >>> 12, (word(m, CX) >>> 8) & 1]).toEqual([0, 0, 1])
  })

  it("sends and reports empty packets apart from the FIFO (usb_v2_reg.h, DEV_TXZ, DEV_RXZ)", () => {
    const m = configured()
    put(m, IN1, 64 | SEND_EMPTY)
    expect(m.usb.inToken(7, 1)).toEqual({ kind: "data", data: bytes(), pid: 0 })
    expect([word(m, SENT_EMPTY), word(m, BUS_EVENTS) & 0x60, word(m, IN1)]).toEqual([1, 0x20, 64])
    expect(m.usb.inToken(7, 1)).toEqual({ kind: "nak" })
    expect(m.usb.outToken(7, 1, bytes(), 0)).toBe("ack")
    expect([word(m, GOT_EMPTY), word(m, BUS_EVENTS) & 0x60]).toEqual([1, 0x60])
    put(m, SENT_EMPTY, 1)
    put(m, GOT_EMPTY, 1)
    put(m, BUS_EVENTS, 0x60)
    expect([word(m, SENT_EMPTY), word(m, GOT_EMPTY), word(m, BUS_EVENTS) & 0x60]).toEqual([0, 0, 0])
  })

  it("stalls an endpoint while told to, and restarts its toggle on request (usb_v2_reg.h, STL_IEP1, RSTG_IEP1)", () => {
    const m = configured()
    vdma(m, VDMA_F0, 3, TO_FIFO)
    m.usb.inToken(7, 1)
    put(m, IN1, 64 | EP_STALL)
    expect(m.usb.inToken(7, 1)).toEqual({ kind: "stall" })
    put(m, OUT1, 64 | EP_STALL)
    expect(m.usb.outToken(7, 1, bytes(1), 0)).toBe("stall")
    put(m, IN1, 64 | EP_RESTART)
    put(m, IN1, 64)
    vdma(m, VDMA_F0, 3, TO_FIFO)
    expect(m.usb.inToken(7, 1)).toMatchObject({ kind: "data", pid: 0 })
  })

  it("flags a transfer from where there is no memory (usb_v2_reg.h, DEV_ISG3 VDMA_ERROR_F0)", () => {
    const m = configured()
    vdma(m, VDMA_F0, 8, TO_FIFO, 0x10000000)
    expect([word(m, VDMA_DONE), word(m, VDMA_F0) & START]).toEqual([1 << 17, 0])
  })

  it("moves data by the shared DMA of the FOTG210 too (U-Boot, drivers/usb/gadget/fotg210.c, fotg210_dma)", () => {
    const m = configured()
    fill(m, bytes(1, 2, 3))
    put(m, DMA_ADDRESS, RAM)
    put(m, DMA_FIFO, 1)
    put(m, DMA_CONTROL, (3 << 8) | TO_FIFO | START)
    run(m, 1e-5)
    expect(word(m, BUS_EVENTS) & 0x180).toBe(0x80)
    expect(m.usb.inToken(7, 1)).toEqual({ kind: "data", data: bytes(1, 2, 3), pid: 0 })
  })

  it("suspends after 3 ms without the bus and hears it resume (USB 2.0, §7.1.7.6)", () => {
    const m = onBus()
    put(m, BUS_EVENTS, 0x7ff)
    m.usb.busPower("suspend")
    run(m, 2.9e-3)
    expect(word(m, BUS_EVENTS) & SUSPEND).toBe(0)
    run(m, 0.2e-3)
    expect(word(m, BUS_EVENTS) & (SUSPEND | RESUME)).toBe(SUSPEND)
    put(m, BUS_EVENTS, SUSPEND)
    m.usb.busPower("resume")
    m.usb.busPower("active")
    expect(word(m, BUS_EVENTS) & (SUSPEND | RESUME)).toBe(RESUME)
  })

  it("says that host mode is not modelled (bflb_usb_v2.c, usb_hc_low_level_init)", () => {
    const m = powered()
    expect(m.limitations.has("USB host mode")).toBe(false)
    put(m, PDS_USB, 0x03)
    expect(m.limitations.has("USB host mode")).toBe(true)
    expect(m.usb.attached()).toBe(false)
  })
})

/** `ori a4, a4, 512`: usb_dc_init setting FORCE_FS; without it the immediate is 0. */
const HIGH_SPEED = { find: [0x13, 0x67, 0x07, 0x20], put: [0x13, 0x67, 0x07, 0x00] }
/** The configuration descriptor's bmAttributes with remote wakeup (USB 2.0, table 9-10). */
const WAKES = { find: [9, 2, 75, 0, 2, 1, 0, 0x80], put: [9, 2, 75, 0, 2, 1, 0, 0xa0] }

function plugged(...changes: { find: number[]; put: number[] }[]) {
  const m = new Bl616()
  const image = file()
  const code = new Uint8Array(image)
  for (const c of changes) code.set(c.put, code.findIndex((_, n) => c.find.every((b, k) => code[n + k] === b)))
  m.load(image, "m0s_usb_cdc.bin")
  const coding = { baud: 115200, stopBits: 0, parity: 0, dataBits: 8 } as const
  const plug = (on: boolean) => {
    m.setVbus(on)
    m.usbCommand({ kind: "vbus", on })
  }
  const until = (seconds: number, wanted: (e: UsbEvent) => boolean) => {
    const seen: UsbEvent[] = []
    const end = m.time + seconds
    while (m.time < end && !seen.some(wanted)) {
      run(m, 1e-3)
      seen.push(...m.usbHost.events.splice(0))
    }
    return seen
  }
  const enumerated = () => {
    const found = until(1, (e) => e.kind === "enumerated").find((e) => e.kind === "enumerated")
    if (!found) throw new Error(m.usbHost.transcript.join("\n"))
    return found.device
  }
  const hear = (seconds: number, length: number) => {
    const end = m.time + seconds
    let heard = ""
    while (m.time < end && heard.length < length) for (const e of until(1e-3, () => false)) if (e.kind === "cdc") heard += new TextDecoder().decode(e.data)
    return heard
  }
  const open = (dtr: boolean) => {
    m.usbCommand({ kind: "cdc-open", fn: 0, dtr, rts: dtr, coding })
    until(0.15, () => false)
  }
  const echo = (text: string) => {
    m.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode(text) })
    return hear(0.1, text.length)
  }
  plug(true)
  return { m, plug, enumerated, hear, open, echo }
}
const LONG = Array.from({ length: 1000 }, (_, n) => String.fromCharCode(33 + (n % 90))).join("")

describe("bl616 usb firmware", () => {
  it("enumerates as a serial port, greets, echoes, and does so again after a replug (cdc_acm_template.c)", () => {
    const pc = plugged()
    expect(pc.enumerated()).toMatchObject({ speed: "full", vid: 0xffff, pid: 0xffff, manufacturer: "CherryUSB", product: "CherryUSB_CDC_DEMO", serial: "2022123456" })
    pc.open(false)
    expect(pc.hear(2.5, 75)).toBe("Hello, this is the ACM test, enabling DTR to enter the loopback test mode\r\n")
    pc.m.usbCommand({ kind: "cdc-lines", fn: 0, dtr: true, rts: true })
    pc.hear(0.15, 1)
    expect(pc.echo("hello from the PC")).toBe("hello from the PC")
    expect(pc.echo(LONG)).toBe(LONG)
    pc.plug(false)
    pc.hear(0.05, 1)
    pc.plug(true)
    expect(pc.enumerated().address).toBe(2)
    pc.open(true)
    expect(pc.echo("again")).toBe("again")
    expect([...pc.m.limitations.keys()]).toEqual([])
  })

  it("runs at 480 Mbit/s once it no longer forces full speed, and echoes after a suspend (bflb_usb_v2.c, FORCE_FS)", () => {
    const pc = plugged(HIGH_SPEED)
    expect(pc.enumerated()).toMatchObject({ speed: "high", product: "CherryUSB_CDC_DEMO" })
    pc.open(true)
    expect(pc.echo(LONG)).toBe(LONG)
    pc.m.usbCommand({ kind: "suspend", on: true })
    pc.hear(0.05, 1)
    expect(pc.m.usbHost.suspended).toBe(true)
    pc.m.usbCommand({ kind: "suspend", on: false })
    pc.hear(0.2, 1)
    pc.m.usbCommand({ kind: "cdc-lines", fn: 0, dtr: true, rts: true })
    pc.hear(0.15, 1)
    expect(pc.echo("awake")).toBe("awake")
  })
  it("wakes the PC when it was told it may (USB 2.0, §7.1.7.7; bflb_usb_v2.c, usbd_set_remote_wakeup)", () => {
    const pc = plugged(WAKES)
    pc.enumerated()
    pc.open(true)
    pc.m.usbCommand({ kind: "suspend", on: true })
    pc.hear(0.05, 1)
    expect(pc.m.usbHost.transcript.join("\n")).toContain("SET_FEATURE 1")
    put(pc.m, PDS_USB, word(pc.m, PDS_USB) | 4)
    expect(pc.m.usbHost.suspended).toBe(true)
    put(pc.m, PDS_USB, word(pc.m, PDS_USB) & ~4)
    put(pc.m, DEVICE, word(pc.m, DEVICE) | 1)
    put(pc.m, PDS_USB, word(pc.m, PDS_USB) | 4)
    expect(pc.m.usbHost.suspended).toBe(false)
    pc.hear(0.05, 1)
    expect(pc.m.usbHost.transcript.at(-1)).toContain("CLEAR_FEATURE 1")
  })
})
