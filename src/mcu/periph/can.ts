/**
 * bxCAN register file and operating-mode handshake (RM0090 §32.4, §32.9; RM0385 §40): enough
 * that HAL_CAN_Init / HAL_CAN_Start / HAL_CAN_ConfigFilter run as on the chip, without a bus.
 *
 * Modes (§32.4): after reset the cell sleeps (MSR.SLAK). MCR.INRQ requests initialization and
 * MSR.INAK acknowledges it; MCR.SLEEP with INRQ clear requests sleep (SLAK). Leaving
 * initialization or sleep for normal mode needs the cell to see 11 consecutive recessive bits on
 * CANRX (§32.4.2): with no transceiver, or RX held dominant, INAK stays set and HAL_CAN_Start times
 * out, as on a board. In loopback (BTR.LBKM) the RX pin is disregarded (§32.5.2) and the cell
 * synchronizes on its own TX.
 *
 * Frames are not transmitted, received or filtered yet: a transmit request is reported as
 * unmodelled and its mailbox stays pending.
 */
import type { AfMap } from "../chip"
import { bondedF446RE, bondedF767ZI } from "../pads"
import { keepBits, RegBlock, type RegDef } from "./regblock"

export type CanSpec = { name: string; base: number; rccBit: number; filters: number; irqs: { tx: number; rx0: number; rx1: number; sce: number } }

export const CAN_SPECS: CanSpec[] = [
  { name: "CAN1", base: 0x40006400, rccBit: 25, filters: 28, irqs: { tx: 19, rx0: 20, rx1: 21, sce: 22 } },
  { name: "CAN2", base: 0x40006800, rccBit: 26, filters: 0, irqs: { tx: 63, rx0: 64, rx1: 65, sce: 66 } },
  { name: "CAN3", base: 0x40003400, rccBit: 13, filters: 14, irqs: { tx: 104, rx0: 105, rx1: 106, sce: 107 } },
]

const CAN_PADS: Record<string, { rx: string[]; tx: string[]; af: number }> = {
  CAN1: { rx: ["PA11", "PB8", "PD0", "PI9"], tx: ["PA12", "PB9", "PD1", "PH13"], af: 9 },
  CAN2: { rx: ["PB5", "PB12"], tx: ["PB6", "PB13"], af: 9 },
  CAN3: { rx: ["PA8", "PB3"], tx: ["PA15", "PB4"], af: 11 },
}

export function canPads(name: string, map: AfMap) {
  const pads = CAN_PADS[name]
  const bonded = map === "f446" ? bondedF446RE : map === "f76x" ? bondedF767ZI : null
  return bonded ? { af: pads.af, rx: pads.rx.filter(bonded), tx: pads.tx.filter(bonded) } : pads
}

const MCR_AT_RESET = 0x00010002
const FMR_CAN2SB = 0x3f00
const MCR_INRQ = 1 << 0
const MCR_SLEEP = 1 << 1
const MCR_TTCM = 1 << 7
const MCR_RESET = 1 << 15
const IER_WKUIE = 1 << 16
const IER_SLKIE = 1 << 17
const MSR_SLAKI = 1 << 4
const MSR_WKUI = 1 << 3
const MCR_AWUM = 1 << 5
const MSR_INAK = 1 << 0
const MSR_SLAK = 1 << 1
const BTR_LBKM = 1 << 30
const TIR_TXRQ = 1 << 0

export class BxCan extends RegBlock {
  readonly spec: CanSpec
  /** Level the cell sees on CANRX (true recessive), or null when no pad routes CANRX to it. */
  rxLevel: () => boolean | null = () => null
  onUnsupported: (what: string) => void = () => {}
  /** True while the APB1 clock (RCC APB1ENR.CANxEN) is on; with it off the cell ignores the bus. */
  clocked: () => boolean = () => true
  /** MSR as the hardware keeps it (INAK, SLAK; the rest reads fixed). */
  private msr = MSR_SLAK

  private readonly rm0390: boolean
  private idleClocks = Infinity
  apbCycles = 1
  sync: () => void = () => {}
  onActive: (on: boolean) => void = () => {}
  raiseIrq: (irq: number) => void = () => {}

