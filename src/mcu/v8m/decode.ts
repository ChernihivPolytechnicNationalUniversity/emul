import type { Cpu } from "../cpu"
import { decode, REG, type Instr } from "../decode"
import { CpuHalt, EXC } from "../faults"
import { divideCycles } from "./divide"
import type { M33 } from "./m33"

const SP = 13
const NZCV = 15
const SECURE_GATEWAY = 0xe97f
const ACQUIRES: Record<number, { size: 1 | 2 | 4; exclusive: boolean }> = {
  8: { size: 1, exclusive: false }, 9: { size: 2, exclusive: false }, 10: { size: 4, exclusive: false },
  4: { size: 1, exclusive: true }, 5: { size: 2, exclusive: true },
  12: { size: 1, exclusive: true }, 13: { size: 2, exclusive: true }, 14: { size: 4, exclusive: true },
}
const FLOATING_POINT = [10, 11]
const SUFFIX = { 1: "b", 2: "h", 4: "" } as const
const BANKED: Record<number, string> = { 10: "msplim", 11: "psplim", 0x88: "msp_ns", 0x89: "psp_ns", 0x8a: "msplim_ns", 0x8b: "psplim_ns", 0x90: "primask_ns", 0x91: "basepri_ns", 0x93: "faultmask_ns", 0x94: "control_ns", 0x98: "sp_ns" }

const bits = (v: number) => {
  let n = 0
  for (let k = v; k; k &= k - 1) n++
  return n
}
const made = (size: 2 | 4, text: string, exec: (c: Cpu) => void): Instr => ({ size, cycles: 1, text, exec })

/** The Armv8-M Mainline encodings that Armv7-M has not or runs otherwise; null for the rest (Armv8-M ARM). */
function own(core: M33, hw1: number, hw2: number, addr: number): Instr | null {
  if (core.rom && addr < core.rom.end) {
    const call = core.rom.call
    return made(2, "boot ROM", (c) => call(c.pc))
  }
  if (hw1 === 0xbf40) return made(2, "sev", () => core.sendEvent())
  if (hw1 === 0xf3af && hw2 === 0x8004) return made(4, "sev.w", () => core.sendEvent())
  if ((hw1 & 0xff07) === 0x4704) {
    const rm = (hw1 >>> 3) & 15
    const link = (hw1 & 0x80) !== 0
    return made(2, `b${link ? "l" : ""}xns ${REG[rm]}`, (c) => {
      const to = c.r[rm]
      if (!(to & 1)) throw new CpuHalt("unimplemented", "the program goes over to the Non-secure state, which εmul does not run", c.pc)
      if (link) c.r[14] = (c.pc + 2) | 1
      c.branchTo(to)
    })
  }
  if (hw1 === SECURE_GATEWAY && hw2 === SECURE_GATEWAY) return made(4, "sg", () => {})
  if ((hw1 & 0xec00) === 0xec00 && !FLOATING_POINT.includes((hw2 >>> 8) & 15)) return coprocessor(core, hw1, hw2)
  if ((hw1 & 0xfff0) === 0xe840 && (hw2 & 0xf03f) === 0xf000) {
    const [rd, rn] = [(hw2 >>> 8) & 15, hw1 & 15]
    const user = (hw2 & 0x40) !== 0
    return made(4, `tt${hw2 & 0x80 ? "a" : ""}${user ? "t" : ""} ${REG[rd]}, ${REG[rn]}`, (c) => {
      c.r[rd] = core.system.test(c.r[rn], user)
    })
  }
  if ((hw1 & 0xffe0) === 0xe8c0 || (hw1 & 0xffe0) === 0xe840) return exclusive(core, hw1, hw2)
  const special = hw2 & 255
  if ((hw1 & 0xffe0) === 0xf380 && (hw2 & 0xd000) === 0x8000 && special in BANKED) {
    const rn = hw1 & 15
    return made(4, `msr ${BANKED[special]}, ${REG[rn]}`, (c) => {
      if (!c.privileged) return
      const v = c.r[rn]
      if (special === 10) c.setStackLimits(v, c.psplim)
      else if (special === 11) c.setStackLimits(c.msplim, v)
      else core.nonSecure.set(special, v)
    })
  }
  if ((hw1 & 0xffe0) === 0xf3e0 && (hw2 & 0xd000) === 0x8000 && special in BANKED) {
    const rd = (hw2 >>> 8) & 15
    return made(4, `mrs ${REG[rd]}, ${BANKED[special]}`, (c) => {
      c.r[rd] = !c.privileged ? 0 : special === 10 ? c.msplim : special === 11 ? c.psplim : (core.nonSecure.get(special) ?? 0)
    })
  }
  return null
}

