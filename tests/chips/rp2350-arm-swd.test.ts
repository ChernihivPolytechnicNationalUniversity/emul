import { describe, expect, it } from "vitest"
import { Rp2350 } from "@/mcu/rp2350/mcu"
import { armImage } from "../lib/m33"
import { FLASH, run, SRAM, word } from "../lib/rp2350"
import { ACK, AHB_AP, ArmPort, DHCSR, DP, SwdProbe } from "../lib/swd-probe"

const DFSR = 0xe000ed30
const AIRCR = 0xe000ed0c
const ICSR = 0xe000ed04
const DEMCR = 0xe000edfc
const FP_CTRL = 0xe0002000
const FP_COMP3 = 0xe0002014
const DWT_COMP2 = 0xe0001040
const DWT_FUNCTION2 = 0xe0001048
const SYSRESETREQ = 0x05fa0004
const PC = 15
const XPSR = 16
const THUMB = 1 << 24
const BKPT = 0xbe00
const AP = { CSW: 0xd00, TAR: 0xd04, DRW: 0xd0c, BASE: 0xdf8, IDR: 0xdfc } as const

const ENTRY = FLASH + 0x200
/** R1 = SRAM, R0 = 0; then ADDS R0, #1; STR R0, [R1]; B back; and a handler that returns. */
const COUNTER = [0x2120, 0x0609, 0x2000, 0x3001, 0x6008, 0xe7fc, 0x4770]
const LOOP = { add: ENTRY + 6, store: ENTRY + 8, branch: ENTRY + 10 } as const
const HANDLER = ENTRY + 12

function probed(code: number[] = COUNTER, handlers: Record<number, number> = { 3: HANDLER | 1, 15: HANDLER | 1 }) {
  const m = new Rp2350()
  m.load(armImage(code, handlers), "program.bin")
  run(m, 0.006)
  const p = new SwdProbe(m)
  p.connect()
  p.power()
  return { m, p, core: [new ArmPort(p, 0), new ArmPort(p, 1)] }
}
/** Starts a halted core at code in the memory. */
function start(core: ArmPort, pc: number, registers: Record<number, number> = {}) {
  for (const [n, v] of Object.entries({ 13: SRAM + 0x8000, [PC]: pc, [XPSR]: THUMB, ...registers })) core.setRegister(Number(n), v)
  core.resume()
}

