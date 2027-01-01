import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, onTestFinished } from "vitest"
import { BL616C50 } from "@/mcu/bl616/chip"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { frameCheck } from "@/mcu/bl616/periph/pan-radio"
import { placedApart, type NetDoc } from "@/net/doc"
import { openPan } from "@/net/pan"
import { PanView } from "@/net/pan-view"
import { Bl616Core } from "@/sim/bl616-core"
import { bytesOf, consoleOf, drivePin, idleChip, levelOf, put, putBytes, word } from "../lib/bl616"
import { shareAir } from "../lib/on-air"

const ROLE = 11
const BUTTON = 2
const LAMP = 27
const NO_ANSWER = 28
const NOWHERE: NetDoc = { devices: [], cables: [] }
const image = readFileSync(join(import.meta.dirname, "../../site/public/firmware/m0s-dock-radio.bin"))

function lamps() {
  const consoles: (() => string)[] = []
  const air = shareAir({ hand: 1, lamp: 2 }, NOWHERE, (role) => {
    const core = new Bl616Core(BL616C50)
    return { core, load: () => {
      core.load(image.buffer.slice(image.byteOffset, image.byteOffset + image.length) as ArrayBuffer, "radio.bin")
      consoles.push(consoleOf(core.mcu))
      drivePin(core.mcu, ROLE, role === 1)
      drivePin(core.mcu, BUTTON, false)
    } }
  })
  const view = new PanView(openPan(air.name))
  onTestFinished(() => view.close())
  const [hand, lamp] = air.cores.map((c) => c.mcu)
  const press = async () => {
    drivePin(hand, BUTTON, true)
    await air.run(() => false, 0.1)
    drivePin(hand, BUTTON, false)
    await air.run(() => false, 0.1)
  }
  return { ...air, consoles, hand, lamp, view, press, started: () => air.run(() => consoles.every((c) => c().includes("on channel 15")), 3) }
}
const MAC = 0x2c000000
const [TX_SENT, ACKNOWLEDGED] = [1 << 28, 1 << 22]
const COMMAND = 0x63
/** Puts a frame into the transmitter; the chip adds the checksum. */
function load(m: Bl616, frame: Uint8Array) {
  new Int32Array(Uint8Array.from({ length: 124 }, (_, n) => frame[n] ?? 0).buffer).forEach((w, n) => put(m, MAC + 0x200 + 4 * n, w))
  put(m, MAC + 0x27c, (frame.length + 2) << 24)
}
/** Two idle chips in one network, 0x1234, with the short addresses 1 and 2, both listening. */
async function pair() {
  const idle = Uint32Array.from([0x10500073, 0xffdff06f]).buffer
  const air = shareAir({ a: 1, b: 2 }, NOWHERE, () => {
    const core = new Bl616Core(BL616C50)
    return { core, load: () => core.load(idle, "idle.bin") }
  })
  await air.run(() => false, 0.02)
  const [a, b] = air.cores.map((c) => c.mcu)
  ;[a, b].forEach((m, n) => {
    put(m, MAC, (2425 << 16) | 1)
    put(m, MAC + 0xcc, (0x1234 << 16) | (n + 1))
    put(m, MAC + 0x20, TX_SENT | ACKNOWLEDGED)
    put(m, MAC + 0x280, 0xf6)
    put(m, MAC + 0xe4, 1 << 12)
  })
  await air.run(() => false, 0.01)
  /** Sends a frame from the first chip; what acknowledges it, without the checksum. */
  const ask = async (frame: Uint8Array) => {
    load(a, frame)
    put(a, MAC + 0x24, -1)
    put(a, MAC + 0xb4, word(a, MAC + 0xb4) | 1)
    if (!(await air.run(() => (word(a, MAC + 0x30) & ACKNOWLEDGED) !== 0, 0.03))) return ""
    return Buffer.from(bytesOf(a, MAC + 0x400, (word(a, MAC + 0x47c) >>> 24) - 2)).toString("hex")
  }
  return { ...air, a, b, ask }
}
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16))

