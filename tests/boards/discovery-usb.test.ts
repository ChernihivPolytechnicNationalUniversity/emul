/** @module-tag slow */
/** @module-tag needs-stm32 */
/**
 * The STM32F4-Discovery's own USB on CN5, the OTG FS micro-AB (MB997 schematic G-01 sheet 6; UM1472
 * §7.8), running firmware/stm32/usb-cdc-disco (CubeMX CDC with VBUS sensing on PA9, `pnpm
 * firmware-stm32`). CN1 (the ST-LINK's mini-B) powers the board; CN5 ships with no cable in. A cable
 * from the PC in CN5 puts its VBUS straight on PA9 and lights LD7; the core sees a B session there,
 * pulls D+ up and the PC enumerates a COM port. CN5 never powers the board: the STMPS2141 behind it
 * is off and blocks reverse current. Text both ways in this thread is in board-usb.test.ts.
 */
import { describe, expect, it, onTestFinished } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { stm32Build } from "../lib/usb-device"

const image = (name: string) => stm32Build(name).toString("base64")

const PA9 = "P2-44"
const VDD = "P1-3"

function bench(workers: boolean, opts: { shortVbus?: boolean } = {}) {
  const b = builder(GRID)
  const u = b.place("stm32f4-discovery", 0, 0, { firmware: "usb-cdc-disco.elf", firmwareData: image("usb-cdc-disco.elf") })
  // A wire from PA9 to GND holds CN5's VBUS off the pin while the PC still powers the cable.
  if (opts.shortVbus) b.wire(u, PA9, u, "P2-49")
  const doc = b.doc
  const loop = new SimLoop()
  const failures: string[] = []
  loop.onFailure = (f) => failures.push(`${f.ref}: ${f.damage.reason}`)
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
  const port = `${u.id}:CN5:0`
  const plug = (part: "CN5" | "USB", on: boolean) => {
    parts = { ...parts, [partKey(u.id, part)]: { on } }
    loop.setParts(parts)
  }
  const press = (part: "B2", pressed: boolean) => {
    parts = { ...parts, [partKey(u.id, part)]: { pressed } }
    loop.setParts(parts)
  }
  return {
    loop,
    failures,
    port,
    advance,
    plug,
    press,
    status: () => snap?.ports[port],
    rx: () => serial[port] ?? "",
    usb: () => snap?.mcus[u.id]?.usb,
    volts: (pin: string) => snap?.pinVoltage[pinKey(u.id, pin)] ?? NaN,
    lit: (id: string) => !!snap?.parts[partKey(u.id, id)]?.on,
  }
}

