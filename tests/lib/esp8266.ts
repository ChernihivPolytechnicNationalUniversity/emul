import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, onTestFinished } from "vitest"
import { ESP8266EX, type EspProfile } from "@/mcu/esp8266/chip"
import { openAir } from "@/net/air"
import { AIR_PROP, OBJECT_PROP } from "@/net/air-props"
import { DEFAULT_NETWORK, type NetDoc } from "@/net/doc"
import { Network } from "@/net/network"
import { Esp8266Core } from "@/sim/esp8266-core"
import { FIRMWARE, buffer } from "./firmware"

/** A sketch of firmware/esp8266/examples as `pnpm firmware-esp8266` built it. */
export const sketchPath = (name: string, kind: "elf" | "bin" = "elf") => join(FIRMWARE, "esp8266", "build", `${name}.ino.${kind}`)
export const sketch = (name: string) => buffer(readFileSync(sketchPath(name)))

let airs = 0

type Image = { elf: Buffer; chip: EspProfile }

/** Boards on one simulated air, each with a built sketch by name or an image, and the network of `doc` around them. */
export function onAir(boards: Record<string, string | Image>, doc: NetDoc = DEFAULT_NETWORK) {
  const name = `test-${process.pid}-${++airs}`
  const line = openAir(name)
  const network = new Network()
  network.send = (m) => line.post(m)
  line.listen((m) => network.take(m))
  network.apply(doc)
  const cores = Object.entries(boards).map(([id, image]) => {
    const core = new Esp8266Core(typeof image === "string" ? ESP8266EX : image.chip)
    core.configure({ [AIR_PROP]: name, [OBJECT_PROP]: id })
    core.mcu.gpio.wired = 1 << 15
    core.mcu.gpio.setExternal(15, false)
    core.load(typeof image === "string" ? sketch(image) : buffer(image.elf), "sketch.elf")
    core.mcu.gpio.setExternal(15, false)
    return core
  })
  onTestFinished(() => {
    network.unplugBoards()
    for (const c of cores) c.dispose()
    line.close()
  })
  /** What each board has printed; a test may clear an entry. */
  const serial = cores.map(() => "")
  cores.forEach((c, i) => (c.mcu.uarts[0].onByte = (b) => void (serial[i] += String.fromCharCode(b))))
  /** Runs the boards until `until` holds, at most `seconds` of their time; whether it held. */
  const run = async (until: () => boolean, seconds: number) => {
    const end = Math.max(...cores.map((c) => c.time)) + seconds
    while (!until() && cores[0].time < end) {
      for (const c of cores) if (!c.mcu.runUntil(c.time + 0.005)) throw new Error(c.mcu.cpu.halted?.message)
      await new Promise((r) => setImmediate(r))
    }
    return until()
  }
  /** Runs the boards while the network is at work. */
  const during = async <T>(work: Promise<T>) => {
    let done = false
    const settled = work.finally(() => (done = true))
    settled.catch(() => {})
    await run(() => done, 60)
    return settled
  }
  /** What the boards say on the air from now on. */
  const messages = () => {
    const said: Parameters<Network["take"]>[0][] = []
    const ear = openAir(name)
    ear.listen((m) => void said.push(m))
    onTestFinished(() => ear.close())
    return said
  }
  return { network, cores, serial, run, during, messages }
}

export function inspectorAfterBoot(elf: Buffer, chip = ESP8266EX) {
  const core = new Esp8266Core(chip)
  core.load(buffer(elf), "firmware.elf")
  core.mcu.gpio.wired = 1 << 15
  core.mcu.gpio.setExternal(15, false)
  expect(core.runUntil(5), core.mcu.cpu.halted?.message).toBe(true)
  const status = core.status()
  expect(status.time).toBeGreaterThanOrEqual(5)
  expect(status.instructions).toBeGreaterThan(0)
  return status.unmodelled
}
