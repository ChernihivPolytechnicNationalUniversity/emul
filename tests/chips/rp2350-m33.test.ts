import { describe, expect, it } from "vitest"
import { checks } from "../lib/m33"

const SRAM = 0x20000000
const WORD = SRAM + 0x100
const DONE = "bkpt #0"
const STKOF = 1 << 20
const NOCP = 1 << 19
const bits = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0]

describe("cortex-m33 timing", () => {
  const { cpu, call } = checks()
  type Row = readonly [name: string, cycles: number, registers?: Record<number, number>]
  /** The rows that take other than their cycles, as compiled code or one instruction at a time. */
  const wrong = (rows: readonly Row[]) =>
    [true, false].flatMap((compiled) =>
      rows.flatMap(([name, cycles, registers]) => {
        cpu.bus.write32(SRAM, SRAM + 8)
        const took = call(name, { 1: SRAM, 2: SRAM + 4, ...registers }, { compiled }).cycles
        return took === cycles ? [] : [`${name}: ${took}, not ${cycles}, ${compiled ? "compiled" : "interpreted"}`]
      }),
    )

  it("runs the datasheet's three delay loops in 299, 300 and 300 cycles (RP2350 datasheet, 3.7.4.9.7)", () => {
    expect.soft(wrong([["loop_0x10000004", 299], ["loop_0x10000002", 300], ["loop_0x10000002_mov", 300]])).toEqual([])
  })

  it("waits a cycle for a result that comes late, and only when it is used (3.7.4.9.1 to 3.7.4.9.6)", () => {
    const rows: Row[] = [
      ["shifted_mac", 4], ["load_raw", 3], ["load_store_data", 2], ["load_store_addr", 3], ["shift_simple", 2], ["shift_complex", 3],
      ["shift_complex_independent", 2], ["shift_complex_flags", 3], ["mla_accum", 2], ["mla_multiplicand", 3],
    ]
    expect(wrong(rows)).toEqual([])
  })

  it("divides in 2 cycles or in 4 and one for each 4 bits between the operands (3.7.4.9.4)", () => {
    const sizes = [0, 3, 4, 7, 8, 11, 12, 15, 16, 19, 20, 23, 24, 27, 28, 31]
    const cycles = (n: number) => 4 + Math.floor(n / 4)
    expect.soft(wrong([["udiv", 2, { 1: 1, 2: 2 }], ["udiv_raw", 4, { 1: 1, 2: 2 }], ["sdiv", 5, { 1: -16, 2: 1 }]])).toEqual([])
    expect.soft(wrong(sizes.map((n) => ["udiv", cycles(n), { 1: 2 ** n, 2: 1 }] as const))).toEqual([])
    expect.soft(wrong(sizes.map((n) => ["udiv_raw", cycles(n) + 2, { 1: 2 ** n, 2: 1 }] as const))).toEqual([])
  })

  it("pays for a jump onto an unaligned 32-bit instruction, and folds NOP and IT (3.7.4.9.7 to 3.7.4.9.9)", () => {
    expect.soft(wrong([["call_aligned", 2 + 1 + 2], ["call_unaligned", 2 + 1 + 1 + 2], ["nops", 3], ["it_taken", 1 + 1 + 0 + 1 + 1], ["pop_pc", 3 + 0 + 4]])).toEqual([])
  })

  it("keeps the floating-point unit busy while the integer core goes on (3.7.4.9.10)", () => {
    expect.soft(wrong([["fadd_chain", 1 + 3 * 2], ["fadd_interleaved", 4], ["fmac_chain", 3 + 3 + 1], ["fdiv_then_integer", 3], ["fdiv_then_read", 14 + 1 + 1]])).toEqual([])
  })

  it("counts its cycles in DWT_CYCCNT (3.7.4.11)", () => {
    expect(call("counter").r[0]).toBe(1 + 10)
  })
})

