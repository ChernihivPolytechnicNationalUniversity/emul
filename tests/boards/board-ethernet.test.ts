/** @module-tag needs-stm32 */
/**
 * Boards on one cable and on a router, running firmware/stm32/eth-hello (`pnpm firmware-stm32`): the
 * Nucleo-F429ZI's own MAC on ST's HAL with its LAN8742A, the Netduino Plus 2's ENC28J60 over SPI.
 * With no router each takes a link-local address (RFC 3927), hears the other's name and pings it.
 */
import { describe, expect, it } from "vitest"
import { boardEnd, DEFAULT_NETWORK, withCable, without } from "@/net/doc"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { stm32Build } from "../lib/usb-device"
import { eachBoardWith } from "../lib/board-contract"
import { networkBench } from "../lib/network-bench"

const BOARDS = {
  "nucleo-f429zi": { elf: "eth-hello-nucleo.elf", name: "Nucleo-F429ZI", phySupply: "SB2" },
  "nucleo-f767zi": { elf: "eth-hello-f767.elf", name: "Nucleo-F767ZI", phySupply: "SB2" },
  "olimex-stm32-e407": { elf: "eth-hello-e407.elf", name: "Olimex STM32-E407" },
  "netduino-plus-2": { elf: "eth-hello-netduino.elf", name: "Netduino Plus 2" },
}

const image = (name: string) => stm32Build(name).toString("base64")

function bench(...boards: (keyof typeof BOARDS)[]) {
  const b = builder(GRID)
  const ids = boards.map((id, i) => b.place(id, i * 60, 0, { firmware: BOARDS[id].elf, firmwareData: image(BOARDS[id].elf) }).id)
  return { ...networkBench(b.doc), ids }
}

async function joinsByCable(id: string, { name, phySupply }: { name: string; phySupply?: string }) {
  const t = bench(id as keyof typeof BOARDS)
  const wired = withCable(DEFAULT_NETWORK, { id: "wire", a: "router", b: boardEnd(t.ids[0]) })
  const address = () => t.network.wiredOf(t.ids[0])?.ip
  t.set(wired)
  await t.advance(8, () => !!address())
  expect(address(), "an address from the router").toMatch(/^192\.168\.1\./)
  await t.advance(0.2)
  expect(await t.page(address()!), "its page").toContain(name)
  for (const on of phySupply ? [false, true] : []) {
    const speed = () => t.loop.snapshot()!.parts[partKey(t.ids[0], "CN14-SPEED")]?.on
    t.loop.setParts({ [partKey(t.ids[0], phySupply!)]: { on } })
    await t.advance(2, () => speed() === on)
    expect.soft(speed(), `CN14 speed light with SB2 ${on ? "closed" : "open"} (UM1974 p. 30, MB1137 pp. 1, 5)`).toBe(on)
  }
  t.set(without(wired, "wire"))
  await t.advance(0.5)
  expect(t.network.wiredOf(t.ids[0]), "off the network without the cable").toBeNull()
  t.close()
}

eachBoardWith("ethernet", BOARDS, joinsByCable)

describe("board to board", () => {
  it("two boards on one cable, with no router, answer each other's pings", { tags: ["slow"] }, async () => {
    const t = bench("nucleo-f429zi", "netduino-plus-2")
    const answered = () => t.ids.map(boardEnd).every((end) => t.network.log.some((r) => r.kind === "PING" && r.text.startsWith("Reply") && r.from === end))
    t.set(withCable({ devices: [], cables: [] }, { id: "wire", a: boardEnd(t.ids[0]), b: boardEnd(t.ids[1]) }))
    await t.advance(15, answered)
    expect(answered()).toBe(true)
    t.close()
  })
})
