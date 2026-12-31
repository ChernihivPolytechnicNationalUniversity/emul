/**
 * Ethernet MAC with its own DMA (RM0090 §33, RM0385 §38: the same block on the F407/F417, F42x/F43x
 * and F74x/F75x). Register offsets and bits as in ST's stm32f429xx.h, descriptors as in its
 * stm32f4xx_hal_eth.h: chained or in a ring, normal or enhanced, frames over several buffers.
 *
 * The PHY is `phy`, on RMII or MII pads that `routed` checks. Frames leave through `onFrame` and
 * come in through `receive`, from the destination MAC to the end of the payload, without the FCS.
 */
import { crc32 } from "@/net/ciphers"
import type { LinkPartner } from "@/net/wire"
import { BusFault, type Bus } from "../bus"
import type { Clocked } from "./clocked"
import type { Lan8742a, PhyModel } from "./lan8742a"
import { RegBlock, type RegDef } from "./regblock"

/** The pads of the board's RMII. */
export type RmiiPads = Record<"refClk" | "mdio" | "mdc" | "crsDv" | "rxd0" | "rxd1" | "txEn" | "txd0" | "txd1", string>
export type EthCommand = { kind: "phy"; pads: RmiiPads; model?: PhyModel } | { kind: "power"; on: boolean } | { kind: "link"; partner: LinkPartner | null } | { kind: "frame"; frame: Uint8Array }
export type EthEvent = { kind: "frame"; frame: Uint8Array; time: number } | { kind: "link"; mbps: number | null }

export const ETH_BASE = 0x40028000
export const ETH_IRQ = 61

export const NOT_MODELLED = ["No PTP timestamps", "No pause frames", "No wake-up frames", "No collisions, medium always free"]

const MACCR = 0x0000, MACFFR = 0x0004, MACHTHR = 0x0008, MACHTLR = 0x000c, MACMIIAR = 0x0010, MACMIIDR = 0x0014
const MACA0HR = 0x0040, MMCTGFCR = 0x0168, MMCRGUFCR = 0x01c4, PTPTSCR = 0x0700
const DMABMR = 0x1000, DMATPDR = 0x1004, DMARPDR = 0x1008, DMARDLAR = 0x100c, DMATDLAR = 0x1010, DMASR = 0x1014, DMAOMR = 0x1018, DMAIER = 0x101c, DMAMFBOCR = 0x1020
const DMACHTDR = 0x1048, DMACHRDR = 0x104c, DMACHTBAR = 0x1050, DMACHRBAR = 0x1054

const CR = { CSTF: 1 << 25, FES: 1 << 14, LM: 1 << 12, DM: 1 << 11, IPCO: 1 << 10, APCS: 1 << 7, TE: 1 << 3, RE: 1 << 2 }
const FFR = { RA: 1 << 31, HPF: 1 << 10, BFD: 1 << 5, PAM: 1 << 4, DAIF: 1 << 3, HM: 1 << 2, HU: 1 << 1, PM: 1 }
const SR = { NIS: 1 << 16, AIS: 1 << 15, ERS: 1 << 14, FBES: 1 << 13, ETS: 1 << 10, RPSS: 1 << 8, RBUS: 1 << 7, RS: 1 << 6, TBUS: 1 << 2, TPSS: 1 << 1, TS: 1 }
const NORMAL = SR.TS | SR.TBUS | SR.RS | SR.ERS
const ABNORMAL = SR.TPSS | (1 << 3) | (1 << 4) | (1 << 5) | SR.RBUS | SR.RPSS | (1 << 9) | SR.ETS | SR.FBES
const OMR = { FTF: 1 << 20, ST: 1 << 13, SR: 1 << 1 }
const OWN = 0x80000000
const TX = { IC: 1 << 30, LS: 1 << 29, FS: 1 << 28, DP: 1 << 26, CIC: 22, TER: 1 << 21, TCH: 1 << 20 }
const RX = { AFM: 1 << 30, VLAN: 1 << 10, FS: 1 << 9, LS: 1 << 8, FT: 1 << 5, DIC: 1 << 31, RER: 1 << 15, RCH: 1 << 14 }
/** Transmit and receive process states (DMASR TPS and RPS). */
const TPS_SUSPENDED = 6 << 20, RPS_WAITING = 3 << 17, RPS_SUSPENDED = 4 << 17
const FCS = 4
/** Preamble, start delimiter, FCS and the gap to the next frame, in bytes. */
const OVERHEAD = 24
const MIN_FRAME = 60
/** Frames the 2 KB receive FIFO holds are few; Decision: a host that stops reading loses the rest. */
const FIFO_BYTES = 2048
const MDC_DIVIDERS = [42, 62, 16, 26, 102]
const SOFT_RESET_CYCLES = 16

