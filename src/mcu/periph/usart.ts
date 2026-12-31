/**
 * USART/UART in asynchronous mode (RM0090 §30, RM0385 §31). One shifter, two register maps:
 * the F4 ("v1": SR/DR at the top) and the F7 ("v2": ISR/ICR/RDR/TDR). The chip profile picks.
 *
 * Modelled: baud from BRR with 16× and 8× oversampling, 7 (F7)/8/9-bit words, even/odd parity
 * (read back in the word's MSB), 1/2 stop bits, the transmit holding and shift registers with
 * TXE/TC, receive with start-bit detection and one mid-bit sample, RXNE, overrun, framing and
 * parity errors, IDLE, and the interrupts for all of them. TX drives its pin; RX samples its pin.
 * On the F7 also TX and RX level inversion, data inversion, MSB first, overrun disable, the
 * reception-error DMA rule (DDRE) and character match (CMF).
 *
 * Single-wire half-duplex (HDSEL, RM0090 §30.3.10): TX and the receiver are joined inside the
 * block — the receiver samples the TX pad (the RX pad is free for other uses) and so hears its own
 * frames — and TX is released whenever no frame is going out, so another device may pull the
 * line: what 1-Wire over a USART is built on.
 *
 * Not modelled, and reported when turned on: synchronous clock output, hardware flow control
 * (CTS/RTS), LIN, IrDA, smartcard, mute mode, break characters, and on
 * the F7 TX/RX swap, auto-baud, receiver timeout, RS-485 driver enable and MSB first with
 * parity. Noise detection (NF) is not modelled. DMA requests (DMAT/DMAR) are level lines the
 * DMA polls.
 *
 * Lazy like the timers: the SoC catches the shifter up on register access, on RX pin edges
 * and at its next bit boundary; see `Clocked`.
 */
import type { AfMap } from "../chip"
import { parseAfPads, type AfPadTable } from "../pads"
import type { Clocked } from "./clocked"
import { keepBits, RegBlock, type RegDef, withWriteMasks } from "./regblock"
import type { UsartLine } from "@/sim/core-host"

export type UsartFlavour = "v1" | "v2"

export type UsartSpec = {
  name: string
  base: number
  apb: 1 | 2
  irq: number
  wakesFromStop?: boolean
}

const V1_REGS: RegDef[] = [
  { name: "SR", offset: 0x00, reset: 0x00c0, rw: 0 },
  { name: "DR", offset: 0x04, rw: 0x1ff },
  { name: "BRR", offset: 0x08, rw: 0xffff },
  { name: "CR1", offset: 0x0c, rw: 0xbfff },
  { name: "CR2", offset: 0x10, rw: 0x7fff },
  { name: "CR3", offset: 0x14, rw: 0x0fff },
  { name: "GTPR", offset: 0x18, rw: 0xffff },
]
const RM0390_USART = withWriteMasks(V1_REGS, { CR2: 0x7f6f })
const RM0390_UART = withWriteMasks(V1_REGS, { CR2: 0x706f, CR3: 0x0fcf, GTPR: 0xff })
const V2_REGS: RegDef[] = [
  { name: "CR1", offset: 0x00, rw: 0x1ffffffd },
  { name: "CR2", offset: 0x04, rw: 0xffffff70 },
  { name: "CR3", offset: 0x08, rw: 0x000effff },
  { name: "BRR", offset: 0x0c, rw: 0xffff },
  { name: "GTPR", offset: 0x10, rw: 0xffff },
  { name: "RTOR", offset: 0x14 },
  { name: "RQR", offset: 0x18, rw: 0 },
  { name: "ISR", offset: 0x1c, reset: 0x00c0, rw: 0 },
  { name: "ICR", offset: 0x20, rw: 0 },
  { name: "RDR", offset: 0x24, rw: 0 },
  { name: "TDR", offset: 0x28, rw: 0x1ff },
]
const WAKE_FROM_STOP_BITS: Record<string, number> = { CR1: 0x1fffffff, CR3: 0x00feffff }
const LPUART_BRR_BITS = 0xfffff

function registersOf(spec: UsartSpec, flavour: UsartFlavour, wakeFlag: boolean, rm0390: boolean): RegDef[] {
  if (rm0390) return spec.name.startsWith("UART") ? RM0390_UART : RM0390_USART
  if (flavour === "v1") return V1_REGS
  return V2_REGS.map((r) => {
    if (spec.name === "LPUART1" && r.name === "BRR") return { ...r, rw: LPUART_BRR_BITS }
    return (wakeFlag || spec.wakesFromStop) && r.name in WAKE_FROM_STOP_BITS ? { ...r, rw: WAKE_FROM_STOP_BITS[r.name] } : r
  })
}

