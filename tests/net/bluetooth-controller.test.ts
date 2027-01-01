import { describe, expect, it } from "vitest"
import type { BleLine, BleMessage } from "@/net/ble/air"
import { Bluetooth } from "@/net/ble/bluetooth"
import { hciUnit, two } from "../lib/hci-unit"

const ADVERT = [2, 1, 6, 5, 9, ...new TextEncoder().encode("unit")]
const KEY = Array.from({ length: 16 }, (_, n) => n + 1)

/** Controllers in one air, each with the record of what it told its host. */
function air(...names: string[]) {
  let now = 0
  const ears: ((m: BleMessage) => void)[] = []
  const post: (() => void)[] = []
  const line = (): BleLine => {
    let heard: (m: BleMessage) => void = () => {}
    const own = (m: BleMessage) => heard(m)
    ears.push(own)
    return { post: (m) => void post.push(() => ears.forEach((e) => e !== own && e(m))), listen: (f) => void (heard = f), close: () => {} }
  }
  const phone = new Bluetooth(line())
  const units = names.map((name, n) => hciUnit(name, n + 1, line(), () => now))
  const run = (seconds: number, until: () => boolean = () => false) => {
    const end = now + seconds
    while (now < end && !until()) {
      while (post.length) post.shift()!()
      now = Math.min(end, now + 0.01, ...units.map((u) => Math.max(now, u.controller.due)))
      for (const { controller } of units) if (controller.due <= now) controller.expire()
    }
    return until()
  }
  return { units, run, phone }
}
const LINK = [0x3e, 1] as const

describe("bluetooth controller over hci", () => {
  it("advertises, is found, connected, encrypted and read by another one, until they are too far apart", () => {
    const { units: [server, client], run } = air("server", "client")
    server.advertise(ADVERT)
    client.order(0x200b, 1, ...two(0x10), ...two(0x10), 0, 0)
    client.order(0x200c, 1, 1)
    expect(run(1, () => client.events(0x3e, 2).length > 0), "found").toBe(true)
    const report = client.events(0x3e, 2)[0]
    expect(report.slice(4, 10)).toEqual([1, 0, 0, 0, 0, 0xc0])
    expect(report.slice(11, -1)).toEqual(ADVERT)
    expect(report.at(-1)! - 256, "10 dBm less the way of one metre at 2.4 GHz (ITU-R P.1238)").toBeNear(-30, 1)
    client.order(0x200c, 0, 0)
    client.order(0x200d, ...two(0x10), ...two(0x10), 0, 0, 1, 0, 0, 0, 0, 0xc0, 0, ...two(24), ...two(24), ...two(0), ...two(100), 0, 0, 0, 0)
    expect(run(1, () => server.events(...LINK).length + client.events(...LINK).length === 2), "connected").toBe(true)
    expect([server, client].map((u) => u.events(...LINK)[0].slice(1, 5)), "status, handle and role").toEqual([[0, 0x40, 0, 1], [0, 0x40, 0, 0]])
    client.order(0x2019, ...two(0x40), ...Array(8).fill(7), ...two(9), ...KEY)
    expect(run(2, () => server.events(0x3e, 5).length > 0), "asks its host for the key").toBe(true)
    expect(server.events(0x3e, 5)[0].slice(3)).toEqual([...Array(8).fill(7), 9, 0])
    server.order(0x201a, ...two(0x40), ...KEY)
    expect(run(2, () => client.events(8).length + server.events(8).length === 2), "encrypted").toBe(true)
    expect(client.events(8)[0]).toEqual([0, 0x40, 0, 1])
    const long = Array.from({ length: 60 }, (_, n) => n)
    client.send(0x40, ...long)
    server.send(0x40, 5, 6)
    expect(run(2, () => client.events(0x13).length > 0 && server.data().flat().length === 60 && client.data().length === 1), "data both ways").toBe(true)
    expect(server.data().flat()).toEqual(long)
    for (const u of [server, client]) u.space.take({ t: "apart", apart: [{ a: "server", b: "client", distance: 1000 }] })
    expect(run(3, () => client.events(5).length + server.events(5).length === 2), "lost").toBe(true)
    expect([server, client].map((u) => u.events(5)[0]), "supervision timeout").toEqual([[0, 0x40, 0, 8], [0, 0x40, 0, 8]])
  })

  it("lets the phone in and hands its questions to the host", () => {
    const { units: [server], run, phone } = air("server")
    server.advertise(ADVERT)
    phone.listen(true)
    expect(run(1, () => phone.found.get("server")?.name === "unit"), "found").toBe(true)
    phone.call("server")
    const state = () => phone.phones.get("server")
    run(5, () => {
      server.serve(0x40, (request) => (request[0] === 2 ? [3, ...two(100)] : null))
      return state()?.phase === "ready"
    })
    expect(state()).toMatchObject({ phase: "ready", services: [] })
    server.order(0x0406, ...two(0x40), 0x13)
    expect(run(1, () => state()?.phase === "closed")).toBe(true)
    expect(state()?.trouble).toEqual({ kind: "lost", reason: 0x13 })
    expect(server.events(5)).toEqual([[0, 0x40, 0, 0x16]])
  })
})