function exclusive(core: M33, hw1: number, hw2: number): Instr | null {
  const load = (hw1 & 0x10) !== 0
  const old = (hw1 & 0xffe0) === 0xe840
  const what = old ? { size: 4 as const, exclusive: true } : ACQUIRES[(hw2 >>> 4) & 15]
  if (!what) return null
  const { size } = what
  const [rn, rt] = [hw1 & 15, (hw2 >>> 12) & 15]
  const rd = old ? (hw2 >>> 8) & 15 : hw2 & 15
  const offset = old ? (hw2 & 255) << 2 : 0
  const ordered = !old && ((hw2 >>> 4) & 8) !== 0
  const at = `[${REG[rn]}${offset ? `, #${offset}` : ""}]`
  const address = (c: Cpu) => {
    const a = (c.r[rn] + offset) >>> 0
    if (a & (size - 1)) c.unaligned(a)
    return a
  }
  if (load)
    return made(4, `ld${ordered ? "a" : "r"}${what.exclusive ? "ex" : ""}${SUFFIX[size]} ${REG[rt]}, ${at}`, (c) => {
      const a = address(c)
      const v = c.mem.read(a, size)
      c.r[rt] = v
      if (what.exclusive) core.reserve(a, v, size)
    })
  if (!what.exclusive) return made(4, `stl${SUFFIX[size]} ${REG[rt]}, ${at}`, (c) => c.mem.write(address(c), c.r[rt], size))
  return made(4, `st${ordered ? "l" : "r"}ex${SUFFIX[size]} ${REG[rd]}, ${REG[rt]}, ${at}`, (c) => {
    const a = address(c)
    const held = core.holds(a)
    if (held) c.mem.write(a, c.r[rt], size)
    c.r[rd] = held ? 0 : 1
  })
}

function coprocessor(core: M33, hw1: number, hw2: number): Instr {
  const number = (hw2 >>> 8) & 15
  const second = (hw1 & 0x1000) !== 0
  const [rt, crm] = [(hw2 >>> 12) & 15, hw2 & 15]
  const two = second ? "2" : ""
  const operation = (text: string, what: (c: Cpu) => boolean) =>
    made(4, text, (c) => {
      const port = core.system.allows(number) ? core.coprocessors[number] : undefined
      if (!port) c.fault(EXC.USAGE_FAULT, `coprocessor access denied: p${number} is ${core.coprocessors[number] ? "off in CPACR" : "not on this chip"}`)
      if (!what(c)) c.fault(EXC.USAGE_FAULT, `undefined instruction: p${number} has no ${text}`)
    })
  if ((hw1 & 0xffe0 & ~0x1000) === 0xec40) {
    const [op1, rt2] = [(hw2 >>> 4) & 15, hw1 & 15]
    const text = `${REG[rt]}, ${REG[rt2]}, c${crm}`
    if (!(hw1 & 0x10)) return operation(`mcrr${two} p${number}, #${op1}, ${text}`, (c) => core.coprocessors[number]!.writePair(op1, crm, c.r[rt], c.r[rt2], second))
    return operation(`mrrc${two} p${number}, #${op1}, ${text}`, (c) => {
      const pair = core.coprocessors[number]!.readPair(op1, crm, second)
      if (!pair) return false
      c.r[rt] = pair[0]
      c.r[rt2] = pair[1]
      return true
    })
  }
  if ((hw1 & 0xef00) !== 0xee00) return operation(`${hw1 & 0x10 ? "ldc" : "stc"}${two} p${number}`, () => false)
  const [crn, op2] = [hw1 & 15, (hw2 >>> 5) & 7]
  if (!(hw2 & 0x10)) {
    const op1 = (hw1 >>> 4) & 15
    return operation(`cdp${two} p${number}, #${op1}, c${rt}, c${crn}, c${crm}, #${op2}`, () => core.coprocessors[number]!.cdp(op1, rt, crn, crm, op2, second))
  }
  const op1 = (hw1 >>> 5) & 7
  const text = `p${number}, #${op1}, ${rt === NZCV ? "APSR_nzcv" : REG[rt]}, c${crn}, c${crm}, #${op2}`
  if (!(hw1 & 0x10)) return operation(`mcr${two} ${text}`, (c) => core.coprocessors[number]!.write(op1, crn, crm, op2, c.r[rt], second))
  return operation(`mrc${two} ${text}`, (c) => {
    const v = core.coprocessors[number]!.read(op1, crn, crm, op2, second)
    if (v === undefined) return false
    if (rt !== NZCV) c.r[rt] = v
    else {
      c.n = v >>> 31
      c.z = (v >>> 30) & 1
      c.c = (v >>> 29) & 1
      c.v = (v >>> 28) & 1
    }
    return true
  })
}

