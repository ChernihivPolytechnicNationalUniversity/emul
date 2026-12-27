/** @module-tag slow */
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { ESP8266EX } from "@/mcu/esp8266/chip"
import { openAir, type AirLine } from "@/net/air"
import { AIR_PROP, OBJECT_PROP } from "@/net/air-props"
import { changed, DEFAULT_NETWORK, type NetDoc } from "@/net/doc"
import { Network } from "@/net/network"
import { flashImageOf } from "@/mcu/esp8266/image"
import { bytesToBase64 } from "@/lib/bytes"
import { Esp8266Core } from "@/sim/esp8266-core"

const built = (name: string) => path.resolve(import.meta.dirname, `../../firmware/esp8266/build/${name}.ino.elf`)
const closing: (() => void)[] = []
afterEach(() => closing.splice(0).forEach((f) => f()))

function bench(boards: string[], doc: NetDoc, file: string | string[]) {
  const name = `test-${Math.random()}`
  const line: AirLine = openAir(name)
  const network = new Network()
  network.send = (m) => line.post(m)
  line.listen((m) => network.take(m))
  network.apply(doc)
  const cores = boards.map((id, i) => {
    const core = new Esp8266Core(ESP8266EX)
    core.configure({ [AIR_PROP]: name, [OBJECT_PROP]: id })
    core.mcu.gpio.wired = 1 << 15
    core.mcu.gpio.setExternal(15, false)
    const b = readFileSync(typeof file === "string" ? file : file[i])
    core.load(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, "sketch.elf")
    core.mcu.gpio.setExternal(15, false)
    return core
  })
  closing.push(() => {
    network.unplugBoards()
    for (const c of cores) c.dispose()
    line.close()
  })
  const run = async (until: () => boolean, seconds: number) => {
    const end = Math.max(...cores.map((c) => c.time)) + seconds
    while (!until() && cores[0].time < end) {
      for (const c of cores) if (!c.mcu.runUntil(c.time + 0.005)) throw new Error(c.mcu.cpu.halted?.message)
      await new Promise((r) => setImmediate(r))
    }
    return until()
  }
  const during = async <T,>(work: Promise<T>) => {
    let done = false
    const settled = work.finally(() => (done = true))
    settled.catch(() => {})
    await run(() => done, 60)
    return settled
  }
  return { network, cores, run, during }
}


const listening = (cores: Esp8266Core[]) => {
  const heard = cores.map(() => "")
  cores.forEach((c, i) => (c.mcu.uarts[0].onByte = (b) => void (heard[i] += String.fromCharCode(b))))
  return heard
}
const bytes = (file: string) => new Uint8Array(readFileSync(file))
const next = built("OtaNext")
const nextBin = next.replace(/elf$/, "bin")
const BOARD = "board-a"
async function online(sketch: string, doc: NetDoc = DEFAULT_NETWORK) {
  const b = bench([BOARD], doc, built(sketch))
  const serial = listening(b.cores)
  expect(await b.run(() => !!b.network.boardOf(BOARD)?.ip, 10)).toBe(true)
  await b.run(() => false, 0.5)
  return { ...b, serial: () => serial[0], ip: b.network.boardOf(BOARD)!.ip! }
}