// Status bits, same positions in SR (v1) and ISR (v2).
const START_SAMPLES = [3, 5, 7, 8, 9, 10]
const START_GROUP = 3
const PE = 1 << 0
const FE = 1 << 1
const NF = 1 << 2
const ORE = 1 << 3
const IDLE = 1 << 4
const RXNE = 1 << 5
const TC = 1 << 6
const TXE = 1 << 7
const CMF = 1 << 17
const WUF = 1 << 20
const CR1_UESM = 1 << 1
const CR2_ADDM7 = 1 << 4
const CR3_WUS = 3 << 20
const WAKE_START = 2 << 20
const WAKE_RXNE = 3 << 20
// CR1 bits shared by both maps (UE differs: bit 13 on v1, bit 0 on v2).
const CR1_UE_V1 = 1 << 13
const CR1_RE = 1 << 2
const CR1_TE = 1 << 3
const CR1_IDLEIE = 1 << 4
const CR1_RXNEIE = 1 << 5
const CR1_TCIE = 1 << 6
const CR1_TXEIE = 1 << 7
const CR1_PEIE = 1 << 8
const CR1_PS = 1 << 9
const CR1_PCE = 1 << 10
const CR1_M = 1 << 12
const CR1_CMIE = 1 << 14
const CR1_OVER8 = 1 << 15
const CR2_RXINV = 1 << 16
const CR2_TXINV = 1 << 17
const CR2_DATAINV = 1 << 18
const CR2_MSBFIRST = 1 << 19
const CR3_EIE = 1 << 0
const CR3_HDSEL = 1 << 3
const CR3_DMAR = 1 << 6
const CR3_DMAT = 1 << 7
const CR3_OVRDIS = 1 << 12
const CR3_DDRE = 1 << 13
const RQR_RXFRQ = 1 << 3
const RECEPTION_ERRORS = PE | FE

type ModeRegister = "CR1" | "CR2" | "CR3" | "RQR"
type UnmodelledModes = Partial<Record<ModeRegister, [bit: number, what: string][]>>
const SHARED_CR2_MODES: [number, string][] = [[1 << 11, "synchronous mode (CK)"], [1 << 14, "LIN mode"]]
const SHARED_CR3_MODES: [number, string][] = [[1 << 1, "IrDA mode"], [1 << 5, "smartcard mode"], [1 << 8, "RTS flow control"], [1 << 9, "CTS flow control"]]
const UNMODELLED_MODES: Record<UsartFlavour, UnmodelledModes> = {
  v1: {
    CR1: [[1 << 0, "break character (SBK)"], [1 << 1, "mute mode (RWU)"]],
    CR2: SHARED_CR2_MODES,
    CR3: SHARED_CR3_MODES,
  },
  v2: {
    CR1: [[1 << 1, "wake-up from Stop (UESM)"], [1 << 13, "mute mode (MME)"]],
    CR2: [...SHARED_CR2_MODES, [1 << 15, "TX/RX pin swap (SWAP)"], [1 << 20, "auto baud rate detection (ABREN)"], [1 << 23, "receiver timeout (RTOEN)"]],
    CR3: [...SHARED_CR3_MODES, [1 << 14, "RS-485 driver enable (DEM)"]],
    RQR: [[1 << 1, "break character (SBKRQ)"]],
  },
}

export class Usart extends RegBlock implements Clocked {
  readonly spec: UsartSpec
  readonly flavour: UsartFlavour
  private readonly wakeFlag: boolean

  // Status lives outside the register file: v1 reads it through SR, v2 through ISR.
  private readonly rm0390: boolean
  private statusSeen = 0
  private rxDmaLatched = false
  private preamblePending = false
  private rxParity: "none" | "even" | "odd" = "none"
  private startSamplesTaken = 0
  private startZeros = [0, 0]
  private idlePendingBeforeStart = false
  private status = TXE | TC
  private rdr = 0
  /** Transmit holding register, or -1 when empty (TXE). */
  private tdr = -1
  /** Frame in the transmit shifter as bit levels (start, data, parity, stop), and the next bit to send. */
  private txFrame: boolean[] = []
  private txBit = 0
  /** Length of the frame's last entry, the stop field, in bit times: 0.5, 1, 1.5 or 2 (CR2 STOP). */
  private txStop = 1
  /** Core cycles until the next transmit bit boundary. */
  private txDue = Infinity
  /** Receiver: -1 idle, else the index of the next bit to sample; `rxDue` cycles to its sample point. */
  private rxBit = -1
  private rxDue = Infinity
  private rxBits: boolean[] = []
  private rxPadLevel = true
  private rxIdleArmed = false

