import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, onTestFinished } from "vitest"
import { BL616C50 } from "@/mcu/bl616/chip"
import { placedApart, type NetDoc } from "@/net/doc"
import { openPan } from "@/net/pan"
import { PanView } from "@/net/pan-view"
import { Bl616Core } from "@/sim/bl616-core"
import { consoleOf, drivePin, levelOf, typeLine } from "../lib/bl616"
import { shareAir } from "../lib/on-air"

const BUTTON = 11
const LED = 17
const LAMP = 27
const BOOT = 2
const CONSOLE_IN = 22
const NOWHERE: NetDoc = { devices: [], cables: [] }
const image = readFileSync(join(import.meta.dirname, "../../site/public/firmware/m0s-dock-thread.bin"))

function pair() {
  const said: (() => string)[] = []
  const air = shareAir({ one: image, two: image }, NOWHERE, (file) => {
    const core = new Bl616Core(BL616C50)
    return { core, load: () => {
      core.load(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer, "thread.bin")
      said.push(consoleOf(core.mcu))
      drivePin(core.mcu, CONSOLE_IN, true)
      drivePin(core.mcu, BOOT, false)
      drivePin(core.mcu, BUTTON, true)
    } }
  })
  const view = new PanView(openPan(air.name))
  onTestFinished(() => view.close())
  const boards = air.cores.map(({ mcu }, n) => ({
    lit: () => levelOf(mcu, LED) === "high" && levelOf(mcu, LAMP) === "low",
    dark: () => levelOf(mcu, LED) === "low" && levelOf(mcu, LAMP) === "high",
    hold: (down: boolean) => drivePin(mcu, BUTTON, !down),
    said: () => said[n](),
    type: (line: string) => typeLine(mcu, line),
  }))
  return { ...air, view, boards }
}

describe("bl616 thread", () => {
  it("joins two boards, and the button of either switches the LED of both until they are too far apart", async () => {
    const { run, view, network, boards: [one, two] } = pair()
    const linked = () => view.neighbours("one").some((n) => n.board === "two" && n.reached)
    const joined = () => [one, two].some((b) => b.said().includes("Thread: child\r\n")) && [one, two].some((b) => b.said().includes("A device joined\r\n"))
    expect(await run(() => joined() && linked(), 40), "one network").toBe(true)
    expect(["one", "two"].map((id) => view.threadRole(id)?.role).sort(), "on the map").toEqual(["child", "router"])
    two.type("ipaddr")
    await run(() => false, 0.2)
    const home = /fdde:ad00:beef:0:(?!0:ff:)[0-9a-f:]+/.exec(two.said())?.[0]
    one.type(`ping ${home}`)
    expect(await run(() => /bytes from [^\r]*: icmp_seq=1 hlim=\d+ time=\d+ms/.test(one.said()), 2), `a ping of ${home} comes back`).toBe(true)
    one.type("state")
    expect(await run(() => /(child|leader|router)\r\nDone/.test(one.said()), 1), "its role").toBe(true)
    one.hold(true)
    expect(await run(() => one.lit() && two.lit(), 1), "the first button lights both").toBe(true)
    one.hold(false)
    await run(() => false, 0.1)
    two.hold(true)
    expect(await run(() => one.dark() && two.dark(), 1), "the second button puts both out").toBe(true)
    two.hold(false)
    await run(() => false, 0.1)
    network.apply(placedApart(NOWHERE, "one", "two", 900))
    one.hold(true)
    expect(await run(() => one.lit(), 1)).toBe(true)
    expect(await run(() => two.lit(), 2), "the message is lost on the way").toBe(false)
  }, 60_000)
})