  constructor(spec: CanSpec, rm0390 = false) {
    const defs: RegDef[] = [
      { name: "MCR", offset: 0x000, reset: MCR_AT_RESET, rw: 0x000180ff },
      { name: "MSR", offset: 0x004, reset: 0x00000c02, rw: 0, w1c: 0x1c },
      { name: "TSR", offset: 0x008, reset: 0x1c000000, rw: 0 },
      { name: "RF0R", offset: 0x00c, rw: 0x20, w1c: 0x18 },
      { name: "RF1R", offset: 0x010, rw: 0x20, w1c: 0x18 },
      { name: "IER", offset: 0x014, rw: 0x00038f7f },
      { name: "ESR", offset: 0x018, rw: 0x70 },
      { name: "BTR", offset: 0x01c, reset: 0x01230000, rw: 0xc37f03ff },
    ]
    for (let m = 0; m < 3; m++) {
      const at = 0x180 + m * 0x10
      defs.push({ name: `TI${m}R`, offset: at }, { name: `TDT${m}R`, offset: at + 4, rw: 0xffff010f }, { name: `TDL${m}R`, offset: at + 8 }, { name: `TDH${m}R`, offset: at + 12 })
    }
    for (let f = 0; f < 2; f++) {
      const at = 0x1b0 + f * 0x10
      defs.push({ name: `RI${f}R`, offset: at, rw: 0 }, { name: `RDT${f}R`, offset: at + 4, rw: 0 }, { name: `RDL${f}R`, offset: at + 8, rw: 0 }, { name: `RDH${f}R`, offset: at + 12, rw: 0 })
    }
    if (spec.filters) {
      const mask = (1 << spec.filters) - 1
      const shared = spec.filters === 28
      defs.push(
        { name: "FMR", offset: 0x200, reset: shared ? 0x2a1c0e01 : 1, rw: shared ? 0x3f01 : 1 },
        { name: "FM1R", offset: 0x204, rw: mask },
        { name: "FS1R", offset: 0x20c, rw: mask },
        { name: "FFA1R", offset: 0x214, rw: mask },
        { name: "FA1R", offset: 0x21c, rw: mask },
      )
      for (let b = 0; b < spec.filters; b++) defs.push({ name: `F${b}R1`, offset: 0x240 + b * 8 }, { name: `F${b}R2`, offset: 0x244 + b * 8 })
    }
    super(spec.name, spec.base, 0x400, defs)
    this.spec = spec
    this.rm0390 = rm0390
  }

  reset() {
    super.reset()
    this.msr = MSR_SLAK
    this.idleClocks = Infinity
    this.onActive?.(false)
  }

  private masterReset() {
    this.regs[0] = MCR_AT_RESET
    this.msr = MSR_SLAK
    this.idleClocks = Infinity
    this.onActive(false)
  }

  acceptsSubword() {
    return false
  }

  read(offset: number, size: 1 | 2 | 4): number {
    this.sync()
    return this.clocked() ? super.read(offset, size) : 0
  }
  write(offset: number, value: number, size: 1 | 2 | 4): void {
    this.sync()
    if (this.clocked()) super.write(offset, value, size)
  }

  /** Whether the cell can see 11 recessive bits: its own TX in loopback, else a high CANRX pad. */
  private busIdle() {
    if (this.regs[0x1c >>> 2] & BTR_LBKM) return !this.rm0390 || this.rxLevel() !== false
    return this.rxLevel() === true
  }

  irqAsserted(irq: number) {
    const ier = this.regs[5]
    return this.rm0390 && this.spec.irqs.sce === irq && !!((ier & IER_WKUIE && this.regs[1] & MSR_WKUI) || (ier & IER_SLKIE && this.regs[1] & MSR_SLAKI))
  }

  private checkIrq() {
    if (this.irqAsserted(this.spec.irqs.sce)) this.raiseIrq(this.spec.irqs.sce)
  }

  rxChanged(recessive: boolean) {
    if (!this.clocked() || (!this.rm0390 && this.regs[7] & BTR_LBKM)) return
    this.sync()
    if (!recessive && this.msr === MSR_SLAK) {
      this.regs[1] |= MSR_WKUI
      if (this.regs[0] & MCR_AWUM) this.regs[0] &= ~MCR_SLEEP
      this.checkIrq()
    }
    this.synchronize()
  }

  clockChanged() {
    this.sync()
    this.onActive(this.clocked() && this.idleClocks !== Infinity)
  }