  private pclkHz = 16e6
  private hclkHz = 16e6

  /** TX pin level (null: not driven — TE or UE off). */
  onTx: (level: boolean | null, lagCycles: number) => void = () => {}
  private txLagCycles = 0
  raiseIrq: (irq: number) => void = () => {}
  sync: () => void = () => {}
  reschedule: () => void = () => {}
  /** The SoC adds/removes the block from the clocked set when it has bits in flight. */
  onActive: (on: boolean) => void = () => {}
  /** A DMA request line (TX: TXE with DMAT, RX: RXNE with DMAR) turned on. */
  onDmaRequest: (line: "tx" | "rx") => void = () => {}
  onUnsupported: (what: string) => void = () => {}
  private active = false
  private txLevel: boolean | null = null

  constructor(spec: UsartSpec, flavour: UsartFlavour, wakeFlag = false, rm0390 = false) {
    super(spec.name, spec.base, 0x400, registersOf(spec, flavour, wakeFlag, rm0390))
    this.rm0390 = rm0390
    this.wakeFlag = wakeFlag
    this.spec = spec
    this.flavour = flavour
  }

  setClock(pclkHz: number, hclkHz: number) {
    this.pclkHz = pclkHz
    this.hclkHz = hclkHz
  }

  reset() {
    super.reset()
    if (!this.txFrame) return
    this.statusSeen = 0
    this.preamblePending = this.rxDmaLatched = false
    this.status = TXE | TC
    this.rdr = 0
    this.tdr = -1
    this.txFrame = []
    this.txBit = 0
    this.txDue = Infinity
    this.rxBit = -1
    this.rxDue = Infinity
    this.rxPadLevel = true
    this.rxIdleArmed = false
    this.setActive(false)
    this.driveTx(null)
  }

  // --- configuration ------------------------------------------------------------------------

  private cr1() {
    return this.regs[(this.flavour === "v1" ? 0x0c : 0x00) >>> 2]
  }
  private cr2() {
    return this.regs[(this.flavour === "v1" ? 0x10 : 0x04) >>> 2]
  }
  private cr3() {
    return this.regs[(this.flavour === "v1" ? 0x14 : 0x08) >>> 2]
  }
  private enabled() {
    return (this.cr1() & (this.flavour === "v1" ? 1 << 13 : 1)) !== 0
  }
  /** Data bits per word: 7 (F7 M1), 8 or 9, before parity. */
  private wordBits() {
    const cr1 = this.cr1()
    if (this.flavour === "v2" && cr1 & (1 << 28)) return 7
    return cr1 & CR1_M ? 9 : 8
  }
  private parity(): "none" | "even" | "odd" {
    const cr1 = this.cr1()
    return cr1 & CR1_PCE ? (cr1 & CR1_PS ? "odd" : "even") : "none"
  }
  private stopBits() {
    const stop = (this.cr2() >>> 12) & 3
    if (this.rm0390 && this.name.startsWith("UART")) return stop & 2 ? 2 : 1
    return stop === 2 ? 2 : stop === 1 ? 0.5 : stop === 3 ? 1.5 : 1
  }
  /** Core cycles per bit from BRR; Infinity when the baud rate is not set. */
  private bitCycles() {
    const brr = this.regs[(this.flavour === "v1" ? 0x08 : 0x0c) >>> 2]
    if (this.spec.name === "LPUART1") return brr < 0x300 ? Infinity : brr * this.hclkHz / (256 * this.pclkHz)
    const over8 = (this.cr1() & CR1_OVER8) !== 0
    const div = over8 ? (brr & (this.rm0390 ? ~15 : ~7)) + ((brr & 7) << 1) : brr
    if (div < 16) return Infinity
    return (over8 ? div / 2 : div) / this.pclkHz * this.hclkHz
  }

  /**
   * The line as configured, for the PC's diagnosis: on, TE/RE, the rate from BRR and the kernel
   * clock (16× or 8× oversampling), the frame. Pads are the SoC's to add.
   */
  lineFormat(): Omit<UsartLine, "name" | "pads"> {
    const cr1 = this.cr1()
    const bitSeconds = this.bitCycles() / this.hclkHz
    return {
      enabled: this.enabled(),
      tx: (cr1 & CR1_TE) !== 0,
      rx: (cr1 & CR1_RE) !== 0,
      baud: bitSeconds ? 1 / bitSeconds : 0,
      dataBits: this.wordBits(),
      parity: this.parity(),
      stopBits: this.stopBits(),
      invert: this.flavour === "v2" && (this.cr2() & CR2_TXINV) !== 0,
    }
  }

