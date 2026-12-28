import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { EthernetConnector } from "@/components/field/EthernetConnector"
import { exchange } from "@/components/field/ethernet-frames"
import { partTier, type Tier } from "@/schematic/detail"
import { contactLayout, ethernetFrame, ethernetSockets, withCables } from "@/schematic/ethernet-connector"
import { layouts } from "@/schematic/boards/layouts"
import { sourceFor } from "@/schematic/boards/model"

describe("EthernetConnector", () => {
  it("is placed on every board with a socket, and nothing is reserved for one", () => {
    const placed = Object.entries(layouts).flatMap(([board, layout]) => layout.parts.filter(p => p.kind === "EthernetConnector").map(p => `${board} ${p.ref}`))
    expect(placed.sort()).toEqual(["netduino-plus-2 J9", "nucleo-f429zi CN14", "olimex-stm32-e407 LAN"])
    expect(Object.values(layouts).flatMap(l => l.soon).filter(s => /^(CN|J)\d+ Ethernet/i.test(s.name ?? ""))).toEqual([])
    const { width, depth } = ethernetSockets.Shielded
    expect([width, depth]).toEqual([16.3, 15.4]) // the photo gives 16.2 × 15.9
  })

  it("is a passive drawing on a board: the network plugs the cable", () => {
    const board = (plugged: boolean) => renderToStaticMarkup(createElement(EthernetConnector, { connector: "Plastic", side: "left", tier: "full", value: plugged, name: "Ethernet" }))
    for (const plugged of [false, true]) {
      expect(board(plugged), `${plugged}`).not.toMatch(/role="button"|tabindex|aria-pressed|cursor-pointer/)
      expect(board(plugged), `${plugged}`).toContain("data-contact=")
      expect(board(plugged), `${plugged}`).toContain(`opacity="${plugged ? 1 : .6}"`)
    }
    const placed = [{ id: "a", def: "netduino-plus-2" }, { id: "b", def: "netduino-plus-2" }]
    const parts = { "a:USB": { on: true } }
    expect(withCables(parts, placed, [], sourceFor)).toBe(parts)
    expect(withCables(parts, placed, ["b"], sourceFor)).toEqual({ "a:USB": { on: true }, "b:ETH": { on: true } })
  })

  it.each(["Shielded", "Plastic"] as const)("turns the preview of the %s socket without resizing it", kind => {
    const frame = (side: "left" | "bottom", zoom: number) => ethernetFrame(kind, side, zoom)
    for (const zoom of [10, 25, 100, 200]) {
      expect(frame("left", zoom).svg.width, `${zoom}`).toBe(frame("bottom", zoom).svg.height)
      expect(frame("left", zoom).svg.height, `${zoom}`).toBe(frame("bottom", zoom).svg.width)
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
      expect([...full.matchAll(/data-contact="(\d+)"/g)].map(match => Number(match[1])), `${plugged}`).toEqual(pins)
      expect(full.match(/data-(contact|empty-slot)=/g), `${plugged}`).toHaveLength(Number(layout[0]))
      expect(full, `${plugged}`).toContain('data-feature="port-mark"')
      expect(full.includes("data-light="), `${plugged}`).toBe(connector === "Shielded")
      expect(full.includes(`data-light="green" data-on="${plugged}"`), `${plugged}`).toBe(connector === "Shielded")
      for (const tier of ["simple", "silhouette"] as const) {
        const image = render(tier, plugged)
        expect(image, `${plugged} ${tier}`).not.toContain("data-contact=")
        expect(image, `${plugged} ${tier}`).toContain(full.match(/translateX\([^)]+\)/)![0])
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