const REGS: RegDef[] = [
  { name: "MACCR", offset: MACCR, reset: 0x8000, rw: 0x02cf7efc }, { name: "MACFFR", offset: MACFFR, rw: 0x800007ff }, { name: "MACHTHR", offset: MACHTHR }, { name: "MACHTLR", offset: MACHTLR },
  { name: "MACMIIAR", offset: MACMIIAR, rw: 0xffdf }, { name: "MACMIIDR", offset: MACMIIDR, rw: 0xffff }, { name: "MACFCR", offset: 0x18, rw: 0xffff00be }, { name: "MACVLANTR", offset: 0x1c, rw: 0x1ffff },
  { name: "MACRWUFFR", offset: 0x28 }, { name: "MACPMTCSR", offset: 0x2c, rw: 0x207 }, { name: "MACDBGR", offset: 0x34, rw: 0 }, { name: "MACSR", offset: 0x38, rw: 0 }, { name: "MACIMR", offset: 0x3c, rw: 0x208 },
  { name: "MACA0HR", offset: MACA0HR, reset: 0x8000ffff, rw: 0xffff }, { name: "MACA0LR", offset: 0x44, reset: 0xffffffff },
  ...[1, 2, 3].flatMap((n): RegDef[] => [{ name: `MACA${n}HR`, offset: 0x40 + n * 8, reset: 0xffff, rw: 0xff00ffff }, { name: `MACA${n}LR`, offset: 0x44 + n * 8, reset: 0xffffffff }]),
  { name: "MMCCR", offset: 0x100, rw: 0x3f }, { name: "MMCRIR", offset: 0x104, rw: 0 }, { name: "MMCTIR", offset: 0x108, rw: 0 }, { name: "MMCRIMR", offset: 0x10c, rw: 0x20060 }, { name: "MMCTIMR", offset: 0x110, rw: 0x20c000 },
  { name: "MMCTGFSCCR", offset: 0x14c, rw: 0 }, { name: "MMCTGFMSCCR", offset: 0x150, rw: 0 }, { name: "MMCTGFCR", offset: MMCTGFCR, rw: 0 }, { name: "MMCRFCECR", offset: 0x194, rw: 0 }, { name: "MMCRFAECR", offset: 0x198, rw: 0 }, { name: "MMCRGUFCR", offset: MMCRGUFCR, rw: 0 },
  { name: "PTPTSCR", offset: PTPTSCR, reset: 0x2000, rw: 0x7ff3f }, { name: "PTPSSIR", offset: 0x704, rw: 0xff }, { name: "PTPTSHR", offset: 0x708, rw: 0 }, { name: "PTPTSLR", offset: 0x70c, rw: 0 }, { name: "PTPTSHUR", offset: 0x710 }, { name: "PTPTSLUR", offset: 0x714 }, { name: "PTPTSAR", offset: 0x718 }, { name: "PTPTTHR", offset: 0x71c }, { name: "PTPTTLR", offset: 0x720 }, { name: "PTPTSSR", offset: 0x728, rw: 0 },
  { name: "DMABMR", offset: DMABMR, reset: 0x20101, rw: 0x7ffffff }, { name: "DMATPDR", offset: DMATPDR, rw: 0 }, { name: "DMARPDR", offset: DMARPDR, rw: 0 }, { name: "DMARDLAR", offset: DMARDLAR, rw: 0xfffffffc }, { name: "DMATDLAR", offset: DMATDLAR, rw: 0xfffffffc },
  { name: "DMASR", offset: DMASR, rw: 0, w1c: 0x1e7ff }, { name: "DMAOMR", offset: DMAOMR, rw: 0x0730e0de }, { name: "DMAIER", offset: DMAIER, rw: 0x1e7ff }, { name: "DMAMFBOCR", offset: DMAMFBOCR, rw: 0 }, { name: "DMARSWTR", offset: 0x1024, rw: 0xff },
  { name: "DMACHTDR", offset: DMACHTDR, rw: 0 }, { name: "DMACHRDR", offset: DMACHRDR, rw: 0 }, { name: "DMACHTBAR", offset: DMACHTBAR, rw: 0 }, { name: "DMACHRBAR", offset: DMACHRBAR, rw: 0 },
]