  // --- register file ------------------------------------------------------------------------

  acceptsSubword(offset: number, _size: 1 | 2, _write: boolean, dma: boolean) {
    return dma && offset === 4
  }

  read(offset: number, size: 1 | 2 | 4): number {
    this.sync()
    return super.read(offset, size)
  }
  peek(offset: number, size: 1 | 2 | 4): number {
    this.sync()
    return super.peek(offset, size)
  }
  /** The received byte as it waits: reading DR for real clears RXNE. */
  protected peekValue(d: RegDef, current: number): number {
    if (d.name === "SR") return this.status
    return d.name === "DR" || d.name === "RDR" ? this.rdr : this.onRead(d, current)
  }
  write(offset: number, value: number, size: 1 | 2 | 4): void {
    this.sync()
    super.write(offset, value, size)
    this.reschedule()
  }

  protected onRead(d: RegDef, current: number): number {
    switch (d.name) {
      case "SR":
        this.statusSeen = this.status
        return this.status
      case "ISR":
        return this.status | (this.enabled() && this.cr1() & CR1_TE ? 1 << 21 : 0) | (this.enabled() && this.cr1() & CR1_RE ? 1 << 22 : 0) | (this.rxBit >= 0 ? 1 << 16 : 0)
      case "DR": // v1: reading DR clears RXNE (and the error flags together with a prior SR read)
      case "RDR": {
        const v = this.rdr
        if (this.rm0390 && this.dmaLevel("rx")) this.rxDmaLatched = true
        this.status &= ~RXNE
        if (d.name === "DR") {
          const cleared = this.status & (PE | FE | NF | ORE | IDLE) & (this.rm0390 ? this.statusSeen : -1)
          this.status &= ~cleared
          if (this.rm0390 && cleared & IDLE && this.rxBit === -2) this.rxBit = -1
        }
        this.statusSeen = 0
        return v
      }
      default:
        return current
    }
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    switch (d.name) {
      case "DR":
      case "TDR":
        if (this.rm0390) this.status &= ~(this.statusSeen & (PE | TC))
        this.statusSeen = 0
        this.loadTx(written & 0x1ff)
        return 0
      case "ICR": {
        const rxDmaBefore = this.dmaLevel("rx")
        this.status &= ~(written & (PE | FE | ORE | IDLE | TC | CMF | WUF))
        if (!rxDmaBefore && this.dmaLevel("rx")) this.onDmaRequest("rx")
        return 0
      }
      case "RQR":
        this.reportModes("RQR", written)
        if (written & RQR_RXFRQ) this.status &= ~RXNE
        return 0
      case "SR":
        // v1: write-zero-to-clear on RXNE and TC (the rest through the DR sequence).
        this.status &= ~(~written & (RXNE | TC))
        return 0
      case "CR1":
      case "CR2":
      case "CR3":
      case "BRR": {
        if (this.wakeFlag) {
          if (d.name === "CR3" && this.enabled()) next = keepBits(next, old, CR3_WUS)
          if (d.name === "CR1" && !(next & CR1_UESM)) this.status &= ~WUF
        }
        const msbFirstWithParity = this.msbFirstWithParity()
        this.regs[d.offset >>> 2] = next >>> 0
        if (this.rm0390) {
          if (this.cr2() & (1 << 14) || this.cr3() & 0x22) this.regs[3] &= ~CR1_OVER8
          if (d.name === "CR1") {
            next = this.cr1()
            if (!(next & CR1_UE_V1)) {
              this.txFrame = []
              this.txDue = Infinity
              this.preamblePending = false
              this.tdr = -1
            } else if (next & CR1_TE && (next & ~old & (CR1_TE | CR1_UE_V1)) && !(this.cr3() & (1 << 5))) this.preamblePending = true
          }
        }
        this.refresh(d.name === "CR1" ? next & ~old : 0)
        if (d.name !== "BRR") this.reportModes(d.name, next & ~old)
        if (!msbFirstWithParity && this.msbFirstWithParity()) this.onUnsupported(`${this.name} MSB first with parity`)
        if (d.name === "CR3") {
          if (!(next & CR3_DMAR)) this.rxDmaLatched = false
          if (this.rm0390) this.checkIrq()
          if (next & ~old & CR3_DMAT && this.status & TXE) this.onDmaRequest("tx")
          if (next & ~old & CR3_DMAR && this.dmaLevel("rx")) this.onDmaRequest("rx")
        }
        return next
      }
    }
  }

