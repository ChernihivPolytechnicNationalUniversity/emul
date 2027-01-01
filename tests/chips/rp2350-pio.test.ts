import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { Rp2350 } from "@/mcu/rp2350/mcu"
import { drivePin, type Edge, edgesOf, idleChip, put, run, selectPin, word } from "../lib/rp2350"
import {
  ADDR, DST, EXECCTRL, FDEBUG, FLAGS, FLAGS_FORCE, FLEVEL, FSTAT, INSTR, irq, jmp, loadMachine, MOV, mov, NEXT_MACHINE, PADOE, PADOUT, PIO, PIO_FUNCTION,
  PINCTRL, playRandomProgram, pull, push, randomChip, runCycles, RXF, set, SHIFTCTRL, shiftIn, shiftOut, SRC, startMachines, TXF, wait, WHEN, type Meddling,
} from "../lib/rp2350-pio"

const HZ = 12e6
const PROGRAMS = 400
const SIDE_ONE = 1 << 29
const AUTOPULL = 1 << 17
const AUTOPUSH = 1 << 16
const BOTH_RIGHT = 0xc0000

function ready(outputs = 1) {
  const m = idleChip()
  for (let p = 0; p < outputs; p++) selectPin(m, p, PIO_FUNCTION)
  put(m, PIO[0] + INSTR, set(DST.pindirs, 31))
  return m
}
const pio = (m: Rp2350, offset: number, unit = 0) => word(m, PIO[unit] + offset)
const force = (m: Rp2350, w: number, unit = 0, machine = 0) => put(m, PIO[unit] + INSTR + NEXT_MACHINE * machine, w)
const cyclesAt = (edges: Edge[], from: number) => edges.map((e) => Math.round((e.at - from) * HZ))
function read(m: Rp2350, from: number, unit = 0) {
  force(m, mov(MOV.isr, from), unit)
  force(m, push(false), unit)
  return pio(m, RXF, unit)
}

function against(meddling: Meddling) {
  const m = randomChip()
  const problems: string[] = []
  for (let seed = 1; seed <= PROGRAMS; seed++) {
    const problem = playRandomProgram(m, seed, meddling)
    if (problem) problems.push(`program ${seed}, ${problem}`)
  }
  return problems.length ? [`${problems.length} of ${PROGRAMS}`, ...problems.slice(0, 2)] : []
}

describe("rp2350 pio against a cycle-by-cycle calculation of RP2350 datasheet §11.4 and §11.5", () => {
  it("agrees on random programs while their inputs change", () => {
    expect(against("inputs")).toEqual([])
  })

  it("agrees on random programs whose FIFOs are written and read meanwhile", () => {
    expect(against("fifos")).toEqual([])
  })

  it("agrees on random programs given instructions through SMx_INSTR", () => {
    expect(against("forced")).toEqual([])
  })

  it("agrees on random programs that are stopped and started again", () => {
    expect(against("stops")).toEqual([])
  })
})