describe("bl616 802.15.4", () => {
  it("switches the lamp of a board a metre away at -30 dBm, and gets no answer from 900 m", async () => {
    const t = lamps()
    expect(await t.started(), "both on the air").toBe(true)
    for (const on of [true, false]) {
      await t.press()
      expect.soft(levelOf(t.lamp, LAMP), `lamp ${on}`).toBe(on ? "low" : "high")
      expect.soft(levelOf(t.hand, NO_ANSWER), "answered").toBe("high")
    }
    expect(t.view.nodes.get("lamp"), "on the map").toMatchObject({ channel: 15, pan: 0x1234, short: 2, thread: false })
    expect(t.view.links).toEqual([{ a: "hand", b: "lamp", reached: true }])
    expect(t.view.pairAt("hand", "lamp", 1), "the hint of the map").toEqual({ level: -30, far: false })
    expect(t.view.pairAt("hand", "lamp", 900)?.far, "the hint of the map").toBe(true)
    t.network.apply(placedApart(NOWHERE, "hand", "lamp", 900))
    await t.press()
    expect(levelOf(t.lamp, LAMP), "out of reach").toBe("high")
    expect(levelOf(t.hand, NO_ANSWER), "no answer").toBe("low")
    expect(t.view.neighbours("lamp"), "on the map").toEqual([{ board: "hand", reached: false }])
    expect(t.cores[0].status().unmodelled, "nothing it lacks").toEqual([])
    expect(t.consoles[0]()).toMatch(/Delivered\r\nDelivered\r\nNo answer\r\n$/)
    expect(t.consoles[1]()).toMatch(/Lamp on, -30 dBm\r\nLamp off, -30 dBm\r\n$/)
  }, 30_000)

  it("tells a sender of waiting data by the frame pending table (SDK lmac154_fpt.h; IEEE 802.15.4-2020, 7.3.3)", async () => {
    const t = await pair()
    const poll = Uint8Array.of(COMMAND, 0x88, 7, 0x34, 0x12, 2, 0, 1, 0, 4)
    const [VALID, KINDS, WAITS, ADDRESSES] = [0x600, 0x610, 0x620, 0x630].map((o) => MAC + o)
    expect(await t.ask(poll), "nothing in the table").toBe("020007")
    put(t.b, ADDRESSES + 4, 1 << 16)
    for (const at of [VALID, WAITS]) put(t.b, at, 1 << 3)
    await t.run(() => false, 0.01)
    expect(await t.ask(poll), "its third short address").toBe("120007")
    put(t.b, WAITS, 0)
    put(t.b, ADDRESSES + 8 * 31, 0x04030201)
    put(t.b, ADDRESSES + 8 * 31 + 4, 0x08070605)
    for (const at of [VALID, KINDS, WAITS]) put(t.b, at + 12, 15 << 28)
    await t.run(() => false, 0.01)
    expect(await t.ask(poll), "sent no more").toBe("020007")
    expect(await t.ask(Uint8Array.of(COMMAND, 0xc8, 8, 0x34, 0x12, 2, 0, 1, 2, 3, 4, 5, 6, 7, 8, 4)), "its last long address").toBe("120008")
    put(t.b, MAC + 0xb4, 0x70)
    await t.run(() => false, 0.01)
    expect(await t.ask(poll), "the table off: always").toBe("120007")
  })

  it("hears again after a transmission of its own when told to listen while idle (SDK lmac154_setRxStateWhenIdle)", async () => {
    const t = await pair()
    const beacon = Uint8Array.of(0x41, 0x88, 3, 0x34, 0x12, 0xff, 0xff, 2, 0, 0x55)
    const [LISTEN_WHEN_IDLE, RECEIVER_OFF, LONGER_THAN_A_PAUSE] = [3, 1 << 8, 0.02]
    for (const [idle, expected] of [[LISTEN_WHEN_IDLE, "020007"], [0, ""]] as const) {
      put(t.b, MAC + 0x104, idle)
      put(t.b, MAC + 0xe4, RECEIVER_OFF)
      load(t.b, beacon)
      put(t.b, MAC + 0xb4, word(t.b, MAC + 0xb4) | 1)
      await t.run(() => false, LONGER_THAN_A_PAUSE)
      expect(await t.ask(Uint8Array.of(COMMAND, 0x88, 7, 0x34, 0x12, 2, 0, 1, 0, 4))).toBe(expected)
    }
  })

  it("acknowledges a frame of the 2015 version with an enhanced one to its sender (IEEE 802.15.4-2020, 7.3.3)", async () => {
    const t = await pair()
    expect(await t.ask(Uint8Array.of(0x61, 0xa8, 9, 0x34, 0x12, 2, 0, 1, 0, 0x55)), "to a short address").toBe("02280934120100")
    expect(await t.ask(Uint8Array.of(0x61, 0xa9, 0x34, 0x12, 2, 0, 1, 0, 0x55)), "without a sequence number").toBe("022934120100")
    expect(t.cores[0].status().unmodelled, "all of it is known").toEqual([])
    await t.ask(Uint8Array.of(0x69, 0xa8, 9, 0x34, 0x12, 2, 0, 1, 0, 0x0d, 0, 0, 0, 0, 1, 0x55))
    expect(t.cores[0].status().unmodelled.map((u) => u.block), "a protected one").toEqual(["the protection and the extra fields of an enhanced acknowledgement"])
  })

  it("checks a frame by the example of IEEE 802.15.4-2020, 7.2.11", () => {
    expect(frameCheck(bytes("02006a"))).toBe(0x79e4)
  })

  it("seals and opens packet vector 1 of RFC 3610 from memory to memory", () => {
    const m = idleChip()
    const [HEADER, TEXT, RESULT] = [0x62fc1000, 0x62fc1100, 0x62fc1200]
    const plain = "08090a0b0c0d0e0f101112131415161718191a1b1c1d1e"
    const sealed = "588c979a61c663d2f066d0c2c0f989806d5f6b61dac384"
    const UNIT = 0x2c000800
    putBytes(m, HEADER, bytes("0001020304050607"))
    const words = (at: number, hex: string) => bytes(hex.padEnd(32, "0")).forEach((_, n, all) => n % 4 || put(m, at + n, all[n] | (all[n + 1] << 8) | (all[n + 2] << 16) | (all[n + 3] << 24)))
    words(UNIT + 0x40, "c0c1c2c3c4c5c6c7c8c9cacbcccdcecf")
    words(UNIT + 0x30, "00000003020100a0a1a2a3a4a5")
    for (const [opening, from, to] of [[0, plain, sealed], [1, sealed, plain]] as const) {
      putBytes(m, TEXT, bytes(from))
      put(m, UNIT + 0x04, 0x31 | (opening << 2))
      put(m, UNIT + 0x08, 23 | (8 << 12) | (1 << 28))
      put(m, UNIT + 0x10, HEADER)
      put(m, UNIT + 0x14, TEXT)
      put(m, UNIT + 0x18, RESULT)
      put(m, UNIT + 0x88, 3)
      put(m, UNIT, 1 | (opening << 4))
      expect.soft(word(m, UNIT + 0x8c), "done").toBe(1 << opening)
      expect.soft(bytesOf(m, RESULT, 23)).toEqual(bytes(to))
      expect.soft([word(m, UNIT + 0x60), word(m, UNIT + 0x64)], "its check").toEqual([0x2cd1e817, 0xe026f9fd])
    }
  })
})