  private reportModes(register: ModeRegister, raised: number) {
    for (const [bit, what] of UNMODELLED_MODES[this.flavour][register] ?? []) if (raised & bit) this.onUnsupported(`${this.name} ${what}`)
  }
  private msbFirstWithParity() {
    return (this.cr2() & CR2_MSBFIRST) !== 0 && (this.cr1() & CR1_PCE) !== 0
  }

  /** Configuration changed: TX idle level, interrupt lines. */
  private refresh(newlyEnabled: number) {
    const cr1 = this.cr1()
    const txOn = this.enabled() && (cr1 & CR1_TE) !== 0
    if (!txOn) {
      if (!this.rm0390 || !this.txFrame.length) this.driveTx(null)
    } else if (this.txFrame.length === 0) {
      this.driveTx(this.idleTx())
      if (this.preamblePending && this.bitCycles() !== Infinity) this.startPreamble()
    }
    if (!this.enabled() || !(cr1 & CR1_RE)) {
      this.rxBit = -1
      this.rxDue = Infinity
    }
    this.updateActive()
    // Enabling an interrupt whose flag is already up raises it (level-sensitive line).
    if (newlyEnabled) this.checkIrq()
  }

  irqAsserted() {
    const cr1 = this.cr1()
    const st = this.status
    const cr3 = this.cr3()
    const errors = this.rm0390 ? (cr3 & CR3_DMAR ? FE | NF | ORE : 0) : FE | ORE
    return !!((cr1 & CR1_TXEIE && st & TXE) || (cr1 & CR1_TCIE && st & TC) || (cr1 & CR1_RXNEIE && st & (RXNE | ORE)) || (cr1 & CR1_IDLEIE && st & IDLE) || (cr1 & CR1_PEIE && st & PE) || (cr1 & CR1_CMIE && st & CMF) || (cr3 & CR3_EIE && st & errors))
  }

  private checkIrq() {
    if (this.irqAsserted()) this.raiseIrq(this.spec.irq)
  }
  private setFlag(bit: number) {
    if (this.status & bit) return
    this.status |= bit
    this.checkIrq()
    if (bit === TXE && this.cr3() & CR3_DMAT) this.onDmaRequest("tx")
    if (bit === RXNE && this.dmaLevel("rx")) this.onDmaRequest("rx")
  }

  /** Level of a DMA request line, for the DMA controller. */
  dmaLevel(line: "tx" | "rx"): boolean {
    const cr3 = this.cr3()
    if (line === "tx") return (cr3 & CR3_DMAT) !== 0 && (this.status & TXE) !== 0
    return (cr3 & CR3_DMAR) !== 0 && ((this.status & RXNE) !== 0 || this.rxDmaLatched) && !(cr3 & CR3_DDRE && this.status & RECEPTION_ERRORS)
  }

  acknowledgeRxDma() {
    this.rxDmaLatched = false
  }

  // --- transmit -----------------------------------------------------------------------------

  private loadTx(data: number) {
    if (!this.enabled() || !(this.cr1() & CR1_TE)) return
    if (!this.rm0390) this.status &= ~TC
    if (this.txFrame.length === 0) {
      this.startFrame(data)
    } else {
      this.tdr = data
      this.status &= ~TXE
    }
    this.updateActive()
  }

  private startPreamble() {
    this.preamblePending = false
    this.txFrame = [true]
    this.txBit = 0
    this.txDue = (1 + this.wordBits() + this.stopBits()) * this.bitCycles()
    this.driveTx(true)
  }

  private startFrame(data: number) {
    const bits = this.wordBits()
    const parity = this.parity()
    const dataBits = parity === "none" ? bits : bits - 1
    const cr2 = this.cr2()
    const msbFirst = (cr2 & CR2_MSBFIRST) !== 0
    const inverted = (cr2 & CR2_DATAINV) !== 0
    const frame: boolean[] = [false]
    let ones = 0
    for (let i = 0; i < dataBits; i++) {
      const b = ((data >>> (msbFirst ? dataBits - 1 - i : i)) & 1) === 1
      if (b) ones++
      frame.push(b !== inverted)
    }
    if (parity !== "none") frame.push((parity === "even" ? ones % 2 === 1 : ones % 2 === 0) !== inverted)
    // One entry for the whole stop field, held for its own length (RM0090 §30.3.2).
    frame.push(true)
    this.txStop = this.stopBits()
    this.txFrame = frame
    this.txBit = 0
    this.txDue = this.bitCycles()
    this.driveTx(frame[0])
    // The holding register is free again as soon as the shifter has taken the word. TXE is a
    // level line: the interrupt and the DMA request are re-raised even if it never dropped.
    this.tdr = -1
    this.status |= TXE
    this.checkIrq()
    if (this.cr3() & CR3_DMAT) this.onDmaRequest("tx")
  }

