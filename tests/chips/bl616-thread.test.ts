import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, onTestFinished } from "vitest"
import { BL616C50 } from "@/mcu/bl616/chip"
import { placedApart, type NetDoc } from "@/net/doc"
import { openPan } from "@/net/pan"
import { PanView } from "@/net/pan-view"
import { Appliance, type ApplianceKind } from "@/net/thread/appliance"
import { DEFAULT_DATASET, parseDataset } from "@/net/thread/dataset"
import { ThreadNode } from "@/net/thread/node"
import { Bl616Core } from "@/sim/bl616-core"
import { consoleOf, drivePin, levelOf } from "../lib/bl616"
import { shareAir } from "../lib/on-air"

const BUTTON = 2
const LAMP = 27
const NOWHERE: NetDoc = { devices: [], cables: [] }
const image = readFileSync(join(import.meta.dirname, "../../site/public/firmware/m0s-dock-thread.bin"))

function home() {
  let said = () => ""
  const air = shareAir({ dock: image }, NOWHERE, (file) => {
    const core = new Bl616Core(BL616C50)
    return { core, load: () => {
      core.load(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer, "thread.bin")
      said = consoleOf(core.mcu)
      drivePin(core.mcu, BUTTON, false)
    } }
  })
  const [{ mcu }] = air.cores
  const things = (["bulb", "button"] as const).map((kind: ApplianceKind, n) => {
    const node = new ThreadNode(parseDataset(DEFAULT_DATASET)!, { long: Uint8Array.of(0x1a, 0, 0, 0, 0, 0, 0, n + 1), counter: 1, random: () => ((n + 1) * 37 % 101) / 101 })
    return new Appliance({ id: kind, kind, dataset: DEFAULT_DATASET }, node, air.name)
  })
  const view = new PanView(openPan(air.name))
  onTestFinished(() => (view.close(), things.forEach((t) => t.close())))
  const run = (until: () => boolean, seconds: number) => air.run(() => (things.forEach((t) => t.tick(mcu.time * 1000)), until()), seconds)
  return { ...air, mcu, view, bulb: things[0], button: things[1], said: () => said(), run, lampOn: () => levelOf(mcu, LAMP) === "low" }
}

describe("bl616 thread", () => {
  it("forms a network that a bulb and a button join, and they switch each other until one is too far away", async () => {
    const t = home()
    expect(await t.run(() => t.bulb.state === "child" && t.button.state === "child", 20), "both joined").toBe(true)
    const joined = () => t.view.threadRole("dock")?.role === "router" && ["bulb", "button"].every((id) => t.view.neighbours("dock").some((n) => n.board === id && n.reached))
    expect(await t.run(joined, 1), "on the map").toBe(true)
    expect(await t.run(() => !joined(), 3), "a board leaves the map for moments").toBe(false)
    t.button.press()
    expect(await t.run(() => t.bulb.on && t.lampOn(), 1), "the button lights both").toBe(true)
    drivePin(t.mcu, BUTTON, true)
    expect(await t.run(() => !t.bulb.on && !t.lampOn(), 1), "BOOT puts both out").toBe(true)
    drivePin(t.mcu, BUTTON, false)
    expect(t.said()).toMatch(/Thread: leader\r\n(A device joined\r\n){2}Lamp on\r\n$/)
    t.network.apply(placedApart(NOWHERE, "dock", "bulb", 900))
    expect(await t.run(() => t.bulb.state !== "child", 40), "the bulb loses its parent").toBe(true)
    expect(t.button.state).toBe("child")
  }, 60_000)
})
