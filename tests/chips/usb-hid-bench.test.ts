/** @module-tag slow */
/** @module-tag needs-stm32 */
/**
 * A Black Pill on the bench running firmware/stm32/tinyusb-cdc-hid (TinyUSB CDC + keyboard,
 * `pnpm firmware-stm32`): the PC holds a COM port and a keyboard from the one cable. The keyboard's
 * reports reach the Computer tab's store; the board's KEY button types "hi" into the PC; the PC's
 * Caps Lock — set from the tab, or pressed on the keyboard itself — lights the board's LED through
 * the keyboard's output report, as on a PC whose lock state is one for every keyboard.
 */
import { describe, expect, it, onTestFinished } from "vitest"
import { HidStore } from "@/components/computer/hid-store"
import { serialSources, PortNamer } from "@/components/computer/sources"
import { usbBench } from "../lib/usb-bench"

/** The Black Pill 0.8 s after power-up: enumerated, both functions bound. */
async function keyboard(workers: boolean) {
  const store = new HidStore()
  let printed = ""
  const bench = usbBench("weact-blackpill-f411", "tinyusb-cdc-hid.elf", workers, (snap) => {
    store.push(snap.hid, snap.hids)
    for (const chunk of snap.serial?.[port] ?? []) if (chunk.kind === "rx") printed += new TextDecoder().decode(Uint8Array.from(chunk.bytes))
  })
  const kbd = `${bench.u.id}:USB:hid1`
  const port = `${bench.u.id}:USB:0`
  onTestFinished(() => bench.loop.setRunning(false))
  await bench.advance(0.8)
  return { ...bench, kbd, port, printed: () => printed, log: () => store.peek(kbd), hid: () => bench.snap()?.hids[kbd] }
}

describe.each([
  ["this thread", false],
  ["a worker thread", true],
])("USB keyboard of a Black Pill on the bench, the core in %s", (_, workers) => {
  it("is listed with a COM port for the one cable, types nothing by itself, and is absent while unplugged", async () => {
    const t = await keyboard(workers)
    expect.soft(t.log()?.typed ?? "", "KEY was not pressed").toBe("")
    expect.soft(t.hid(), JSON.stringify(t.usb())).toMatchObject({ present: true, usage: "keyboard", layout: { usesIds: true } })
    const list = serialSources(t.doc, t.snap()!.ports, new Map(), new PortNamer(), (o) => t.snap()?.mcus[o]?.usb, t.snap()!.hids)
    expect.soft(list.map((s) => `${s.kind} ${s.name}`)).toEqual(["usb USB", "port COM3", "hid Keyboard"])
    t.setPart("USB", { on: false })
    await t.advance(0.2)
    expect.soft(t.hid()?.present, "unplugged: still listed").toBe(false)
    t.setPart("USB", { on: true })
    await t.advance(1)
    expect.soft(t.hid()?.present, "plugged back").toBe(true)
  })

  it("types 'hi' into the PC on the board's KEY, and capitals once the tab sets Caps Lock", async () => {
    const t = await keyboard(workers)
    t.setPart("KEY", { pressed: true })
    await t.advance(0.1)
    t.setPart("KEY", { pressed: false })
    await t.advance(0.2)
    expect.soft(t.log(), "KEY").toMatchObject({ typed: "hi", held: [] })
    expect.soft(t.log()?.rows.map((r) => r.meaning), "KEY").toContain("↓ H")

    t.loop.setPortLines(t.port, { open: true, dtr: true, rts: false })
    await t.advance(0.05)
    t.loop.setHidLocks({ caps: true })
    await t.advance(0.1)
    expect.soft(t.hid()?.locks.caps, "Caps Lock").toBe(true)
    expect.soft(t.printed(), "Caps Lock reaches the board").toContain("caps 1")
    expect.soft(t.log()?.rows.filter((r) => r.dir === "out").map((r) => r.meaning), "Caps Lock").toContain("LEDs: Caps Lock")
    t.loop.sendSerial(t.port, "!")
    await t.advance(0.2)
    expect.soft(t.log()?.typed, "typed with Caps Lock on").toBe("hiHI")
    t.loop.setHidLocks({ caps: false })
    await t.advance(0.1)
    expect.soft(t.printed(), "Caps Lock off").toContain("caps 0")
  })
})