describe("discovery-usb", () => {
  it("follows CN5's cable, a RESET and the loss of CN1, and never runs from CN5 itself", async () => {
    const t = bench(false)
    onTestFinished(() => t.loop.setRunning(false))
    await t.advance(0.8)
    expect.soft(t.volts(VDD), "as shipped: VDD from CN1").toBeGreaterThan(2.9)
    expect.soft(t.lit("LD2"), "as shipped: LD2 PWR").toBe(true)
    expect.soft(t.volts(PA9), "as shipped: PA9 (VBUS_FS)").toBeLessThan(0.7)
    expect.soft(t.lit("LD7"), "as shipped: LD7 VBUS").toBe(false)
    expect.soft(t.usb()?.state, "as shipped").toBe("unpowered")
    expect.soft(t.usb()?.pulledUp, "as shipped: no B session, no pull-up on D+").toBe(false)
    expect.soft(t.status(), "as shipped: no port").toBeUndefined()

    t.plug("CN5", true)
    await t.advance(0.8)
    expect.soft(t.volts(PA9), "CN5 in: PA9 at the host's 5 V").toBeGreaterThan(4.9)
    expect.soft(t.lit("LD7"), "CN5 in: LD7 VBUS").toBe(true)
    expect.soft(t.usb()?.state, `CN5 in: ${JSON.stringify(t.usb())}`).toBe("configured")
    expect.soft(t.usb()?.problems, "CN5 in").toEqual([])
    const s = t.status()
    expect.soft(s, "CN5 in: port in the snapshot").toBeDefined()
    expect.soft(s?.plugged, "CN5 in").toBe(true)
    expect.soft(s?.chip, "CN5 in").toBe("USB CDC")
    expect.soft(s?.usb?.product, "CN5 in").toBe("STM32 Virtual ComPort")
    expect.soft(s?.usb?.vid, "CN5 in").toBe(0x0483)

    t.plug("CN5", false)
    await t.advance(0.05)
    expect.soft(t.status()?.plugged, "CN5 out").toBe(false)
    expect.soft(t.usb()?.state, "CN5 out").toBe("unpowered")
    expect.soft(t.volts(PA9), "CN5 out: PA9 below the 4.4 V B-session threshold within 50 ms").toBeLessThan(4.4)
    // C49 4.7 µF through R56 47 kΩ and T1's base-emitter junction: τ ≈ 0.22 s, down to a Vbe.
    await t.advance(2)
    expect.soft(t.volts(PA9), "CN5 out: PA9 down to T1's Vbe").toBeLessThan(0.8)
    expect.soft(t.lit("LD7"), "CN5 out: LD7").toBe(false)
    expect.soft(t.volts(VDD), "CN5 out: VDD from CN1").toBeGreaterThan(2.9)
    t.plug("CN5", true)
    await t.advance(1)
    expect.soft(t.status()?.plugged, "CN5 out: back in: the port returns").toBe(true)

    t.press("B2", true)
    await t.advance(0.1)
    expect.soft(t.usb()?.state, "RESET: VBUS on, nothing on D+").toBe("detached")
    expect.soft(t.status()?.plugged, "RESET: the port greyed").toBe(false)
    expect.soft(t.lit("LD7"), "RESET: LD7 stays on VBUS").toBe(true)
    t.press("B2", false)
    await t.advance(1)
    expect.soft(t.usb()?.state, "RESET").toBe("configured")
    expect.soft(t.status()?.plugged, "RESET").toBe(true)

    expect.soft(t.failures, "CN1 out: nothing burnt so far").toEqual([])
    t.plug("USB", false)
    await t.advance(0.3)
    expect.soft(t.volts(VDD), "CN1 out: VDD").toBeLessThan(0.5)
    expect.soft(t.lit("LD2"), "CN1 out: LD2 PWR").toBe(false)
    expect.soft(t.lit("LD7"), "CN1 out: LD7 runs from 3V: dark").toBe(false)
    // The host's 5 V on PA9 with VDD at 0 is past DS8626 Table 11's VDD + 4 V for an FT pin, which the model counts as
    // damage to U1, as it does for any pin over its absolute maximum rating.
    expect.soft(t.failures.join("\n"), "CN1 out").toMatch(/^U1: voltage \d\.\d+ V exceeds the 4\.00 V rating$/)
  })

  it("with the cable in but PA9 held at 0 V the core sees no B session, and the board says why", async () => {
    const t = bench(false, { shortVbus: true })
    t.plug("CN5", true)
    await t.advance(0.8)
    t.loop.setRunning(false)
    expect.soft(t.volts(PA9)).toBeLessThan(0.1)
    expect.soft(t.usb()?.pulledUp).toBe(false)
    expect.soft(t.usb()?.state).not.toBe("configured")
    expect.soft(t.usb()?.problems.join("\n")).toMatch(/VBUS sensing is on but PA9 is at 0\.\d V/)
  })

  it("with the core in a worker thread the PC opens the same port, and typed text comes back upper-cased", async () => {
    const t = bench(true)
    t.plug("CN5", true)
    await t.advance(1.2)
    expect(t.usb()?.state, JSON.stringify(t.usb())).toBe("configured")
    t.loop.setPortLines(t.port, { open: true, dtr: true, rts: true })
    await t.advance(0.5)
    expect.soft(t.rx()).toMatch(/tick 0\r\ntick 1\r\n/)
    t.loop.sendSerial(t.port, "abc?")
    await t.advance(0.1)
    expect.soft(t.rx()).toContain("ABCbaud 115200 dtr 1 rts 1")
    t.plug("CN5", false)
    await t.advance(0.1)
    expect.soft(t.status()?.plugged, "gone with the cable").toBe(false)
    t.loop.setRunning(false)
  })
})
