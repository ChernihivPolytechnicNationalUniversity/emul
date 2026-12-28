/** @module-tag slow */
/** @module-tag needs-esp8266 */
import { describe, expect, it } from "vitest"
import { changed, DEFAULT_NETWORK, placedApart, provided } from "@/net/doc"
import { phoneId } from "@/net/network"
import { onAir } from "../lib/esp8266"

describe("ESP8266 on Wi-Fi", () => {
  it("joins the router, answers a ping, serves its page, and the page's button lights the LED", async () => {
    const { network, cores, run, during } = onAir({ "board-a": "WebLed" })
    expect(await run(() => !!network.boardOf("board-a")?.ip, 8)).toBe(true)
    await run(() => false, 0.5)
    const ip = network.boardOf("board-a")!.ip!
    expect(await during(network.ping("computer-1", ip))).toEqual({ ok: true, text: `Reply from ${ip}` })
    const page = await during(network.browse("computer-1", { method: "GET", url: `http://${ip}/` }))
    expect(page.status).toBe(200)
    expect(new TextDecoder().decode(page.body)).toContain("LED is off")
    expect(cores[0].mcu.gpio.drive[2]).toBe("high")
    const pressed = await during(network.browse("computer-1", { method: "POST", url: `http://${ip}/led`, body: "" }))
    expect(pressed).toMatchObject({ status: 303, headers: { location: "/" } })
    expect(cores[0].mcu.gpio.drive[2]).toBe("low")
    await expect(during(network.browse("computer-1", { method: "GET", url: `http://${ip}:81/` }))).rejects.toThrow("refused")
  })

  it("two boards get their own MAC and address", async () => {
    const { network, run } = onAir({ "board-a": "WebLed", "board-b": "WebLed" })
    expect(await run(() => ["board-a", "board-b"].every((id) => network.boardOf(id)?.ip), 8)).toBe(true)
    const [a, b] = ["board-a", "board-b"].map((id) => network.boardOf(id)!)
    expect(a.mac).not.toBe(b.mac)
    expect(a.ip).not.toBe(b.ip)
  })

  it("a renamed network drops the board; the old name brings it back", async () => {
    const { network, run } = onAir({ "board-a": "WebLed" })
    await run(() => !!network.boardOf("board-a")?.ip, 8)
    network.apply(changed(DEFAULT_NETWORK, "router", { ssid: "other" }))
    expect(await run(() => network.boardOf("board-a") === null, 2)).toBe(true)
    await run(() => network.boardOf("board-a") !== null, 3)
    expect(network.boardOf("board-a")).toBeNull()
    network.apply(DEFAULT_NETWORK)
    expect(await run(() => !!network.boardOf("board-a")?.ip, 15)).toBe(true)
  })
})

describe("ESP8266 on a network with a password", () => {
  const home = changed(DEFAULT_NETWORK, "router", { ssid: "MyHome", password: "12345678" })
  it("passes the WPA2 handshake, gets an address and serves its page through encrypted frames", async () => {
    const { network, run, during } = onAir({ "board-a": "HomeLed" }, home)
    expect(await run(() => !!network.boardOf("board-a")?.ip, 12)).toBe(true)
    await run(() => false, 0.5)
    const ip = network.boardOf("board-a")!.ip!
    expect(await during(network.ping("computer-1", ip))).toMatchObject({ ok: true })
    const page = await during(network.browse("computer-1", { method: "GET", url: `http://${ip}/` }))
    expect(new TextDecoder().decode(page.body)).toContain("LED is off")
  })

  it("a wrong password never gets in, and the board tells which one it has", async () => {
    const { network, run } = onAir({ "board-a": "HomeLed" }, changed(home, "router", { password: "87654321" }))
    expect(await run(() => !!network.boardOf("board-a"), 14)).toBe(false)
    expect(network.wantedBy("board-a")).toEqual({ ssid: "MyHome", password: "12345678", router: "router", why: "password" })
  })

  it("a network that is not there is named by the board, and joined once it is created", async () => {
    const { network, run } = onAir({ "board-a": "HomeLed" })
    expect(await run(() => !!network.wantedBy("board-a"), 10)).toBe(true)
    const wanted = network.wantedBy("board-a")!
    expect(wanted).toEqual({ ssid: "MyHome", password: "12345678", router: null, why: "missing" })
    network.apply(provided(DEFAULT_NETWORK, wanted, network.busyRouters(), "new"))
    expect(await run(() => !!network.boardOf("board-a")?.ip, 20)).toBe(true)
    expect(network.wantedBy("board-a")).toBeNull()
  })
})