  /** Single-wire half-duplex: the receiver reads the TX pad (the SoC routes it), TX is released between frames. */
  get halfDuplex() {
    return (this.cr3() & CR3_HDSEL) !== 0
  }

  /** TX between frames: idle high, or released in half-duplex mode. */
  private idleTx(): boolean | null {
    return this.halfDuplex ? null : true
  }

  private driveTx(level: boolean | null) {
    const pin = level === null ? null : level !== ((this.cr2() & CR2_TXINV) !== 0)
    if (this.txLevel === pin) return
    this.txLevel = pin
    this.onTx(pin, this.txLagCycles)
  }

  // --- receive ------------------------------------------------------------------------------

  /** The RX pad changed level (the SoC calls this after syncing the block). */
  rxEdge(level: boolean) {
    if (this.rm0390) this.takeStartSamples()
    this.rxPadLevel = level
    if (!this.enabled() || !(this.cr1() & CR1_RE)) return
    if (this.startRejected()) this.abandonStart()
    if (this.rxBit < 0 && !this.rxLine()) {
      // Start bit: sample the data bits at their centres, 1.5 bit times from this edge on.
      if (this.wakeSource() === WAKE_START) this.status |= WUF
      this.idlePendingBeforeStart = this.rxBit === -2
      this.rxBit = 0
      if (this.rm0390) this.rxParity = this.parity()
      this.rxBits = []
      this.rxDue = this.bitCycles() * 1.5
      this.startSamplesTaken = 0
      this.startZeros = [0, 0]
      this.rxIdleArmed = true
      this.updateActive()
      if (this.rm0390) this.reschedule()
    }
  }

  private takeStartSamples() {
    if (this.rxBit !== 0) return
    const elapsedSixteenths = (1.5 - this.rxDue / this.bitCycles()) * 16
    while (this.startSamplesTaken < START_SAMPLES.length && START_SAMPLES[this.startSamplesTaken] - 0.5 <= elapsedSixteenths) {
      if (!this.rxLine()) this.startZeros[this.startSamplesTaken < START_GROUP ? 0 : 1]++
      this.startSamplesTaken++
    }
  }

  private startRejected() {
    if (!this.rm0390 || this.rxBit !== 0) return false
    return this.startZeros.some((zeros, group) => {
      const taken = Math.min(START_GROUP, Math.max(0, this.startSamplesTaken - group * START_GROUP))
      return zeros + START_GROUP - taken < 2
    })
  }

  private abandonStart() {
    this.rxBit = this.idlePendingBeforeStart ? -2 : -1
    this.rxDue = this.idlePendingBeforeStart ? (1 + this.wordBits() + this.stopBits()) * this.bitCycles() : Infinity
    this.updateActive()
    this.reschedule()
  }

  private wakeSource() {
    return this.wakeFlag && this.cr1() & CR1_UESM ? this.cr3() & CR3_WUS : null
  }

  private addressMatches(word: number, dataBits: number) {
    const mark = 1 << (dataBits - 1)
    const mask = this.cr2() & CR2_ADDM7 ? mark - 1 : 0xf
    return (word & mark) !== 0 && (word & mask) === ((this.cr2() >>> 24) & mask)
  }

  private rxLine() {
    return this.rxPadLevel !== ((this.cr2() & CR2_RXINV) !== 0)
  }

  private rxFrameBits() {
    const bits = this.wordBits()
    return bits + (this.stopBits() >= 1 ? 1 : 0) // parity is inside the word; one stop bit is checked
  }

