/** Every board with Bluetooth is found by the phone, tells it a value and hears of its leaving, running a Bluetooth program of its own. */
import { readFileSync } from "node:fs"
import { basename, join } from "node:path"
import { expect, vi } from "vitest"
import { DEFAULT_NETWORK } from "@/net/doc"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { eachBoardWith } from "../lib/board-contract"
import { grounded } from "../lib/supply-bench"
import { networkBench } from "../lib/network-bench"

vi.setConfig({ testTimeout: 40_000 })
type Setup = { firmware: string; name: string; value: string; knob?: string; reads: number[] }
/** The knob stands at 40 % of 50 degrees, told in hundredths. */
const SETUPS: Record<string, Setup> = {
  "m0s-dock": { firmware: "../../site/public/firmware/m0s-dock-bluetooth.bin", name: "M0S lamp", value: "Lamp", reads: [0] },
  "pico-2-w": { firmware: "../data/pico2/thermometer_hci.bin", name: "Pico thermometer", value: "Temperature", knob: "J0-31", reads: [2000 & 255, 2000 >> 8] },
}

async function speaksToThePhone(id: string, { firmware, name, value, knob, reads }: Setup) {
  const b = builder(GRID)
  const image = readFileSync(join(import.meta.dirname, firmware))
  const board = b.place(id, 0, 0, { firmware: basename(firmware), firmwareData: image.toString("base64") })
  if (knob) {
    const pot = b.place("potentiometer", 30, 8, { value: "10 kΩ", pos: "0.4" })
    b.wire(board, knob, pot, "W")
    b.wire(board, "J0-36", pot, "2")
    b.wire(pot, "1", b.place("ground", 30, 20), "GND")
    grounded(b, board)
  }
  b.doc.parts[partKey(board.id, "USB")] = { on: true }
  const t = networkBench(b.doc)
  t.set(DEFAULT_NETWORK)
  const { phone } = t
  phone.listen(true)
  await t.advance(3, () => phone.found.get(board.id)?.name === name)
  expect(phone.found.get(board.id)?.name, "its name on the phone").toBe(name)
  phone.call(board.id)
  const state = () => phone.phones.get(board.id)
  const item = () => state()?.services.flatMap((s) => s.items).find((i) => (i.label ?? i.name) === value)
  await t.advance(3, () => state()?.phase === "ready")
  expect(state()?.phase, "connected").toBe("ready")
  phone.act(board.id, { do: "read", handle: item()!.handle })
  await t.advance(1, () => !!item()?.value)
  if (knob) {
    const off = reads.map((v, n) => (item()!.value![n] - v) * 256 ** n).reduce((a, b) => a + b, 0)
    expect(Math.abs(off), "within 0.2 degrees").toBeLessThan(20)
  } else expect([...item()!.value!]).toEqual(reads)
  phone.act(board.id, { do: "leave" })
  await t.advance(2, () => phone.found.has(board.id) && !phone.phones.has(board.id))
  expect(phone.found.has(board.id), "advertises again").toBe(true)
  t.close()
}

eachBoardWith("bluetooth", SETUPS, speaksToThePhone)