describe("ESP8266 on every kind of protection", () => {
  const router = (patch: object) => changed(DEFAULT_NETWORK, "router", { ssid: "MyHome", password: "12345678", ...patch })
  it.each([
    ["WEP", { security: "wep", password: "12345" }, "WepLed"],
    ["WPA", { security: "wpa" }, "HomeLed"],
    ["WPA + WPA2", { security: "wpa-wpa2" }, "HomeLed"],
    ["WPA2 from a Wi-Fi 1 router", { generation: "1" }, "HomeLed"],
    ["WPA2 from a Wi-Fi 7 router", { generation: "7" }, "HomeLed"],
    ["WPA2 on channel 1", { security: "wpa2", channel: 1 }, "HomeLed"],
    ["WPA2 + WPA3 on channel 13", { security: "wpa2-wpa3", channel: 13 }, "HomeLed"],
  ])("%s: gets an address, answers a ping and serves its page", async (_, patch, sketch) => {
    const { network, run, during } = onAir({ "board-a": sketch }, router(patch))
    expect(await run(() => !!network.boardOf("board-a")?.ip, 15)).toBe(true)
    await run(() => false, 0.5)
    const ip = network.boardOf("board-a")!.ip!
    expect(await during(network.ping("computer-1", ip))).toMatchObject({ ok: true })
    expect(new TextDecoder().decode((await during(network.browse("computer-1", { method: "GET", url: `http://${ip}/` }))).body)).toContain("LED is off")
  })

  it("WPA3 alone keeps it out", async () => {
    const { network, run } = onAir({ "board-a": "HomeLed" }, router({ security: "wpa3" }))
    expect(await run(() => !!network.boardOf("board-a"), 8)).toBe(false)
    expect(network.wantedBy("board-a")?.why).toBe("wpa3")
  })
})

describe("network services for a board", () => {
  it("names, time, mDNS and UDP work with nothing set up", async () => {
    const { network, serial, run, during } = onAir({ "board-a": "Services" })
    expect(await run(() => /time \d+\r/.test(serial[0]), 25)).toBe(true)
    expect(serial[0]).toContain("computer 192.168.1.100")
    expect(serial[0]).toContain("nobody unknown")
    expect(Math.abs(Number(/time (\d+)/.exec(serial[0])![1]) - Date.now() / 1000)).toBeLessThan(60)
    const ip = network.boardOf("board-a")!.ip!
    expect(network.nameOf("board-a")).toBe("lamp.lan")
    for (const name of ["lamp.local", "lamp.lan", "lamp"]) {
      const page = await during(network.browse("computer-1", { method: "GET", url: `http://${name}/` }))
      expect(new TextDecoder().decode(page.body), name).toBe("hello from lamp")
    }
    expect(await during(network.ping("computer-1", "lamp.local"))).toMatchObject({ ok: true })
    expect(await during(network.ping("computer-1", "ghost.local"))).toMatchObject({ ok: false })
    const heard: string[] = []
    const line = await network.openLine("computer-1", { kind: "udp", address: "lamp.local", port: 4210 }, { data: (from, d) => heard.push(`${from} ${new TextDecoder().decode(d)}`), end: () => {} })
    line.send(new TextEncoder().encode("hi"))
    await run(() => heard.length > 0, 5)
    expect(heard).toEqual([`${ip}:4210 echo hi`])
    line.close()
  })
})

