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
 * damage UM1974 §7.10 warns of. A core in a worker thread is in discovery-usb.test.ts.
 */
import { describe, expect, it, onTestFinished } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { stm32Build } from "../lib/usb-device"
import { coreOn } from "../lib/core-on"

const image = (name: string) => stm32Build(name).toString("base64")

/** PA9, the OTG FS VBUS sensing pad. */
const PA9 = { port: 0, pin: 9 }

/** GPIOG (RM0090 Table 1) and its MODER / BSRR offsets (§8.4). */
const GPIOG = 0x40021800
const MODER = 0x00
const BSRR = 0x18

function bench() {
  const b = builder(GRID)
  const u = b.place("nucleo-f429zi", 0, 0, { firmware: "usb-cdc-nucleo.elf", firmwareData: image("usb-cdc-nucleo.elf") })
  const doc = b.doc
  const loop = new SimLoop()
  let parts = { ...doc.parts }
  loop.setDoc(doc)
  loop.setParts(parts)
  loop.setRunning(true)
  onTestFinished(() => loop.setRunning(false))
  let clock = 0
  const serial: Record<string, string> = {}
  let snap: Snapshot | null = null
  const advance = (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end - 1e-9) {
      clock = Math.min(end, clock + 10)
      loop.advance(clock)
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
    core: () => coreOn(loop, u.id),
  }
}

describe("nucleo-usb: OTG FS on CN13 beside the ST-LINK", () => {
  it("follows CN13's cable while the ST-LINK's port talks on, and both ports talk at once", () => {
    const t = bench()
    t.loop.setPortLines(t.vcp, { open: true, dtr: true, rts: true })
    t.advance(0.6)
    expect.soft(t.snap().mcus[t.u.id].running, "as shipped").toBe(true)
    expect.soft(t.volts("CN8-7"), "as shipped: +3V3 from CN1").toBeGreaterThan(3.2)
    expect.soft(t.rx(t.vcp), "as shipped").toMatch(/vcp 0\r\nvcp 1\r\n/)
    expect.soft(t.usb()?.state, "as shipped").toBe("unpowered")
    expect.soft(t.usb()?.pulledUp, "as shipped: PA9 low, the core keeps D+ released").toBe(false)
    expect.soft(t.port(t.cdc), "as shipped: no CDC port yet").toBeUndefined()
    expect.soft(t.led("LD8"), "as shipped: no VBUS, LD8 dark").toBeLessThan(0.05)
    expect.soft(t.led("LD7"), "as shipped: no fault, LD7 dark").toBeLessThan(0.05)

    t.cable("CN13", true)
    t.advance(0.8)
    expect.soft(t.usb()?.state, `CN13 in: ${JSON.stringify(t.usb())}`).toBe("configured")
    expect.soft(t.usb()?.pulledUp, "CN13 in").toBe(true)
    const s = t.port(t.cdc)
    expect.soft(s, "CN13 in: CDC port in the snapshot").toBeDefined()
    expect.soft(s?.plugged, "CN13 in").toBe(true)
    expect.soft(s?.chip, "CN13 in").toBe("USB CDC")
    expect.soft(s?.usb?.product, "CN13 in").toBe("STM32 Virtual ComPort")
    expect.soft(s?.usb?.vid, "CN13 in").toBe(0x0483)
    expect.soft(t.led("LD8"), "CN13 in: VBUS up: T2 sinks LD8").toBeGreaterThan(0.2)
    expect.soft(t.led("LD7"), "CN13 in").toBeLessThan(0.05)

    t.loop.setPortLines(t.cdc, { open: true, dtr: true, rts: true })
    t.advance(0.5)
    expect.soft(t.rx(t.cdc), "both ports").toMatch(/tick 0\r\ntick 1\r\n/)
    t.loop.sendSerial(t.cdc, "abc?")
    t.loop.sendSerial(t.vcp, "XYZ")
    t.advance(0.15)
    expect.soft(t.rx(t.cdc), "both ports").toContain("ABCbaud 115200 dtr 1 rts 1")
    expect.soft(t.rx(t.vcp), "both ports").toContain("xyz")
    expect.soft(t.port(t.vcp)?.plugged, "both ports").toBe(true)
    expect.soft(t.port(t.vcp)?.chip, "both ports").toBe("ST-LINK")

    const before = t.rx(t.vcp).length
    t.cable("CN13", false)
    t.advance(0.3)
    expect.soft(t.port(t.cdc)?.plugged, "CN13 out").toBe(false)
    expect.soft(t.usb()?.state, "CN13 out").toBe("unpowered")
    expect.soft(t.usb()?.pulledUp, "CN13 out: VBUS gone from PA9: no B session").toBe(false)
    expect.soft(t.snap().mcus[t.u.id].running, "CN13 out").toBe(true)
    expect.soft(t.rx(t.vcp).slice(before), "CN13 out").toMatch(/vcp \d+\r\n/)
    // C54 (4.7 µF) on VBUS drains through R68 + R69 (69 kΩ, τ ≈ 0.3 s): LD8 fades out.
    t.advance(0.7)
    expect.soft(t.led("LD8"), "CN13 out").toBeLessThan(0.05)
  })

  it("PG6 high turns U12 on: the board drives CN13's VBUS from +5V itself, LD8 lights and PA9 sees it", () => {
    const t = bench()
    t.advance(0.6)
    const core = t.core()
    expect.soft(core.bus.read32(GPIOG + MODER) & (3 << 12), "the firmware set PG6 as an output").toBe(1 << 12)
    expect.soft(core.analogRead(PA9), "U12 off: PA9 low").toBeLessThan(0.5)
    core.bus.write32(GPIOG + BSRR, 1 << 6)
    t.advance(0.1)
    expect.soft(t.led("LD8"), "VBUS from U12").toBeGreaterThan(0.2)
    expect.soft(core.analogRead(PA9), "+5V less U12's 90 mΩ").toBeGreaterThan(4.9)
    core.bus.write32(GPIOG + BSRR, 1 << 22)
    t.advance(1)
    expect.soft(t.led("LD8")).toBeLessThan(0.05)
    expect.soft(core.analogRead(PA9)).toBeLessThan(1)
  })

  it("without CN1 is dark, and CN13 then powers nothing and burns PA9 past VDD + 4 V (UM1974 §7.10)", () => {
    const t = bench()
    t.advance(0.6)
    t.cable("USB", false)
    t.advance(0.3)
    expect.soft(t.volts("CN8-7"), "CN1 out").toBeLessThan(0.5)
    expect.soft(t.snap().mcus[t.u.id].powered, "CN1 out: core powered").toBe(false)
    expect.soft(t.port(t.vcp)?.plugged, "CN1 out").toBe(false)
    expect.soft(Object.keys(t.snap().damage), "CN1 out").toEqual([])

    t.cable("CN13", true)
    t.advance(0.3)
    expect.soft(t.volts("CN8-9"), "CN13 into the unpowered board: +5V stays dark").toBeLessThan(0.5)
    expect.soft(t.volts("CN8-7"), "CN13 into the unpowered board: +3V3 stays dark").toBeLessThan(0.5)
    expect.soft(t.led("LD8"), "CN13 into the unpowered board: +3V3_PER dark: LD8 too").toBeLessThan(0.05)
    expect.soft(t.usb()?.state, "CN13 into the unpowered board").not.toBe("configured")
    expect.soft(Object.values(t.snap().damage).map((d) => d.reason), "CN13 into the unpowered board").toEqual([expect.stringMatching(/^voltage 4\.\d+ V exceeds the 4\.00 V rating$/)])
  })
})
