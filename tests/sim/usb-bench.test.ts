/** @module-tag slow */
/** @module-tag needs-stm32 */
/**
 * A Black Pill on the bench running firmware/stm32/usb-cdc (CubeMX CDC, `pnpm firmware-stm32`):
 * its USB-C is both its power and its data, so with the cable in the PC enumerates it and a port
 * appears in the Computer tab with no wire on the field; opened with DTR it ticks, what is typed
 * comes back upper-cased; the cable out, the board goes dark and the port with it. Checked with the
 * core in this thread and in a worker thread (the USB commands and events then travel as messages).
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { FIRMWARE } from "../lib/firmware"

function elf(name: string) {
  const path = join(FIRMWARE, "stm32", "build", name)
  if (!existsSync(path)) throw new Error(`${path} is missing — build it with \`pnpm firmware-stm32\``)
  return readFileSync(path).toString("base64")
}

function bench(workers: boolean) {
  const b = builder(GRID)
  const u = b.place("weact-blackpill-f411", 0, 0, { firmware: "usb-cdc.elf", firmwareData: elf("usb-cdc.elf") })
  const doc = b.doc
  const loop = new SimLoop()
  if (workers) loop.spawnCore = () => spawnNodeCore()
  let parts = { ...doc.parts }
  loop.setDoc(doc)
  loop.setParts(parts)
  loop.setRunning(true)
  let clock = 0
  const serial: Record<string, string> = {}
  let snap: Snapshot | null = null
  const advance = async (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end - 1e-9) {
      clock = Math.min(end, clock + 10)
      loop.advance(clock)
      if (workers) await new Promise((r) => setTimeout(r, 0))
      snap = loop.snapshot()
      for (const [id, chunks] of Object.entries(snap?.serial ?? {}))
        for (const c of chunks) if (c.kind === "rx") serial[id] = (serial[id] ?? "") + new TextDecoder().decode(Uint8Array.from(c.bytes))
    }
  }
  const port = `${u.id}:USB:0`
  return {
    loop,
    u,
    port,
    advance,
    status: () => snap?.ports[port],
    rx: () => serial[port] ?? "",
    unplug: (on: boolean) => {
      parts = { ...parts, [partKey(u.id, "USB")]: { on } }
      loop.setParts(parts)
    },
    usb: () => snap?.mcus[u.id]?.usb,
  }
}

describe.each([
  ["this thread", false],
  ["a worker thread", true],
])("Black Pill USB CDC on the bench, the core in %s", (_, workers) => {
  const t = bench(workers)
  afterAll(() => t.loop.setRunning(false))

  it("the PC enumerates it: a port appears, the device named as its descriptors say", async () => {
    await t.advance(0.8)
    expect(t.usb()?.state, JSON.stringify(t.usb())).toBe("configured")
    const s = t.status()
    expect(s, "port in the snapshot").toBeDefined()
    expect.soft(s?.plugged).toBe(true)
    expect.soft(s?.chip).toBe("USB CDC")
    expect.soft(s?.usb?.product).toBe("STM32 Virtual ComPort")
    expect.soft(s?.usb?.vid).toBe(0x0483)
    expect.soft(t.rx(), "closed port: nothing read").toBe("")
  })

  it("opened with DTR it ticks; typed text comes back upper-cased", async () => {
    t.loop.setPortLines(t.port, { open: true, dtr: true, rts: true })
    await t.advance(0.5)
    expect.soft(t.rx()).toMatch(/tick 0\r\ntick 1\r\n/)
    t.loop.sendSerial(t.port, "abc?")
    await t.advance(0.1)
    expect.soft(t.rx()).toContain("ABCbaud 115200 dtr 1 rts 1")
    t.loop.setPortFormat(t.port, 9600, "8N1")
    t.loop.sendSerial(t.port, "?")
    await t.advance(0.1)
    expect.soft(t.rx()).toContain("baud 9600 dtr 1 rts 1")
  })

  it("the cable out: the board loses power and the PC its device; back in, it reconnects and the open port with it", async () => {
    t.unplug(false)
    await t.advance(0.2)
    expect.soft(t.status()?.plugged).toBe(false)
    expect.soft(t.usb()?.state).toBe("unpowered")
    t.unplug(true)
    await t.advance(1)
    expect.soft(t.status()?.plugged).toBe(true)
    const before = t.rx().length
    await t.advance(0.5)
    expect.soft(t.rx().slice(before), "reopened with DTR: ticking from 0 again").toMatch(/tick \d+\r\n/)
  })
})