const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1]
function sum16(b: Uint8Array, from: number, to: number, sum = 0) {
  for (let i = from; i < to; i += 2) sum += (b[i] << 8) | (i + 1 < to ? b[i + 1] : 0)
  return sum
}
const folded = (sum: number) => {
  while (sum > 0xffff) sum = (sum & 0xffff) + (sum >>> 16)
  return ~sum & 0xffff
}

type Ipv4 = { head: number; end: number; proto: number; whole: boolean }
function ipv4(frame: Uint8Array): Ipv4 | null {
  if (frame.length < 34 || u16(frame, 12) !== 0x0800 || frame[14] >>> 4 !== 4) return null
  const head = (frame[14] & 15) * 4
  const end = 14 + u16(frame, 16)
  if (head < 20 || end < 14 + head || end > frame.length) return null
  return { head, end, proto: frame[23], whole: (u16(frame, 20) & 0x3fff) === 0 }
}
/** Where a protocol keeps its checksum, from the start of its header. */
const SUM_AT: Record<number, number> = { 1: 2, 6: 16, 17: 6 }
function payloadSum(frame: Uint8Array, p: Ipv4) {
  const from = 14 + p.head
  const pseudo = p.proto === 1 ? 0 : sum16(frame, 26, 34, p.proto + (p.end - from))
  return folded(sum16(frame, from, p.end, pseudo))
}

export class Eth extends RegBlock implements Clocked {
  bus: Bus | null = null
  phy: Lan8742a | null = null
  raiseIrq: (irq: number) => void = () => {}
  onUnsupported: (what: string) => void = () => {}
  onFrame: (frame: Uint8Array) => void = () => {}
  /** Bring this block to the present before the software sees it. */
  catchUp: () => void = () => {}
  reschedule: () => void = () => {}
  now: () => number = () => 0
  hclk: () => number = () => 16e6
  /** The RCC gives the block its AHB clock (MAC), transmit and receive clocks. */
  clocks: () => { mac: boolean; tx: boolean; rx: boolean } = () => ({ mac: true, tx: true, rx: true })
  /** Which of the PHY's lines the pads and SYSCFG_PMC have connected. */
  routed: () => { ref: boolean; mdio: boolean; tx: boolean; rx: boolean } = () => ({ ref: false, mdio: false, tx: false, rx: false })

  private resetIn = Infinity
  private miiIn = Infinity
  private txIn = Infinity
  private sending: { frame: Uint8Array; descriptors: number[]; interrupt: boolean; next: number } | null = null
  private txAt = 0
  private rxAt = 0
  private txStalled = false
  private rxStalled = false
  private fifo: Uint8Array[] = []
  private fifoBytes = 0
  sent = 0
  received = 0
  missed = 0

  constructor() {
    super("ETH", ETH_BASE, 0x1400, REGS)
    this.busEnabled = () => this.clocks().mac
  }

  reset() {
    super.reset()
    this.resetIn = this.miiIn = this.txIn = Infinity
    this.sending = null
    this.txStalled = this.rxStalled = false
    this.fifo = []
    this.fifoBytes = 0
    this.txAt = this.rxAt = 0
  }

  private r(offset: number) {
    return this.regs[offset >>> 2]
  }

  // --- time ------------------------------------------------------------------------------------

  cyclesUntilEvent() {
    const phy = this.phy ? Math.max(0, this.phy.due() - this.now()) * this.hclk() : Infinity
    return Math.max(1, Math.ceil(Math.min(this.resetIn, this.miiIn, this.txIn, phy)))
  }