describe("rp2350 pio machines", () => {
  it("spreads a fractional divider of 2.5 over periods of 2 and 3 cycles (§11.5.5)", () => {
    const m = ready()
    loadMachine(m, { program: [set(DST.pins, 1), set(DST.pins, 0)], divider: 2.5 })
    const edges = edgesOf(m, 0)
    startMachines(m, 1)
    runCycles(m, 26)
    const at = cyclesAt(edges, edges[0].at)
    expect(at.slice(0, 9)).toEqual([0, 3, 5, 8, 10, 13, 15, 18, 20])
  })

  it("counts INT = 0 as a divider of 65536 (table 1051)", () => {
    const m = ready()
    loadMachine(m, { program: [set(DST.pins, 1), set(DST.pins, 0)], divider: 0 })
    const edges = edgesOf(m, 0)
    const from = m.time
    startMachines(m, 1)
    runCycles(m, 2 * 65536 + 8)
    expect(cyclesAt(edges, from)).toEqual([65536, 131072])
  })

  it("sets a side pin as an instruction begins, even one that stalls (§11.5.1)", () => {
    const m = ready(2)
    loadMachine(m, { program: [pull() | (1 << 12), jmp(1)], pins: SIDE_ONE | (1 << 10) | (1 << 26) })
    startMachines(m, 1)
    runCycles(m, 10)
    expect(pio(m, PADOUT)).toBe(2)
    expect(pio(m, ADDR)).toBe(0)
  })

  it("lets a side-set win over a SET of the same pin (§11.5.6)", () => {
    const m = ready()
    loadMachine(m, { program: [set(DST.pins, 0) | (1 << 12), jmp(1) | (1 << 12)], pins: SIDE_ONE | (1 << 26) })
    startMachines(m, 1)
    runCycles(m, 1)
    runCycles(m, 1)
    expect(pio(m, PADOUT)).toBe(1)
  })

  it("does not carry a stalled instruction's side-set over to the next one's pins (§11.5.6)", () => {
    const m = ready()
    drivePin(m, 5, false)
    selectPin(m, 5, 31)
    loadMachine(m, { program: [wait(1, 0, 5) | (1 << 12)], pins: SIDE_ONE | (1 << 26) })
    startMachines(m, 1)
    runCycles(m, 10)
    expect(pio(m, PADOUT)).toBe(1)
    put(m, PIO[0] + PINCTRL, 1 << 26)
    force(m, set(DST.pins, 0))
    expect(pio(m, PADOUT)).toBe(0)
  })

  it("applies the write of the highest-numbered of two machines (§11.5.6.1)", () => {
    const m = ready()
    loadMachine(m, { program: [set(DST.pins, 0)] })
    loadMachine(m, { program: [set(DST.pins, 1)], at: 4, machine: 3 })
    startMachines(m, 0b1001)
    runCycles(m, 10)
    expect(pio(m, PADOUT)).toBe(1)
  })

  it("wraps from WRAP_TOP without a cycle of its own, and a taken jump goes first (§11.5.2)", () => {
    const m = ready()
    loadMachine(m, { program: [set(DST.pins, 1, 1), set(DST.pins, 0)] })
    const edges = edgesOf(m, 0)
    startMachines(m, 1)
    runCycles(m, 12)
    expect(cyclesAt(edges, edges[0].at).slice(0, 5)).toEqual([0, 2, 3, 5, 6])
    const j = ready()
    loadMachine(j, { program: [set(DST.x, 1), jmp(1)] })
    startMachines(j, 1)
    runCycles(j, 9)
    expect(pio(j, ADDR)).toBe(1)
  })

  it("shows the address a machine is at in SMx_ADDR while it waits out delays (table 1054)", () => {
    const m = ready()
    loadMachine(m, { program: Array.from({ length: 4 }, () => set(DST.x, 0, 31)), divider: 1000 })
    startMachines(m, 1)
    const seen: number[] = []
    for (const cycles of [18500, 16000, 16000, 16000, 16000, 16000]) {
      runCycles(m, cycles)
      seen.push(pio(m, ADDR))
    }
    expect(seen).toEqual([1, 2, 2, 3, 3, 0])
  })

  it("keeps what is left of a delay while the machine is stopped (table 1038)", () => {
    const m = ready()
    loadMachine(m, { program: [set(DST.pins, 1, 31), set(DST.pins, 0, 31)], divider: 1000 })
    const edges = edgesOf(m, 0)
    startMachines(m, 1)
    const from = m.time
    runCycles(m, 5500)
    put(m, PIO[0], 0)
    runCycles(m, 100000)
    put(m, PIO[0], 1)
    runCycles(m, 40000)
    expect(cyclesAt(edges, from)).toEqual([1000, 133000])
  })

  it("counts a register down through a long wait, and shows what is left of it when stopped (§11.4.2)", () => {
    const m = ready()
    loadMachine(m, { program: [jmp(0, WHEN.xDec, 3), set(DST.pins, 1), jmp(2)], divider: 10 })
    force(m, set(DST.x, 0))
    force(m, mov(MOV.x, SRC.x, 1))
    startMachines(m, 1)
    runCycles(m, 40 * 25 + 5)
    put(m, PIO[0], 0)
    expect(read(m, SRC.x)).toBe(0xffffffff - 25)
    force(m, set(DST.x, 20))
    const edges = edgesOf(m, 0)
    const from = m.time
    put(m, PIO[0], 0x101)
    runCycles(m, 2000)
    const [first] = cyclesAt(edges, from)
    expect(edges).toHaveLength(1)
    expect(Math.abs(first - 10 * (4 * 21 + 1))).toBeLessThanOrEqual(40)
  })
})

