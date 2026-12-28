/** Every ESP8266 board joins the router and serves its page, running the NodeMCU Wi-Fi lamp example's own sketch. */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect } from "vitest"
import { changed, DEFAULT_NETWORK } from "@/net/doc"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { eachBoardWith } from "../lib/board-contract"
import { FIRMWARE } from "../lib/firmware"
import { networkBench } from "../lib/network-bench"

const LAMP = "nodemcu-web-lamp.U1.elf"

async function joinsByAir(id: string, firmware: string) {
  const b = builder(GRID)
  const board = b.place(id, 0, 0, { firmware, firmwareData: readFileSync(join(FIRMWARE, "prebuilt", firmware)).toString("base64") })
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

eachBoardWith("wifi", { "d1-mini": LAMP, "d1-r1": LAMP, "d1-r2": LAMP, "nodemcu-devkit": LAMP, "nodemcu-v3": LAMP }, joinsByAir)