  tick(cycles: number) {
    this.phy?.run(this.now())
    if ((this.resetIn -= cycles) <= 0) {
      this.resetIn = Infinity
      // The reset ends only with the PHY's clock running: without it SR stays set, and a driver times out.
      if (this.routed().ref && this.phy) {
        super.reset()
        this.regs[DMABMR >>> 2] &= ~1
      }
    }
    if ((this.miiIn -= cycles) <= 0) {
      this.miiIn = Infinity
      this.miiDone()
    }
    if ((this.txIn -= cycles) <= 0) {
      this.txIn = Infinity
      this.txDone()
    }
  }

  // --- registers -------------------------------------------------------------------------------

  readWord(offset: number): number {
    this.catchUp()
    return super.readWord(offset)
  }
  writeWord(offset: number, value: number) {
    this.catchUp()
    super.writeWord(offset, value)
    this.reschedule()
  }

  protected onRead(d: RegDef, current: number): number {
    if (d.offset === DMASR) return current | this.processes()
    if (d.offset === DMAMFBOCR) {
      this.regs[d.offset >>> 2] = 0
      return current
    }
    return current
  }
  protected peekValue(d: RegDef, current: number): number {
    return d.offset === DMASR ? current | this.processes() : current
  }
  private processes() {
    const omr = this.r(DMAOMR)
    const tx = !(omr & OMR.ST) ? 0 : this.txStalled ? TPS_SUSPENDED : this.sending ? 3 << 20 : TPS_SUSPENDED
    const rx = !(omr & OMR.SR) ? 0 : this.rxStalled ? RPS_SUSPENDED : RPS_WAITING
    return tx | rx
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    this.regs[d.offset >>> 2] = next >>> 0
    switch (d.offset) {
      case DMABMR:
        if (written & 1) {
          this.sending = null
          this.txIn = this.miiIn = Infinity
          this.fifo = []
          this.fifoBytes = 0
          this.txStalled = this.rxStalled = false
          this.resetIn = SOFT_RESET_CYCLES
        }
        return next | (old & 1)
      case MACMIIAR:
        if (next & 1 && !(old & 1)) this.miiIn = 64 * (MDC_DIVIDERS[(next >>> 2) & 7] ?? 42)
        return next | (old & 1)
      case PTPTSCR:
        if (next & 1) this.onUnsupported("Ethernet PTP timestamps")
        return
      case DMATDLAR:
        this.txAt = next >>> 0
        return
      case DMARDLAR:
        this.rxAt = next >>> 0
        return
      case DMATPDR:
        this.txStalled = false
        this.transmit()
        return 0
      case DMARPDR:
        this.rxStalled = false
        this.drain()
        return 0
      case MACCR:
        this.transmit()
        this.drain()
        return
      case DMAOMR:
        if (next & OMR.ST && !(old & OMR.ST)) this.txStalled = false
        if (!(next & OMR.ST) && old & OMR.ST) this.flag(SR.TPSS)
        if (next & OMR.SR && !(old & OMR.SR)) this.rxStalled = false
        if (!(next & OMR.SR) && old & OMR.SR) this.flag(SR.RPSS)
        this.regs[DMAOMR >>> 2] = next & ~OMR.FTF
        this.transmit()
        this.drain()
        return this.r(DMAOMR)
      case DMASR:
        this.regs[DMASR >>> 2] = this.summed(next & ~written & ~(SR.NIS | SR.AIS))
        this.check()
        return this.r(DMASR)
      case DMAIER:
        this.regs[DMASR >>> 2] = this.summed(this.r(DMASR))
        this.check()
        return
    }
  }

  /** NIS and AIS gather the flags whose interrupts are enabled. */
  private summed(flags: number) {
    const on = flags & this.r(DMAIER)
    return ((flags & ~(SR.NIS | SR.AIS)) | (on & NORMAL ? SR.NIS : 0) | (on & ABNORMAL ? SR.AIS : 0)) >>> 0
  }
  private flag(bits: number) {
    this.regs[DMASR >>> 2] = this.summed(this.r(DMASR) | bits)
    this.check()
  }
  private check() {
    if (this.r(DMASR) & this.r(DMAIER) & (SR.NIS | SR.AIS)) this.raiseIrq(ETH_IRQ)
  }

