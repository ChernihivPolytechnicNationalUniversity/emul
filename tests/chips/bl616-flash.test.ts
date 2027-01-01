import { describe, expect, it } from "vitest"
import { Bl616 } from "@/mcu/bl616/mcu"
import { asks, idleChip, put, run, word } from "../lib/bl616"
import { assemble, RV } from "../lib/riscv"

const SF = 0x2000b000
const [CONTROL, OWNER, SEND, FIRST, SECOND, PADS, IMAGE, BUFFER] = [0x00, 0x04, 0x08, 0x0c, 0x10, 0x70, 0xa0, 0x600].map((o) => SF + o)
const SF_CLOCK = 0x20000170
const XIP = 0xa0000000
const TRIGGER = 2
const SPARE = 0x3f3000
const [JEDEC, WRITE_ON, STATUS, ERASE, PROGRAM, READ, ASLEEP, AWAKE] = [0x9f, 0x06, 0x05, 0x20, 0x02, 0x03, 0xb9, 0xab]
const IRQ_FLASH = 30

/** One command by the registers alone, as bflb_sf_ctrl_sendcmd gives it. */
function send(m: Bl616, code: number, { at = -1, reads = 0, writes = [] as number[] } = {}) {
  const count = reads || 4 * writes.length
  writes.forEach((w, n) => put(m, BUFFER + 4 * n, w))
  put(m, FIRST, (code << 24) | Math.max(0, at))
  put(m, SECOND, 0)
  const how = (1 << 27) | (at < 0 ? 0 : (1 << 26) | (2 << 17)) | (count ? (1 << 24) | ((count - 1) << 2) : 0) | (writes.length ? 1 << 23 : 0)
  put(m, SEND, how)
  put(m, SEND, how | TRIGGER)
  expect(word(m, SEND) & 1, `the bus is busy with 0x${code.toString(16)}`).toBe(1)
  while (word(m, SEND) & 1) run(m, 1e-6)
  return word(m, BUFFER)
}
function controller() {
  const m = idleChip()
  put(m, SF_CLOCK, (1 << 14) | (1 << 11))
  put(m, OWNER, 1 << 29)
  return m
}

describe("bl616 flash controller", () => {
  it("erases, programs and reads the flash by commands, at its pace (SDK bflb_sf_ctrl.c, bflb_sflash.c)", () => {
    const m = controller()
    expect(send(m, JEDEC, { reads: 3 }) & 0xffffff).toBe(0x1660c8)
    send(m, PROGRAM, { at: SPARE, writes: [0x0f0f0f0f] })
    expect(send(m, READ, { at: SPARE, reads: 4 }), "without a write enable").toBe(0xffffffff)
    const programmed = [0x0f0f0f0f, 0x3c3c3c3c].map((v) => {
      send(m, WRITE_ON)
      expect(send(m, STATUS, { reads: 1 }) & 3).toBe(2)
      send(m, PROGRAM, { at: SPARE, writes: [v] })
      expect(send(m, STATUS, { reads: 1 }) & 3, "in progress").toBe(1)
      run(m, 5e-3)
      return send(m, READ, { at: SPARE, reads: 4 })
    })
    expect(programmed, "a program only clears bits").toEqual([0x0f0f0f0f, 0x0c0c0c0c])
    send(m, WRITE_ON)
    send(m, ERASE, { at: SPARE + 0xabc })
    run(m, 1e-3)
    expect(send(m, STATUS, { reads: 1 }) & 1, "a sector takes tens of milliseconds").toBe(1)
    run(m, 0.5)
    expect(send(m, READ, { at: SPARE, reads: 4 })).toBe(0xffffffff)
    expect(asks(m, IRQ_FLASH)).toBe(true)
    put(m, CONTROL, word(m, CONTROL) | (1 << 17))
    expect(asks(m, IRQ_FLASH)).toBe(false)
  })

  it("shows the core the flash from the image offset until it is locked, and nothing while it sleeps (SDK sf_ctrl_reg.h)", () => {
    const m = controller()
    send(m, WRITE_ON)
    send(m, PROGRAM, { at: SPARE, writes: [0x600dcafe] })
    run(m, 5e-3)
    put(m, IMAGE, SPARE - 0x1000)
    expect(word(m, XIP + 0x1000)).toBe(0x600dcafe)
    put(m, PADS, 1 << 7)
    put(m, IMAGE, 0)
    expect([word(m, IMAGE), word(m, XIP + 0x1000)], "locked").toEqual([SPARE - 0x1000, 0x600dcafe])
    send(m, ASLEEP)
    expect([word(m, XIP + 0x1000), send(m, STATUS, { reads: 1 }) & 255], "in deep power-down").toEqual([0xffffffff, 0xff])
    send(m, AWAKE)
    run(m, 1e-3)
    expect([word(m, XIP + 0x1000), send(m, STATUS, { reads: 1 }) & 255]).toEqual([0x600dcafe, 0])
  })

  it("traps a store into the flash once the start-up code protects it (RISC-V privileged 1.12 §3.7; SDK system_bl616.c)", () => {
    const [T0, T1, T2, S0] = [5, 6, 7, 8]
    const [MTVEC, PMPCFG0, PMPADDR0, STORE_FAULT, HANDLER] = [0x305, 0x3a0, 0x3b0, 7, 64]
    const LOCKED_READ_RUN_NAPOT = 0x9d
    const store = RV.sw(T2, S0, 0)
    const code = [
      RV.lui(T1, XIP >>> 12), RV.addi(T1, T1, HANDLER), RV.csrrw(0, MTVEC, T1), RV.lui(T0, 0x28800), RV.addi(T0, T0, -1), RV.csrrw(0, PMPADDR0, T0),
      RV.addi(T2, 0, LOCKED_READ_RUN_NAPOT), RV.lui(S0, 0xa0001), store, RV.csrrw(0, PMPCFG0, T2), RV.lw(T0, S0, 0), store,
    ]
    const m = new Bl616()
    m.load(Uint8Array.from(new Uint8Array(Uint16Array.from(assemble([...code, ...new Array<number>(HANDLER / 4 - code.length).fill(RV.nop), "stay", RV.jal(0, "stay")], XIP).halves).buffer)).buffer, "protected.bin")
    run(m, 0.01)
    expect({ cause: m.cpu.mcause & 0xfff, at: m.cpu.mepc >>> 0, address: m.cpu.mtval >>> 0 }).toEqual({ cause: STORE_FAULT, at: XIP + 4 * code.lastIndexOf(store), address: 0xa0001000 })
  })
})