describe("rp2350 pio instructions", () => {
  it("reverses, inverts and moves whole registers (§11.4.10)", () => {
    const m = ready()
    loadMachine(m, { program: [jmp(0)] })
    force(m, set(DST.x, 0b10110))
    force(m, mov(MOV.y, SRC.x, 2))
    expect(read(m, SRC.y)).toBe(0x68000000)
    force(m, mov(MOV.y, SRC.x, 1))
    expect(read(m, SRC.y)).toBe(0xffffffe9)
    force(m, mov(MOV.y, SRC.null))
    expect(read(m, SRC.y)).toBe(0)
  })

  it("shifts in and out both ways, low bits of the source first (§11.4.4 and §11.4.5)", () => {
    const shifted = (shift: number) => {
      const m = ready()
      loadMachine(m, { program: [jmp(0)], shift })
      put(m, PIO[0] + TXF, 0x12345678)
      force(m, pull())
      force(m, shiftOut(DST.x, 8))
      force(m, set(DST.y, 0))
      force(m, shiftIn(SRC.x, 8))
      force(m, shiftIn(SRC.y, 4))
      force(m, push(false))
      return pio(m, RXF)
    }
    expect(shifted(BOTH_RIGHT)).toBe(0x07800000)
    expect(shifted(0)).toBe(0x120)
  })

  it("runs a word it shifted out as its next instruction, whose delay counts (§11.5.7)", () => {
    const m = ready()
    loadMachine(m, { program: [shiftOut(DST.exec, 16, 7)], shift: BOTH_RIGHT | AUTOPULL })
    put(m, PIO[0] + TXF, set(DST.pins, 1, 5) | (set(DST.pins, 0) << 16))
    const edges = edgesOf(m, 0)
    startMachines(m, 1)
    runCycles(m, 40)
    expect(edges.map((e) => e.level)).toEqual([true, false])
    expect(cyclesAt(edges, edges[0].at)).toEqual([0, 7])
  })

  it("stops for a PUSH to a full FIFO, or drops the word if the PUSH does not block (§11.4.6)", () => {
    const m = ready()
    loadMachine(m, { program: [push(false)] })
    startMachines(m, 1)
    runCycles(m, 20)
    expect([pio(m, FLEVEL), pio(m, FDEBUG) & 1]).toEqual([0x40, 1])
    const b = ready()
    loadMachine(b, { program: [push(), set(DST.pins, 1)], at: 0 })
    startMachines(b, 1)
    runCycles(b, 50)
    expect(pio(b, ADDR)).toBe(0)
    expect(pio(b, FLEVEL)).toBe(0x40)
  })

  it("gives OSR a copy of X when a PULL finds nothing and does not block (§11.4.7)", () => {
    const m = ready()
    force(m, set(DST.x, 9))
    force(m, pull(false))
    expect(read(m, SRC.osr)).toBe(9)
  })

  it("reads FIFO levels and flags of this and the neighbouring blocks as STATUS (table 1052)", () => {
    const m = ready()
    put(m, PIO[1] + FLAGS_FORCE, 4)
    const status = (unit: number, select: number, n: number) => {
      put(m, PIO[unit] + EXECCTRL, 0x1f000 | (select << 5) | n)
      return read(m, SRC.status, unit)
    }
    expect([status(1, 2, 2), status(0, 2, 16 + 2), status(2, 2, 8 + 2), status(0, 2, 2)]).toEqual([0xffffffff, 0xffffffff, 0xffffffff, 0])
    put(m, PIO[0] + TXF, 1)
    expect([status(0, 0, 1), status(0, 0, 2)]).toEqual([0, 0xffffffff])
  })

  it("raises flags in this, the previous and the next block, and by the machine's number (§11.4.11)", () => {
    const m = ready()
    const flags = () => {
      const all = [0, 1, 2].map((n) => pio(m, FLAGS, n))
      for (const n of [0, 1, 2]) put(m, PIO[n] + FLAGS, 255)
      return all
    }
    force(m, irq(0b11001), 0)
    expect(flags()).toEqual([0, 2, 0])
    force(m, irq(0b01001), 0)
    expect(flags()).toEqual([0, 0, 2])
    force(m, irq(0b11001), 2)
    expect(flags()).toEqual([2, 0, 0])
    force(m, irq(0b10011), 0, 2)
    force(m, irq(0b10111), 0, 2)
    expect(flags()).toEqual([0b100010, 0, 0])
  })

  it("waits on a flag, clears it and goes on; IRQ WAIT goes on once the flag is cleared (§11.4.3)", () => {
    const m = ready()
    loadMachine(m, { program: [wait(1, 2, 3), set(DST.pins, 1), irq(5, 1), set(DST.pins, 0), jmp(4)] })
    startMachines(m, 1)
    runCycles(m, 20)
    expect(pio(m, PADOUT)).toBe(0)
    put(m, PIO[0] + FLAGS_FORCE, 8)
    runCycles(m, 20)
    expect([pio(m, PADOUT), pio(m, FLAGS)]).toEqual([1, 0x20])
    put(m, PIO[0] + FLAGS, 0x20)
    runCycles(m, 20)
    expect([pio(m, PADOUT), pio(m, FLAGS)]).toEqual([0, 0])
  })

  it("passes a flag from one machine to another as fast in either direction (§11.2.8)", () => {
    const ticks = (setter: number, waiter: number) => {
      const m = ready()
      loadMachine(m, { program: [mov(MOV.y, SRC.y), irq(0), jmp(2)], divider: 100, machine: setter })
      loadMachine(m, { program: [mov(MOV.y, SRC.y), wait(1, 2, 0), set(DST.pins, 1), jmp(11)], at: 8, divider: 100, machine: waiter })
      const edges = edgesOf(m, 0)
      const from = m.time
      startMachines(m, 3)
      runCycles(m, 1000)
      return cyclesAt(edges, from)
    }
    expect(ticks(0, 1)).toEqual(ticks(1, 0))
  })
})