  private miiDone() {
    const at = this.r(MACMIIAR)
    this.regs[MACMIIAR >>> 2] = at & ~1
    const phy = this.routed().mdio && (at >>> 11) === 0 ? this.phy : null
    const reg = (at >>> 6) & 31
    if (at & 2) phy?.write(reg, this.r(MACMIIDR) & 0xffff, this.now())
    else this.regs[MACMIIDR >>> 2] = phy ? phy.read(reg, this.now()) : 0xffff // nobody drives MDIO: its pull-up
  }

  // --- memory ----------------------------------------------------------------------------------

  /** The bus as this master reaches it: not the CCM, which is the core's alone. */
  private readonly memory = {
    read8: (at: number) => this.bus!.masterRead(at, 1),
    read32: (at: number) => this.bus!.masterRead(at, 4) >>> 0,
    write8: (at: number, v: number) => this.bus!.masterWrite(at, v, 1),
    write32: (at: number, v: number) => this.bus!.masterWrite(at, v >>> 0, 4),
  }
  /** A failed access stops the DMA (FBES) as the AHB error does. */
  private guarded(run: (bus: Eth["memory"]) => void) {
    if (!this.bus) return
    try {
      run(this.memory)
    } catch (e) {
      if (!(e instanceof BusFault)) throw e
      this.regs[DMAOMR >>> 2] &= ~(OMR.ST | OMR.SR)
      this.sending = null
      this.txIn = Infinity
      this.flag(SR.FBES)
    }
  }
  private following(at: number, chained: boolean, last: boolean, next: number, list: number) {
    // End of ring wins over chained (RM0090 Rev 23 p.1164, p.1175): a driver may set both on its last descriptor.
    if (last) return this.r(list)
    if (chained) return next
    const bmr = this.r(DMABMR)
    return (at + (bmr & 0x80 ? 32 : 16) + ((bmr >>> 2) & 31) * 4) >>> 0
  }

  // --- transmit --------------------------------------------------------------------------------

  private transmit() {
    if (this.sending || this.txStalled || this.resetIn !== Infinity) return
    if (!(this.r(DMAOMR) & OMR.ST) || !(this.r(MACCR) & CR.TE) || !this.clocks().tx) return
    this.guarded((bus) => {
      const parts: number[] = []
      const descriptors: number[] = []
      let at = this.txAt
      let first = 0
      for (;;) {
        this.regs[DMACHTDR >>> 2] = at
        const d0 = bus.read32(at)
        if (!(d0 & OWN)) {
          this.txStalled = true
          return this.flag(SR.TBUS)
        }
        if (!descriptors.length) first = d0
        descriptors.push(at)
        const sizes = bus.read32(at + 4)
        const [one, two] = [bus.read32(at + 8), bus.read32(at + 12)]
        this.regs[DMACHTBAR >>> 2] = one
        for (const [from, size] of [[one, sizes & 0x1fff], [d0 & TX.TCH ? 0 : two, d0 & TX.TCH ? 0 : (sizes >>> 16) & 0x1fff]])
          for (let i = 0; i < size; i++) parts.push(bus.read8(from + i))
        at = this.following(at, (d0 & TX.TCH) !== 0, (d0 & TX.TER) !== 0, two, DMATDLAR)
        if (!(d0 & TX.LS)) continue
        const frame = new Uint8Array(first & TX.DP ? parts.length : Math.max(parts.length, MIN_FRAME))
        frame.set(parts)
        this.insertSums(frame, (first >>> TX.CIC) & 3)
        this.sending = { frame, descriptors, interrupt: (d0 & TX.IC) !== 0, next: at }
        const mbps = this.r(MACCR) & CR.FES ? 100 : 10
        this.txIn = ((frame.length + OVERHEAD) * 8 * this.hclk()) / (mbps * 1e6)
        return
      }
    })
  }
  private insertSums(frame: Uint8Array, mode: number) {
    const p = mode ? ipv4(frame) : null
    if (!p) return
    const put = (at: number, value: number) => ((frame[at] = value >>> 8), (frame[at + 1] = value & 0xff))
    put(24, 0)
    put(24, folded(sum16(frame, 14, 14 + p.head)))
    const at = SUM_AT[p.proto]
    if (mode === 1 || at === undefined || !p.whole) return
    put(14 + p.head + at, 0)
    const sum = payloadSum(frame, p)
    put(14 + p.head + at, p.proto === 17 && !sum ? 0xffff : sum)
  }
  private txDone() {
    const s = this.sending
    if (!s) return
    this.sending = null
    this.guarded((bus) => {
      for (const at of s.descriptors) bus.write32(at, bus.read32(at) & ~OWN & ~0xffff)
      this.txAt = s.next
      this.sent++
      this.regs[MMCTGFCR >>> 2]++
      const cr = this.r(MACCR)
      if (cr & CR.LM) this.receive(s.frame)
      else if (this.routed().tx && this.atLinkSpeed()) this.onFrame(s.frame)
      if (s.interrupt) this.flag(SR.TS)
    })
    this.transmit()
  }
  /** RMII halves its clock by FES, so a MAC set to the wrong speed sends and hears noise. */
  private atLinkSpeed() {
    const link = this.phy?.link()
    return !!link && link.mbps === (this.r(MACCR) & CR.FES ? 100 : 10)
  }