describe("armv8-m instructions", () => {
  const { cpu, call } = checks()

  it("load and store with acquire and release in each width, and only aligned (Armv8-M ARM, LDA, STL)", () => {
    expect(call("release_word", { 0: 0x12345678, 1: WORD }).ended).toBe(DONE)
    expect.soft(call("acquire_word", { 1: WORD }).r[0]).toBe(0x12345678)
    expect.soft(call("acquire_half", { 1: WORD + 2 }).r[0]).toBe(0x1234)
    expect.soft(call("acquire_byte", { 1: WORD + 1 }).r[0]).toBe(0x56)
    call("release_byte", { 0: 0xab, 1: WORD + 3 })
    call("release_half", { 0: 0xcdef, 1: WORD })
    expect.soft(cpu.bus.read32(WORD)).toBe(0xab34cdef)
    expect.soft(call("acquire_word", { 1: WORD + 1 }).fault).toMatch(/unaligned access at 0x20000101/)
  })

  it("store exclusively once to a reservation, and not after CLREX (Armv8-M ARM)", () => {
    expect.soft(call("exclusive_pair", { 0: 9, 1: WORD }).r.slice(3, 5)).toEqual([0, 1])
    expect.soft(call("exclusive_cleared", { 0: 7, 1: WORD }).r[3]).toBe(1)
    expect.soft(call("exclusive_other_width", { 0: 5, 1: WORD }).r[3]).toBe(0)
    expect.soft(cpu.bus.read32(WORD)).toBe(5)
  })

  it("select, compare and round as FPv5 does (Armv8-M ARM, VSEL, VMAXNM, VRINT, VCVTP)", () => {
    const { r } = call("select_and_round", { 0: bits(2.5), 1: bits(-1) })
    expect(r.slice(0, 5)).toEqual([bits(2.5), bits(2.5), bits(3), bits(2), 3])
  })

  it("test a target address, which is Secure and open without an MPU region (boot ROM, tt_value of its data)", () => {
    const { r } = call("test_target", { 1: SRAM })
    expect([r[0], r[2], call("gateway").r[0]]).toEqual([0x004c0000, 0x004c0000, 7])
  })

  it("stop at BXNS with what εmul has not, and at a coprocessor the chip has not (RP2350 datasheet, 3.7.4.8)", () => {
    expect.soft(call("go_non_secure", { 0: SRAM }).ended).toMatch(/Non-secure state/)
    const { r, status, fault } = call("undefined_coprocessor")
    expect.soft([r[12] & 0x1ff, status]).toEqual([3, NOCP])
    expect.soft(fault).toMatch(/p1 is not on this chip/)
  })
})

describe("armv8-m system", () => {
  const { cpu, call } = checks()

  it("keeps the stack limits in steps of 8 and faults a push, a frame or a store that passes one (Armv8-M ARM)", () => {
    expect.soft(call("limit_registers", { 0: SRAM + 0x1007, 1: SRAM + 0x2008 }).r.slice(2, 4)).toEqual([SRAM + 0x1000, SRAM + 0x2008])
    expect.soft(call("push_within", { 0: 0x2007fff0 }).ended).toBe(DONE)
    for (const [name, room] of [["push_past", 0x2007fff8], ["frame_past", 0x2007fff0], ["store_past", 0x2007fff8]] as const) {
      cpu.bus.write32(0x2007fff0, 0x5a5a)
      const { status, fault } = call(name, { 0: room, 1: 1 })
      expect.soft(status & STKOF, name).toBe(STKOF)
      expect.soft(fault, name).toMatch(/stack overflow/)
      expect.soft(cpu.bus.read32(0x2007fff0), `${name} stores nothing`).toBe(0x5a5a)
    }
  })

  it("protects memory by a base and a limit (Armv8-M ARM)", () => {
    const readWrite = (from: number) => from | 2
    const readOnly = (from: number) => from | 4 | 2
    const last = WORD + 0x20
    const open = call("protect", { 0: readWrite(WORD), 1: last | 1, 2: WORD + 0x3c })
    expect.soft([open.ended, open.r[5], open.r[7]]).toEqual([DONE, 0x800, 0x004d0000])
    const closed = call("protect", { 0: readOnly(WORD), 1: last | 1, 2: WORD })
    expect.soft(closed.fault).toMatch(/MPU refused the privileged write at 0x20000100/)
    expect.soft(closed.r[7]).toBe(0x00450000)
  })

  it("keeps an interrupt pending while it is off, and takes it once it is on and unmasked (Armv8-M ARM)", () => {
    const { r, ended } = call("interrupts")
    expect([r[3], r[4], r[5], r[6]]).toEqual([2, 0, 2, 0])
    expect([ended, r[12]]).toEqual(["bkpt #9", 16 + 1])
  })

  it("names itself a Cortex-M33 r1p0 with 52 interrupts and 8 regions (RP2350 datasheet, 3.7.5)", () => {
    const read = (addr: number) => cpu.bus.read32(addr)
    expect([0xe000ed00, 0xe000e004, 0xe000ed90, 0xe000edd4, 0xe000ed14].map(read)).toEqual([0x411fd210, 1, 0x800, 8, 0x201])
  })
})
