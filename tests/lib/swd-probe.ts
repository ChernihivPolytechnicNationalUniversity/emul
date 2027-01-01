import type { Rp2350 } from "@/mcu/rp2350/mcu"

const SWCLK = 48
const SWDIO = 49
export const ACK = { OK: 1, WAIT: 2, FAULT: 4, NONE: 7 } as const
export const DP = { ABORT: 0, DPIDR: 0, CTRL_STAT: 4, SELECT: 8, RESEND: 8, RDBUFF: 12, TARGETSEL: 12 } as const
export const APB_AP = 0xa000
export const RP_AP = 0x80000
const CSW = 0xd00
const TAR = 0xd04
const DRW = 0xd0c
/** The sequence that wakes a dormant port, least significant bit first (Arm IHI 0074A, B5.3.4). */
const SELECTION_ALERT = [0x6209f392, 0x86852d95, 0xe3ddafe9, 0x19bc0ea2]
const parity = (v: number) => [...(v >>> 0).toString(2)].filter((b) => b === "1").length & 1

/** A debug probe on the two pins of a bare chip: it drives SWDIO while SWCLK is low and samples it just before the rising edge. */
export class SwdProbe {
  readonly m: Rp2350
  readonly half: number
  released = false
  turnaround = 1
  dataPhaseAlways = false
  private time: number
  private select = -1

  constructor(m: Rp2350, hz = 4e6) {
    this.m = m
    this.half = 0.5 / hz
    this.time = m.time
    m.setPadAt(SWCLK, false, this.time)
  }
  private pass() {
    this.time += this.half
    this.m.runUntil(this.time)
    this.time = Math.max(this.time, this.m.time)
  }
  /** One cycle of SWCLK; `bit` null leaves the line to the target. Gives the level seen before the rising edge. */
  cycle(bit: number | null): number {
    const target = () => this.m.serialWire.drive(1)
    const level = () => (bit !== null ? bit === 1 : target() !== "low")
    this.m.setPadAt(SWDIO, level(), this.time)
    this.pass()
    const seen = level() ? 1 : 0
    this.m.setPadAt(SWCLK, true, this.time)
    this.pass()
    this.m.setPadAt(SWCLK, false, this.time)
    return seen
  }
  send(value: number, bits: number) {
    for (let n = 0; n < bits; n++) this.cycle((value >>> n) & 1)
  }
  take(bits: number): number {
    let v = 0
    for (let n = 0; n < bits; n++) v |= this.cycle(null) << n
    return v >>> 0
  }
  lineReset(highs = 56, lows = 2) {
    for (let n = 0; n < highs; n++) this.cycle(1)
    this.send(0, lows)
    this.select = -1
  }
  wake(code = 0x1a) {
    this.send(0xff, 8)
    for (const w of SELECTION_ALERT) this.send(w, 32)
    this.send(0, 4)
    this.send(code, 8)
  }
  connect() {
    this.wake()
    this.lineReset()
    return this.read("dp", DP.DPIDR)
  }
  header(port: "dp" | "ap", read: boolean, reg: number) {
    const request = (port === "ap" ? 1 : 0) | (read ? 2 : 0) | (reg & 12)
    this.send(1 | (request << 1) | (parity(request) << 5) | (1 << 7), 8)
  }
  read(port: "dp" | "ap", reg: number): { ack: number; value: number; sound: boolean } {
    this.header(port, true, reg)
    this.take(this.turnaround)
    const ack = this.take(3)
    const data = ack === ACK.OK || this.dataPhaseAlways
    const value = data ? this.take(32) : 0
    const sound = data && this.take(1) === parity(value)
    this.take(this.turnaround)
    return { ack, value, sound }
  }
  write(port: "dp" | "ap", reg: number, value: number, flip = 0): number {
    this.header(port, false, reg)
    this.take(this.turnaround)
    const ack = this.take(3)
    this.take(this.turnaround)
    if (ack !== ACK.OK && !this.dataPhaseAlways && !(port === "dp" && reg === DP.TARGETSEL)) return ack
    this.send(value, 32)
    this.send(parity(value) ^ flip, 1)
    return ack
  }
  idle(cycles = 8) {
    this.send(0, cycles)
  }
  /** Turns the debug power on and waits for the answer. */
  power() {
    this.write("dp", DP.SELECT, (this.select = 0))
    this.write("dp", DP.CTRL_STAT, 0x50000000)
    return this.read("dp", DP.CTRL_STAT).value
  }
  private bank(addr: number) {
    const wanted = addr & ~15
    if (wanted !== this.select) this.write("dp", DP.SELECT, (this.select = wanted))
  }
  apWrite(addr: number, value: number) {
    this.bank(addr)
    return this.write("ap", addr & 12, value)
  }
  apRead(addr: number): number {
    this.bank(addr)
    this.read("ap", addr & 12)
    return this.read("dp", DP.RDBUFF).value
  }
  dmWrite(reg: number, value: number) {
    this.apWrite(APB_AP + CSW, 0x30000002)
    this.apWrite(APB_AP + TAR, reg * 4)
    this.apWrite(APB_AP + DRW, value)
    this.idle()
  }
  dmRead(reg: number): number {
    this.apWrite(APB_AP + CSW, 0x30000002)
    this.apWrite(APB_AP + TAR, reg * 4)
    return this.apRead(APB_AP + DRW)
  }
}

export const AHB_AP = [0x2000, 0x4000]
export const DHCSR = 0xe000edf0
const DCRSR = 0xe000edf4
const DCRDR = 0xe000edf8
const KEY = 0xa05f0000
const C_DEBUGEN = 1
const C_HALT = 2
const S_HALT = 1 << 17
const SIZES = { 1: 0, 2: 1, 4: 2 } as const

/** What a debugger does with an Arm core through its access port (RP2350 datasheet, 3.5.2 and 3.7.5). */
export class ArmPort {
  readonly probe: SwdProbe
  private readonly base: number

  constructor(probe: SwdProbe, core = 0) {
    this.probe = probe
    this.base = AHB_AP[core]
  }
  private aim(addr: number, size: 1 | 2 | 4) {
    this.probe.apWrite(this.base + CSW, 0x03000000 | SIZES[size])
    this.probe.apWrite(this.base + TAR, addr)
  }
  read(addr: number, size: 1 | 2 | 4 = 4): number {
    this.aim(addr, size)
    return this.probe.apRead(this.base + DRW)
  }
  write(addr: number, value: number, size: 1 | 2 | 4 = 4) {
    this.aim(addr, size)
    this.probe.apWrite(this.base + DRW, value)
    this.probe.idle()
  }
  control(bits: number) {
    this.write(DHCSR, KEY | bits)
  }
  halt() {
    this.control(C_DEBUGEN | C_HALT)
  }
  resume() {
    this.control(C_DEBUGEN)
  }
  get halted() {
    return (this.read(DHCSR) & S_HALT) !== 0
  }
  register(n: number) {
    this.write(DCRSR, n)
    return this.read(DCRDR)
  }
  setRegister(n: number, value: number) {
    this.write(DCRDR, value)
    this.write(DCRSR, (1 << 16) | n)
  }
}
