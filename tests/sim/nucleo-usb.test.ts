/** @module-tag slow */
/** @module-tag needs-stm32 */
/**
 * A NUCLEO-F429ZI on the bench running firmware/stm32/usb-cdc-nucleo (CubeMX CDC on OTG FS with
 * VBUS sensing on PA9, and the ST-LINK's VCP on USART3, `pnpm firmware-stm32`). Two USB cables,
 * as on the real board (UM1974 §7.10, MB1137 sheet 4): CN1 into the ST-LINK powers the board and
 * carries the VCP; CN13, the STM32's own Micro-AB, starts with no cable in. Plugged, the PC sees
 * PA9 high through R35, enumerates the CDC device, LD8 lights; out, there is no B session and no
 * pull-up on D+ while the board runs on from CN1. CN13 alone powers nothing: U12 blocks VBUS from
 * +5V — and 5 V through R35 onto PA9 of an unpowered STM32 is past its VDD + 4 V rating, the
 * damage UM1974 §7.10 warns of. Checked with the core in this thread and in a worker thread.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { FIRMWARE } from "../lib/firmware"

function elf(name: string) {
  const path = join(FIRMWARE, "stm32", "build", name)
  if (!existsSync(path)) throw new Error(`${path} is missing — build it with \`pnpm firmware-stm32\``)
  return readFileSync(path).toString("base64")
}

type Core = { bus: { write32: (a: number, v: number) => void; read32: (a: number) => number }; analogRead: (pad: { port: number; pin: number }) => number }

/** PA9, the OTG FS VBUS sensing pad. */
const PA9 = { port: 0, pin: 9 }

/** GPIOG (RM0090 Table 1) and its MODER / BSRR offsets (§8.4). */
const GPIOG = 0x40021800
const MODER = 0x00
const BSRR = 0x18

function bench(workers: boolean) {
  const b = builder(GRID)
  const u = b.place("nucleo-f429zi", 0, 0, { firmware: "usb-cdc-nucleo.elf", firmwareData: elf("usb-cdc-nucleo.elf") })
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
  const cdc = `${u.id}:CN13:0`
  const vcp = `${u.id}:VCP-RX`
  return {
    loop,
    u,
    cdc,
    vcp,
    advance,
    snap: () => snap!,
    port: (id: string) => snap?.ports[id],
    rx: (id: string) => serial[id] ?? "",
    cable: (part: "USB" | "CN13", on: boolean) => {
      parts = { ...parts, [partKey(u.id, part)]: { on } }
      loop.setParts(parts)
    },
    usb: () => snap?.mcus[u.id]?.usb,
    led: (id: string) => snap?.parts[partKey(u.id, id)]?.level ?? 0,
    volts: (pin: string) => snap?.pinVoltage[pinKey(u.id, pin)] ?? 0,
    core: () => (loop as unknown as { mcus: Map<string, { mcu: { mcu: Core } }> }).mcus.get(u.id)!.mcu.mcu,
  }
}