  private sampleRx() {
    this.rxBits.push(this.rxLine())
    this.rxBit++
    if (this.rxBit < this.rxFrameBits()) {
      this.rxDue = this.bitCycles()
      return
    }
    const waitsForStopEnd = this.rm0390 && this.stopBits() === 2
    if (waitsForStopEnd && this.rxBit === this.rxFrameBits()) {
      this.rxDue = this.bitCycles() / 2
      return
    }
    // Frame complete: unpack.
    const bits = this.wordBits()
    const parity = this.rm0390 ? this.rxParity : this.parity()
    const dataBits = parity === "none" ? bits : bits - 1
    const cr2 = this.cr2()
    const cr3 = this.cr3()
    const msbFirst = (cr2 & CR2_MSBFIRST) !== 0
    const inverted = (cr2 & CR2_DATAINV) !== 0
    let word = 0
    let ones = 0
    for (let i = 0; i < dataBits; i++) {
      if (this.rxBits[i] !== inverted) {
        word |= 1 << (msbFirst ? dataBits - 1 - i : i)
        ones++
      }
    }
    let flags = 0
    if (parity !== "none") {
      if (this.rxBits[dataBits] !== inverted) {
        word |= 1 << dataBits
        ones++
      }
      if ((parity === "even" && ones % 2 !== 0) || (parity === "odd" && ones % 2 !== 1)) flags |= PE
    }
    if (this.stopBits() >= 1 && !this.rxBits[bits]) flags |= FE
    const withheldFromDma = this.flavour === "v2" && (flags & RECEPTION_ERRORS) !== 0 && (cr3 & CR3_DMAR) !== 0 && !(cr3 & CR3_DDRE)
    if (!(this.status & RXNE) || cr3 & CR3_OVRDIS) this.rdr = word
    else if (!withheldFromDma) flags = (this.rm0390 ? flags & ~FE : flags) | ORE
    if (this.flavour === "v2" && (word & 0xff) === cr2 >>> 24) flags |= CMF
    this.rxBit = -1
    this.rxDue = Infinity
    // IDLE is flagged when the line stays high for an idle frame, "an entire frame of 1s"
    // (start + word + stop field), after this frame's stop field ends (RM0090 §30.3.3). From this
    // last sample point (the middle of the first stop bit, or of the last word bit with 0.5 stop
    // bits) the stop field still runs to 1 + bits + stop bit times after the start edge.
    const frame = 1 + bits + this.stopBits()
    this.rxDue = this.rxIdleArmed ? this.bitCycles() * (frame - ((waitsForStopEnd ? 1 : 0.5) + this.rxFrameBits()) + frame) : Infinity
    this.rxBit = -2
    this.status |= flags
    const wake = this.wakeSource()
    if ((wake === WAKE_RXNE && !withheldFromDma && !(this.status & RXNE)) || (wake === 0 && this.addressMatches(word, dataBits))) this.status |= WUF
    if (!withheldFromDma) this.setFlag(RXNE)
    if (flags) this.checkIrq()
    this.updateActive()
  }

  // --- clocking -----------------------------------------------------------------------------

  private updateActive() {
    const on = this.txFrame.length > 0 || this.rxBit !== -1
    this.setActive(on)
  }
  private setActive(on: boolean) {
    if (on === this.active) return
    this.active = on
    this.onActive(on)
  }

  tick(cycles: number) {
    if (this.txFrame.length) {
      this.txDue -= cycles
      while (this.txFrame.length && this.txDue <= 0) {
        this.txLagCycles = -this.txDue
        this.txBit++
        if (this.txBit < this.txFrame.length) {
          this.driveTx(this.txFrame[this.txBit])
          this.txDue += this.bitCycles() * (this.txBit === this.txFrame.length - 1 ? this.txStop : 1)
        } else {
          // Last stop bit done: next word or transmission complete.
          const carry = this.txDue
          this.txFrame = []
          if (this.preamblePending && this.cr1() & CR1_TE) {
            this.startPreamble()
            this.txDue += carry
          } else if (this.tdr >= 0 && (!this.rm0390 || this.cr1() & CR1_TE)) {
            this.startFrame(this.tdr)
            this.txDue += carry
          } else {
            this.txDue = Infinity
            this.driveTx(this.rm0390 && !(this.cr1() & CR1_TE) ? null : this.idleTx())
            this.setFlag(TC)
          }
        }
      }
    }
    this.txLagCycles = 0
    if (this.rxBit !== -1) {
      this.rxDue -= cycles
      while (this.rxBit !== -1 && this.rxDue <= 0) {
        if (this.rxBit === -2) {
          // Idle line after a frame.
          this.rxBit = -1
          this.rxDue = Infinity
          if (this.rxLine()) this.setFlag(IDLE)
        } else {
          const carry = this.rxDue
          this.takeStartSamples()
          if (this.startRejected()) this.abandonStart()
          else this.sampleRx()
          if (this.rxBit !== -1 && this.rxDue !== Infinity) this.rxDue += carry
        }
      }
    }
    this.updateActive()
  }

  cyclesUntilEvent(): number {
    const d = Math.min(this.txFrame.length ? this.txDue : Infinity, this.rxBit !== -1 ? this.rxDue : Infinity)
    return d === Infinity ? Infinity : Math.max(1, Math.ceil(d))
  }
}

