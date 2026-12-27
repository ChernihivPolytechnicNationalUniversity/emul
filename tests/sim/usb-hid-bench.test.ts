/** @module-tag slow */
/** @module-tag needs-stm32 */
/**
 * A Black Pill on the bench running firmware/stm32/tinyusb-cdc-hid (TinyUSB CDC + keyboard,
 * `pnpm firmware-stm32`): the PC holds a COM port and a keyboard from the one cable. The keyboard's
 * reports reach the Computer tab's store; the board's KEY button types "hi" into the PC; the PC's
 * Caps Lock — set from the tab, or pressed on the keyboard itself — lights the board's LED through
 * the keyboard's output report, as on a PC whose lock state is one for every keyboard.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, type PartState } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { HidStore } from "@/components/computer/hid-store"
import { serialSources, PortNamer } from "@/components/computer/sources"
import { FIRMWARE } from "../lib/firmware"
import { spawnNodeCore } from "../../scripts/lib/core-threads"

function elf(name: string) {
  const path = join(FIRMWARE, "stm32", "build", name)
  if (!existsSync(path)) throw new Error(`${path} is missing — build it with \`pnpm firmware-stm32\``)
  return readFileSync(path).toString("base64")
}

function bench(workers = false) {
  const b = builder(GRID)
  const u = b.place("weact-blackpill-f411", 0, 0, { firmware: "tinyusb-cdc-hid.elf", firmwareData: elf("tinyusb-cdc-hid.elf") })
  const doc = b.doc
  const loop = new SimLoop()
  if (workers) loop.spawnCore = () => spawnNodeCore()
  let parts: Record<string, PartState> = { ...doc.parts }
  loop.setDoc(doc)
  loop.setParts(parts)
  loop.setRunning(true)
  let clock = 0
  let snap: Snapshot | null = null
  const store = new HidStore()
  const serial: Record<string, string> = {}
  const advance = async (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end - 1e-9) {
      clock = Math.min(end, clock + 10)
      loop.advance(clock)
      if (workers) await new Promise((r) => setTimeout(r, 0))
      snap = loop.snapshot()
      if (snap) store.push(snap.hid, snap.hids)
      for (const [id, chunks] of Object.entries(snap?.serial ?? {}))
        for (const c of chunks) if (c.kind === "rx") serial[id] = (serial[id] ?? "") + new TextDecoder().decode(Uint8Array.from(c.bytes))
    }
  }
  const setPart = (part: string, state: PartState) => {
    parts = { ...parts, [partKey(u.id, part)]: state }
    loop.setParts(parts)
  }
  const kbd = `${u.id}:USB:hid1`
  const port = `${u.id}:USB:0`
  return { loop, u, doc, kbd, port, advance, setPart, store, snap: () => snap, rx: () => serial[port] ?? "" }
}

describe.each([
  ["this thread", false],
  ["a worker thread", true],
])("Black Pill TinyUSB keyboard on the bench, the core in %s", (_, workers) => {
  const t = bench(workers)
  afterAll(() => t.loop.setRunning(false))

  it("the PC lists the device, a COM port and a keyboard for the one cable, and nothing is typed by itself", async () => {
    await t.advance(0.8)
    expect.soft(t.store.peek(t.kbd)?.typed ?? "", "KEY was not pressed").toBe("")
    const h = t.snap()?.hids[t.kbd]
    expect(h, JSON.stringify(t.snap()?.mcus[t.u.id]?.usb)).toBeDefined()
    expect.soft(h?.present).toBe(true)
    expect.soft(h?.usage).toBe("keyboard")
    expect.soft(h?.layout?.usesIds).toBe(true)
    const list = serialSources(t.doc, t.snap()!.ports, new Map(), new PortNamer(), (o) => t.snap()?.mcus[o]?.usb, t.snap()!.hids)
    expect.soft(list.map((s) => `${s.kind} ${s.name}`)).toEqual(["usb USB", "port COM3", "hid Keyboard"])
  })

  it("KEY on the board types 'hi' into the PC", async () => {
    t.setPart("KEY", { pressed: true })
    await t.advance(0.1)
    t.setPart("KEY", { pressed: false })
    await t.advance(0.2)
    const log = t.store.peek(t.kbd)!
    expect.soft(log.typed).toBe("hi")
    expect.soft(log.held).toEqual([])
    expect.soft(log.rows.some((r) => r.meaning === "↓ H")).toBe(true)
  })

  it("Caps Lock from the Computer tab lights the board's LED and types capitals", async () => {
    t.loop.setPortLines(t.port, { open: true, dtr: true, rts: false })
    await t.advance(0.05)
    t.loop.setHidLocks({ caps: true })
    await t.advance(0.1)
    expect.soft(t.snap()?.hids[t.kbd]?.locks.caps).toBe(true)
    expect.soft(t.rx()).toContain("caps 1")
    const log = t.store.peek(t.kbd)!
    expect.soft(log.rows.some((r) => r.dir === "out" && r.meaning === "LEDs: Caps Lock")).toBe(true)
    t.loop.sendSerial(t.port, "!")
    await t.advance(0.2)
    expect.soft(log.typed).toBe("hiHI")
    t.loop.setHidLocks({ caps: false })
    await t.advance(0.1)
    expect.soft(t.rx()).toContain("caps 0")
  })

  it("unplugged, the keyboard stays listed, greyed; back in, present again", async () => {
    t.setPart("USB", { on: false })
    await t.advance(0.2)
    expect.soft(t.snap()?.hids[t.kbd]?.present).toBe(false)
    t.setPart("USB", { on: true })
    await t.advance(1)
    expect.soft(t.snap()?.hids[t.kbd]?.present).toBe(true)
  })
})
