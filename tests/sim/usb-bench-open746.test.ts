/** @module-tag needs-stm32 */
/**
 * An Open746I-C on the bench running firmware/stm32/usb-cdc-f746 (CubeMX CDC, 48 MHz from PLLSAI
 * P, `pnpm firmware-stm32`): the Core746I's micro-USB (MUSB) is the F746's OTG FS port and, with
 * SW1 at USB as shipped, the module's power. With that cable in the PC enumerates it and a port
 * appears in the Computer tab beside the CP2102's; opened with DTR it ticks and echoes; the cable
 * out, the module goes dark and the port with it. VBUS sensing needs the OTG JMP's VBUS cap, empty
 * as shipped. Checked with the core in this thread and in a worker thread.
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

function bench(workers: boolean, image = "usb-cdc-f746.elf", parts0: Record<string, { on: boolean }> = {}) {
  const b = builder(GRID)
  const u = b.place("open746i-c", 0, 0, { firmware: image, firmwareData: elf(image) })
  const doc = b.doc
  const loop = new SimLoop()
  if (workers) loop.spawnCore = () => spawnNodeCore()
  let parts = { ...doc.parts, ...Object.fromEntries(Object.entries(parts0).map(([k, v]) => [partKey(u.id, k), v])) }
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
  const port = `${u.id}:MUSB:0`
  return {
    loop,
    u,
    port,
    advance,
    status: () => snap?.ports[port],
    rx: () => serial[port] ?? "",
    set: (part: string, on: boolean) => {
      parts = { ...parts, [partKey(u.id, part)]: { on } }
      loop.setParts(parts)
    },
    usb: () => snap?.mcus[u.id]?.usb,
  }
}

describe.each([
  ["this thread", false],
  ["a worker thread", true],
])("Open746I-C module USB CDC on the bench, the core in %s", (_, workers) => {
  const t = bench(workers)
  afterAll(() => t.loop.setRunning(false))

  it("the PC enumerates the module's USB: a port appears, the device named as its descriptors say", async () => {
    await t.advance(0.8)
    expect(t.usb()?.state, JSON.stringify(t.usb())).toBe("configured")
    expect.soft(t.usb()?.problems).toEqual([])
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
  })

  it("the module's cable out: with SW1 at USB the module loses power and the PC its device; back in, it reconnects", async () => {
    // BOOT at SYSTEM (as the board starts) would bring the core up in ST's bootloader after the
    // power cycle, which is not modelled: on FLASH the program runs from the power-on reset.
    t.set("BOOT", false)
    t.set("MUSB", false)
    await t.advance(0.2)
    expect.soft(t.status()?.plugged).toBe(false)
    expect.soft(t.usb()?.state).toBe("unpowered")
    t.set("MUSB", true)
    // The CP2102's RTS holds D+ up through JMP2 from the moment the module has power: the PC starts
    // enumerating at once, and the firmware has its USB up before the host's first request.
    await t.advance(1)
    expect.soft(t.status()?.plugged).toBe(true)
    expect.soft(t.usb()?.state).toBe("configured")
    const before = t.rx().length
    await t.advance(0.5)
    expect.soft(t.rx().slice(before), "reopened with DTR: ticking again").toMatch(/tick \d+\r\n/)
  })
})

describe("Open746I-C module USB with VBUS sensing on", () => {
  it("the OTG JMP's VBUS cap empty (as shipped): no B session, the core answers nothing — but the CP2102's RTS holds D+ up through JMP2, so the PC sees a device that fails", async () => {
    const t = bench(false, "usb-cdc-f746-vbus.elf")
    await t.advance(0.6)
    t.loop.setRunning(false)
    expect.soft(t.usb()?.state).not.toBe("configured")
    expect.soft(t.usb()?.pulledUp, "D+ held up by RTS, not by the core").toBe(true)
    const why = t.usb()?.problems.join(" ")
    expect.soft(why).toMatch(/VBUS sensing is on but PA9 is at \d\.\d V/)
    expect.soft(why).toMatch(/The board pulls D\+ up \(PA12 at 3\.\d V\) but the OTG FS core has no B session/)
  })

  it("the cap fitted: PA9 at the module USB's 5 V, the same image enumerates", async () => {
    const t = bench(false, "usb-cdc-f746-vbus.elf", { OTG_VBUS: { on: true } })
    await t.advance(0.8)
    t.loop.setRunning(false)
    expect(t.usb()?.state, JSON.stringify(t.usb())).toBe("configured")
  })
})
