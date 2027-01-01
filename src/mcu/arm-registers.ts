import type { CoreRegisters } from "@/debug/protocol"
import type { Cpu } from "./cpu"

const NAMED: Record<string, number> = { sp: 13, lr: 14, pc: 15 }

/** An Arm core's registers as the debugger shows them. */
export function armRegisters(cpu: Cpu): CoreRegisters {
  const r = [...cpu.r]
  r[15] = cpu.pc
  return {
    arch: "arm",
    pc: cpu.pc,
    sp: cpu.r[13],
    r,
    xpsr: cpu.xpsr,
    msp: cpu.getMsp(),
    psp: cpu.getPsp(),
    primask: cpu.primask,
    basepri: cpu.basepri,
    faultmask: cpu.faultmask,
    control: cpu.control,
    s: [...cpu.sBits],
    fpscr: cpu.fpscr,
    cycles: cpu.cycles,
    instructions: cpu.instructions,
    sleeping: cpu.sleeping,
  }
}

/** Writes a register by its name; false when the core has none by that name. */
export function writeArmRegister(cpu: Cpu, name: string, v: number): boolean {
  const r = /^r(\d{1,2})$/.exec(name)
  const n = r ? Number(r[1]) : (NAMED[name] ?? -1)
  const s = /^s(\d{1,2})$/.exec(name)
  if (n >= 0 && n <= 12) cpu.r[n] = v
  else if (n === 13) cpu.r[13] = v & ~3
  else if (n === 14) cpu.r[14] = v
  else if (n === 15) {
    cpu.pc = cpu.nextPc = (v & ~1) >>> 0
    const d = cpu.dbg
    if (d?.stop) d.stop = { ...d.stop, pc: cpu.pc }
  } else if (s && Number(s[1]) < 32) cpu.sBits[Number(s[1])] = v
  else
    switch (name) {
      case "xpsr":
        cpu.apsr = v
        break
      case "msp":
        cpu.setMsp(v & ~3)
        break
      case "psp":
        cpu.setPsp(v & ~3)
        break
      case "primask":
        cpu.primask = v & 1
        break
      case "faultmask":
        cpu.faultmask = v & 1
        cpu.updateAccess()
        break
      case "basepri":
        cpu.basepri = v & 0xff
        break
      case "control":
        cpu.setControl(v)
        break
      case "fpscr":
        cpu.fpscr = v
        break
      default:
        return false
    }
  return true
}
