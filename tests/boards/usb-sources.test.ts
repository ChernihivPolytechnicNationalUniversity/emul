/**
 * The Computer tab's list for a board's own USB (`serialSources`): a CDC port per function once the
 * PC has enumerated the device, kept greyed while it is gone; while there is no present port, one
 * entry for the device that says what the PC sees — not running, unplugged, nothing on D+, a failed
 * enumeration in Device Manager's words. A board with two connectors lists both, each on its own
 * cable, and its badges on the field sit at the end of the cable each port comes through.
 */
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID, objectLocalPoint } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, type Point } from "@/schematic/types"
import { PortBadges } from "@/components/computer/PortBadges"
import { PortNamer, serialSources } from "@/components/computer/sources"
import { UsbDevicePane } from "@/components/computer/UsbDevicePane"
import type { UsbStatus } from "@/sim/core-host"
import type { PortStatus } from "@/sim/loop"

function bench(def = "weact-blackpill-f411") {
  const b = builder(GRID)
  const u = b.place(def, 0, 0)
  return { doc: b.doc, u }
}

const status = (s: Partial<UsbStatus>): UsbStatus => ({ state: "detached", pulledUp: false, device: null, failure: null, problems: [], ...s })
const device = { address: 1, vid: 0x0483, pid: 0x5740, bcdDevice: 0x200, bcdUSB: 0x200, maxPacket0: 64, manufacturer: "STMicroelectronics", product: "STM32 Virtual ComPort", serial: null, configuration: 1, powerMa: 100, selfPowered: false, functions: [], warnings: [] }
const cdc = { kind: "cdc" as const, fn: 0, comm: 0, data: 1, name: "STM32 Virtual ComPort", in: { bEndpointAddress: 0x81, bmAttributes: 2, wMaxPacketSize: 64, bInterval: 0 }, out: { bEndpointAddress: 1, bmAttributes: 2, wMaxPacketSize: 64, bInterval: 0 }, notify: null }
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

describe("usb-sources of a board with its own USB", () => {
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

  it("with D+ left down, says how a program on this chip starts its USB", () => {
    const advice = (def: string) => {
      const [source] = serialSources(bench(def).doc, {}, new Map(), new PortNamer(), () => status({}))
      return renderToStaticMarkup(React.createElement(UsbDevicePane, { source, onLocate: () => {} }))
    }
    expect(advice("weact-blackpill-f411")).toContain("PA11/PA12")
    expect(advice("pico-2")).toContain("stdio_init_all")
    expect(advice("pico-2")).not.toMatch(/OTG|PA11/)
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

describe("usb-sources of a Nucleo-F429ZI: the ST-LINK's port on CN1 and the chip's own on CN13", () => {
  it("as shipped: the VCP on CN1's cable, the USB device unplugged (CN13 has no cable in)", () => {
    const { doc, u } = bench("nucleo-f429zi")
    const list = serialSources(doc, {}, new Map(), new PortNamer())
    expect(list.map((s) => [s.id, s.kind, s.plugged, s.usb?.title])).toEqual([
      [`${u.id}:CN13`, "usb", false, "unplugged"],
      [`${u.id}:VCP-RX`, "port", true, undefined],
    ])
    expect(list[1].detail).toBe("Nucleo-F429ZI · ST-LINK")
  })

  it("CN13 enumerated: the device and its CDC port, and the ST-LINK's as another COM port", () => {
    const { doc, u } = bench("nucleo-f429zi")
    doc.parts[partKey(u.id, "CN13")] = { on: true }
    const id = `${u.id}:CN13:0`
    const list = serialSources(doc, { [id]: cdcPort(u.id, true) }, new Map(), new PortNamer(), () => status({ state: "configured", device: { ...device, selfPowered: true, functions: [cdc] } }))
    expect(list.map((s) => [s.id, s.kind, s.name, s.detail, s.plugged])).toEqual([
      [`${u.id}:CN13`, "usb", "USB", "Nucleo-F429ZI · STM32 Virtual ComPort · CDC serial", true],
      [id, "port", "COM3", "STM32 Virtual ComPort · USB CDC", true],
      [`${u.id}:VCP-RX`, "port", "COM4", "Nucleo-F429ZI · ST-LINK", true],
    ])
  })

  it("CN1 out with CN13 in: the VCP greyed with the ST-LINK's cable, CN13's device still on its own", () => {
    const { doc, u } = bench("nucleo-f429zi")
    doc.parts[partKey(u.id, "USB")] = { on: false }
    doc.parts[partKey(u.id, "CN13")] = { on: true }
    const list = serialSources(doc, {}, new Map(), new PortNamer(), () => status({ state: "detached" }))
    expect(list.map((s) => [s.id, s.plugged])).toEqual([
      [`${u.id}:CN13`, true],
      [`${u.id}:VCP-RX`, false],
    ])
  })

  it("badges: the native CDC port's on CN13 at the bottom edge, the VCP's on CN1 at the top", () => {
    const { doc, u } = bench("nucleo-f429zi")
    doc.parts[partKey(u.id, "CN13")] = { on: true }
    const id = `${u.id}:CN13:0`
    const sources = serialSources(doc, { [id]: cdcPort(u.id, true) }, new Map(), new PortNamer(), () => status({ state: "configured", device: { ...device, selfPowered: true, functions: [cdc] } }))
    const html = renderToStaticMarkup(React.createElement(PortBadges, { sources, objects: doc.objects, grid: GRID, scale: 1, unread: () => ({ rows: 0, faults: 0 }), onOpen: () => {} }))
    const at = (source: string): Point => {
      const m = new RegExp(`data-port-badge="${source}"[^>]*style="left:([-\\d.]+)px;top:([-\\d.]+)px`).exec(html)
      expect(m, `a badge for ${source}`).not.toBeNull()
      return { x: Number(m![1]), y: Number(m![2]) }
    }
    const obj = doc.objects.find((o) => o.id === u.id)!
    const def = getDef(obj.def)!
    const connector = (part: string) => {
      const p = def.parts.find((q) => q.id === part)!
      return objectLocalPoint(obj, def, { x: p.x, y: p.y }, GRID)
    }
    const near = (badge: Point, part: string) => Math.hypot(badge.x - connector(part).x, badge.y - connector(part).y) / GRID
    const cdcBadge = at(id)
    const vcpBadge = at(`${u.id}:VCP-RX`)
    expect.soft(near(cdcBadge, "CN13"), "CDC port by CN13").toBeLessThan(near(cdcBadge, "USB"))
    expect.soft(near(cdcBadge, "CN13"), "at the end of its cable").toBeLessThan(10)
    expect.soft(near(vcpBadge, "USB"), "VCP by CN1").toBeLessThan(near(vcpBadge, "CN13"))
    expect.soft(near(vcpBadge, "USB"), "at the end of its cable").toBeLessThan(10)
    expect.soft(html, "the device itself has its CDC port to show: no badge of its own").not.toContain(`data-port-badge="${u.id}:CN13"`)
  })
})
