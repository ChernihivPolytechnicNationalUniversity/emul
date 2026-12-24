import { describe, expect, it } from "vitest"
import { BoardAir, type AirMessage, type StationRadio } from "@/net/air"

const text = (s: string) => [...new TextEncoder().encode(s)]
const MAC = [2, 0, 0, 0, 0, 1]
const AP = [2, 0, 0, 0, 0, 9]
const EVERYONE = [255, 255, 255, 255, 255, 255]
const RATES = [1, 1, 0x82]
const beacon = (ssid: string) => Uint8Array.from([0x80, 0, 0, 0, ...EVERYONE, ...AP, ...AP, 0, 0, ...Array(8).fill(0), 100, 0, 0x11, 0, 0, ssid.length, ...text(ssid), 5, 4, 0, 1, 0, 0, ...RATES])
const probe = (ssid: string) => Uint8Array.from([0x40, 0, 0, 0, ...EVERYONE, ...MAC, ...EVERYONE, 0, 0, 0, ssid.length, ...text(ssid), ...RATES])

function board() {
  const heard: Uint8Array[] = []
  const posted: AirMessage[] = []
  const radio = { receive: (f: Uint8Array) => void heard.push(f), onTransmit: () => {}, passwordOf: () => "", ownPasswordOf: () => "", channel: 1, addresses: [], every: null, listening: true, timeUs: 0 } as unknown as StationRadio & { channel: number; timeUs: number }
  let receive: (m: AirMessage) => void = () => {}
  new BoardAir("a", { post: (m) => void posted.push(m), listen: (f) => void (receive = f), close: () => {} }, radio)
  const scan = (ssid = "") => {
    heard.length = 0
    radio.onTransmit(probe(ssid))
    return heard.filter((f) => f[0] === 0x50)
  }
  return { radio, scan, posted, receive: (m: AirMessage) => receive(m) }
}

describe("a scan next to another board's access point", () => {
  it("is answered at once from the last beacon, without waiting for the other board", () => {
    const { scan, receive } = board()
    expect(scan()).toEqual([])
    receive({ t: "radio", board: "b", channel: 1, frame: beacon("mesh") })
    const [answer] = scan()
    expect([...answer]).toEqual([0x50, 0, 0, 0, ...MAC, ...AP, ...AP, 0, 0, ...Array(8).fill(0), 100, 0, 0x11, 0, 0, 4, ...text("mesh"), ...RATES])
    expect(scan("mesh")).toHaveLength(1)
    expect(scan("other")).toEqual([])
  })
  it("stays silent on another channel and after the access point is gone", () => {
    const { radio, scan, receive } = board()
    receive({ t: "radio", board: "b", channel: 1, frame: beacon("mesh") })
    radio.channel = 6
    expect(scan()).toEqual([])
    radio.channel = 1
    receive({ t: "hotspot", board: "b", ssid: null, secured: false })
    expect(scan()).toEqual([])
  })
})

describe("a board's own access point", () => {
  it("is gone once the sketch stops it, with no router around", () => {
    const { radio, posted } = board()
    const spots = () => posted.flatMap((m) => (m.t === "hotspot" ? [m.ssid] : []))
    radio.onTransmit(beacon("Setup"))
    radio.timeUs = 2_000_000
    radio.every!.run()
    expect(spots()).toEqual(["Setup"])
    radio.onTransmit(beacon("Setup"))
    radio.timeUs = 4_000_000
    radio.every!.run()
    expect(spots()).toEqual(["Setup"])
    radio.timeUs = 5_100_000
    radio.every!.run()
    expect(spots()).toEqual(["Setup", null])
    expect(radio.every).toBeNull()
  })
})