describe("rp2350 arm cores on serial wire debug", () => {
  it("are found by the ROM tables, which show the ports of the cores in use (RP2350 datasheet, 3.5 and 3.9.2)", () => {
    const { p, core } = probed()
    expect.soft(Array.from({ length: 8 }, (_, n) => p.apRead(4 * n))).toEqual([0x2003, 0x4003, 0x6003, 0x7003, 0x8003, 0x9003, 0xa002, 0])
    for (const [n, c] of core.entries()) {
      const table = p.apRead(AHB_AP[n] + AP.BASE) & ~0xfff
      const blocks = Array.from({ length: 3 }, (_, k) => (table + (c.read(table + 4 * k) & ~0xfff)) >>> 0)
      expect.soft(blocks.map((b) => c.read(b + 0xfbc)), "SCS, DWT and breakpoint unit").toEqual([0x47702a04, 0x47701a02, 0x47701a03])
      expect.soft([c.read(FP_CTRL), c.read(0xe0001000) >>> 28], "8 breakpoints, 4 watchpoints").toEqual([0x10000080, 4])
    }
  })

  it("halt and go on one at a time (RP2350 datasheet, 3.5.2)", () => {
    const { m, core } = probed()
    const moved = () => {
      const before = [SRAM, SRAM + 4].map((at) => word(m, at))
      run(m, 1e-4)
      return [SRAM, SRAM + 4].map((at, n) => word(m, at) > before[n])
    }
    core[1].halt()
    expect.soft(core.map((c) => c.halted)).toEqual([false, true])
    start(core[1], LOOP.add, { 0: 0, 1: SRAM + 4 })
    expect.soft(moved()).toEqual([true, true])
    core[0].halt()
    expect.soft([core[0].halted, ...moved()]).toEqual([true, false, true])
    core[0].resume()
    core[1].halt()
    expect.soft([core[1].halted, ...moved()]).toEqual([true, true, false])
    core[1].write(DHCSR, 1, 4)
    expect.soft(core[1].halted, "without the key in the upper half").toBe(true)
    core[1].control(0)
    expect.soft(moved(), "let go with debug off").toEqual([true, true])
  })

  it("show and take their registers, and memory by bytes, halfwords and words (Armv8-M ARM, DCRSR)", () => {
    const { m, core: [c] } = probed()
    c.halt()
    const names = [0, 7, 12, 14, 17, 18, 28, 29, 33, 64, 95]
    names.forEach((n, k) => c.setRegister(n, 0x01000008 * (k + 1)))
    expect.soft(names.map((n) => c.register(n))).toEqual(names.map((_, k) => 0x01000008 * (k + 1)))
    c.setRegister(20, 0x02_00_40_01)
    expect.soft([c.register(20), c.register(13), c.register(17)], "CONTROL.SPSEL puts PSP in R13").toEqual([0x02004001, 0x01000008 * 6, 0x01000008 * 5])
    c.write(SRAM + 0x100, 0x11223344)
    c.write(SRAM + 0x101, 0xaa00, 1)
    c.write(SRAM + 0x102, 0xbbcc0000, 2)
    expect.soft(word(m, SRAM + 0x100)).toBe(0xbbccaa44)
    expect.soft(c.read(FLASH + 0x200, 2) & 0xffff).toBe(COUNTER[0])
    expect.soft(c.read(0x40000000) & 0x0fffffff, "CHIP_ID").toBe(0x00004927)
  })

  it("step an instruction at a time, into a handler unless C_MASKINTS holds it back (Armv8-M ARM, DHCSR)", () => {
    const { m, core: [c] } = probed()
    c.halt()
    c.setRegister(PC, LOOP.add)
    const step = (bits = 0) => {
      c.control(5 | bits)
      run(m, 1e-6)
      return c.register(PC)
    }
    expect.soft([step(), step(), step()]).toEqual([LOOP.store, LOOP.branch, LOOP.add])
    c.write(ICSR, 1 << 26)
    c.control(3 | 8)
    expect.soft(step(8)).toBe(LOOP.store)
    c.control(3)
    expect.soft([step(), c.register(XPSR) & 511], "at the first instruction of SysTick's handler").toEqual([HANDLER, 15])
    c.write(AIRCR, 0x05fa0002)
    expect.soft(c.register(XPSR) & 511, "VECTCLRACTIVE").toBe(0)
  })

  it("stop before an instruction at a hardware breakpoint and on a BKPT put into SRAM (RP2350 datasheet, 3.7.4.10)", () => {
    const { m, core: [c] } = probed()
    c.halt()
    c.write(FP_COMP3, LOOP.store | 1)
    c.write(FP_CTRL, 3)
    c.write(DFSR, 31)
    c.resume()
    run(m, 1e-5)
    expect.soft([c.halted, c.register(PC), c.register(0) - word(m, SRAM), c.read(DFSR)]).toEqual([true, LOOP.store, 1, 2])
    c.write(FP_COMP3, 0)
    c.resume()
    expect.soft(c.halted).toBe(false)
    c.halt()
    const code = SRAM + 0x200
    COUNTER.slice(3).forEach((h, n) => c.write(code + 2 * n, h * 0x10001, 2))
    start(c, code)
    run(m, 1e-4)
    expect.soft(c.halted).toBe(false)
    c.write(code + 2, BKPT * 0x10001, 2)
    run(m, 1e-4)
    expect.soft([c.halted, c.register(PC)]).toEqual([true, code + 2])
  })

  it("stop after a store to a watched address, and say which comparator it was (RP2350 datasheet, 3.7.4.11)", () => {
    const { m, core: [c] } = probed()
    c.halt()
    c.write(DEMCR, 1 << 24)
    c.write(DWT_COMP2, SRAM)
    const watch = (match: number) => {
      c.write(DWT_FUNCTION2, match | (1 << 4) | (2 << 10))
      c.write(DFSR, 31)
      c.resume()
      run(m, 1e-4)
      return c.halted
    }
    expect.soft(watch(6), "a load").toBe(false)
    c.halt()
    expect.soft(watch(5), "a store").toBe(true)
    expect.soft([c.register(PC), c.read(DFSR)]).toEqual([LOOP.branch, 4])
    expect.soft([c.read(DWT_FUNCTION2), c.read(DWT_FUNCTION2)].map((v) => (v >>> 24) & 1), "MATCHED, cleared by the read").toEqual([1, 0])
  })

  it("halt in the boot ROM at a reset the debugger asks for, with its breakpoints kept (RP2350 boot ROM, varm_apis.c)", () => {
    const { m, p, core: [c, other] } = probed()
    c.halt()
    c.write(FP_COMP3, LOOP.add | 1)
    c.write(FP_CTRL, 3)
    c.write(DEMCR, 1)
    const counted = m.arm(1)!.instructions
    c.write(AIRCR, SYSRESETREQ)
    run(m, 20e-3)
    expect.soft([c.read(DHCSR), c.read(DHCSR)].map((v) => (v >>> 25) & 1), "S_RESET_ST, cleared by the read").toEqual([1, 0])
    expect.soft([c.halted, c.register(PC) < 0x8000, c.read(DFSR) & 8, other.halted, m.arm(1)!.instructions]).toEqual([true, true, 8, false, counted])
    c.resume()
    run(m, 20e-3)
    expect.soft([c.halted, c.register(PC), c.register(0)]).toEqual([true, LOOP.add, 0])
    p.write("dp", DP.SELECT, 0)
    p.write("dp", DP.CTRL_STAT, 0x54000000)
    p.write("dp", DP.CTRL_STAT, 0x50000000)
    run(m, 20e-3)
    const after = new SwdProbe(m)
    after.connect()
    const again = new ArmPort(after)
    expect.soft([again.read(DHCSR) & 0x2000f, again.read(FP_CTRL), word(m, SRAM) > 0], "a reset of the whole chip drops them").toEqual([0, 0x10000080, true])
  })

  it("halt on a fault the debugger catches, and show a lock-up (RP2350 datasheet, tables 258 and 261)", () => {
    const FAULT = [0x2060, 0x0600, 0x6800, 0xe7fe]
    const { m, core: [c] } = probed(FAULT, { 3: ENTRY | 1 })
    expect.soft(c.read(DHCSR) & (1 << 19), "S_LOCKUP").toBe(1 << 19)
    c.halt()
    expect.soft([c.halted, c.register(PC)]).toEqual([true, 0xeffffffe])
    c.write(DEMCR, 1)
    c.write(AIRCR, SYSRESETREQ)
    c.write(DEMCR, 1 << 10)
    c.write(DFSR, 31)
    c.resume()
    run(m, 20e-3)
    expect.soft([c.halted, c.register(PC), c.register(XPSR) & 511, c.read(DFSR)], "VC_HARDERR").toEqual([true, ENTRY, 3, 8])
  })

  it("let a debugger program the flash by the boot ROM's routines, found in its table (RP2350 boot ROM, rom_table.S)", () => {
    const m = new Rp2350()
    m.erase()
    run(m, 0.01)
    const p = new SwdProbe(m)
    p.connect()
    p.power()
    const c = new ArmPort(p)
    const half = (at: number) => (c.read(at & ~3) >>> (8 * (at & 2))) & 0xffff
    const found = new Map<number, number>()
    for (let at = half(0x14); half(at); at += 6) found.set(half(at), half(at + 2) === 4 ? half(at + 4) : 0)
    c.halt()
    const back = SRAM + 0x100
    c.write(back, BKPT)
    c.write(SRAM + 0x1000, 0xcafef00d)
    const call = (name: string, ...args: number[]) => {
      start(c, found.get(name.charCodeAt(0) | (name.charCodeAt(1) << 8))! & ~1, { ...args, 14: back | 1 })
      run(m, 0.05)
      return c.halted && c.register(PC) === back
    }
    expect.soft([call("RE", 0, 4096), call("RP", 0x100, SRAM + 0x1000, 256)]).toEqual([true, true])
    expect.soft([c.read(FLASH + 0x100), c.read(FLASH)]).toEqual([0xcafef00d, 0xffffffff])
  })

  it("leave the page's debugger its breakpoints, and a BKPT to whichever has the core", () => {
    const { m, core: [c] } = probed()
    c.halt()
    c.setRegister(PC, LOOP.add)
    m.debug({ op: "breakpoints", list: [{ id: "b", kind: "address", address: LOOP.store, enabled: true }] })
    run(m, 1e-3)
    expect.soft([m.debugStop, c.halted], "the probe holds the core").toEqual([null, true])
    c.resume()
    run(m, 1e-3)
    expect.soft(m.debugStop).toMatchObject({ reason: "breakpoint", pc: LOOP.store, core: 0 })
    m.debug({ op: "breakpoints", list: [] })
    m.debug({ op: "resume" })
    c.halt()
    c.write(SRAM + 0x200, BKPT)
    start(c, SRAM + 0x200)
    run(m, 1e-4)
    expect.soft([m.debugStop, c.halted]).toEqual([null, true])
    c.setRegister(PC, SRAM + 0x200)
    c.control(0)
    run(m, 1e-4)
    expect.soft(m.debugStop).toMatchObject({ reason: "bkpt", pc: SRAM + 0x200 })
  })

  it("reach the other core's port from a program but not their own, nor one port through another (RP2350 datasheet, 3.5.6)", () => {
    const { m, p, core: [c] } = probed()
    const window = 0x40140000
    c.halt()
    c.write(DEMCR, 1 << 10)
    c.write(SRAM + 0x200, (BKPT << 16) | 0x6808)
    const loads = (addr: number) => {
      start(c, SRAM + 0x200, { 0: 0, 1: addr })
      run(m, 1e-4)
      return [c.register(0), c.register(XPSR) & 511]
    }
    expect.soft(loads(window + AHB_AP[1] + AP.IDR)).toEqual([0x24770005, 0])
    expect.soft(loads(window + AHB_AP[0] + AP.IDR)).toEqual([0, 3])
    p.apWrite(AHB_AP[0] + AP.TAR, window + AHB_AP[1] + AP.IDR)
    p.read("ap", AP.DRW)
    expect.soft(p.read("dp", DP.RDBUFF).ack).toBe(ACK.FAULT)
  })
})
