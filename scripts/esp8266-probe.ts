import { readFileSync } from "node:fs"
import { symbolAt } from "@/mcu/elf"
import { Esp8266 } from "@/mcu/esp8266/mcu"

const m = new Esp8266()
const b = readFileSync(process.argv[2])
m.load(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
const t0 = performance.now()
m.runUntil(Number(process.argv[3] ?? 1))
const wall = (performance.now() - t0) / 1000
const at = (pc: number) => {
  const s = symbolAt(m.firmware!.symbols, pc)
  return s ? `${s.symbol.name}+${s.offset}` : pc.toString(16)
}
console.log({ time: m.time, wall, mips: m.cpu.instructions / wall / 1e6, instructions: m.cpu.instructions, halted: m.cpu.halted?.message, at: at(m.cpu.pc), ra: at(m.cpu.a[0] >>> 0) })
console.log(JSON.stringify(m.serial.slice(0, 600)))
console.log(m.edges.filter((e) => e.pin !== 1).slice(-12))
console.log([...m.unmodelled].sort((x, y) => y[1].reads - x[1].reads).slice(0, 25).map(([a, n]) => `${a.toString(16)} r${n.reads} w${n.writes}`).join(", "))
console.log([...m.limitations].map(([n, c]) => `${n}: ${c}`).join(", "))
