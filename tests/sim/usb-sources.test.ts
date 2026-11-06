/**
 * The Computer tab's list for a board's own USB (`serialSources`): a CDC port per function once the
 * PC has enumerated the device, kept greyed while it is gone; while there is no present port, one
 * entry for the device that says what the PC sees — not running, unplugged, nothing on D+, a failed
 * enumeration in Device Manager's words.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { PortNamer, serialSources } from "@/components/computer/sources"
import type { UsbStatus } from "@/sim/core-host"
import type { PortStatus } from "@/sim/loop"

function bench() {
  const b = builder(GRID)
  const u = b.place("weact-blackpill-f411", 0, 0)
  return { doc: b.doc, u }
}

const status = (s: Partial<UsbStatus>): UsbStatus => ({ state: "detached", pulledUp: false, device: null, failure: null, problems: [], ...s })
const cdcPort = (board: string, plugged: boolean): PortStatus => ({
  board,
  chip: "USB CDC",
  plugged,
  open: false,
  dtr: false,
  rts: false,
  resets: false,
  baud: 115200,
  frame: "8N1",
  text: "",
  framingErrors: 0,
  parityErrors: 0,
  breaks: 0,
  openedAt: 0,
  line: { listen: [], drive: [] },
  usb: { fn: 0, vid: 0x0483, pid: 0x5740, product: "STM32 Virtual ComPort", manufacturer: "STMicroelectronics", serial: null },
})

describe("Computer sources for a board's own USB", () => {
  it("not running: one USB entry, cable in, nothing to say yet", () => {
    const { doc } = bench()
    const list = serialSources(doc, {}, new Map(), new PortNamer())
    expect(list.map((s) => [s.kind, s.name, s.plugged, s.usb?.title])).toEqual([["usb", "USB", true, "not running"]])
  })

  it("the cable out on the bench: unplugged", () => {
    const { doc, u } = bench()
    doc.parts[partKey(u.id, "USB")] = { on: false }
    const list = serialSources(doc, {}, new Map(), new PortNamer(), () => status({ state: "unpowered" }))
    expect(list.map((s) => [s.kind, s.plugged, s.usb?.title])).toEqual([["usb", false, "unplugged"]])
  })

  it("a failed enumeration in Device Manager's words, without the code", () => {
    const { doc, u } = bench()
    const failure = { linux: "device descriptor read/64, error -71", windows: "Unknown USB Device (Device Descriptor Request Failed) — Code 43" }
    const list = serialSources(doc, {}, new Map(), new PortNamer(), (o) => (o === u.id ? status({ state: "failed", failure }) : undefined))
    expect(list[0].usb?.title).toBe("Unknown USB Device (Device Descriptor Request Failed)")
    expect(list[0].detail).toBe("WeAct Black Pill F411 · Unknown USB Device (Device Descriptor Request Failed)")
  })

  it("enumerated: the device as Device Manager lists it, then its CDC port named COMn", () => {
    const { doc, u } = bench()
    const id = `${u.id}:USB:0`
    const device = { address: 1, vid: 0x0483, pid: 0x5740, bcdDevice: 0x200, bcdUSB: 0x200, maxPacket0: 64, manufacturer: "STMicroelectronics", product: "STM32 Virtual ComPort", serial: null, configuration: 1, powerMa: 100, selfPowered: false, functions: [], warnings: [] }
    const cdc = { kind: "cdc" as const, fn: 0, comm: 0, data: 1, name: "STM32 Virtual ComPort", in: { bEndpointAddress: 0x81, bmAttributes: 2, wMaxPacketSize: 64, bInterval: 0 }, out: { bEndpointAddress: 1, bmAttributes: 2, wMaxPacketSize: 64, bInterval: 0 }, notify: null }
    const list = serialSources(doc, { [id]: cdcPort(u.id, true) }, new Map(), new PortNamer(), () => status({ state: "configured", device: { ...device, functions: [cdc] } }))
    expect(list.map((s) => [s.id, s.kind, s.name, s.detail])).toEqual([
      [`${u.id}:USB`, "usb", "USB", "WeAct Black Pill F411 · STM32 Virtual ComPort · CDC serial"],
      [id, "port", "COM3", "STM32 Virtual ComPort · USB CDC"],
    ])
  })

  it("the device gone with the cable: the device entry and the port stay, greyed", () => {
    const { doc, u } = bench()
    doc.parts[partKey(u.id, "USB")] = { on: false }
    const id = `${u.id}:USB:0`
    const list = serialSources(doc, { [id]: cdcPort(u.id, false) }, new Map(), new PortNamer(), () => status({ state: "unpowered" }))
    expect(list.map((s) => [s.kind, s.plugged])).toEqual([
      ["usb", false],
      ["port", false],
    ])
  })

  it("reflashed with firmware that fails: the old port greyed and the device entry with the failure", () => {
    const { doc, u } = bench()
    const id = `${u.id}:USB:0`
    const list = serialSources(doc, { [id]: cdcPort(u.id, false) }, new Map(), new PortNamer(), () => status({ state: "failed", failure: { linux: "x", windows: "Unknown USB Device (Set Address Failed) — Code 43" } }))
    expect(list.map((s) => [s.kind, s.plugged, s.usb?.title])).toEqual([
      ["usb", true, "Unknown USB Device (Set Address Failed)"],
      ["port", false, "STM32 Virtual ComPort"],
    ])
  })
})