  // --- receive ---------------------------------------------------------------------------------

  /** A frame off the wire. */
  arrive(frame: Uint8Array) {
    if (this.routed().rx && this.atLinkSpeed()) this.receive(frame)
  }
  private receive(frame: Uint8Array) {
    if (!(this.r(MACCR) & CR.RE) || !this.clocks().rx || this.resetIn !== Infinity) return
    if (!this.accepts(frame) && !(this.r(MACFFR) & FFR.RA)) return
    if (this.fifoBytes + frame.length > FIFO_BYTES) return this.lose()
    this.fifo.push(frame)
    this.fifoBytes += frame.length
    this.rxStalled = false // the next frame resumes a suspended DMA, with or without a poll demand
    this.drain()
  }
  private lose() {
    this.missed++
    const at = DMAMFBOCR >>> 2
    if ((this.regs[at] & 0xffff) < 0xffff) this.regs[at]++
  }
  private accepts(frame: Uint8Array) {
    const f = this.r(MACFFR)
    if (f & FFR.PM) return true
    const group = (frame[0] & 1) !== 0
    if (frame.subarray(0, 6).every((v) => v === 255)) return !(f & FFR.BFD)
    if (group && f & FFR.PAM) return true
    const perfect = [0, 1, 2, 3].some((n) => {
      const high = this.r(MACA0HR + n * 8)
      const low = this.r(MACA0HR + n * 8 + 4)
      if (!(high & OWN) || (n && high & 0x40000000)) return false
      return frame.subarray(0, 6).every((v, i) => (n && (high >>> (24 + i)) & 1) || v === ((i < 4 ? low >>> (8 * i) : high >>> (8 * (i - 4))) & 0xff))
    })
    const hashed = () => {
      let c = 0xffffffff
      for (let i = 0; i < 6; i++) for (let b = 0; b < 8; b++) c = ((c ^ (frame[i] >>> b)) & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1) >>> 0
      c = ~c >>> 0
      let bit = 0
      for (let i = 0; i < 6; i++) bit = (bit << 1) | ((c >>> i) & 1)
      return ((this.r(bit & 32 ? MACHTHR : MACHTLR) >>> (bit & 31)) & 1) === 1
    }
    if (f & (group ? FFR.HM : FFR.HU)) return hashed() || ((f & FFR.HPF) !== 0 && perfect)
    return group ? perfect : perfect !== ((f & FFR.DAIF) !== 0)
  }

