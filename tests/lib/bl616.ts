import { readFileSync } from "node:fs"
import { join } from "node:path"
import { BL616C50 } from "@/mcu/bl616/chip"
import { Bl616 } from "@/mcu/bl616/mcu"
import { DEFAULT_NETWORK, type NetDoc } from "@/net/doc"
import { Bl616Core } from "@/sim/bl616-core"
import { shareAir } from "./on-air"

const GPIO_CONFIG = 0x200008c4
const HBN_GLB = 0x2000f030
const CLIC_LINES = 0xe0801000
/** wfi, and a jump back to it. */
const IDLE = [0x10500073, 0xffdff06f]
const BOOT = 0.01

export type Edge = { level: boolean; at: number }

export const word = (m: Bl616, addr: number) => m.read(addr, 4) >>> 0
export const put = (m: Bl616, addr: number, v: number) => m.write(addr, v | 0, 4)
export const run = (m: Bl616, seconds: number) => m.runUntil(m.time + seconds)

/** A chip past its boot ROM that sleeps on the 40 MHz crystal, for a test to write registers of. */
export function idleChip(m = new Bl616()): Bl616 {
  m.load(Uint32Array.from(IDLE).buffer, "idle.bin")
  run(m, BOOT)
  put(m, HBN_GLB, word(m, HBN_GLB) | 1)
  return m
}
/** Gives a pin to a peripheral, its input on. */
export const selectPin = (m: Bl616, pin: number, func: number) => put(m, GPIO_CONFIG + 4 * pin, (func << 8) | 1 | (1 << 22))
export const levelOf = (m: Bl616, pin: number) => m.gpio.drive[pin]
export function drivePin(m: Bl616, pin: number, level: boolean) {
  m.gpio.wired[pin] = 1
  m.setPadAt(pin, level, m.time)
}
export function edgesOf(m: Bl616, pin: number): Edge[] {
  const seen: Edge[] = []
  const before = m.gpio.onDrive
  m.gpio.onDrive = (p, d) => {
    before(p, d)
    if (p === pin && (d === "high" || d === "low")) seen.push({ level: d === "high", at: m.time })
  }
  return seen
}
/** Whether an interrupt line asks for the core, as CLICINTIP shows it. */
export const asks = (m: Bl616, line: number) => (word(m, CLIC_LINES + 4 * line) & 1) !== 0
/** Lets a line be caught by its rising edge, with nothing pending. */
export const catchEdge = (m: Bl616, line: number) => put(m, CLIC_LINES + 4 * line, 2 << 16)
function dockImage(name: string) {
  const b = readFileSync(join(import.meta.dirname, "..", "data", "m0s", `${name}.bin`))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer
}
/** One of our own programs for the M0S Dock, in the flash. */
export function dockProgram(name: string): Bl616 {
  const m = new Bl616()
  m.load(dockImage(name), `${name}.bin`)
  return m
}
const CONSOLE = { pin: 21, input: 22, bit: 1 / 2e6 } as const
/** What a program prints on the console of the SDK: UART0 on GPIO21, 2 Mbaud, 8N1. */
export function consoleOf(m: Bl616): () => string {
  const edges = edgesOf(m, CONSOLE.pin)
  let text = ""
  let next = 0
  return () => {
    for (;;) {
      while (edges[next]?.level) next++
      if (!edges[next]) break
      const { at } = edges[next]
      if (at + 10 * CONSOLE.bit > m.time) break
      let byte = 0
      for (let bit = 0; bit < 8; bit++) {
        while (edges[next + 1]?.at <= at + (bit + 1.5) * CONSOLE.bit) next++
        if (edges[next].level) byte |= 1 << bit
      }
      text += String.fromCharCode(byte)
      while (edges[next] && (!edges[next].level || edges[next + 1]?.at <= at + 9.5 * CONSOLE.bit)) next++
      next++
    }
    return text
  }
}
/** Types a line on that console, one character every half a millisecond. */
export function typeLine(m: Bl616, line: string) {
  for (const c of `${line}\r`) {
    const bits = [0, ...Array.from({ length: 8 }, (_, n) => (c.charCodeAt(0) >> n) & 1), 1]
    for (const bit of bits) {
      drivePin(m, CONSOLE.input, bit === 1)
      run(m, CONSOLE.bit)
    }
    run(m, 5e-4)
  }
}
/** M0S Docks on one simulated air, each with one of our own programs, and the network of `doc` around them. */
export function docksOnAir(boards: Record<string, string>, doc: NetDoc = DEFAULT_NETWORK) {
  const consoles: (() => string)[] = []
  const air = shareAir(boards, doc, (name) => {
    const core = new Bl616Core(BL616C50)
    return { core, load: () => {
      core.load(dockImage(name), `${name}.bin`)
      consoles.push(consoleOf(core.mcu))
      drivePin(core.mcu, CONSOLE.input, true)
    } }
  })
  return { ...air, consoles }
}
/** Writes and reads bytes of the RAM through the bus. */
export const putBytes = (m: Bl616, addr: number, bytes: ArrayLike<number>) => Array.from(bytes).forEach((b, n) => m.write(addr + n, b, 1))
export const bytesOf = (m: Bl616, addr: number, count: number) => Uint8Array.from({ length: count }, (_, n) => m.read(addr + n, 1))
