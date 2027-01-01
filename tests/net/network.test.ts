import { describe, expect, it } from "vitest"
import { DEFAULT_LAYOUT, show } from "@/components/dock/dock-layout"
import { changesBetween, join, read, split, withChanges } from "@/collab/elements"
import { joinElements, unreadableElements } from "@/collab/older-elements"
import { parseProject, schematicText } from "@/project/project-store"
import { cableRefusal, changed, checkedNetwork, DEFAULT_NETWORK, DEVICE_HEIGHT, DEVICE_WIDTH, distanceBetween, freePort, freeSpot, hostProblem, mismatch, newDevice, parseMask, placedApart, plugged, provided, ssidOf, type NetDoc, withCable, withDevice, without } from "@/net/doc"
import { hops, Network } from "@/net/network"
import { formatIp } from "@/net/packet"
import { networkProblems } from "@/components/network/problems"
import { emptySchematic, holdsNothing } from "@/schematic/types"

const HOME: NetDoc = {
  devices: [DEFAULT_NETWORK.devices[0], { id: "computer-1", kind: "computer", name: "Computer 1", x: 72, y: 144 }, { id: "computer-2", kind: "computer", name: "Computer 2", x: 328, y: 144 }],
  cables: [...DEFAULT_NETWORK.cables, { id: "cable-2", a: "router", aPort: 2, b: "computer-2", bPort: 1 }],
}

const running = (doc: NetDoc) => {
  const net = new Network()
  net.apply(doc)
  return net
}
const office = () => {
  let doc = withDevice(HOME, newDevice(HOME, "switch", "sw", 0, 0))
  doc = withDevice(doc, newDevice(doc, "computer", "computer-3", 0, 0))
  return withCable(withCable(doc, { id: "c3", a: "router", b: "sw" }), { id: "c4", a: "sw", b: "computer-3" })
}

describe("the network drawn on screen", () => {
  it("works before anything is set up", async () => {
    const net = running(HOME)
    expect(net.addressOf("computer-1")).toBe("192.168.1.100")
    expect(await net.ping("computer-1", net.addressOf("computer-2")!)).toEqual({ ok: true, text: "Reply from 192.168.1.101" })
  })
  it("keeps each computer's last ping, and drops the answer once another address is typed", async () => {
    const net = running(HOME)
    const sent = net.pingAgain("computer-2", "192.168.1.100")
    expect(net.pingOf("computer-2")).toEqual({ target: "192.168.1.100", sending: true, result: null })
    await sent
    expect(net.pingOf("computer-1").target).toBe("")
    expect(net.pingOf("computer-2").result?.text).toBe("Reply from 192.168.1.100")
    net.aimPing("computer-2", "192.168.1.1")
    expect(net.pingOf("computer-2")).toEqual({ target: "192.168.1.1", sending: false, result: null })
  })
  it("reaches a computer through a router and a switch, and logs every cable passed", async () => {
    const net = running(office())
    net.clearLog()
    expect((await net.ping("computer-1", net.addressOf("computer-3")!)).ok).toBe(true)
    expect(net.log.filter((r) => r.kind === "PING").map((r) => `${r.from}>${r.to}`)).toEqual(["computer-1>router", "router>sw", "sw>computer-3", "computer-3>sw", "sw>router", "router>computer-1"])
  })
  it("a broadcast leaves on all cables at once, everything else one hop at a time", async () => {
    const net = running(office())
    net.clearLog()
    await net.ping("computer-1", net.addressOf("computer-3")!)
    const steps = hops(net.log)
    expect(steps[0].map((r) => r.cable)).toEqual(["cable-1"])
    expect(steps[1].map((r) => r.cable).sort()).toEqual(["c3", "cable-2"])
    expect(steps.filter((s) => s[0].kind === "PING").every((s) => s.length === 1)).toBe(true)
  })
  it("a pulled cable takes the address away; plugged back, the same one returns", async () => {
    const net = running(office())
    const before = net.addressOf("computer-3")
    net.apply(without(office(), "c3"))
    expect(net.addressOf("computer-3")).toBeNull()
    expect((await net.ping("computer-3", "192.168.1.1")).text).toContain("no address")
    net.apply(office())
    expect(net.addressOf("computer-3")).toBe(before)
  })
  it("an address set by hand works without DHCP", async () => {
    const doc = changed(changed(HOME, "router", { dhcp: false }), "computer-1", { ip: "192.168.1.20" })
    const net = running(doc)
    expect(net.addressOf("computer-2")).toBeNull()
    expect((await net.ping("computer-1", "192.168.1.1")).ok).toBe(true)
    expect((await net.ping("computer-1", "10.0.0.1")).text).toContain("no gateway")
  })
  it("a changed router address renumbers the computers", () => {
    const net = running(HOME)
    net.apply(changed(HOME, "router", { ip: "10.0.0.1" }))
    expect(net.addressOf("computer-1")).toBe("10.0.0.100")
  })
  it("a device standing alone does not make the others ask for addresses again", () => {
    const net = running(HOME)
    net.clearLog()
    net.apply(withDevice(HOME, newDevice(HOME, "computer", "lonely", 0, 0)))
    expect(net.log).toEqual([])
    expect(net.addressOf("computer-1")).toBe("192.168.1.100")
  })
  it("moving or renaming a device leaves the network alone", () => {
    const net = running(HOME)
    expect(net.apply(changed(HOME, "router", { x: 500, name: "Home" }))).toBe(false)
  })
})