/** The bytes an instruction takes off the stack pointer before it stores, 0 for one that does not. */
function pushed(hw1: number, hw2: number) {
  if ((hw1 & 0xfe00) === 0xb400) return 4 * bits(hw1 & 0x1ff)
  if (hw1 === 0xe92d) return 4 * bits(hw2)
  if (hw1 === 0xe96d) return 4 * (hw2 & 255)
  if ((hw1 & 0xffbf) === 0xed2d) return 4 * (hw2 & 255)
  if ((hw1 & 0xff9f) === 0xf80d && (hw2 & 0xf00) === 0xd00) return hw2 & 255
  return 0
}
function movesSp(hw1: number, hw2: number) {
  if ((hw1 & 0xf800) < 0xe800) return (hw1 & 0xff87) === 0x4685 || (hw1 & 0xff87) === 0x4485
  return ((hw2 >>> 8) & 15) === SP && ((hw1 & 0xfe00) === 0xea00 || ((hw1 & 0xf800) === 0xf000 && !(hw2 & 0x8000)))
}

/** Puts the stack limit's check on an instruction that moves SP down (Armv8-M ARM). */
function limited(instr: Instr, hw1: number, hw2: number): Instr {
  const bytes = pushed(hw1, hw2)
  const { exec } = instr
  if (bytes) {
    const { js, jsMem } = instr
    return {
      ...instr,
      exec: (c) => {
        if (c.limited) c.checkSp(c.r[SP] - bytes)
        exec(c)
      },
      ...(js !== undefined && { js: `if (c.limited) c.checkSp(r[13] - ${bytes}); ${js}`, jsMem }),
    }
  }
  const lower = (hw1 & 0xff80) === 0xb080 ? 4 * (hw1 & 127) : 0
  if (lower)
    return {
      ...instr,
      exec: (c) => {
        if (c.limited) c.checkSp(c.r[SP] - lower)
        exec(c)
      },
      js: `if (c.limited) c.checkSp(r[13] - ${lower}); ${instr.js}`,
      jsMem: true,
    }
  if (!movesSp(hw1, hw2)) return instr
  return {
    size: instr.size,
    cycles: instr.cycles,
    text: instr.text,
    exec: (c) => {
      const before = c.r[SP]
      exec(c)
      const after = c.r[SP]
      if (!c.limited || after >= before) return
      c.r[SP] = before
      c.checkSp(after)
      c.r[SP] = after
    },
  }
}

/** The cycles the shared decoder's closures add by themselves are taken back: the pipeline counts a jump whole. */
function unpaced(instr: Instr, hw1: number, hw2: number): Instr {
  const { exec, text } = instr
  if (instr.jsBranch?.cond)
    return {
      ...instr,
      exec: (c) => {
        const before = c.cycles
        exec(c)
        c.cycles = before
      },
    }
  if (/^(?:pop|ldmia).*pc/.test(text) || /^ldr\.w pc/.test(text))
    return {
      ...instr,
      exec: (c) => {
        exec(c)
        c.cycles -= 2
      },
    }
  if (/^(?:msr|cps)/.test(text))
    return {
      ...instr,
      exec: (c) => {
        exec(c)
        c.scs.reconsider()
      },
    }
  if ((hw1 & 0xffd0) !== 0xfb90) return instr
  const [n, m] = [hw1 & 15, hw2 & 15]
  const signed = (hw1 & 0x20) === 0
  return {
    ...instr,
    exec: (c) => {
      c.cycles += divideCycles(c.r[n], c.r[m], signed) - 1
      exec(c)
    },
  }
}

export const decodeV8m = (core: M33, hw1: number, hw2: number, addr: number, inIT: boolean): Instr =>
  own(core, hw1, hw2, addr) ?? limited(unpaced(decode(hw1, hw2, addr, inIT), hw1, hw2), hw1, hw2)

/** An instruction's text, for the debugger; it does not run. */
export const describeV8m = (hw1: number, hw2: number, addr: number, inIT: boolean): Instr => own({ rom: null } as M33, hw1, hw2, addr) ?? decode(hw1, hw2, addr, inIT)

export const isWide = (hw: number) => (hw & 0xf800) >= 0xe800
