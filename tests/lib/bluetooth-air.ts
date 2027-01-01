import { onTestFinished } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { BleAir, bleName, openBle } from "@/net/ble/air"
import { Bluetooth } from "@/net/ble/bluetooth"
import { consoleOf, drivePin } from "./bl616"
import { type HciUnit, hciUnit } from "./hci-unit"

const INPUT = { pin: 22, bit: 1 / 2e6 } as const
const STEP = 0.005
const STEPS_A_LOOK = 6
let airs = 0

/** Boards that hear each other over Bluetooth, the phone of the page and, by name, controllers driven by the test. */
export function bluetoothAir(chips: Record<string, Bl616>, guests: string[] = []) {
  const name = bleName(`test-${process.pid}-${++airs}`)
  const phone = new Bluetooth(openBle(name))
  const all = Object.entries(chips).map(([id, m]) => {
    m.setMac([0xb4, 0x0e, 0xcf, 0, 0, id.charCodeAt(0)])
    drivePin(m, INPUT.pin, true)
    return { id, m, said: consoleOf(m), air: new BleAir(id, openBle(name), m.ble) }
  })
  const units: HciUnit[] = guests.map((guest, n) => hciUnit(guest, n + 1, openBle(name), () => all[0].m.time))
  const of = (id: string) => all.find((b) => b.id === id)!
  onTestFinished(() => {
    for (const b of all) b.air.close()
    for (const u of units) u.seat.close()
    phone.close()
  })
  /** Runs the boards until `until` holds, at most `seconds` of their time; whether it held. */
  const run = async (seconds: number, until: () => boolean = () => false) => {
    const end = all[0].m.time + seconds
    while (all[0].m.time < end && !until()) {
      for (let n = 0; n < STEPS_A_LOOK; n++) {
        const next = all[0].m.time + STEP
        for (const { m } of all) m.runUntil(next)
        for (const { controller } of units) while (controller.due <= all[0].m.time) controller.expire()
        await new Promise((r) => setImmediate(r))
      }
    }
    return until()
  }
  /** Types a line on a board's console and waits for what it answers. */
  const order = async (id: string, line: string, answer: RegExp, seconds = 3, meanwhile = () => {}) => {
    const { m, said } = of(id)
    const before = said().length
    let at = m.time + 1e-5
    for (const c of `${line}\r`) {
      const bits = [0, ...Array.from({ length: 8 }, (_, n) => (c.charCodeAt(0) >> n) & 1), 1]
      for (const bit of bits) {
        m.setPadAt(INPUT.pin, bit === 1, at)
        at += INPUT.bit
      }
    }
    let heard: RegExpMatchArray | null = null
    await run(seconds, () => (meanwhile(), (heard = said().slice(before).match(answer)) !== null))
    if (!heard) throw new Error(`${id} did not answer ${answer} to “${line}”:\n${said().slice(before)}`)
    return heard as RegExpMatchArray
  }
  return { phone, units, run, order, said: (id: string) => of(id).said() }
}