describe("cables", () => {
  it("refuses a loop, a device with no port left and a cable to itself", () => {
    const doc = office()
    expect(cableRefusal(doc, "router", "sw")).toContain("loop")
    expect(cableRefusal(doc, "sw", "computer-1")).toContain("no free port")
    expect(cableRefusal(doc, "sw", "sw")).not.toBeNull()
  })
})

describe("masks and address ranges", () => {
  it.each([["/24", "255.255.255.0"], ["16", "255.255.0.0"], ["255.255.255.192", "255.255.255.192"], ["/30", "255.255.255.252"]])("reads %s", (text, mask) => expect(formatIp(parseMask(text)!)).toBe(mask))
  it.each(["/31", "/33", "/0", "255.0.255.0", "255.255.255", "mask"])("refuses %s", (text) => expect(parseMask(text)).toBeNull())
  it("knows the network and broadcast addresses of a mask", () => {
    expect(hostProblem("10.0.0.64", parseMask("/26")!)).toContain("whole network")
    expect(hostProblem("10.0.0.127", parseMask("/26")!)).toContain("broadcast")
    expect(hostProblem("10.0.1.0", parseMask("/16")!)).toBeNull()
  })
  it("the router hands out its mask and its own range, and stops when the range is empty", () => {
    const net = running(changed(HOME, "router", { ip: "10.1.2.1", mask: "255.255.0.0", poolStart: "10.1.9.7", poolSize: 1 }))
    expect([net.addressOf("computer-1"), net.maskOf("computer-1"), net.gatewayOf("computer-1")]).toEqual(["10.1.9.7", "255.255.0.0", "10.1.2.1"])
    expect(net.addressOf("computer-2")).toBeNull()
  })
  it("keeps the range inside a small network", () => {
    const net = running(changed(HOME, "router", { mask: "/29" }))
    expect([net.addressOf("computer-1"), net.addressOf("computer-2")]).toEqual(["192.168.1.2", "192.168.1.3"])
  })
  it("the mask decides who is a neighbour", async () => {
    const fixed = (mask: string) => running(changed(changed(HOME, "computer-1", { ip: "192.168.1.20", mask }), "computer-2", { ip: "192.168.2.20", mask }))
    expect((await fixed("255.255.0.0").ping("computer-1", "192.168.2.20")).ok).toBe(true)
    expect((await fixed("255.255.255.0").ping("computer-1", "192.168.2.20")).ok).toBe(false)
  })
  it("a file keeps good settings and loses bad ones", () => {
    const saved = changed(HOME, "router", { mask: "255.255.0.0", poolStart: "192.168.5.1", poolSize: 9 })
    expect(checkedNetwork(saved)).toEqual(saved)
    expect(checkedNetwork(changed(HOME, "router", { mask: "255.0.255.0" }))).toEqual(HOME)
  })
})