describe("a WebSocket server on a board", () => {
  it("opens from the computer, streams a counter, and a message lights the LED", async () => {
    const { network, cores, run } = onAir({ "board-a": "Socket" })
    expect(await run(() => !!network.boardOf("board-a")?.ip, 8)).toBe(true)
    await run(() => false, 0.5)
    const heard: string[] = []
    const ends: unknown[] = []
    const socket = await network.openSocket("computer-1", `ws://${network.boardOf("board-a")!.ip}:81/`, [], { open: () => heard.push("open"), message: (m) => heard.push(String(m)), close: (...e) => ends.push(e) })
    expect(await run(() => heard.filter((m) => m.startsWith("count ")).length >= 3, 10)).toBe(true)
    expect(heard.slice(0, 2)).toEqual(["open", "led off"])
    expect(cores[0].mcu.gpio.drive[2]).toBe("high")
    socket.send("toggle")
    expect(await run(() => heard.includes("led on"), 5)).toBe(true)
    expect(cores[0].mcu.gpio.drive[2]).toBe("low")
    socket.send("x".repeat(4000))
    expect(await run(() => heard.includes("size 4000"), 8)).toBe(true)
    socket.close()
    expect(await run(() => ends.length > 0, 5)).toBe(true)
    expect(ends).toHaveLength(1)
  })
})

describe("a board on MQTT", () => {
  it("finds the broker by a public name, reports, obeys, and its last will is told when it goes", async () => {
    const { network, cores, run } = onAir({ "board-a": "Mqtt" })
    const broker = network.brokerOf("router")!
    const last = (topic: string) => {
      const t = broker.topics.find((x) => x.name === topic)
      return t && new TextDecoder().decode(t.last.payload)
    }
    expect(await run(() => Number(last("lamp/count")) >= 2, 20)).toBe(true)
    expect(last("lamp/online")).toBe("yes")
    expect(broker.online).toEqual([{ id: "lamp", filters: ["lamp/set"] }])
    broker.publish("lamp/set", new TextEncoder().encode("on"), false, "test")
    expect(await run(() => last("lamp/state") === "on", 5)).toBe(true)
    expect(cores[0].mcu.gpio.drive[2]).toBe("low")
    const before = broker.messages.length
    expect(await run(() => broker.messages.length > before + 20, 40)).toBe(true)
    expect(broker.messages.filter((m) => m.topic === "lamp/online")).toHaveLength(1)
    network.unplugBoards()
    expect(last("lamp/online")).toBe("no")
    expect(broker.online).toEqual([])
  })
})

describe("a board as an access point", () => {
  it.each([["HotSpot", "lamp-ap", true], ["HotOpen", "lamp-open", false]])("%s: a phone joins, gets an address and opens its page", async (sketch, ssid, secured) => {
    const { network, cores, run, during, serial, messages } = onAir({ "board-a": sketch })
    expect(await run(() => !!network.hotspotOf("board-a")?.phone, 15)).toBe(true)
    expect(network.hotspotOf("board-a")).toMatchObject({ ssid, secured, ip: "192.168.4.1" })
    const heard = messages()
    const page = await during(network.browse(phoneId("board-a"), { method: "GET", url: "http://192.168.4.1/" }))
    expect(new TextDecoder().decode(page.body)).toContain("Lamp setup")
    await run(() => false, 0.3)
    expect(heard.map((m) => m.t), "the board tells its time to its phone").toContain("clock")
    await during(network.browse(phoneId("board-a"), { method: "GET", url: "http://192.168.4.1/on" }))
    expect(cores[0].mcu.gpio.drive[2]).toBe("low")
    expect(serial[0]).toContain("stations 1")
    expect(network.boardOf("board-a")).toBeNull()
    network.unplugBoards()
    expect(network.hotspotOf("board-a")).toBeNull()
  })

  it("another board joins it and lights its LED", async () => {
    const { network, cores, run, serial } = onAir({ "board-a": "HotSpot", "board-b": "HotJoin" })
    expect(await run(() => serial[1].includes("answer 200 lit"), 25)).toBe(true)
    expect(serial[1]).toMatch(/joined 192\.168\.4\.\d+/)
    expect(cores[0].mcu.gpio.drive[2]).toBe("low")
    expect(network.memberOf("board-b")).toBe("board-a")
    expect(network.wantedBy("board-b")).toBeNull()
  })
})

