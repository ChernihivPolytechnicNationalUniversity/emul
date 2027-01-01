/** @module-tag slow */
import { describe, expect, it } from "vitest"
import { changed, DEFAULT_NETWORK, type NetDevice } from "@/net/doc"
import { docksOnAir, typeLine } from "../lib/bl616"
import { phoneId } from "@/net/network"

/** Codes of wifi_mgmr_sta_info_status_code_get (Bouffalo SDK 4bfa0c3a, macsw.h, WLAN_FW_*). */
const NO_SUCH_NETWORK = 12
const PASSWORD_REFUSED = 29
const KEYS_NOT_AGREED = 33

const router = (patch: Partial<NetDevice>) => changed(DEFAULT_NETWORK, "router", patch)

function docks(names: string[], doc = DEFAULT_NETWORK) {
  const air = docksOnAir(Object.fromEntries(names.map((name) => [name, "radio"])), doc)
  const told = (dock: number) => air.consoles[dock]()
  return {
    ...air,
    /** What a dock prints after an order, once it has said `answer`. */
    async order(dock: number, line: string, answer: RegExp, seconds: number) {
      const from = told(dock).length
      const said = () => told(dock).slice(from)
      typeLine(air.cores[dock].mcu, line)
      expect(await air.run(() => answer.test(said()), seconds), `${line}: ${said().slice(-600)}`).toBe(true)
      return answer.exec(said())!
    },
    ready: () => air.run(() => names.every((_, dock) => told(dock).includes("READY")), 4),
    page: async (from: string, address: string) => new TextDecoder().decode((await air.during(air.network.browse(from, { method: "GET", url: `http://${address}/` }))).body),
  }
}

describe("bl616 on wi-fi", () => {
  it("joins a router under every protection and opens its page there, and says why it cannot", async () => {
    const b = docks(["dock"])
    expect(await b.ready()).toBe(true)
    const ways: [Partial<NetDevice>, string][] = [
      [{}, "emul"],
      [{ security: "wep", password: "abcde" }, "emul abcde WEP"],
      [{ security: "wpa", password: "password1" }, "emul password1"],
      [{ security: "wpa-wpa2", password: "password1" }, "emul password1"],
      [{ security: "wpa2", password: "password1", channel: 1 }, "emul password1"],
      [{ security: "wpa2-wpa3", password: "password1", channel: 13 }, "emul password1"],
      [{ security: "wpa3", password: "password1" }, "emul password1"],
    ]
    for (const [patch, names] of ways) {
      b.network.apply(router(patch))
      const [, address] = await b.order(0, `join ${names}`, /ADDRESS (\S+)\r/, 8)
      expect(await b.page("computer-1", address), patch.security).toBe("hello from the dock")
      await b.order(0, "leave", /LEFT/, 2)
      expect(b.network.boardOf("dock"), patch.security).toBeNull()
    }
    for (const [security, names, code] of [["wpa3", "emul password2", PASSWORD_REFUSED], ["wpa2", "emul password2", KEYS_NOT_AGREED], ["wpa2", "other password1", NO_SUCH_NETWORK]] as const) {
      b.network.apply(router({ security, password: "password1" }))
      expect(Number((await b.order(0, `join ${names}`, /LEFT (\d+)\r/, 12))[1]), `${security}, ${names}`).toBe(code)
    }
  })

  it("runs a network of its own for a phone and another dock, and leaves nothing behind", async () => {
    const b = docks(["host", "guest"])
    expect(await b.ready()).toBe(true)
    await b.order(0, "host dock password1", /HOTSPOT ON/, 2)
    expect(await b.run(() => !!b.network.hotspotOf("host")?.phone, 6)).toBe(true)
    const { ip } = b.network.hotspotOf("host")!
    const [, address] = await b.order(1, "join dock password1", /ADDRESS (\S+)\r/, 8)
    expect(address.split(".").slice(0, 3)).toEqual(ip!.split(".").slice(0, 3))
    for (const at of [ip!, address]) expect(await b.page(phoneId("host"), at), at).toBe("hello from the dock")
    await b.order(0, "stop", /HOTSPOT OFF/, 3)
    expect(await b.run(() => /LEFT/.test(b.consoles[1]()), 2)).toBe(true)
    await b.order(0, "host again password1 WPA3", /HOTSPOT ON/, 3)
    await b.order(1, "join again password1", /ADDRESS (\S+)\r/, 8)
    expect(b.network.memberOf("guest")).toBe("host")
    b.cores[0].reset({ supplyKept: true })
    const said = b.messages()
    expect(await b.run(() => b.network.hotspotOf("host") === null, 1)).toBe(true)
    await b.run(() => false, 1)
    expect(said.filter((m) => m.t === "radio" && m.board === "host")).toEqual([])
  })
})