// --- the STM32F4/F7 USART set ------------------------------------------------------------

export const USART_SPECS: UsartSpec[] = [
  { name: "USART1", base: 0x40011000, apb: 2, irq: 37 },
  { name: "USART2", base: 0x40004400, apb: 1, irq: 38 },
  { name: "USART3", base: 0x40004800, apb: 1, irq: 39 },
  { name: "UART4", base: 0x40004c00, apb: 1, irq: 52 },
  { name: "UART5", base: 0x40005000, apb: 1, irq: 53 },
  { name: "USART6", base: 0x40011400, apb: 2, irq: 71 },
  { name: "UART7", base: 0x40007800, apb: 1, irq: 82 },
  { name: "UART8", base: 0x40007c00, apb: 1, irq: 83 },
]

export const L4_USART_SPECS: UsartSpec[] = [
  { ...USART_SPECS[0], base: 0x40013800, wakesFromStop: true },
  ...USART_SPECS.slice(1, 5).map((spec) => ({ ...spec, wakesFromStop: true })),
  { name: "LPUART1", base: 0x40008000, apb: 1, irq: 70, wakesFromStop: true },
]

export type UsartPad = { port: number; pin: number; af: number; dir: "tx" | "rx" }

/** TX/RX pads (DS9405 Table 12 / DS10916 Rev 5 Table 12 / DS8626 Rev 12 Table 9, the same on all three; the Nucleo-144 header map agrees). */
const PADS: Record<string, string> = {
  USART1: "TX PA9 PB6; RX PA10 PB7 @7",
  USART2: "TX PA2 PD5; RX PA3 PD6 @7",
  USART3: "TX PB10 PC10 PD8; RX PB11 PC11 PD9 @7",
  UART4: "TX PA0 PC10; RX PA1 PC11 @8",
  UART5: "TX PC12; RX PD2 @8",
  USART6: "TX PC6 PG14; RX PC7 PG9 @8",
  UART7: "TX PE8 PF7; RX PE7 PF6 @8",
  UART8: "TX PE1; RX PE0 @8",
}

/**
 * F411 (DS10314 Rev 8 Table 9, the UFQFPN48 pads): USART1 also on PA15/PB3, USART6 on PA11/PA12 (PC6/PC7 are
 * not bonded on the 48-pin package).
 */
const DS10314_REV8_PADS: Record<string, string> = {
  USART1: "TX PA9 PB6 PA15; RX PA10 PB7 PB3 @7",
  USART2: "TX PA2; RX PA3 @7",
  USART6: "TX PA11; RX PA12 @8",
}

/** F401 (DS9716 Rev 11 / DS10086 Rev 5 Table 9, UFQFPN48 pads): USART6 on PA11/PA12, no USART1 on PA15/PB3. */
const DS10086_REV5_PADS: Record<string, string> = {
  USART1: "TX PA9 PB6; RX PA10 PB7 @7",
  USART2: "TX PA2; RX PA3 @7",
  USART6: "TX PA11; RX PA12 @8",
}

const L4_PADS: Record<string, string> = {
  USART1: PADS.USART1,
  USART2: "TX PA2; RX PA3 @7",
  USART3: "TX PB10 PC4 PC10; RX PB11 PC5 PC11 @7",
  UART4: PADS.UART4,
  UART5: PADS.UART5,
  LPUART1: "TX PB11 PC1; RX PB10 PC0 @8",
}

const DS11532_REV9_PADS: AfPadTable = {
  ...PADS,
  USART1: [PADS.USART1, "TX PB14; RX PB15 @4"],
  UART4: [PADS.UART4, "TX PA12@6 PD1; RX PA11@6 PD0 @8"],
  UART5: [PADS.UART5, "TX PB6@1 PB9@7 PB13; RX PB5@1 PB8@7 PB12 @8"],
  UART7: [PADS.UART7, "TX PA15 PB4; RX PA8 PB3 @12"],
}

const BY_MAP: Record<AfMap, AfPadTable> = { l4: L4_PADS, f40x: PADS, f401: DS10086_REV5_PADS, f411: DS10314_REV8_PADS, f42x: PADS, f446: { ...PADS, USART3: [PADS.USART3, "RX PC5 @7"] }, f74x: PADS, f76x: DS11532_REV9_PADS }

export function usartPads(name: string, map?: AfMap): UsartPad[] {
  return parseAfPads((map ? BY_MAP[map] : PADS)[name], map).map(({ tag, ...pad }) => ({ ...pad, dir: tag === "TX" ? "tx" : "rx" }))
}
