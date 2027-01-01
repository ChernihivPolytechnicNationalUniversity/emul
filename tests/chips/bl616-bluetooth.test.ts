import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { Bl616 } from "@/mcu/bl616/mcu"
import { dockProgram, drivePin, levelOf } from "../lib/bl616"
import { bluetoothAir } from "../lib/bluetooth-air"

const LAMP = 15
const BUTTON = 11
const LINK = 0x40
/** A loaded machine starts the program slowly. */
const LIMIT = 30_000
const PLACE = 3
const ATT = { BY_TYPE: 8, WRITE: 18, NOTIFY: 27 }

function lampProgram() {
  const b = readFileSync(join(import.meta.dirname, "../../site/public/firmware/m0s-dock-bluetooth.bin"))
  const m = new Bl616()
  m.load(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer, "lamp.bin")
  drivePin(m, BUTTON, true)
  return m
}
const itemsOf = ({ phone }: ReturnType<typeof bluetoothAir>, board: string) => phone.phones.get(board)?.services.flatMap((s) => s.items) ?? []
const labelled = (t: ReturnType<typeof bluetoothAir>, board: string, label: string) => itemsOf(t, board).find((i) => i.label === label)!

describe("bl616 bluetooth", () => {
  it("lets the phone find a program by name, switch its lamp and hear its button, until it leaves", async () => {
    const m = lampProgram()
    const t = bluetoothAir({ lamp: m })
    t.phone.listen(true)
    expect(await t.run(2, () => t.phone.found.get("lamp")?.name === "M0S lamp"), "found").toBe(true)
    t.phone.call("lamp")
    expect(await t.run(3, () => t.phone.phones.get("lamp")?.phase === "ready"), "connected").toBe(true)
    expect(t.phone.phones.get("lamp")!.services.map((s) => s.name)).toContain("Automation IO")
    for (const on of [1, 0]) {
      t.phone.act("lamp", { do: "write", handle: labelled(t, "lamp", "Lamp").handle, data: Uint8Array.of(on) })
      expect.soft(await t.run(0.5, () => levelOf(m, LAMP) === (on ? "high" : "low")), `lamp ${on}`).toBe(true)
    }
    t.phone.act("lamp", { do: "hear", handle: labelled(t, "lamp", "Button").handle, on: true })
    await t.run(0.3)
    for (const down of [1, 0]) {
      drivePin(m, BUTTON, !down)
      expect.soft(await t.run(0.5, () => labelled(t, "lamp", "Button").value?.[0] === down), `button ${down}`).toBe(true)
    }
    t.phone.act("lamp", { do: "leave" })
    expect(await t.run(2, () => t.phone.found.has("lamp") && !t.phone.phones.has("lamp")), "advertises again").toBe(true)
    expect(t.said("lamp")).toContain("disconnected, reason 0x13")
  }, LIMIT)

  it("opens a guarded value to the phone only for the passkey the program shows", async () => {
    const t = bluetoothAir({ safe: dockProgram("bluetooth") })
    t.phone.listen(true)
    await t.run(2, () => t.said("safe").includes("READY 0"))
    await t.order("safe", "lock", /lock 0/)
    expect(await t.run(2, () => t.phone.found.get("safe")?.name === "M0S safe"), "named by its scan response").toBe(true)
    t.phone.call("safe")
    await t.run(3, () => t.phone.phones.get("safe")?.phase === "ready")
    const state = () => t.phone.phones.get("safe")!
    for (const right of [false, true]) {
      const before = t.said("safe").length
      t.phone.act("safe", { do: "read", handle: labelled(t, "safe", "Safe").handle })
      expect(await t.run(2, () => state().ask?.kind === "type"), "asks for the code").toBe(true)
      await t.run(1, () => /PASSKEY \d{6}/.test(t.said("safe").slice(before)))
      const code = Number(/PASSKEY (\d{6})/.exec(t.said("safe").slice(before))![1])
      t.phone.act("safe", { do: "code", code: right ? code : (code + 1) % 1e6 })
      await t.run(2, () => (right ? labelled(t, "safe", "Safe").value !== null : state().trouble !== null))
      expect(state()).toMatchObject(right ? { secure: true, trouble: null } : { secure: false, trouble: { kind: "pairing", code: 4 } })
      expect(labelled(t, "safe", "Safe").value?.[0]).toBe(right ? 7 : undefined)
    }
    expect(t.said("safe")).toMatch(/SECURITY 4 0/)
  }, LIMIT)

  it("pairs with a board that can say yes or no once both show the same number", async () => {
    const t = bluetoothAir({ safe: dockProgram("bluetooth") })
    t.phone.listen(true)
    await t.run(2, () => t.said("safe").includes("READY 0"))
    await t.order("safe", "lock buttons", /lock 0/)
    await t.run(2, () => t.phone.found.has("safe"))
    t.phone.call("safe")
    const state = () => t.phone.phones.get("safe")
    await t.run(3, () => state()?.phase === "ready")
    t.phone.act("safe", { do: "read", handle: labelled(t, "safe", "Safe").handle })
    await t.run(4, () => state()?.ask?.kind === "compare" && /COMPARE \d{6}/.test(t.said("safe")))
    const code = Number(/COMPARE (\d{6})/.exec(t.said("safe"))![1])
    expect(state()!.ask).toEqual({ kind: "compare", code })
    t.phone.act("safe", { do: "code", code })
    expect(await t.run(3, () => labelled(t, "safe", "Safe").value?.[0] === 7), "opened").toBe(true)
    expect(t.said("safe")).toContain("SECURITY 4 0")
  }, LIMIT)

  it("looks for another device by name, connects, writes and hears it, and notices when it is gone", async () => {
    const t = bluetoothAir({ hand: dockProgram("bluetooth") }, ["lamp"])
    const [lamp] = t.units
    lamp.advertise([5, 9, ...new TextEncoder().encode("lamp")])
    await t.run(2, () => t.said("hand").includes("READY 0"))
    let lit = 0
    const serve = () =>
      lamp.serve(LINK, ([op, ...d]) => {
        if (op === ATT.BY_TYPE && d[0] <= PLACE - 1) return [op + 1, 7, PLACE - 1, 0, 0x1a, PLACE, 0, 0x56, 0x2a]
        if (op !== ATT.WRITE) return null
        if (d[0] === PLACE) lit = d[2]
        return [op + 1]
      })
    await t.order("hand", "find lamp", /CONNECTED 0/)
    await t.order("hand", "list", /DISCOVERED 1/, 3, serve)
    await t.order("hand", "write 0 1", /WRITTEN 0/, 3, serve)
    expect(lit).toBe(1)
    await t.order("hand", "hear 0", /hear 0/, 3, serve)
    await t.run(0.3, () => (serve(), false))
    lamp.send(LINK, 4, 0, 4, 0, ATT.NOTIFY, PLACE, 0, 7)
    await t.run(0.5, () => t.said("hand").includes("NOTIFIED"))
    expect(t.said("hand")).toContain("NOTIFIED 7")
    await t.order("hand", "pace 80", /INTERVAL 80 0 100/, 3, serve)
    lamp.controller.reset()
    expect(await t.run(3, () => t.said("hand").includes("DISCONNECTED 08")), "a second of silence, as asked with the pace").toBe(true)
  }, LIMIT)
})