describe("rp2350 pio fifos", () => {
  it("joins the FIFOs into eight words one way, and shows the other as full and empty (§11.5.3)", () => {
    const m = ready()
    put(m, PIO[0] + SHIFTCTRL, BOTH_RIGHT | (1 << 30))
    for (let n = 0; n < 9; n++) put(m, PIO[0] + TXF, n)
    expect([pio(m, FLEVEL) & 0xff, (pio(m, FDEBUG) >> 16) & 1]).toEqual([8, 1])
    expect(pio(m, FSTAT) & 0x01010101).toBe(0x00010101)
    put(m, PIO[0] + SHIFTCTRL, BOTH_RIGHT | (1 << 31))
    expect(pio(m, FLEVEL) & 0xff).toBe(0)
    expect(pio(m, FSTAT) & 0x01010101).toBe(0x01010100)
  })

  it("moves a word through autopull and autopush every two cycles (§11.5.4)", () => {
    const m = ready()
    loadMachine(m, { program: [shiftOut(DST.x, 32), shiftIn(SRC.x, 32)], shift: BOTH_RIGHT | AUTOPULL | AUTOPUSH })
    startMachines(m, 1)
    for (const v of [11, 22, 33, 44]) put(m, PIO[0] + TXF, v)
    runCycles(m, 12)
    expect([1, 2, 3, 4].map(() => pio(m, RXF))).toEqual([11, 22, 33, 44])
  })

  it("takes a cycle to fill an empty OSR before the OUT that waited for it (§11.5.4.2)", () => {
    const m = ready()
    loadMachine(m, { program: [shiftOut(DST.pins, 32)], divider: 1000, shift: BOTH_RIGHT | AUTOPULL, pins: 1 << 20 })
    const edges = edgesOf(m, 0)
    startMachines(m, 1)
    const from = m.time
    runCycles(m, 5500)
    put(m, PIO[0] + TXF, 1)
    runCycles(m, 5000)
    expect(cyclesAt(edges, from)).toEqual([7000])
  })

  it("lets a machine file words the program reads in any order, and the other way (§11.4.8 and §11.4.9)", () => {
    const m = ready()
    put(m, PIO[0] + SHIFTCTRL, BOTH_RIGHT | (1 << 15))
    force(m, set(DST.x, 30))
    force(m, mov(MOV.isr, SRC.x))
    force(m, 0x8018 | 2)
    expect(pio(m, 0x128 + 8)).toBe(30)
    put(m, PIO[0] + SHIFTCTRL, BOTH_RIGHT | (1 << 14))
    put(m, PIO[0] + 0x128 + 4, 0x55)
    force(m, set(DST.y, 1))
    force(m, 0x8090)
    put(m, PIO[0] + SHIFTCTRL, BOTH_RIGHT)
    expect(read(m, SRC.osr)).toBe(0x55)
  })

  it("raises TXSTALL again while the machine still waits for data (table 1040)", () => {
    const m = ready()
    loadMachine(m, { program: [pull()] })
    startMachines(m, 1)
    runCycles(m, 10)
    expect((pio(m, FDEBUG) >> 24) & 1).toBe(1)
    put(m, PIO[0] + FDEBUG, 1 << 24)
    runCycles(m, 10)
    expect((pio(m, FDEBUG) >> 24) & 1).toBe(1)
  })
})