describe("ESP-NOW", () => {
  it("boards talk without a router, and a message to nobody is reported as lost", async () => {
    const { network, run, serial } = onAir({ "board-a": "NowSend", "board-b": "NowEcho" })
    expect(await run(() => /sent 03 1/.test(serial[0]) && /heard echo ping \d+[^]*heard echo ping/.test(serial[0]), 15)).toBe(true)
    expect(serial[0]).not.toContain("sent 03 0")
    expect(serial[1]).toContain("echo ping")
    expect(network.talksNow("board-a") && network.talksNow("board-b")).toBe(true)
    const rows = network.log.filter((r) => r.kind === "NOW")
    expect(rows.some((r) => r.from === "board-a" && r.to === "*" && r.text.startsWith("ping"))).toBe(true)
    expect(rows.some((r) => r.from === "board-b" && r.to === "board-a" && r.text.startsWith("echo"))).toBe(true)
  })
})

describe("a mesh of boards", () => {
  const ids = (serial: string[]) => serial.map((s) => /me (\d+)/.exec(s)?.[1] ?? "?")
  const hears = (serial: string[], n: number) => ids(serial).filter((id, i) => i !== n && serial[n].includes(`got ${id}: hello from ${id}`)).length
  it.each([[2], [3]])("%d boards started together all hear each other, with one phone for the whole mesh", async (count) => {
    const boards = ["board-a", "board-b", "board-c"].slice(0, count)
    const { network, run, serial } = onAir(Object.fromEntries(boards.map((id) => [id, "Mesh"])))
    expect(await run(() => boards.every((_, i) => hears(serial, i) === count - 1), 45)).toBe(true)
    expect(new Set(ids(serial)).size).toBe(count)
    expect(boards.filter((id) => network.memberOf(id))).not.toHaveLength(0)
    expect(boards.every((id) => network.hotspotOf(id)?.mesh)).toBe(true)
    expect(boards.filter((id) => network.hotspotOf(id)?.expectsPhone)).toEqual(["board-a"])
    expect(boards.slice(1).every((id) => network.hotspotOf(id)?.phone === null)).toBe(true)
    expect(boards.every((id) => network.wantedBy(id) === null)).toBe(true)
    expect(await run(() => !!network.hotspotOf("board-a")?.phone, 10)).toBe(true)
  })
})

describe("a board that is a station and an access point at once", () => {
  it("joins the router, keeps its own network, and serves its page to both", async () => {
    const { network, run, during } = onAir({ "board-a": "Both" })
    expect(await run(() => !!network.boardOf("board-a")?.ip && !!network.hotspotOf("board-a")?.phone, 20)).toBe(true)
    await run(() => false, 0.5)
    const pages = [
      await during(network.browse("computer-1", { method: "GET", url: `http://${network.boardOf("board-a")!.ip}/` })),
      await during(network.browse(phoneId("board-a"), { method: "GET", url: "http://192.168.4.1/" })),
    ]
    for (const page of pages) expect(new TextDecoder().decode(page.body)).toContain("Both")
  })
})

