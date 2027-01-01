import { describe, expect, it, onTestFinished } from "vitest"
import { BoardAir, openAir } from "@/net/air"
import { changed, DEFAULT_NETWORK } from "@/net/doc"
import { type Asked, type Failure, FullMac } from "@/net/full-mac"
import { Network } from "@/net/network"
import type { Security } from "@/net/security"

const ROUTER = "02:45:4d:57:00:01"
const STEP = 0.005
const text = new TextDecoder()
const bytes = (s: string) => new TextEncoder().encode(s)
const mac = (address: string) => address.split(":").map((v) => Number.parseInt(v, 16))
const ethernet = (to: string, from: string, body: string) => Uint8Array.from([...mac(to), ...mac(from), 0x88, 0xb5, ...bytes(body.padEnd(46))])
let airs = 0

function radios(names: string[]) {
  const air = `full-mac-${process.pid}-${++airs}`
  const network = new Network()
  const line = openAir(air)
  line.listen((m) => network.take(m))
  network.send = (m) => line.post(m)
  let time = 0
  const all = names.map((name, n) => {
    const seen = { networks: [] as string[], scanned: 0, keyed: 0, failures: [] as Failure[], frames: [] as string[], guests: [] as string[] }
    const radio = new FullMac(() => time, `02:00:00:00:00:0${n + 1}`, {
      onBss: (bss) => seen.networks.push(`${text.decode(bss.ssid)} on ${bss.channel}`),
      onScanned: () => seen.scanned++,
      onAuthenticated: () => {},
      onAssociated: () => {},
      onKeyed: () => seen.keyed++,
      onFailed: (failure) => seen.failures.push(failure),
      onEthernet: (hotspot, frame) => seen.frames.push(`${hotspot ? "hotspot" : "station"}: ${text.decode(frame.subarray(14)).trim()}`),
      onGuest: (guest, joined) => seen.guests.push(`${guest} ${joined ? "came" : "left"}`),
    })
    radio.hotspotMac = `02:00:00:00:01:0${n + 1}`
    const seat = new BoardAir(name, openAir(air), radio)
    radio.turn(true)
    return { radio, seat, seen }
  })
  onTestFinished(() => {
    for (const { seat } of all) seat.close()
    network.unplugBoards()
    line.close()
  })
  const run = async (seconds: number, until: () => boolean = () => false) => {
    for (const end = time + seconds; time < end && !until(); ) {
      const next = time + STEP
      for (;;) {
        const first = all.reduce((a, b) => (b.radio.due < a.radio.due ? b : a)).radio
        if (first.due > next) break
        time = Math.max(time, first.due)
        first.run()
      }
      time = next
      await new Promise((r) => setImmediate(r))
    }
    return until()
  }
  return { all, network, run }
}

describe("a radio with its whole mac inside", () => {
  it("joins a router under every protection, passes frames, and says which step a wrong key fails at", async () => {
    const { all: [{ radio, seen }], network, run } = radios(["station"])
    const router = (security: Security | undefined, password: string, channel = 6) => network.apply(changed(DEFAULT_NETWORK, "router", { ssid: "net", security, password, channel }))
    router("wpa2", "password1", 11)
    radio.scan({ ssid: new Uint8Array(0), passive: true })
    expect(await run(3, () => seen.scanned === 1), "scanned").toBe(true)
    expect(seen.networks).toContain("net on 11")
    const ways: [Security | undefined, string, Asked[]][] = [
      [undefined, "", ["open"]],
      ["wep", "abcde", ["wep"]],
      ["wpa", "password1", ["wpa"]],
      ["wpa-wpa2", "password1", ["wpa2"]],
      ["wpa2", "password1", ["wpa2"]],
      ["wpa2-wpa3", "password1", ["wpa3", "wpa2"]],
      ["wpa3", "password1", ["wpa3"]],
    ]
    for (const [security, password, allowed] of ways) {
      router(security, password)
      seen.frames.length = seen.failures.length = 0
      radio.join({ ssid: bytes("net"), allowed, password })
      expect(await run(3, () => radio.joined !== null), `${security}, ${JSON.stringify(seen.failures)}`).toBe(true)
      radio.send(false, ethernet(ROUTER, radio.mac, "up"))
      expect(await run(1, () => network.boardOf("station") !== null), `${security}, known to the router`).toBe(true)
      radio.leave()
      await run(0.1)
    }
    for (const [security, step] of [["wpa3", "auth"], ["wpa2", "keys"]] as const) {
      router(security, "password1")
      seen.failures.length = 0
      radio.join({ ssid: bytes("net"), allowed: [security], password: "password2" })
      expect(await run(12, () => seen.failures.length > 0), security).toBe(true)
      expect(seen.failures[0], security).toMatchObject({ step })
      radio.leave()
    }
    radio.join({ ssid: bytes("elsewhere"), allowed: ["open"], password: "" })
    seen.failures.length = 0
    expect(await run(5, () => seen.failures.length > 0)).toBe(true)
    expect(seen.failures[0].step).toBe("search")
  })

  it.each(["wpa2", "wpa3"] as const)("is an access point under %s, passes frames both ways and is missed when it goes", async (security) => {
    const { all: [host, guest], run } = radios(["host", "guest"])
    host.radio.setHotspot({ ssid: "spot", channel: 3, security, password: "password1" })
    guest.radio.join({ ssid: bytes("spot"), allowed: [security], password: "password1" })
    expect(await run(4, () => guest.radio.joined !== null && host.radio.guests.length > 0), JSON.stringify(guest.seen.failures)).toBe(true)
    expect(guest.radio.joined!.channel).toBe(3)
    expect(host.radio.guests).toContain(guest.radio.mac)
    guest.radio.send(false, ethernet(host.radio.hotspotMac, guest.radio.mac, "hello"))
    host.radio.send(true, ethernet(guest.radio.mac, host.radio.hotspotMac, "welcome"))
    expect(await run(1, () => guest.seen.frames.includes("station: welcome") && host.seen.frames.includes("hotspot: hello"))).toBe(true)
    host.radio.setHotspot(null)
    expect(await run(12, () => guest.seen.failures.length > 0)).toBe(true)
    expect(guest.seen.failures[0].step).toBe("link")
    expect(guest.radio.joined).toBeNull()
  })
})
