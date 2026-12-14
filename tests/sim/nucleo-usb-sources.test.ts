/**
 * The Computer tab for a NUCLEO-F429ZI with two USB connectors: CN1, the ST-LINK's, carries the
 * VCP bridge port; CN13, the STM32's own OTG FS, carries the device and its CDC port. The list has
 * both, each on its own cable (CN13 ships empty), and the badges on the field sit at the end of the cable
 * each one comes through.
 */
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PortBadges } from "@/components/computer/PortBadges"
import { PortNamer, serialSources } from "@/components/computer/sources"
import { builder } from "@/schematic/builder"
import { GRID, objectLocalPoint } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, type Point } from "@/schematic/types"
import type { UsbStatus } from "@/sim/core-host"
import type { PortStatus } from "@/sim/loop"

function bench() {
  const b = builder(GRID)
  const u = b.place("nucleo-f429zi", 0, 0)
  return { doc: b.doc, u }
}

const status = (s: Partial<UsbStatus>): UsbStatus => ({ state: "detached", pulledUp: false, device: null, failure: null, problems: [], ...s })
const device = { address: 1, vid: 0x0483, pid: 0x5740, bcdDevice: 0x200, bcdUSB: 0x200, maxPacket0: 64, manufacturer: "STMicroelectronics", product: "STM32 Virtual ComPort", serial: null, configuration: 1, powerMa: 100, selfPowered: true, functions: [], warnings: [] }
const cdc = { kind: "cdc" as const, fn: 0, comm: 0, data: 1, name: "STM32 Virtual ComPort", in: { bEndpointAddress: 0x81, bmAttributes: 2, wMaxPacketSize: 64, bInterval: 0 }, out: { bEndpointAddress: 1, bmAttributes: 2, wMaxPacketSize: 64, bInterval: 0 }, notify: null }
const cdcPort = (board: string): PortStatus => ({
  board,
  chip: "USB CDC",
  plugged: true,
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

describe("Computer sources for a Nucleo's ST-LINK VCP and its CN13 USB OTG", () => {
  it("as shipped: the VCP on CN1's cable, the USB device unplugged (CN13 has no cable in)", () => {
    const { doc, u } = bench()
    const list = serialSources(doc, {}, new Map(), new PortNamer())
    expect(list.map((s) => [s.id, s.kind, s.plugged, s.usb?.title])).toEqual([
      [`${u.id}:CN13`, "usb", false, "unplugged"],
      [`${u.id}:VCP-RX`, "port", true, undefined],
    ])
    expect(list[1].detail).toBe("Nucleo-F429ZI · ST-LINK")
  })

  it("CN13 plugged and enumerated: the device and its CDC port as COMn, the VCP its own COM port beside them", () => {
    const { doc, u } = bench()
    doc.parts[partKey(u.id, "CN13")] = { on: true }
    const id = `${u.id}:CN13:0`
    const list = serialSources(doc, { [id]: cdcPort(u.id) }, new Map(), new PortNamer(), () => status({ state: "configured", device: { ...device, functions: [cdc] } }))
    expect(list.map((s) => [s.id, s.kind, s.name, s.detail, s.plugged])).toEqual([
      [`${u.id}:CN13`, "usb", "USB", "Nucleo-F429ZI · STM32 Virtual ComPort · CDC serial", true],
      [id, "port", "COM3", "STM32 Virtual ComPort · USB CDC", true],
      [`${u.id}:VCP-RX`, "port", "COM4", "Nucleo-F429ZI · ST-LINK", true],
    ])
  })

  it("CN1 out with CN13 in: the VCP greyed with the ST-LINK's cable, CN13's device still on its own", () => {
    const { doc, u } = bench()
    doc.parts[partKey(u.id, "USB")] = { on: false }
    doc.parts[partKey(u.id, "CN13")] = { on: true }
    const list = serialSources(doc, {}, new Map(), new PortNamer(), () => status({ state: "detached" }))
    expect(list.map((s) => [s.id, s.plugged])).toEqual([
      [`${u.id}:CN13`, true],
      [`${u.id}:VCP-RX`, false],
    ])
  })

  it("badges: the native CDC port's on CN13 at the bottom edge, the VCP's on CN1 at the top", () => {
    const { doc, u } = bench()
    doc.parts[partKey(u.id, "CN13")] = { on: true }
    const id = `${u.id}:CN13:0`
    const sources = serialSources(doc, { [id]: cdcPort(u.id) }, new Map(), new PortNamer(), () => status({ state: "configured", device: { ...device, functions: [cdc] } }))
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
    const near = (badge: Point, part: string) => Math.hypot(badge.x - connector(part).x, badge.y - connector(part).y)
    const cdcBadge = at(id)
    const vcpBadge = at(`${u.id}:VCP-RX`)
    expect.soft(near(cdcBadge, "CN13"), "CDC port by CN13").toBeLessThan(near(cdcBadge, "USB"))
    expect.soft(near(cdcBadge, "CN13"), "at the end of its cable").toBeLessThan(10 * GRID)
    expect.soft(near(vcpBadge, "USB"), "VCP by CN1").toBeLessThan(near(vcpBadge, "CN13"))
    expect.soft(near(vcpBadge, "USB"), "at the end of its cable").toBeLessThan(10 * GRID)
    expect.soft(html, "the device itself has its CDC port to show: no badge of its own").not.toContain(`data-port-badge="${u.id}:CN13"`)
  })
})
