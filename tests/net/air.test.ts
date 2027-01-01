import { describe, expect, it } from "vitest"
import { ESP8266EX } from "@/mcu/esp8266/chip"
import { SNAP, TYPE } from "@/net/access-point"
import { BoardAir, openAir, type AirMessage, type StationRadio } from "@/net/air"
import { AIR_PROP, OBJECT_PROP } from "@/net/air-props"
import { Space } from "@/net/medium"
import { PAN_PHY } from "@/net/pan"
import { RemoteCore } from "@/sim/core-host"
import { spawnNodeCore } from "../../scripts/lib/core-threads"

const text = (s: string) => [...new TextEncoder().encode(s)]
const MAC = [2, 0, 0, 0, 0, 1]
const AP = [2, 0, 0, 0, 0, 9]
const EVERYONE = [255, 255, 255, 255, 255, 255]
const RATES = [1, 1, 0x82]
const beacon = (ssid: string) => Uint8Array.from([0x80, 0, 0, 0, ...EVERYONE, ...AP, ...AP, 0, 0, ...Array(8).fill(0), 100, 0, 0x11, 0, 0, ssid.length, ...text(ssid), 5, 4, 0, 1, 0, 0, ...RATES])
const probe = (ssid: string) => Uint8Array.from([0x40, 0, 0, 0, ...EVERYONE, ...MAC, ...EVERYONE, 0, 0, 0, ssid.length, ...text(ssid), ...RATES])

function board(id = "a", addresses: string[] = [], send?: (message: AirMessage) => void) {
  const heard: Uint8Array[] = []
  const posted: AirMessage[] = []
  const radio = { receive: (f: Uint8Array) => void heard.push(f), onTransmit: () => {}, passwordOf: () => "", ownPasswordOf: () => "", channel: 1, addresses, every: null, listening: true, timeUs: 0 } as unknown as StationRadio & { channel: number; timeUs: number }
  let receive: (m: AirMessage) => void = () => {}
  const air = new BoardAir(id, { post: send ?? ((m) => void posted.push(m)), listen: (f) => void (receive = f), close: () => {} }, radio)
  const scan = (ssid = "") => {
    heard.length = 0
    radio.onTransmit(probe(ssid))
    return heard.filter((f) => f[0] === 0x50)
  }
  return { air, radio, scan, posted, receive: (m: AirMessage) => receive(m) }
}

describe("radio between boards", () => {
  it("reports a station's clock on uplink and on silent beacon intervals only while joined", () => {
    const { radio, posted, receive } = board()
    receive({ t: "offers", offers: [{ id: "router", ssid: "emul", channel: 1, bssid: "02:00:00:00:00:09" }] })
    const header = [...AP, ...MAC, ...AP, 0, 0]
    radio.every!.run()
    radio.onTransmit(Uint8Array.of(TYPE.AUTH, 0, 0, 0, ...header, 0, 0, 1, 0))
    radio.onTransmit(Uint8Array.of(TYPE.ASSOC_REQUEST, 0, 0, 0, ...header, 0, 0, 0, 0))
    radio.timeUs = 42000
    radio.onTransmit(Uint8Array.of(8, 1, 0, 0, ...header, ...SNAP, 8, 0))
    radio.timeUs += radio.every!.us
    radio.every!.run()
    radio.onReset()
    radio.every!.run()
    expect(posted.filter((m) => m.t === "up" || m.t === "clock")).toMatchObject([
      { t: "up", board: "a", timeUs: 42000 },
      { t: "clock", board: "a", timeUs: radio.timeUs },
    ])
  })

  it("loses a neighbour's 802.15.4 frames for the time Wi-Fi holds the same frequency, and no others", () => {
    const { radio, posted, receive } = board("wifi")
    radio.channel = 4
    receive({ t: "offers", offers: [{ id: "router", ssid: "emul", channel: 4, bssid: "02:00:00:00:00:09" }] })
    const space = new Space("lamp")
    space.take({ t: "apart", apart: [{ a: "lamp", b: "hand", distance: 60 }] })
    const [BELOW_WIFI, ABOVE_WIFI, FRAMES] = [2425, 2480, 4000]
    const lost = (mhz: number) => Array.from({ length: FRAMES }, () => space.carries("hand", PAN_PHY, mhz)).filter((arrived) => !arrived).length / FRAMES
    const interval = (bursts: number) => {
      posted.length = 0
      for (let n = 0; n < bursts; n++) radio.onTransmit(new Uint8Array(1000).fill(0xff, 4, 10), 1)
      radio.timeUs += 102_400
      radio.every!.run()
      for (const m of posted) space.take(m)
    }
    interval(0)
    expect.soft(lost(BELOW_WIFI), "a silent Wi-Fi").toBe(0)
    interval(5)
    const share = (5 * (192 + 8 * 1000)) / 102_400
    expect.soft(Math.abs(lost(BELOW_WIFI) - share), "five frames of 8.2 ms in 102.4 ms").toBeLessThan(0.03)
    expect.soft(lost(ABOVE_WIFI), "another frequency").toBe(0)
    interval(0)
    expect.soft(lost(BELOW_WIFI), "silent again").toBe(0)
  })

  describe("ESP-NOW peers", () => {
    it("only acknowledges unicast while the receiver is present", () => {
      const a = board()
      const ack = () => a.radio.acknowledged(Uint8Array.of(0xd0, 0, 0, 0, ...AP))
      expect.soft(ack()).toBe(false)
      const b = board("b", ["02:00:00:00:00:09"], a.receive)
      expect.soft(ack()).toBe(true)
      b.radio.onReset()
      expect.soft(ack(), "still listening after reset").toBe(true)
      b.air.close()
      expect.soft(ack(), "receiver closed").toBe(false)
      const replacement = board("b", ["02:00:00:00:00:09"], a.receive)
      expect.soft(ack(), "replacement receiver").toBe(true)
      replacement.air.close()
      a.air.close()
    })
    it("withdraws the radio before terminating a worker", async () => {
      const name = crypto.randomUUID()
      const line = openAir(name)
      const events: string[] = []
      line.listen((message) => events.push(message.t))
      try {
        const core = new RemoteCore(ESP8266EX, [], spawnNodeCore())
        try {
          core.configure!({ [AIR_PROP]: name, [OBJECT_PROP]: "b" })
        } finally {
          core.dispose()
        }
        await expect.poll(() => events).toEqual(["hello", "tuned", "reset"])
      } finally {
        line.close()
      }
    })
  })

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
})