describe("a new device", () => {
  it("lands where asked when that is free, and never on another device", () => {
    expect(freeSpot([], 40, 80)).toEqual({ x: 40, y: 80 })
    const placed: { x: number; y: number }[] = []
    for (let i = 0; i < 64; i++) {
      const at = freeSpot(placed, 200, 32)
      expect(placed.every((p) => Math.abs(p.x - at.x) >= DEVICE_WIDTH || Math.abs(p.y - at.y) >= DEVICE_HEIGHT), `${i}`).toBe(true)
      placed.push(at)
    }
  })
})

describe("ports", () => {
  it("each holds one cable; a taken one gives way to the next that is free", () => {
    let doc = withDevice(HOME, newDevice(HOME, "switch", "sw", 0, 0))
    doc = withCable(doc, { id: "up", a: "router", aPort: 1, b: "sw", bPort: 6 })
    expect(doc.cables.at(-1)).toEqual({ id: "up", a: "router", aPort: 3, b: "sw", bPort: 6 })
    expect(freePort(doc, "computer-1")).toBeNull()
    expect(freePort(without(doc, "cable-1"), "router")).toBe(1)
  })
  it("dragging a taken port moves its cable: to another port, to another device, never into a loop", () => {
    const doc = office()
    const up = doc.cables.find((c) => c.id === "c3")!
    const other = plugged(doc, "new", "sw", up.bPort, "sw", 7)
    expect(other.net.cables.find((c) => c.id === "c3")).toEqual({ id: "c3", a: "router", aPort: up.aPort, b: "sw", bPort: 7 })
    const moved = plugged(doc, "new", "router", 1, "sw", 5).net
    expect(moved.cables).toHaveLength(doc.cables.length)
    expect(moved.cables.find((c) => c.id === "cable-1")).toEqual({ id: "cable-1", a: "computer-1", aPort: 1, b: "sw", bPort: 5 })
    expect(plugged(doc, "new", "router", 4, "sw")).toEqual({ net: doc, refusal: expect.stringContaining("loop") })
  })
  it("a network saved without port numbers gets them", () => {
    const old = { ...HOME, cables: HOME.cables.map(({ id, a, b }) => ({ id, a, b })) }
    expect(checkedNetwork(old)).toEqual(HOME)
  })
})

describe("a saved network", () => {
  it("preserves a deliberately empty network instead of restoring the default router", async () => {
    const doc = { ...emptySchematic(), network: { devices: [], cables: [] } }
    expect(holdsNothing(doc)).toBe(false)
    expect(join(split(doc)).network).toEqual(doc.network)
    expect((await parseProject(schematicText(doc)))?.doc.network).toEqual(doc.network)
  })
  it("combines a device move and a rename without losing board distances or computer files", () => {
    const network = placedApart(changed(HOME, "computer-1", { files: [{ name: "empty.txt", data: "" }] }), "board-a", "board-b", 35)
    const cells = (net: NetDoc) => split({ ...emptySchematic(), network: net })
    const before = cells(network)
    const rename = changesBetween(before, cells(changed(network, "computer-1", { name: "Lab" })))
    const both = read(withChanges(cells(changed(network, "computer-1", { x: 40, y: 50 })), rename))
    expect(both.unreadable).toEqual([])
    expect(both.doc.network).toEqual(changed(network, "computer-1", { name: "Lab", x: 40, y: 50 }))
  })
  it("reads devices and links from the previous room format", () => {
    const cells = new Map<string, string>()
    HOME.devices.forEach((d, z) => cells.set(`n:${d.id}`, JSON.stringify({ ...d, z })))
    HOME.cables.forEach((l, z) => cells.set(`l:${l.id}`, JSON.stringify({ ...l, z })))
    expect(unreadableElements(cells)).toEqual([])
    expect(joinElements(cells).network).toEqual(HOME)
  })
  it("survives the room and the file", () => {
    const doc = { ...emptySchematic(), network: office() }
    const back = join(split(doc)).network
    expect(back).toEqual(office())
    expect(checkedNetwork(JSON.parse(JSON.stringify(back)))).toEqual(office())
  })
  it("drops loops, unknown devices and bad values a file may bring", () => {
    const net = checkedNetwork({
      devices: [{ id: "a", kind: "switch", x: "far", y: -4 }, { id: "b", kind: "switch" }, { id: "b", kind: "switch" }, { id: "r", kind: "router", ip: "999" }, { id: "z", kind: "toaster" }, null],
      cables: [{ id: "1", a: "a", b: "b" }, { id: "2", a: "b", b: "a" }, { id: "3", a: "a", b: "z" }, 7],
    })!
    expect(net.devices.map((d) => d.id)).toEqual(["a", "b", "r"])
    expect(net.devices[0]).toMatchObject({ x: 0, y: -4, name: "Switch" })
    expect(net.devices[2].ip).toBe("192.168.1.1")
    expect(net.cables.map((c) => c.id)).toEqual(["1"])
    expect(checkedNetwork("nonsense")).toBeUndefined()
  })
})

