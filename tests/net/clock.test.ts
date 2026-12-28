/** Names and pings asked of a simulated board, on a machine that runs it slower than real time. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { afterOnAll, BoardClock } from "@/net/clock"
import { DEFAULT_NETWORK } from "@/net/doc"
import { Host, Lan, Router } from "@/net/lan"
import { Network, phoneId } from "@/net/network"
import { decode, decodeDnsQuestion, encode, encodeDnsAnswer, MDNS_IP, MDNS_PORT, multicastMac, parseIp } from "@/net/packet"

const MAC = "02:00:00:00:00:01"
const BOARD = "192.168.4.1"
const ON_ROUTER = "192.168.1.50"

/** A board that answers for lamp.local once it has run `readyMs` of its own time after being asked, on the router or as the phone's access point. */
function lamp(place: "router" | "phone", readyMs: number) {
  const network = new Network()
  const lan = new Lan()
  if (place === "phone") new Router(lan, MAC, parseIp(BOARD)!)
  else new Host(lan, MAC, { ip: parseIp(ON_ROUTER)!, mask: 0xffffff00, gateway: null, dns: null })
  const held: Uint8Array[] = []
  let timeUs = 5_000_000
  let readyUs = Infinity
  const up = (frame: Uint8Array) => network.take(place === "router" ? { t: "up", board: "lamp", ap: "router", frame, timeUs } : { t: "guest-up", board: "lamp", frame })
  const port = lan.attach(up)
  network.send = (m) => {
    if (m.t !== "down" && m.t !== "guest-down") return
    const ip = decode(m.frame)?.ip
    if (ip?.icmp) return void held.push(m.frame)
    port.send(m.frame)
    const udp = ip?.udp
    const question = udp?.to === MDNS_PORT ? decodeDnsQuestion(udp.data) : null
    if (!question || timeUs < readyUs) return
    const data = encodeDnsAnswer(question, question.name === "lamp.local" ? parseIp(BOARD) : null, true)
    queueMicrotask(() => up(encode({ src: MAC, dst: multicastMac(MDNS_IP), ip: { src: parseIp(BOARD)!, dst: MDNS_IP, udp: { from: MDNS_PORT, to: MDNS_PORT, data } } })))
  }
  network.apply(DEFAULT_NETWORK)
  if (place === "router") network.take({ t: "joined", board: "lamp", ap: "router", mac: MAC })
  else {
    network.take({ t: "hotspot", board: "lamp", ssid: "lamp", secured: false })
    network.take({ t: "guest", board: "lamp", mac: "02:00:00:00:00:02", ssid: "lamp" })
  }
  const clock = () => network.take({ t: "clock", board: "lamp", timeUs })
  clock()
  /** The wall's time when the name was found or given up, and whether it was found. */
  const ask = (what: "name" | "ping" = "name") => {
    const from = Date.now()
    readyUs = timeUs + readyMs * 1000
    const asked = { found: null as boolean | null, afterMs: NaN }
    const who = place === "router" ? "computer-1" : phoneId("lamp")
    const answer = what === "ping"
      ? network.ping(who, place === "router" ? ON_ROUTER : BOARD).then(({ ok }) => ok)
      : network.openLine(who, { kind: "udp", address: "lamp.local", port: 4210 }, { data: () => {}, end: () => {} }).then(() => true, () => false)
    void answer
      .then((found) => (asked.found = found))
      .then(() => (asked.afterMs = Date.now() - from))
    return asked
  }
  /** `wallMs` pass while the board runs at `speed` of real time. */
  const pass = async (wallMs: number, speed: number) => {
    for (let ms = 0; ms < wallMs; ms += 100) {
      timeUs += 100_000 * speed
      if (speed) clock()
      if (timeUs >= readyUs) for (const frame of held.splice(0)) port.send(frame)
      await vi.advanceTimersByTimeAsync(100)
    }
  }
  return { ask, pass }
}

describe("looking up a board's .local name", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it.each(["router", "phone"] as const)("gives a board on the %s's network its own time to answer, at a fifth of real speed", async (place) => {
    const { ask, pass } = lamp(place, 1000)
    await pass(1500, 1) // the phone asks for its address once a second
    const asked = ask()
    await pass(12_000, 0.2)
    expect(asked.found).toBe(true)
    expect(asked.afterMs, "the second try, 1.5 s of the board's time later").toBeGreaterThan(7000)
    expect(vi.getTimerCount(), "nothing waits on").toBe(0)
  })

  it("gives up after 3 s of the time of a board that stays silent", async () => {
    const { ask, pass } = lamp("router", Infinity)
    const asked = ask()
    await pass(4000, 1)
    expect(asked.found).toBe(false)
    expect(asked.afterMs).toBeNear(3000, 200)
    expect(vi.getTimerCount(), "nothing waits on").toBe(0)
  })

  it("gives up after 30 s of wall time while the board is paused", async () => {
    const { ask, pass } = lamp("router", Infinity)
    const asked = ask()
    await pass(29_000, 0)
    expect(asked.found).toBeNull()
    await pass(2000, 0)
    expect(asked.found).toBe(false)
  })
})

describe("a wait on boards' clocks", () => {
  it("ends once, though the boards run on after the wall's ceiling ended it", () => {
    vi.useFakeTimers()
    try {
      const clock = new BoardClock()
      const run = vi.fn<() => void>()
      afterOnAll([clock], 1000, run)
      vi.advanceTimersByTime(15_000)
      clock.advance(0)
      clock.advance(2_000_000)
      expect(run).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("pinging a board", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it.each(["router", "phone"] as const)("waits for a board on the %s's network by its own time, at a fifth of real speed", async (place) => {
    const { ask, pass } = lamp(place, 1000)
    await pass(1500, 1) // the phone asks for its address once a second
    const asked = ask("ping")
    await pass(7000, 0.2)
    expect(asked.found).toBe(true)
    expect(asked.afterMs, "1 s of the board's time").toBeNear(5000, 200)
    expect(vi.getTimerCount(), "nothing waits on").toBe(0)
  })

  it("gives up after 1.5 s of a silent board's time, and after 15 s of the wall's in a pause", async () => {
    const silent = lamp("router", Infinity)
    const asked = silent.ask("ping")
    await silent.pass(2000, 1)
    expect(asked).toMatchObject({ found: false })
    expect(asked.afterMs).toBeNear(1500, 200)
    const paused = silent.ask("ping")
    await silent.pass(14_000, 0)
    expect(paused.found).toBeNull()
    await silent.pass(2000, 0)
    expect(paused.found).toBe(false)
  })
})