describe.each([
  ["this thread", false],
  ["a worker thread", true],
])("NUCLEO-F429ZI USB OTG FS on CN13 beside the ST-LINK, the core in %s", (_, workers) => {
  const t = bench(workers)
  afterAll(() => t.loop.setRunning(false))

  it("as shipped, CN13 empty: powered from CN1, the VCP talks, no B session and no pull-up on D+", async () => {
    t.loop.setPortLines(t.vcp, { open: true, dtr: true, rts: true })
    await t.advance(0.6)
    expect.soft(t.snap().mcus[t.u.id].running).toBe(true)
    expect.soft(t.volts("CN8-7"), "+3V3 from CN1").toBeGreaterThan(3.2)
    expect.soft(t.rx(t.vcp)).toMatch(/vcp 0\r\nvcp 1\r\n/)
    expect.soft(t.usb()?.state).toBe("unpowered")
    expect.soft(t.usb()?.pulledUp, "PA9 low: the core keeps D+ released").toBe(false)
    expect.soft(t.port(t.cdc), "no CDC port yet").toBeUndefined()
    expect.soft(t.led("LD8"), "no VBUS: LD8 dark").toBeLessThan(0.05)
    expect.soft(t.led("LD7"), "no fault: LD7 dark").toBeLessThan(0.05)
  })

  it("CN13 plugged: VBUS on PA9 through R35, the PC enumerates the CDC device, LD8 lights", async () => {
    t.cable("CN13", true)
    await t.advance(0.8)
    expect(t.usb()?.state, JSON.stringify(t.usb())).toBe("configured")
    expect.soft(t.usb()?.pulledUp).toBe(true)
    const s = t.port(t.cdc)
    expect(s, "CDC port in the snapshot").toBeDefined()
    expect.soft(s?.plugged).toBe(true)
    expect.soft(s?.chip).toBe("USB CDC")
    expect.soft(s?.usb?.product).toBe("STM32 Virtual ComPort")
    expect.soft(s?.usb?.vid).toBe(0x0483)
    expect.soft(t.led("LD8"), "VBUS up: T2 sinks LD8").toBeGreaterThan(0.2)
    expect.soft(t.led("LD7")).toBeLessThan(0.05)
  })

  it("both ports at once: the CDC port ticks and upper-cases, the ST-LINK's VCP still counts and lower-cases", async () => {
    t.loop.setPortLines(t.cdc, { open: true, dtr: true, rts: true })
    await t.advance(0.5)
    expect.soft(t.rx(t.cdc)).toMatch(/tick 0\r\ntick 1\r\n/)
    t.loop.sendSerial(t.cdc, "abc?")
    t.loop.sendSerial(t.vcp, "XYZ")
    await t.advance(0.15)
    expect.soft(t.rx(t.cdc)).toContain("ABCbaud 115200 dtr 1 rts 1")
    expect.soft(t.rx(t.vcp)).toContain("xyz")
    expect.soft(t.port(t.vcp)?.plugged).toBe(true)
    expect.soft(t.port(t.vcp)?.chip).toBe("ST-LINK")
  })

  it("CN13 out: the device goes, D+ released, the board runs on from CN1", async () => {
    const before = t.rx(t.vcp).length
    t.cable("CN13", false)
    await t.advance(0.3)
    expect.soft(t.port(t.cdc)?.plugged).toBe(false)
    expect.soft(t.usb()?.state).toBe("unpowered")
    expect.soft(t.usb()?.pulledUp, "VBUS gone from PA9: no B session").toBe(false)
    expect.soft(t.snap().mcus[t.u.id].running).toBe(true)
    expect.soft(t.rx(t.vcp).slice(before)).toMatch(/vcp \d+\r\n/)
    // C54 (4.7 µF) on VBUS drains through R68 + R69 (69 kΩ, τ ≈ 0.3 s): LD8 fades out.
    await t.advance(0.7)
    expect.soft(t.led("LD8")).toBeLessThan(0.05)
  })

  it.runIf(!workers)("PG6 high turns U12 on: the board drives CN13's VBUS from +5V itself, LD8 lights and PA9 sees it", async () => {
    const core = t.core()
    expect.soft(core.bus.read32(GPIOG + MODER) & (3 << 12), "the firmware set PG6 as an output").toBe(1 << 12)
    expect.soft(core.analogRead(PA9), "U12 off: PA9 low").toBeLessThan(0.5)
    core.bus.write32(GPIOG + BSRR, 1 << 6)
    await t.advance(0.1)
    expect.soft(t.led("LD8"), "VBUS from U12").toBeGreaterThan(0.2)
    expect.soft(core.analogRead(PA9), "+5V less U12's 90 mΩ").toBeGreaterThan(4.9)
    core.bus.write32(GPIOG + BSRR, 1 << 22)
    await t.advance(1)
    expect.soft(t.led("LD8")).toBeLessThan(0.05)
    expect.soft(core.analogRead(PA9)).toBeLessThan(1)
  })

  it("CN1 out: the board goes dark, VCP and all, nothing burnt", async () => {
    t.cable("USB", false)
    await t.advance(0.3)
    expect.soft(t.volts("CN8-7")).toBeLessThan(0.5)
    expect.soft(t.snap().mcus[t.u.id].powered, "core powered").toBe(false)
    expect.soft(t.port(t.vcp)?.plugged).toBe(false)
    expect.soft(Object.keys(t.snap().damage)).toEqual([])
  })

  it("CN13 into the unpowered board: VBUS powers nothing (U12 blocks it), and 5 V on PA9 past VDD + 4 V burns the STM32, as UM1974 warns", async () => {
    t.cable("CN13", true)
    await t.advance(0.3)
    expect.soft(t.volts("CN8-9"), "+5V stays dark").toBeLessThan(0.5)
    expect.soft(t.volts("CN8-7"), "+3V3 stays dark").toBeLessThan(0.5)
    expect.soft(t.led("LD8"), "+3V3_PER dark: LD8 too").toBeLessThan(0.05)
    expect.soft(t.usb()?.state).not.toBe("configured")
    expect.soft(Object.values(t.snap().damage).map((d) => d.reason)).toEqual([expect.stringMatching(/^voltage 4\.\d+ V exceeds the 4\.00 V rating$/)])
  })
})
