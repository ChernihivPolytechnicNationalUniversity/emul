/** Every board with Wi-Fi joins the router and serves its page, running its own Wi-Fi lamp example. */
import { readFileSync } from "node:fs"
import { basename, join } from "node:path"
import { expect, vi } from "vitest"
import { changed, DEFAULT_NETWORK } from "@/net/doc"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { eachBoardWith } from "../lib/board-contract"
import { FIRMWARE } from "../lib/firmware"
import { networkBench } from "../lib/network-bench"

vi.setConfig({ testTimeout: 40_000 })
const LAMP = join(FIRMWARE, "prebuilt", "nodemcu-web-lamp.U1.elf")
const LESSONS = join(import.meta.dirname, "../../site/public/firmware")
const M0S_LAMP = join(LESSONS, "m0s-dock-lamp.bin")
const PICO_LAMP = join(LESSONS, "pico-2-w-lamp.uf2")

async function joinsByAir(id: string, firmware: string) {
  const b = builder(GRID)
  const board = b.place(id, 0, 0, { firmware: basename(firmware), firmwareData: readFileSync(firmware).toString("base64") })
  b.doc.parts[partKey(board.id, "USB")] = { on: true }
  const t = networkBench(b.doc)
  const address = () => t.network.boardOf(board.id)?.ip
  t.set(DEFAULT_NETWORK)
  await t.advance(8, () => !!address())
  expect(address(), "an address from the router").toMatch(/^192\.168\.1\./)
  await t.advance(0.5)
  expect(await t.page(address()!), "its page").toContain("The lamp is off")
  t.set(changed(DEFAULT_NETWORK, "router", { ssid: "other" }))
  await t.advance(2, () => !t.network.boardOf(board.id))
  expect(t.network.boardOf(board.id), "off the network once its router has another name").toBeNull()
  t.close()
}

eachBoardWith("wifi", { "d1-mini": LAMP, "d1-r1": LAMP, "d1-r2": LAMP, "m0s-dock": M0S_LAMP, "nodemcu-devkit": LAMP, "nodemcu-v3": LAMP, "pico-2-w": PICO_LAMP }, joinsByAir)