describe("rp2350 pio forced instructions", () => {
  it("holds the program while an instruction written to SMx_INSTR waits (§11.5.7)", () => {
    const m = ready()
    loadMachine(m, { program: [set(DST.pins, 1), set(DST.pins, 0)], divider: 10 })
    startMachines(m, 1)
    run(m, 1e-4)
    force(m, wait(1, 2, 5))
    expect(pio(m, EXECCTRL) >>> 31).toBe(1)
    runCycles(m, 20)
    const edges = edgesOf(m, 0)
    runCycles(m, 1000)
    expect(edges).toHaveLength(0)
    put(m, PIO[0] + FLAGS_FORCE, 32)
    runCycles(m, 1000)
    expect(pio(m, EXECCTRL) >>> 31).toBe(0)
    expect(edges.length).toBeGreaterThan(90)
  })

  it("runs at once on a stopped machine and leaves its address alone (§11.5.7)", () => {
    const m = ready()
    loadMachine(m, { program: [jmp(0), jmp(1)], divider: 60000 })
    force(m, jmp(1))
    force(m, set(DST.pins, 1, 31))
    expect([pio(m, PADOUT), pio(m, ADDR)]).toEqual([1, 1])
  })
})

describe("rp2350 pio pins", () => {
  it("sees an input two cycles later than with the synchroniser bypassed (§11.5.6.3)", () => {
    const latency = (bypass: number) => {
      const m = ready()
      selectPin(m, 4, 31)
      drivePin(m, 4, false)
      put(m, PIO[0] + 0x38, bypass)
      loadMachine(m, { program: [wait(1, 0, 4), set(DST.pins, 1), jmp(2)] })
      startMachines(m, 1)
      runCycles(m, 50)
      const edges = edgesOf(m, 0)
      const at = m.timeAt(m.cycle + 20)
      drivePin(m, 4, true, at)
      runCycles(m, 60)
      return cyclesAt(edges, at)[0]
    }
    expect(latency(0) - latency(1 << 4)).toBe(2)
  })

  it("reaches GPIO 16 to 29 from a GPIOBASE of 16 (table 1070)", () => {
    const m = idleChip()
    selectPin(m, 20, PIO_FUNCTION)
    put(m, PIO[0] + 0x168, 16)
    put(m, PIO[0] + PINCTRL, (1 << 26) | (4 << 5))
    force(m, set(DST.pindirs, 1))
    force(m, set(DST.pins, 1))
    expect(m.gpio.drive[20]).toBe("high")
    expect([pio(m, PADOUT), pio(m, PADOE)]).toEqual([1 << 4, 1 << 4])
  })
})

describe("rp2350 pio firmware", () => {
  it("blinks GP3 to GP6 at 4, 3, 2 and 1 Hz (pico-examples, pio_blink)", () => {
    const file = readFileSync(join(import.meta.dirname, "..", "data", "pico2", "pio_blink.bin"))
    const m = new Rp2350()
    m.load(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer, "pio_blink.bin")
    const outputs = [3, 4, 5, 6].map((p) => edgesOf(m, p))
    m.runUntil(2.2)
    const rates = outputs.map((edges) => {
      const rises = edges.filter((e) => e.level).slice(-2)
      return 1 / (rises[1].at - rises[0].at)
    })
    for (const [n, hz] of [4, 3, 2, 1].entries()) expect(rates[n], `GP${3 + n}`).toBeCloseTo(hz, 5)
  })
})
