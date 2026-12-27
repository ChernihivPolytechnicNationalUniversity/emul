/** @module-tag slow */
/** @module-tag needs-stm32 */
/**
 * Boards on one cable and on a router, running firmware/stm32/eth-hello (`pnpm firmware-stm32`): the
 * Nucleo-F429ZI's own MAC on ST's HAL with its LAN8742A, the Netduino Plus 2's ENC28J60 over SPI.
 * With no router each takes a link-local address (RFC 3927), hears the other's name and pings it.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { openAir } from "@/net/air"
import { boardEnd, DEFAULT_NETWORK, withCable, without, type NetDoc } from "@/net/doc"
import { Network } from "@/net/network"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { FIRMWARE } from "../lib/firmware"

const BOARDS = {
  nucleo: { def: "nucleo-f429zi", elf: "eth-hello-nucleo.elf", name: "Nucleo-F429ZI", led: "LD2" },
  netduino: { def: "netduino-plus-2", elf: "eth-hello-netduino.elf", name: "Netduino Plus 2", led: "LED" },
}
type Kind = keyof typeof BOARDS

function elf(name: string) {
  const path = join(FIRMWARE, "stm32", "build", name)
  if (!existsSync(path)) throw new Error(`${path} is missing — build it with \`pnpm firmware-stm32\``)
  return readFileSync(path).toString("base64")
}

let close = () => {}
afterEach(() => close())

let lines = 0
function bench(kinds: Kind[], workers = false) {
  const b = builder(GRID)
  const boards = kinds.map((k, i) => b.place(BOARDS[k].def, i * 60, 0, { firmware: BOARDS[k].elf, firmwareData: elf(BOARDS[k].elf) }))
  const air = `ethernet-boards-${process.pid}-${lines++}`
  const network = new Network()
  const line = openAir(air)
  line.listen((m) => network.take(m))
  network.send = (m) => line.post(m)
  const loop = new SimLoop()
  if (workers) loop.spawnCore = () => spawnNodeCore()
  loop.air = air
  loop.setDoc(b.doc)
  loop.setParts({ ...b.doc.parts })
  loop.setRunning(true)
  close = () => {
    loop.setRunning(false)
    loop.air = null
    line.close()
  }
  boards.forEach((u, i) => kinds[i] === "nucleo" && loop.setPortLines(`${u.id}:VCP-RX`, { open: true, dtr: true, rts: true }))
  let clock = 0
  let snap: Snapshot | null = null
  const said: Record<string, string> = {}
  return {
    network,
    ids: boards.map((u) => u.id),
    cable: (net: NetDoc) => {
      network.apply(net)
      line.post({ t: "cabled", boards: network.cabled })
    },
    serial: (i: number) => said[`${boards[i].id}:VCP-RX`] ?? "",
    part: (i: number, part: string) => snap!.parts[partKey(boards[i].id, part)],
    async advance(seconds: number, done: () => boolean = () => false) {
      const end = clock + seconds * 1000
      while (clock < end && !done()) {
        loop.advance((clock += 10))
        await new Promise((r) => setTimeout(r, 0)) // the frames cross between the loop and the network
        snap = loop.snapshot()
        for (const [id, chunks] of Object.entries(snap?.serial ?? {}))
          for (const c of chunks) if (c.kind === "rx") said[id] = (said[id] ?? "") + new TextDecoder().decode(Uint8Array.from(c.bytes))
      }
    },
  }
}
const oneCable = (ids: string[]): NetDoc => withCable({ devices: [], cables: [] }, { id: "wire", a: boardEnd(ids[0]), b: boardEnd(ids[1]) })
const replies = (t: ReturnType<typeof bench>, from: string) => t.network.log.filter((r) => r.kind === "PING" && r.text.startsWith("Reply") && r.from === from).length

describe.each<[Kind, Kind]>([
  ["nucleo", "netduino"],
  ["netduino", "netduino"],
  ["nucleo", "nucleo"],
])("%s to %s over one cable", (a, b) => {
  it("both take an address, find each other and answer each other's pings; the cable out and in again brings it back", async () => {
    const t = bench([a, b])
    const ends = t.ids.map(boardEnd)
    const both = (n: number) => () => ends.every((e) => replies(t, e) >= n)
    t.cable(oneCable(t.ids))
    await t.advance(15, both(2))
    expect(ends.map((e) => replies(t, e)).every((n) => n >= 2), JSON.stringify(t.network.log.slice(-12))).toBe(true)
    expect(new Set(t.ids.map((id) => t.network.wiredOf(id)!.mac)).size, "each board has a MAC of its own").toBe(2)
    const [one, two] = t.ids.map((id) => t.network.wiredOf(id)!.ip!)
    expect(one).toMatch(/^169\.254\./)
    expect(two).toMatch(/^169\.254\./)
    if (a === "nucleo") {
      expect(t.serial(0)).toContain(`link up, ${b === "netduino" ? "10 Mbit/s half" : "100 Mbit/s full"} duplex`)
      expect(t.serial(0)).toContain(`${BOARDS[b].name} at ${two} answered 1 of 1`)
    }

    t.cable({ devices: [], cables: [] })
    await t.advance(1)
    const before = t.network.log.length
    await t.advance(1.5)
    expect(t.network.log.length, "nothing passes a pulled cable").toBe(before)
    if (a === "nucleo") expect(t.serial(0)).toContain("link down")
    t.network.clearLog()
    t.cable(oneCable(t.ids))
    await t.advance(15, both(1))
    expect(both(1)(), "after the cable is back").toBe(true)
  }, 120_000)
})

it("two Nucleos with their cores in worker threads answer each other", async () => {
  const t = bench(["nucleo", "nucleo"], true)
  const ends = t.ids.map(boardEnd)
  const both = () => ends.every((e) => replies(t, e) >= 1)
  t.cable(oneCable(t.ids))
  await t.advance(12, both)
  expect(both()).toBe(true)
}, 120_000)

it.each<Kind>(["nucleo", "netduino"])("the %s takes an address from the router and serves its page", async (kind) => {
  const t = bench([kind])
  const wired = withCable(DEFAULT_NETWORK, { id: "wire", a: "router", b: boardEnd(t.ids[0]) })
  t.cable(wired)
  const address = () => t.network.wiredOf(t.ids[0])?.ip
  await t.advance(8, () => !!address())
  expect(address()).toMatch(/^192\.168\.1\./)
  await t.advance(0.2)
  let body = ""
  void t.network.browse("computer-1", { method: "GET", url: `http://${address()}/` }).then((r) => (body = new TextDecoder().decode(r.body)))
  await t.advance(3, () => !!body)
  expect(body).toContain("Hello, World!")
  expect(body).toContain(BOARDS[kind].name)
  t.cable(without(wired, "wire"))
  await t.advance(0.5)
  expect(t.network.wiredOf(t.ids[0])).toBeNull()
}, 60_000)

it("the Nucleo's socket lights: dark without a cable, green and amber with a 100 Mbit/s link, amber dark at 10", async () => {
  const t = bench(["nucleo", "netduino"])
  const lit = (light: string) => t.part(0, `CN14-${light}`)?.on
  await t.advance(0.5)
  expect([lit("LINK"), lit("SPEED")]).toEqual([false, false])
  t.cable(withCable(DEFAULT_NETWORK, { id: "wire", a: "router", b: boardEnd(t.ids[0]) }))
  await t.advance(2.5, () => !!lit("SPEED"))
  expect(lit("SPEED")).toBe(true)
  let [on, off] = [0, 0]
  for (let i = 0; i < 60; i++) {
    await t.advance(0.05)
    if (lit("LINK")) on++
    else off++
  }
  expect(on, "lit with the link").toBeGreaterThan(20)
  expect(off, "and blinks with the frames").toBeGreaterThan(0)
  t.cable(oneCable(t.ids))
  await t.advance(3)
  expect([t.network.wiredOf(t.ids[0]) !== null, lit("SPEED")]).toEqual([true, false])
}, 60_000)