describe("a new sketch over Wi-Fi", () => {
  it.skipIf(!existsSync(built("Ota")) || !existsSync(nextBin) || !existsSync(next)).each([["bin", nextBin], ["elf", next]])("ArduinoOTA takes a .%s with the right password, and the new sketch survives RST", async (_, file) => {
    const { network, cores, run, during, serial } = await online("Ota")
    const image = flashImageOf(bytes(file))
    await expect(during(network.updateBoard("computer-1", BOARD, image, "", () => {}))).rejects.toThrow("wants the password")
    await expect(during(network.updateBoard("computer-1", BOARD, image, "wrong", () => {}))).rejects.toThrow("did not accept")
    const steps: number[] = []
    await during(network.updateBoard("computer-1", BOARD, image, "ota-pass", (n) => steps.push(n)))
    expect(steps.at(-1)).toBe(image.length)
    expect(await run(() => serial().includes("version 2"), 15)).toBe(true)
    expect(serial().match(/version 1/g)).toHaveLength(1)
    cores[0].reset({ supplyKept: true })
    expect(await run(() => serial().match(/version 2/g)?.length === 2, 5)).toBe(true)
  })
  it.skipIf(!existsSync(built("Ota")) || !existsSync(nextBin))("the board's /update page takes a file", async () => {
    const { network, run, during, serial, ip } = await online("Ota")
    const page = await during(network.browse("computer-1", { method: "GET", url: `http://${ip}/update` }))
    expect(new TextDecoder().decode(page.body)).toContain("Update Firmware")
    const form = new FormData()
    form.append("firmware", new Blob([bytes(nextBin)]), "OtaNext.bin")
    const sent = new Response(form)
    const type = sent.headers.get("content-type")!
    const answer = await during(network.browse("computer-1", { method: "POST", url: `http://${ip}/update`, headers: { "Content-Type": type }, body: new Uint8Array(await sent.arrayBuffer()) }))
    expect(new TextDecoder().decode(answer.body)).toContain("Update Success")
    expect(await run(() => serial().includes("version 2"), 15)).toBe(true)
  })
  it.skipIf(!existsSync(built("Pull")) || !existsSync(nextBin))("a sketch fetches its update from the computer", async () => {
    const doc = changed(DEFAULT_NETWORK, "computer-1", { files: [{ name: "OtaNext.bin", data: bytesToBase64(bytes(nextBin)) }] })
    const { run, serial } = await online("Pull", doc)
    expect(await run(() => serial().includes("version 2"), 60)).toBe(true)
  })
})

describe("HTTPS", () => {
  it.skipIf(!existsSync(built("Fetch")))("a sketch checks the computer's certificate, reads a file and posts data", async () => {
    const { network, run, serial } = await online("Fetch")
    expect(await run(() => /posted -?\d+ .*\n/.test(serial()), 60)).toBe(true)
    expect(serial()).toContain("checked 200 Hello from the bench!")
    expect(serial()).toContain("posted 200 Received 6 bytes.")
    expect(network.shelfOf("computer-1")!.received.at(-1)).toMatchObject({ how: "HTTPS", what: "POST /data", text: "t=21.5" })
  })
  it.skipIf(!existsSync(built("SecureLed")))("the browser opens a page of an HTTPS server on the board", async () => {
    const { network, cores, during, ip } = await online("SecureLed")
    const page = await during(network.browse("computer-1", { method: "GET", url: `https://${ip}/` }))
    expect(new TextDecoder().decode(page.body)).toContain("Secure lamp")
    await during(network.browse("computer-1", { method: "GET", url: `https://${ip}/on` }))
    expect(cores[0].mcu.gpio.drive[2]).toBe("low")
  })
})

describe("FTP", () => {
  it.skipIf(!existsSync(built("FtpSend")))("a sketch saves a file on the computer", async () => {
    const { network, run, serial } = await online("FtpSend")
    expect(await run(() => serial().includes("226"), 20)).toBe(true)
    expect(new TextDecoder().decode(network.shelfOf("computer-1")!.find("log.csv")!.data)).toBe("time,value\n1,21.5\n")
  })
  it.skipIf(!existsSync(built("FtpBox")))("the browser lists, reads and sends files of an FTP server on the board", async () => {
    const { network, during, ip } = await online("FtpBox")
    const ask = async (path: string, more = {}) => new TextDecoder().decode((await during(network.browse("computer-1", { method: "GET", url: `ftp://esp:ftp-pass@${ip}${path}`, ...more }))).body)
    await expect(during(network.browse("computer-1", { method: "GET", url: `ftp://${ip}/` }))).rejects.toThrow("name and a password")
    expect(await ask("/")).toContain("hello.txt")
    expect(await ask("/hello.txt")).toBe("hello from the board")
    const form = new FormData()
    form.append("file", new Blob(["from the computer"]), "note.txt")
    const sent = new Response(form)
    expect(await ask("/", { method: "POST", headers: { "Content-Type": sent.headers.get("content-type")! }, body: new Uint8Array(await sent.arrayBuffer()) })).toContain("note.txt")
    expect(await ask("/note.txt")).toBe("from the computer")
  })
})
