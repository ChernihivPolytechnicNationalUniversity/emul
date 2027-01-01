import { readFileSync } from "node:fs"
import { join } from "node:path"
import { CpuHalt } from "@/mcu/cpu"
import { Rp2350 } from "@/mcu/rp2350/mcu"

export const ARM_DATA = join(import.meta.dirname, "..", "data", "pico2-arm")
const VECTORS = 0x10000000
const STACK = 0x20080000
const CPACR = 0xe000ed88
const SLICES = 500
const SLICE = 1000

export function armProgram(name: string): ArrayBuffer {
  return new Uint8Array(readFileSync(join(ARM_DATA, name))).buffer
}

/** A flash image for the Arm cores: a vector table, an IMAGE_DEF (RP2350 datasheet, 5.9.5.1) and code at 0x10000200. */
export function armImage(code: number[], handlers: Record<number, number> = {}) {
  const v = new DataView(new ArrayBuffer(0x1000))
  const entry = 0x10000201
  v.setUint32(0, 0x20080000, true)
  for (let n = 1; n < 68; n++) v.setUint32(4 * n, handlers[n] ?? entry, true)
  ;[0xffffded3, 0x10210142, 0x000001ff, 0, 0xab123579].forEach((w, n) => v.setUint32(0x140 + 4 * n, w, true))
  code.forEach((h, n) => v.setUint16(0x200 + 2 * n, h, true))
  return v.buffer
}

/** The routines of m33_checks.S on a Pico 2's Arm core 0: each runs from its label to a BKPT. */
export function checks() {
  const m = new Rp2350()
  m.load(armProgram("m33_checks.elf"), "m33_checks.elf")
  m.runUntil(0.006)
  const core = m.arm(0)!
  const { cpu } = core
  const at = new Map(m.firmware!.symbols.map((s) => [s.name, s.value]))
  /** Runs one routine with the registers given; what stopped it, its registers and the cycles it took. */
  const call = (name: string, registers: Record<number, number> = {}, { compiled = true, seeded = true } = {}) => {
    core.reset(0)
    if (seeded) core.rcp.seed(0x11223344, 0x55667788)
    cpu.jit = compiled
    cpu.scs.vtor = VECTORS
    cpu.bus.write32(CPACR, 0x00f0ffff)
    cpu.r[13] = STACK
    for (const [n, v] of Object.entries(registers)) cpu.r[Number(n)] = v
    cpu.setPc(at.get(name)! & ~1)
    try {
      for (let n = 0; n < SLICES; n++) cpu.run(SLICE)
    } catch (e) {
      if (!(e instanceof CpuHalt)) throw e
      return { r: [...cpu.r], cycles: cpu.cycles, ended: e.detail, fault: cpu.scs.faults[0]?.detail ?? null, status: cpu.scs.cfsr }
    }
    throw new Error(`${name} did not end`)
  }
  return { m, core, cpu, call }
}
