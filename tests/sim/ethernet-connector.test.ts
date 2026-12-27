import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { EthernetConnector } from "@/components/field/EthernetConnector"
import { exchange } from "@/components/field/ethernet-frames"
import { partTier, type Tier } from "@/schematic/detail"
import { contactLayout, ethernetFrame, ethernetSockets } from "@/schematic/ethernet-connector"
import { layouts } from "@/schematic/boards/layouts"

describe("EthernetConnector", () => {
  it.each([
    ["Shielded", "nucleo-f429zi", "CN14", 0],
    ["Plastic", "netduino-plus-2", "J9", 90],
  ] as const)("fits the reserved %s socket before rotation", (kind, model, ref, turn) => {
    const area = layouts[model].soon.find(s => s.ref === ref)!
    const { width, depth } = ethernetSockets[kind]
    expect([width, depth, turn]).toEqual([area.width, area.height, area.angle ?? 0])
    const frame = (side: "left" | "bottom", zoom: number) => ethernetFrame(kind, side, zoom)
    for (const zoom of [10, 25, 100, 200]) {
      expect(frame("left", zoom).svg.width).toBe(frame("bottom", zoom).svg.height)
      expect(frame("left", zoom).svg.height).toBe(frame("bottom", zoom).svg.width)
    }
  })

  it.each([
    ["RJ11", "6P2C", [3, 4]],
    ["RJ14", "6P4C", [2, 3, 4, 5]],
    ["RJ25", "6P6C", [1, 2, 3, 4, 5, 6]],
    ["Shielded", "8P8C", [1, 2, 3, 4, 5, 6, 7, 8]],
    ["Plastic", "8P8C", [1, 2, 3, 4, 5, 6, 7, 8]],
  ] as const)("%s has the expected %s contact positions and plug travel", (connector, layout, pins) => {
    expect(contactLayout(connector)).toBe(layout)
    const render = (tier: Tier, value: boolean) => renderToStaticMarkup(createElement(EthernetConnector, {
      connector, side: "left", tier, value, name: "Cable", onChange() {},
    }))
    for (const plugged of [false, true]) {
      const full = render("full", plugged)
      expect([...full.matchAll(/data-contact="(\d+)"/g)].map(match => Number(match[1]))).toEqual(pins)
      expect(full.match(/data-(contact|empty-slot)=/g)).toHaveLength(Number(layout[0]))
      expect(full).toContain('data-feature="port-mark"')
      if (connector === "Shielded") expect(full).toContain('data-light="green" data-on="' + plugged + '"')
      else expect(full).not.toContain("data-light=")
      for (const tier of ["simple", "silhouette"] as const) {
        const image = render(tier, plugged)
        expect(image).not.toContain("data-contact=")
        expect(image).toContain(full.match(/translateX\([^)]+\)/)![0])
      }
    }
    expect([4, 5, 11, 12].map(px => partTier("EthernetConnector", px))).toEqual(["silhouette", "simple", "simple", "full"])
  })

  it("reads the four DHCP frames from the router", () => {
    const packets = exchange("DHCP")
    expect(packets.map(p => p.message)).toEqual(["Discover", "Offer 192.168.1.100", "Request", "Ack 192.168.1.100"])
    expect(packets.map(p => p.outbound)).toEqual([true, false, true, false])
    expect(packets.every(p => p.protocol === "DHCP" && p.bytes === 342)).toBe(true)
  })

  it("resolves the board before a ping and the computer before a UDP echo", () => {
    const ping = exchange("ICMP")
    expect(ping.map(p => p.protocol)).toEqual(["ARP", "ARP", "ICMP", "ICMP"])
    expect(ping.map(p => p.outbound)).toEqual([false, true, false, true])
    const udp = exchange("UDP")
    expect(udp.map(p => p.protocol)).toEqual(["ARP", "ARP", "UDP", "UDP"])
    expect(udp.slice(2).map(p => p.message)).toEqual(["49152 → 8888   23.5 C", "8888 → 49152   23.5 C"])
    expect(udp.map(p => p.outbound)).toEqual([true, false, true, false])
  })
})