  private synchronize() {
    if (this.msr && !(this.regs[0] & (MCR_SLEEP | MCR_INRQ)) && this.busIdle()) {
      if (this.idleClocks !== Infinity) return
      const btr = this.regs[7]
      const quanta = 3 + ((btr >>> 16) & 15) + ((btr >>> 20) & 7)
      this.idleClocks = 11 * quanta * ((btr & 1023) + 1)
      this.onActive(true)
    } else if (this.idleClocks !== Infinity) {
      this.idleClocks = Infinity
      this.onActive(false)
    }
  }

  tick(cycles: number) {
    this.idleClocks -= cycles / this.apbCycles
    if (this.idleClocks > 0) return
    this.idleClocks = Infinity
    this.onActive(false)
    this.msr = 0
    this.regs[1] &= ~MSR_SLAKI
  }

  cyclesUntilEvent() {
    return Math.ceil(this.idleClocks * this.apbCycles)
  }

  private requestMode(mcr: number) {
    if (mcr & MCR_SLEEP) {
      if (this.msr !== MSR_SLAK && this.regs[5] & IER_SLKIE) this.regs[1] |= MSR_SLAKI
      this.msr = MSR_SLAK
      this.checkIrq()
    } else if (mcr & MCR_INRQ) {
      this.regs[1] &= ~MSR_SLAKI
      this.msr = MSR_INAK
    }
    this.synchronize()
  }

  /** Follow MCR's requests (§32.4.1–32.4.3). */
  private settle() {
    const mcr = this.regs[0]
    if (mcr & MCR_INRQ) this.msr = MSR_INAK
    else if (mcr & MCR_SLEEP) this.msr = MSR_SLAK
    else if (this.busIdle()) this.msr = 0
  }

  protected onRead(d: RegDef, current: number): number {
    if (d.name === "MSR") {
      if (this.rm0390) this.synchronize()
      else this.settle()
      // RX: the CANRX level (1 when nothing routes it; the pad is pulled up in the AF config), SAMP: last sample.
      const rx = this.regs[0x1c >>> 2] & BTR_LBKM ? true : (this.rxLevel() ?? true)
      return (current & 0x1c) | this.msr | (rx ? (1 << 11) | (1 << 10) : 0)
    }
    return current
  }
  protected peekValue(d: RegDef, current: number): number {
    if (d.name === "MSR") return (current & 0x1c) | this.msr | 0xc00
    return current
  }

  protected onWrite(d: RegDef, next: number, old: number): number | void {
    if (this.rm0390) {
      if (d.name === "BTR" && this.msr !== MSR_INAK) return old
      if (d.name === "RF0R" || d.name === "RF1R") return next & ~0x20
      if (d.name === "IER") {
        this.regs[5] = next
        this.checkIrq()
      }
      if (d.offset >= 0x180 && d.offset < 0x1b0) {
        const mailbox = (d.offset - 0x180) >>> 4
        if (!(this.regs[2] & (1 << (26 + mailbox)))) return old
      }
      if (d.offset >= 0x200 && !(this.regs[0x200 >>> 2] & 1)) {
        if (d.name === "FMR") return keepBits(next, old, FMR_CAN2SB)
        if (d.name === "FM1R" || d.name === "FS1R" || d.name === "FFA1R") return old
        if (d.offset >= 0x240 && this.regs[0x21c >>> 2] & (1 << ((d.offset - 0x240) >>> 3))) return old
      }
    }
    if (d.name === "MCR") {
      if (next & MCR_RESET) {
        // Software master reset: back to sleep with every register at its reset value (§32.9.2).
        if (this.rm0390) this.masterReset()
        else this.reset()
        return this.regs[0]
      }
      this.regs[0] = next
      if (this.rm0390 && next & ~old & MCR_TTCM) this.onUnsupported(`${this.spec.name} time-triggered mode does not work on this silicon, TTCM must stay clear (erratum ES0298 2.15.1)`)
      if (this.rm0390) this.requestMode(next)
      else this.settle()
      return next
    }
    if (/^TI\dR$/.test(d.name) && next & TIR_TXRQ) {
      this.onUnsupported(`${this.spec.name} frame transmission`)
      const m = Number(d.name[2])
      // The mailbox is taken: TMEx clears and stays clear, as when no node ever acknowledges.
      this.regs[0x08 >>> 2] &= ~(1 << (26 + m))
      return next
    }
  }
}