  /** Whether the checksums of an IPv4 frame hold, or null when there is nothing to check. */
  private sums(frame: Uint8Array): { header: boolean; payload: boolean; proto: number } | null {
    const p = ipv4(frame)
    if (!p) return null
    const checked = SUM_AT[p.proto] !== undefined && p.whole && !(p.proto === 17 && !u16(frame, 14 + p.head + 6))
    return { header: folded(sum16(frame, 14, 14 + p.head)) === 0, payload: !checked || payloadSum(frame, p) === 0, proto: p.proto }
  }

  private drain() {
    while (this.fifo.length && !this.rxStalled && this.r(DMAOMR) & OMR.SR) {
      const frame = this.fifo[0]
      let stored = false
      this.guarded((bus) => (stored = this.store(bus, frame)))
      if (!stored) return
      this.fifo.shift()
      this.fifoBytes -= frame.length
    }
  }

  private store(bus: Eth["memory"], frame: Uint8Array): boolean {
    const cr = this.r(MACCR)
    const enhanced = (this.r(DMABMR) & 0x80) !== 0
    const type = u16(frame, 12)
    const sums = cr & CR.IPCO ? this.sums(frame) : null
    const bad = !!sums && (!sums.header || !sums.payload)
    // DMAOMR DTCEFD clear: a frame whose only fault is its checksum is dropped.
    if (bad && !(this.r(DMAOMR) & (1 << 26))) return true
    // The FCS goes to memory with the frame unless the MAC strips it: by length (APCS) or by type (CSTF).
    const stripped = type >= 0x600 ? (cr & CR.CSTF) !== 0 : (cr & CR.APCS) !== 0
    const bytes = new Uint8Array(frame.length + (stripped ? 0 : FCS))
    bytes.set(frame)
    if (!stripped) new DataView(bytes.buffer).setUint32(frame.length, crc32(frame), true)
    // The descriptors are taken one by one; the frame starts over once the software has freed enough of them.
    const used: { at: number; d1: number; next: number }[] = []
    let at = this.rxAt
    let done = 0
    while (done < bytes.length) {
      this.regs[DMACHRDR >>> 2] = at
      if (!(bus.read32(at) & OWN) || used.some((u) => u.at === at)) {
        this.rxStalled = true
        this.lose()
        this.fifo.shift()
        this.fifoBytes -= frame.length
        this.flag(SR.RBUS)
        return false
      }
      const d1 = bus.read32(at + 4)
      const [one, two] = [bus.read32(at + 8), bus.read32(at + 12)]
      this.regs[DMACHRBAR >>> 2] = one
      for (const [to, size] of [[one, d1 & 0x1fff], [d1 & RX.RCH ? 0 : two, d1 & RX.RCH ? 0 : (d1 >>> 16) & 0x1fff]]) {
        const n = Math.min(size, bytes.length - done)
        for (let i = 0; i < n; i++) bus.write8(to + i, bytes[done + i])
        done += n
      }
      const next = this.following(at, (d1 & RX.RCH) !== 0, (d1 & RX.RER) !== 0, two, DMARDLAR)
      used.push({ at, d1, next })
      at = next
    }
    used.forEach((u, i) => {
      const last = i === used.length - 1
      let d0 = (i ? 0 : RX.FS) | (last ? RX.LS : 0)
      if (last) {
        d0 |= (bytes.length << 16) | (type >= 0x600 ? RX.FT : 0) | (type === 0x8100 ? RX.VLAN : 0) | (this.accepts(frame) ? 0 : RX.AFM)
        if (enhanced && sums) {
          d0 |= 1
          const kind = { 17: 1, 6: 2, 1: 3 }[sums.proto] ?? 0
          bus.write32(u.at + 16, 0x40 | kind | (sums.header ? 0 : 8) | (sums.payload ? 0 : 16))
        } else if (enhanced) bus.write32(u.at + 16, 0)
        else if (cr & CR.IPCO && !sums) d0 |= type >= 0x600 ? 0x81 : 0
        if (sums && !sums.header) d0 |= 0x80
        if (bad) d0 |= 0x8000
      }
      bus.write32(u.at, d0 >>> 0)
    })
    this.rxAt = at
    this.received++
    if (!(frame[0] & 1)) this.regs[MMCRGUFCR >>> 2]++
    if (!(used.at(-1)!.d1 & RX.DIC)) this.flag(SR.RS)
    return true
  }
}