describe("the Network tab", () => {
  it("opens as a panel under the bench, like every other tab", () => {
    const open = show(DEFAULT_LAYOUT, "network")
    expect(open.open).toBe(true)
    expect(open.maximized).toBe(false)
  })
})

describe("Wi-Fi settings", () => {
  const wanted = { ssid: "emul", password: "12345678" }
  const router = (patch: Partial<NetDoc["devices"][number]>): NetDoc => ({ ...DEFAULT_NETWORK, devices: DEFAULT_NETWORK.devices.map((d) => (d.id === "router" ? { ...d, ...patch } : d)) })
  it("say why a board cannot join, and one step puts it right", () => {
    for (const [patch, why] of [[{ password: "87654321" }, "password"], [{ password: "12345678", band: "5" }, "band"], [{ password: "12345678", generation: "2" }, "band"], [{ password: "12345678", generation: "7", band: "6", security: "wpa3" }, "band"], [{ password: "12345678", security: "wpa3" }, "wpa3"], [{ password: "12345678", distance: 600 }, "far"]] as const) {
      const net = router(patch)
      expect(mismatch(net, wanted)?.why, `${why}`).toBe(why)
      expect(mismatch(provided(net, wanted, new Set(["router"]), "new"), wanted), `${why}`).toBeNull()
    }
    expect(mismatch(router({ password: "12345678", security: "wpa3" }), { ...wanted, wpa3: true }), "a radio that knows WPA3").toBeNull()
  })
  it("a 5 GHz network is not offered to a 2.4 GHz board", () => {
    const network = new Network()
    network.apply(router({ band: "5" }))
    expect(network.offers()).toEqual([])
    for (const generation of ["2", "5"] as const) {
      network.apply(router({ generation, band: "5" }))
      expect(network.offers(), `${generation}`).toEqual([])
    }
    network.apply(router({ generation: "7", channel: 11 }))
    expect(network.offers()[0].channel).toBe(11)
  })
  it("survive the file, and a password that does not fit its kind is dropped", () => {
    const back = (net: NetDoc) => checkedNetwork(JSON.parse(JSON.stringify(net)))!.devices[0]
    expect(back(router({ password: "12345", security: "wep", band: "both", channel: 1 }))).toMatchObject({ password: "12345", security: "wep", band: "both", channel: 1 })
    expect(back(router({ password: "12345", security: "wpa2" })).password).toBeUndefined()
    expect(back(router({ distance: 40, interference: "heavy" }))).toMatchObject({ distance: 40, interference: "heavy" })
    for (const bad of [{ distance: -1 }, { distance: 5000 }, { interference: "storm" }]) expect(Object.keys(back(router(bad as object)))).not.toContain(Object.keys(bad)[0])
  })
})

describe("the distance between two boards", () => {
  it("is the same both ways, survives the file and edits, and the usual one is not kept", () => {
    const net = placedApart(DEFAULT_NETWORK, "a", "b", 40)
    expect(distanceBetween(net, "b", "a")).toBe(40)
    expect(distanceBetween(net, "a", "c")).toBe(1)
    expect(placedApart(net, "b", "a", 70).apart).toEqual([{ a: "b", b: "a", distance: 70 }])
    expect(placedApart(net, "b", "a")).toEqual(DEFAULT_NETWORK)
    expect(without(net, "computer-1").apart).toEqual(net.apart)
    expect(checkedNetwork(JSON.parse(JSON.stringify(net)))!.apart).toEqual(net.apart)
    for (const bad of [[{ a: "a", b: "a", distance: 5 }], [{ a: "a", b: "b", distance: -5 }], "x", [null]]) expect(checkedNetwork({ ...DEFAULT_NETWORK, apart: bad })!.apart).toBeUndefined()
  })
})