describe("a board far from the router or in a crowded air", () => {
  const router = (patch: object) => changed(DEFAULT_NETWORK, "router", patch)
  const levels = (text: string) => [...text.matchAll(/status 3 rssi (-?\d+)/g)].map((m) => Number(m[1]))
  // 20 dBm less the indoor loss of ITU-R P.1238 at 2437 MHz: 20·log f + 28·log d − 28 dB; a new router stands 8 m away.
  it.each([["where it is placed", undefined, -45], ["at 1 m", 1, -20], ["at 30 m", 30, -61], ["at 100 m", 100, -76], ["at 200 m", 200, -84]] as const)("a router %s is heard at the level of its distance", async (_, distance, dbm) => {
    const { run, serial: heard } = onAir({ "board-a": "Signal" }, router({ distance }))
    expect(await run(() => levels(heard[0]).length > 3, 15)).toBe(true)
    expect(levels(heard[0]).at(-1)).toBe(dbm)
  })

  it("a page still arrives whole on a crowded channel, only later", async () => {
    const time = async (patch: object) => {
      const { network, cores, run, during } = onAir({ "board-a": "Signal" }, router(patch))
      expect(await run(() => !!network.boardOf("board-a")?.ip, 30)).toBe(true)
      await run(() => false, 0.5)
      const from = cores[0].time
      for (let i = 0; i < 5; i++) expect((await during(network.browse("computer-1", { method: "GET", url: `http://${network.boardOf("board-a")!.ip}/` }))).body, `${i}`).toHaveLength(4000)
      return cores[0].time - from
    }
    const quiet = await time({})
    expect(await time({ distance: 30, interference: "heavy" })).toBeGreaterThan(quiet * 1.3)
  })

  it("carried out of reach it drops off and says why; brought back it joins again by itself", async () => {
    const { network, run, serial: heard } = onAir({ "board-a": "Signal" }, router({}))
    expect(await run(() => !!network.boardOf("board-a")?.ip, 10)).toBe(true)
    network.apply(router({ distance: 600 }))
    expect(await run(() => network.boardOf("board-a") === null, 20)).toBe(true)
    heard[0] = ""
    expect(await run(() => /status [^3]/.test(heard[0]), 20)).toBe(true)
    expect(network.wantedBy("board-a")?.why).toBe("far")
    network.apply(router({}))
    heard[0] = ""
    expect(await run(() => !!network.boardOf("board-a")?.ip && levels(heard[0]).length > 0, 30)).toBe(true)
  })
})

describe("boards at a distance from each other", () => {
  const apart = (distance: number) => placedApart(DEFAULT_NETWORK, "board-a", "board-b", distance)
  it("ESP-NOW reports messages as lost while the other board is out of reach, and resumes when it is back", async () => {
    const { network, run, serial } = onAir({ "board-a": "NowSend", "board-b": "NowEcho" }, apart(50))
    expect(await run(() => serial[0].includes("heard echo"), 15)).toBe(true)
    const friend = [...serial[0].matchAll(/sent (\w\w) 0/g)].map((m) => m[1]).find((v) => v !== "ff") ?? (await run(() => /sent (?!ff)\w\w 0/.test(serial[0]), 5), /sent (?!ff)(\w\w) 0/.exec(serial[0])![1])
    network.apply(apart(900))
    await run(() => false, 0.5)
    serial.fill("")
    expect(await run(() => serial[0].includes(`sent ${friend} 1`), 5)).toBe(true)
    expect(serial[0]).not.toContain(`sent ${friend} 0`)
    expect(serial[1]).toBe("")
    network.apply(apart(1))
    expect(await run(() => serial[0].includes(`sent ${friend} 0`) && serial[0].includes("heard echo"), 5)).toBe(true)
  })

  it("a board out of reach of another board's Wi-Fi says so, and joins once it is closer", async () => {
    const { network, run, serial } = onAir({ "board-a": "HotSpot", "board-b": "HotJoin" }, apart(900))
    expect(await run(() => network.wantedBy("board-b")?.why === "far", 15)).toBe(true)
    expect(network.wantedBy("board-b")).toMatchObject({ why: "far", board: "board-a" })
    await run(() => false, 5)
    expect(serial[1]).not.toContain("joined")
    network.apply(apart(20))
    expect(await run(() => serial[1].includes("answer 200 lit"), 25)).toBe(true)
    expect(network.wantedBy("board-b")).toBeNull()
    expect(network.signalOf("board-b")).toBe(-60)
  })

  it("a mesh carries messages between two boards that hear only the one in the middle", async () => {
    const { network, run, serial } = onAir({ "board-a": "Mesh", "board-b": "Mesh", "board-c": "Mesh" }, placedApart(DEFAULT_NETWORK, "board-a", "board-c", 1000))
    const id = (n: number) => /me (\d+)/.exec(serial[n])?.[1] ?? "?"
    expect(await run(() => serial[0].includes(`hello from ${id(2)}`) && serial[2].includes(`hello from ${id(0)}`), 60)).toBe(true)
    expect(network.memberOf("board-a")).not.toBe("board-c")
    expect(network.memberOf("board-c")).not.toBe("board-a")
  })
})
