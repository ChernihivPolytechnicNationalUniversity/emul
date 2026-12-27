/** @module-tag slow */
/** @module-tag needs-stm32 */
/**
 * Boards on one cable and on a router, running firmware/stm32/eth-hello (`pnpm firmware-stm32`): the
 * Nucleo-F429ZI's own MAC on ST's HAL with its LAN8742A, the Netduino Plus 2's ENC28J60 over SPI.
 * With no router each takes a link-local address (RFC 3927), hears the other's name and pings it.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import { openAir } from "@/net/air"
import { boardEnd, DEFAULT_NETWORK, withCable, without, type NetDoc } from "@/net/doc"
import { Network } from "@/net/network"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { SimLoop } from "@/sim/loop"
import { eachBoardWith } from "../lib/board-contract"
import { FIRMWARE } from "../lib/firmware"

const BOARDS = {
  nucleo: { def: "nucleo-f429zi", elf: "eth-hello-nucleo.elf", name: "Nucleo-F429ZI" },
  netduino: { def: "netduino-plus-2", elf: "eth-hello-netduino.elf", name: "Netduino Plus 2" },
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
function bench(kinds: Kind[]) {
  const b = builder(GRID)
  const boards = kinds.map((k, i) => b.place(BOARDS[k].def, i * 60, 0, { firmware: BOARDS[k].elf, firmwareData: elf(BOARDS[k].elf) }))
  const air = `ethernet-boards-${process.pid}-${lines++}`
  const network = new Network()
  const line = openAir(air)
  line.listen((m) => network.take(m))
  network.send = (m) => line.post(m)
  const loop = new SimLoop()
  loop.air = air
  loop.setDoc(b.doc)
  loop.setParts({ ...b.doc.parts })
  loop.setRunning(true)
  close = () => {
    loop.setRunning(false)
    loop.air = null
    line.close()
  }
  let clock = 0
  return {
    network,
    ids: boards.map((u) => u.id),
    cable: (net: NetDoc) => {
      network.apply(net)
      line.post({ t: "cabled", boards: network.cabled })
    },
    async advance(seconds: number, done: () => boolean = () => false) {
      const end = clock + seconds * 1000
      while (clock < end && !done()) {
        loop.advance((clock += 10))
        await new Promise((r) => setTimeout(r, 0)) // the frames cross between the loop and the network
      }
    },
  }
}
const oneCable = (ids: string[]): NetDoc => withCable({ devices: [], cables: [] }, { id: "wire", a: boardEnd(ids[0]), b: boardEnd(ids[1]) })
const replies = (t: ReturnType<typeof bench>, from: string) => t.network.log.filter((r) => r.kind === "PING" && r.text.startsWith("Reply") && r.from === from).length

eachBoardWith("ethernet", { "nucleo-f429zi": "nucleo", "netduino-plus-2": "netduino" } satisfies Record<string, Kind>, async (_, kind) => {
  const t = bench([kind])
  const wired = withCable(DEFAULT_NETWORK, { id: "wire", a: "router", b: boardEnd(t.ids[0]) })
  const address = () => t.network.wiredOf(t.ids[0])?.ip
  t.cable(wired)
  await t.advance(8, () => !!address())
  expect(address(), "an address from the router").toMatch(/^192\.168\.1\./)
  await t.advance(0.2)
  let body = ""
  void t.network.browse("computer-1", { method: "GET", url: `http://${address()}/` }).then((r) => (body = new TextDecoder().decode(r.body)))
  await t.advance(3, () => !!body)
  expect(body, "its page").toContain(BOARDS[kind].name)
  t.cable(without(wired, "wire"))
  await t.advance(0.5)
  expect(t.network.wiredOf(t.ids[0]), "off the network without the cable").toBeNull()
})

it("two boards on one cable, with no router, answer each other's pings", async () => {
  const t = bench(["nucleo", "netduino"])
  const answered = () => t.ids.map(boardEnd).every((e) => replies(t, e) >= 1)
  t.cable(oneCable(t.ids))
  await t.advance(15, answered)
  expect(answered()).toBe(true)
})