describe("the network a sketch asks for", () => {
  const wanted = { ssid: "MyHome", password: "12345678" }
  const nobody = new Set<string>()
  it("is made out of the default router while nobody is on it", () => {
    const net = provided(DEFAULT_NETWORK, wanted, nobody, "new")
    expect(net.devices).toHaveLength(DEFAULT_NETWORK.devices.length)
    expect(net.devices[0]).toMatchObject({ ssid: "MyHome", password: "12345678" })
    expect(mismatch(net, wanted)).toBeNull()
    expect(checkedNetwork(JSON.parse(JSON.stringify(net)))!.devices[0].password).toBe("12345678")
  })
  it("becomes a second access point of the same network when a board already uses the first", async () => {
    const net = provided(DEFAULT_NETWORK, wanted, new Set(["router"]), "new")
    expect(ssidOf(net.devices[0])).toBe("emul")
    expect(net.devices.at(-1)).toMatchObject({ ip: "192.168.1.2", dhcp: false, ssid: "MyHome" })
    const network = new Network()
    network.apply(net)
    expect(await network.ping("computer-1", "192.168.1.2")).toMatchObject({ ok: true })
  })
  it("a router with that name only takes the password", () => {
    expect(mismatch(DEFAULT_NETWORK, { ssid: "emul", password: "12345678" })?.router).toBe("router")
    expect(provided(DEFAULT_NETWORK, { ssid: "emul", password: "12345678" }, new Set(["router"]), "new").devices[0].password).toBe("12345678")
  })
})

describe("network problems in the field's list", () => {
  const boards = [{ id: "b1", name: "U1 · NodeMCU", ref: "U1" }]
  const found = (doc: NetDoc, live = true, say?: { ssid: string; password: string }) => {
    const net = running(doc)
    if (say) net.take({ t: "wants", board: "b1", ...say })
    return networkProblems(doc, net, boards, live)
  }
  it("the ready network has none", () => expect(found(DEFAULT_NETWORK)).toEqual([]))
  it("a board without its Wi-Fi is one, with the step that puts it right, while the bench runs", () => {
    const want = { ssid: "MyHome", password: "12345678" }
    expect(found(DEFAULT_NETWORK, true, want)).toMatchObject([{ key: "b1:wifi", object: "b1", severity: "warning", title: "U1: no Wi-Fi “MyHome”", action: { kind: "provide-wifi", label: "Create this network", board: "b1" } }])
    expect(found(changed(DEFAULT_NETWORK, "router", { ssid: "MyHome" }), true, want)[0].title).toBe("U1: wrong password for “MyHome”")
    expect(found(DEFAULT_NETWORK, false, want)).toEqual([])
  })
  it("a board that starts over is not held to what its last sketch wanted", () => {
    const net = running(DEFAULT_NETWORK)
    net.take({ t: "wants", board: "b1", ssid: "MyHome", password: "12345678" })
    expect(net.wantedBy("b1")).not.toBeNull()
    net.take({ t: "reset", board: "b1" })
    expect(net.wantedBy("b1")).toBeNull()
  })
  it("says why a computer has no address", () => {
    expect(found(without(DEFAULT_NETWORK, "cable-1"))).toMatchObject([{ key: "net:computer-1:no-address", tab: "network", detail: "No cable leads from it to a router." }])
    expect(found(changed(DEFAULT_NETWORK, "router", { dhcp: false }))[0].detail).toBe("Router 1 does not give out addresses.")
    expect(found(changed(HOME, "router", { poolSize: 1 })).map((p) => p.detail)).toEqual(["Router 1 has no free address left."])
  })
  it("sees one address on two devices", () => {
    expect(found(changed(HOME, "computer-2", { ip: "192.168.1.1" })).map((p) => p.title)).toEqual(["Two devices have the address 192.168.1.1"])
  })
})
