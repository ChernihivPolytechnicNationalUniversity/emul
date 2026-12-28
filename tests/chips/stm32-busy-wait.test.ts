/**
 * Busy-waits skipped by the compiled core (`Cpu.spinCheck`): a loop that goes round leaving
 * every register, flag and byte of memory as it was, touching no peripheral, is taken up to the
 * next deadline at once. Against the interpreter — which runs every pass — the state after every
 * slice is the same: registers, flags, cycles, instructions, and RAM. The slices are of uneven
 * length (1–40 µs), so deadlines fall at every point of a pass. HAL_Delay polling uwTick (moved
 * by the SysTick handler) is skipped, and so is a main loop calling a function that pushes,
 * copies a table onto its stack and returns until an interrupt sets a flag (the Open746I-C's
 * touch demo: two blocks, stores that change nothing); a loop polling a peripheral flag (the
 * UART's TXE) is not, and agrees all the same.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F746IG, type ChipProfile } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"
import { FIRMWARE } from "../lib/firmware"

const SDRAM = [{ name: "SDRAM", base: 0xd0000000, size: 8 * 1024 * 1024, kind: "ram" as const, external: "sdram2" as const }]

/** Both cores through the same slices: where they first part, and the share of cycles the compiled one skipped. */
function race(name: string, seconds: number, chip: ChipProfile) {
  const make = (jit: boolean) => {
    const m = new Stm32(chip, chip === STM32F746IG ? SDRAM : [])
    m.cpu.jit = jit
    m.load(readFileSync(join(FIRMWARE, "examples", name)).buffer as ArrayBuffer, name)
    return m
  }
  const a = make(true)
  const b = make(false)
  let seed = 12345
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32)
  let t = 0
  let slices = 0
  while (t < seconds) {
    t += (1 + 39 * rand()) * 1e-6
    a.runUntil(t)
    b.runUntil(t)
    slices++
    const ca = a.cpu
    const cb = b.cpu
    for (const f of ["pc", "n", "z", "c", "v", "q", "ge", "cycles", "instructions", "itstate", "ipsr", "primask", "basepri", "control", "sleeping"] as const)
      if (ca[f] !== cb[f]) return { parted: `${f} ${ca[f]} vs ${cb[f]} after slice ${slices} (t = ${(t * 1e6).toFixed(1)} µs)`, skipped: 0 }
    for (let i = 0; i < 16; i++) if (ca.r[i] !== cb.r[i]) return { parted: `r${i} after slice ${slices}`, skipped: 0 }
  }
  const memory = a.bus.memories.find((ma) => !Buffer.from(ma.bytes).equals(Buffer.from(b.bus.memories.find((mb) => mb.name === ma.name)!.bytes)))
  return { parted: memory?.name ?? "", skipped: a.cpu.spunCycles / a.cpu.cycles }
}

describe("busy-waits skipped by the compiled core", () => {
  it.each([
    { waits: "HAL_Delay on uwTick", image: "nucleo-blink.elf", chip: STM32F429ZI, skips: 0.8 },
    { waits: "GT911_Scan until its flag is set", image: "open746-touch.elf", chip: STM32F746IG, skips: 0.8 },
    { waits: "a transmit polling TXE beside HAL_Delay", image: "nucleo-uart.elf", chip: STM32F429ZI, skips: 0.8 },
    { waits: "timers running beside HAL_Delay", image: "nucleo-pwm.elf", chip: STM32F429ZI, skips: 0.8 },
    { waits: "the running light of lab 1", image: "lab1-f746.elf", chip: STM32F746IG, skips: 0.5 },
  ])("leave $waits as the interpreter has it, slice for slice", ({ image, chip, skips }) => {
    const { parted, skipped } = race(image, 0.12, chip)
    expect(parted).toBe("")
    expect(skipped, "share of the cycles skipped").toBeGreaterThan(skips)
  })
})
