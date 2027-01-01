/**
 * I²C (RM0090 §27, RM0385 §30) in master mode. One bit engine under two register maps: the
 * F4 ("v1": CR1 START/STOP/ACK/POS, SR1/SR2 with the read-to-clear sequences, CCR timing)
 * and the F7 ("v2": CR2 with SADD/NBYTES/AUTOEND/RELOAD, ISR/ICR, TXDR/RXDR, TIMINGR).
 *
 * Modelled: START/repeated START/STOP, 7-bit addressing, byte transmit and receive with
 * ACK/NACK, SCL from the timing registers with the master waiting for SCL to actually rise
 * (so a stretching slave — or a missing pull-up — holds it, as it does on the bench), the
 * v1 clock stretching on BTF/ADDR and the v2 stretching on TC/TCR, the flags and interrupts
 * a polling or interrupt-driven driver looks at.
 *
 * Not modelled (reported through `onUnsupported`): slave mode of the MCU itself, 10-bit
 * addresses, SMBus/PEC, DMA, general call, the v1 dual address.
 *
 * SCL/SDA are open-drain: the block drives low or releases; the resolved bus level comes
 * back in through `pinEdge`, which also lets it see a slave holding SDA low for ACK.
 */
import type { AfMap } from "../chip"
import { parseAfPads, type AfPadTable } from "../pads"
import type { Clocked } from "./clocked"
import { keepBits, RegBlock, type RegDef, withWriteMasks } from "./regblock"

export type I2cFlavour = "v1" | "v2"

export type I2cSpec = {
  name: string
  base: number
  irqEvent: number
  irqError: number
}

export type I2cLine = "SCL" | "SDA"

const V1_REGS: RegDef[] = [
  { name: "CR1", offset: 0x00, rw: 0xffff },
  { name: "CR2", offset: 0x04, rw: 0x1fff },
  { name: "OAR1", offset: 0x08, rw: 0xfcff },
  { name: "OAR2", offset: 0x0c, rw: 0xff },
  { name: "DR", offset: 0x10, rw: 0xff },
  { name: "SR1", offset: 0x14, rw: 0 },
  { name: "SR2", offset: 0x18, rw: 0 },
  { name: "CCR", offset: 0x1c, rw: 0xcfff },
  { name: "TRISE", offset: 0x20, reset: 2, rw: 0x3f },
  { name: "FLTR", offset: 0x24, rw: 0x1f },
]
const RM0390_REGS = withWriteMasks(V1_REGS, { CR1: 0xbffb, CR2: 0x1f3f, OAR1: 0xc3ff })
const V2_REGS: RegDef[] = [
  { name: "CR1", offset: 0x00 },
  { name: "CR2", offset: 0x04, rw: 0x07ffffff },
  { name: "OAR1", offset: 0x08, rw: 0x87ff },
  { name: "OAR2", offset: 0x0c, rw: 0x87fe },
  { name: "TIMINGR", offset: 0x10, rw: 0xf0ffffff },
  { name: "TIMEOUTR", offset: 0x14, rw: 0x8fff9fff },
  { name: "ISR", offset: 0x18, reset: 1, rw: 0 },
  { name: "ICR", offset: 0x1c, rw: 0 },
  { name: "PECR", offset: 0x20, rw: 0 },
  { name: "RXDR", offset: 0x24, rw: 0 },
  { name: "TXDR", offset: 0x28, rw: 0xff },
]

// v1 bits
const V1_CR1_PE = 1 << 0
const V1_CR1_SMBUS = 1 << 1
const V1_CR1_ENGC = 1 << 6
const V1_CR1_START = 1 << 8
const V1_CR1_STOP = 1 << 9
const V1_CR1_ACK = 1 << 10
const V1_CR1_POS = 1 << 11
const V1_CR1_SWRST = 1 << 15
const V1_CR2_ITERREN = 1 << 8
const V1_CR2_ITEVTEN = 1 << 9
const V1_CR2_ITBUFEN = 1 << 10
const V1_CR2_DMAEN = 1 << 11
const V1_CR2_LAST = 1 << 12
const DR_OFFSET = 0x10
const SR1_SB = 1 << 0
const SR1_ADDR = 1 << 1
const SR1_BTF = 1 << 2
const SR1_STOPF = 1 << 4
const SR1_RXNE = 1 << 6
const SR1_TXE = 1 << 7
const SR1_BERR = 1 << 8
const SR1_ARLO = 1 << 9
const SR1_AF = 1 << 10
const SR1_OVR = 1 << 11
const SR2_MSL = 1 << 0
const SR2_BUSY = 1 << 1
const SR2_TRA = 1 << 2
// v2 bits
const V2_CR1_PE = 1 << 0
const V2_CR1_TXIE = 1 << 1
const V2_CR1_RXIE = 1 << 2
const V2_CR1_NACKIE = 1 << 4
const V2_CR1_STOPIE = 1 << 5
const V2_CR1_TCIE = 1 << 6
const V2_CR1_ERRIE = 1 << 7
const V2_CR1_DMA = (1 << 14) | (1 << 15)
const V2_CR1_SMBUS = (1 << 20) | (1 << 21) | (1 << 22) | (1 << 23)
const V2_CR1_ANFOFF = 1 << 12
const SYNCHRONISER_CYCLES = 2
const V2_CR2_RD_WRN = 1 << 10
const V2_CR2_ADD10 = 1 << 11
const V2_CR2_START = 1 << 13
const V2_CR2_STOP = 1 << 14
const V2_CR2_NACK = 1 << 15
const V2_CR2_RELOAD = 1 << 24
const V2_CR2_AUTOEND = 1 << 25
const V2_CR2_PECBYTE = 1 << 26
const ISR_TXE = 1 << 0
const ISR_TXIS = 1 << 1
const ISR_RXNE = 1 << 2
const ISR_NACKF = 1 << 4
const ISR_STOPF = 1 << 5
const ISR_TC = 1 << 6
const ISR_TCR = 1 << 7
const ISR_BERR = 1 << 8
const ISR_ARLO = 1 << 9
const ISR_OVR = 1 << 10
const ISR_BUSY = 1 << 15

/** What the bit engine is doing. */
type Op =
  | { kind: "start"; repeated: boolean }
  | { kind: "byte"; dir: "tx" | "rx"; data: number; bit: number; ack: boolean }
  | { kind: "stop" }

export class I2c extends RegBlock implements Clocked {
  readonly spec: I2cSpec
  readonly flavour: I2cFlavour

  // --- bit engine ---
  private op: Op | null = null
  /** The next micro-step and core cycles until it; `awaitScl` runs instead when SCL rises. */
  private next: (() => void) | null = null
  private due = Infinity
  private awaitScl: (() => void) | null = null
  private sclOut = true
  private sdaOut = true
  private sclIn = true
  private sdaIn = true
  /** Bus owned (between START and STOP). */
  private busy = false
  /**
   * The bus is in use, whoever uses it. v1 (RM0090 §27.6.7 SR2.BUSY): set on detecting SDA or SCL
   * low, cleared on detecting a STOP — so a slave stuck holding SDA keeps it set. v2 (RM0385
   * §30.7.7 ISR.BUSY): set on a START, cleared on a STOP.
   */
  private lineBusy = false
  private transmitter = false
  private pclkHz = 16e6
  private hclkHz = 16e6

  // --- v1 state ---
  private sr1 = 0
  private dr = -1
  private drData = 0
  /** Byte received and waiting while DR is still full (SCL stretched). */
  private held = -1
  private readonly rm0390: boolean
  private startArmed = false
  private addrArmed = false
  private stopfArmed = false
  /** ACK to send for the next received byte when POS is set. */
  private ackNext = true
  private nackAfterNextDmaByte = false
  private pendingStart = false
  private pendingStop = false

  // --- v2 state ---
  private isr = ISR_TXE
  private txdr = -1
  private rxdr = 0
  private nbytesLeft = 0
  private rxnePending = -1

  onOut: (line: I2cLine, level: boolean) => void = () => {}
  raiseIrq: (irq: number) => void = () => {}
  sync: () => void = () => {}
  reschedule: () => void = () => {}
  onActive: (on: boolean) => void = () => {}
  onUnsupported: (what: string) => void = () => {}
  private active = false
  private readonly timingLock: boolean
  private readonly analogFilterSeconds: readonly [min: number, max: number]

  /** `noiseFilter` false: no I2C_FLTR, as on F405/F407 (RM0090 §27.6.10: "F42xxx and F43xxx only"). */
  constructor(spec: I2cSpec, flavour: I2cFlavour, noiseFilter = true, analogFilterSeconds: readonly [min: number, max: number] = [0, 0], timingLock = false, rm0390 = false) {
    const regs = flavour === "v2" ? V2_REGS : rm0390 ? RM0390_REGS : V1_REGS
    super(spec.name, spec.base, 0x400, noiseFilter ? regs : regs.filter((d) => d.name !== "FLTR"))
    this.spec = spec
    this.flavour = flavour
    this.analogFilterSeconds = analogFilterSeconds
    this.timingLock = timingLock
    this.rm0390 = rm0390
  }

  setClock(pclkHz: number, hclkHz: number) {
    this.pclkHz = pclkHz
    this.hclkHz = hclkHz
  }

  reset() {
    super.reset()
    if (this.sclOut === undefined) return // called from the base constructor, before our fields exist
    this.op = null
    this.next = null
    this.awaitScl = null
    this.due = Infinity
    this.busy = false
    this.lineBusy = false
    this.transmitter = false
    this.sr1 = 0
    this.dr = -1
    this.held = -1
    this.startArmed = this.addrArmed = this.stopfArmed = false
    this.ackNext = true
    this.pendingStart = this.pendingStop = this.nackAfterNextDmaByte = false
    this.isr = ISR_TXE
    this.txdr = -1
    this.rxdr = 0
    this.nbytesLeft = 0
    this.rxnePending = -1
    this.drive("SCL", true)
    this.drive("SDA", true)
    this.setActive(false)
  }

  // --- configuration ------------------------------------------------------------------------

  private enabled() {
    return (this.regs[0] & 1) !== 0
  }
  /** PE set: the block owns the pads switched to it (the field's "Watch bus" offers it, B11). */
  get on() {
    return this.enabled()
  }
  /** SCL low and high periods in core cycles. */
  private timing(): { low: number; high: number } {
    const scale = this.hclkHz / this.pclkHz
    if (this.flavour === "v1") {
      const ccr = this.regs[0x1c >>> 2]
      const div = Math.max(1, ccr & 0xfff)
      if (ccr & 0x8000) {
        // Fast mode, RM0090 §27.6.8: DUTY=0 Tlow:Thigh = 2:1; DUTY=1 Tlow = 16 × CCR, Thigh = 9 × CCR.
        return ccr & 0x4000 ? { low: 16 * div * scale, high: 9 * div * scale } : { low: 2 * div * scale, high: div * scale }
      }
      return { low: div * scale, high: div * scale }
    }
    const t = this.regs[0x10 >>> 2]
    const presc = ((t >>> 28) & 0xf) + 1
    const scll = (t & 0xff) + 1
    const sclh = ((t >>> 8) & 0xff) + 1
    const sync = this.edgeDetectionCycles() * scale
    return { low: presc * scll * scale + sync, high: presc * sclh * scale + sync }
  }
  private edgeDetectionCycles(): number {
    const cr1 = this.regs[0]
    const [shortest, longest] = this.analogFilterSeconds
    const analogFilter = cr1 & V2_CR1_ANFOFF ? 0 : ((shortest + longest) / 2) * this.pclkHz
    const digitalFilter = (cr1 >>> 8) & 0xf
    const firstSampleAfterFilter = Math.floor(analogFilter) + 1
    return firstSampleAfterFilter + digitalFilter + SYNCHRONISER_CYCLES
  }

  // --- register file ------------------------------------------------------------------------

  acceptsSubword(offset: number, size: 1 | 2) {
    return size === 2 || (this.flavour === "v1" && offset === DR_OFFSET)
  }

  read(offset: number, size: 1 | 2 | 4): number {
    this.sync()
    const v = super.read(offset, size)
    this.reschedule()
    return v
  }
  peek(offset: number, size: 1 | 2 | 4): number {
    this.sync()
    return super.peek(offset, size)
  }
  /** The flags and data as they stand: the SR1-then-SR2 and DR reads that clear them are the firmware's to make. */
  protected peekValue(d: RegDef, current: number): number {
    switch (d.name) {
      case "SR1":
        return this.sr1
      case "SR2":
        return this.sr2()
      case "DR":
        return this.drData
      case "RXDR":
        return this.rxdr
      default:
        return this.onRead(d, current)
    }
  }
  write(offset: number, value: number, size: 1 | 2 | 4): void {
    this.sync()
    super.write(offset, value, size)
    this.reschedule()
  }

  protected onRead(d: RegDef, current: number): number {
    switch (d.name) {
      case "SR1":
        if (this.rm0390 && this.sr1 & SR1_SB) this.startArmed = true
        if (this.rm0390 || this.sr1 & SR1_ADDR) this.addrArmed = true
        if (this.sr1 & SR1_STOPF) this.stopfArmed = true
        return this.sr1
      case "SR2": {
        if (this.addrArmed && this.sr1 & SR1_ADDR) {
          this.sr1 &= ~SR1_ADDR
          this.afterAddrCleared()
        }
        this.addrArmed = false
        return this.sr2()
      }
      case "DR": {
        const v = this.drData
        if (this.sr1 & SR1_RXNE) this.v1DrRead()
        else if (this.rm0390) this.sr1 &= ~SR1_BTF
        return v
      }
      case "ISR":
        return this.isr | (this.busy || this.lineBusy ? ISR_BUSY : 0)
      case "RXDR": {
        const v = this.rxdr
        if (this.isr & ISR_RXNE) this.v2RxdrRead()
        return v
      }
      default:
        return current
    }
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    if (this.rm0390 && this.regs[0] & V1_CR1_SWRST && d.name !== "CR1") return old
    if (this.flavour === "v1") return this.v1Write(d, next, old, written)
    return this.v2Write(d, next, old, written)
  }

  // --- v1 front-end -------------------------------------------------------------------------

  private v1Write(d: RegDef, next: number, old: number, written: number): number | void {
    switch (d.name) {
      case "CR1": {
        if (written & V1_CR1_SWRST) {
          this.reset()
          if (this.rm0390) this.lineBusy = !this.sclIn || !this.sdaIn
          return this.rm0390 ? V1_CR1_SWRST : 0
        }
        if (next & V1_CR1_SMBUS && !(old & V1_CR1_SMBUS)) this.onUnsupported(`${this.name} SMBus`)
        if (next & V1_CR1_ENGC && !(old & V1_CR1_ENGC)) this.onUnsupported(`${this.name} general call`)
        if (this.stopfArmed) {
          this.sr1 &= ~SR1_STOPF
          this.stopfArmed = false
        }
        // START and STOP are requests: they read back as set until acted on.
        const value = (next & ~(V1_CR1_START | V1_CR1_STOP)) >>> 0
        this.regs[0] = value | (this.pendingStart ? V1_CR1_START : 0) | (this.stopStanding() ? V1_CR1_STOP : 0)
        if (!(next & V1_CR1_PE)) {
          if (old & V1_CR1_PE) this.abort()
          if (this.rm0390) this.regs[0] &= ~0x3c00
          return this.regs[0]
        }
        if (written & V1_CR1_START && !this.pendingStart) {
          this.pendingStart = true
          this.regs[0] |= V1_CR1_START
          this.kick()
        }
        if (written & V1_CR1_STOP && !this.stopStanding()) {
          this.pendingStop = true
          this.regs[0] |= V1_CR1_STOP
          this.kick()
        }
        return this.regs[0]
      }
      case "CR2":
        this.regs[1] = next
        if (!(next & V1_CR2_LAST)) this.nackAfterNextDmaByte = false
        this.v1CheckIrq()
        return
      case "OAR1":
        if (next & (1 << 15)) this.onUnsupported(`${this.name} 10-bit addressing`)
        if (next & 0xfe) this.onUnsupported(`${this.name} slave mode (own address)`)
        return
      case "SR1":
        // Write-zero-to-clear error flags.
        this.sr1 &= ~(~written & (SR1_BERR | SR1_ARLO | SR1_AF | SR1_OVR))
        return 0
      case "DR":
        this.v1DrWrite(written & 0xff)
        return 0
    }
  }

  v1IrqAsserted(irq: number) {
    const cr2 = this.regs[1]
    const sr1 = this.sr1
    if (irq === this.spec.irqEvent) return !!(cr2 & V1_CR2_ITEVTEN && (sr1 & (SR1_SB | SR1_ADDR | SR1_BTF | SR1_STOPF) || (cr2 & V1_CR2_ITBUFEN && sr1 & (SR1_TXE | SR1_RXNE))))
    return irq === this.spec.irqError && !!(cr2 & V1_CR2_ITERREN && sr1 & (SR1_BERR | SR1_ARLO | SR1_AF | SR1_OVR))
  }

  private v1CheckIrq() {
    if (this.flavour !== "v1") return
    if (this.v1IrqAsserted(this.spec.irqEvent)) this.raiseIrq(this.spec.irqEvent)
    if (this.v1IrqAsserted(this.spec.irqError)) this.raiseIrq(this.spec.irqError)
    this.requestDma()
  }
  private v1Set(bits: number) {
    const before = this.sr1
    this.sr1 |= bits
    if (this.sr1 !== before) this.v1CheckIrq()
  }

  private v1DrWrite(byte: number) {
    if (!this.enabled()) return
    this.sr1 &= ~SR1_BTF
    if (this.sr1 & SR1_SB) {
      if (this.rm0390 && !this.startArmed) return
      this.startArmed = false
      // Address after START: bit 0 picks the direction.
      this.sr1 &= ~SR1_SB
      if (this.rm0390) this.dr = -1
      this.transmitter = (byte & 1) === 0
      this.startByte("tx", byte, true)
      return
    }
    if (!this.busy) return
    // Data byte: the shifter takes it now if idle (stretched or between bytes), else it waits in DR.
    if (this.op === null && this.transmitter) {
      this.sr1 |= SR1_TXE
      this.startByte("tx", byte)
    } else {
      this.dr = byte
      this.sr1 &= ~SR1_TXE
    }
  }

  private v1DrRead() {
    this.sr1 &= ~(SR1_RXNE | SR1_BTF)
    if (this.held >= 0) {
      // The byte the shifter was holding moves into DR; clocking resumes.
      this.drData = this.held
      this.held = -1
      this.sr1 |= SR1_RXNE
      this.resumeRx()
    }
    this.v1CheckIrq()
  }

  /** ADDR cleared: the transfer proper begins (v1). */
  private afterAddrCleared() {
    if (this.transmitter) {
      if (this.dr >= 0) {
        const b = this.dr
        this.dr = -1
        this.sr1 |= SR1_TXE
        this.startByte("tx", b)
      } else this.sr1 |= SR1_TXE
      this.v1CheckIrq()
    } else {
      this.ackNext = (this.regs[0] & V1_CR1_ACK) !== 0
      this.startByte("rx", 0)
    }
  }

  private sr2() {
    return (this.busy || this.lineBusy ? SR2_BUSY : 0) | (this.busy ? SR2_MSL : 0) | (this.transmitter && this.busy ? SR2_TRA : 0)
  }

  private stopStanding() {
    return this.pendingStop || (this.rm0390 && this.op?.kind === "stop")
  }

  private clearRequest(bit: number) {
    if (this.flavour === "v1") this.regs[0] &= ~bit
  }
  /** Something was requested while the engine is idle: START, STOP, or data. */
  private kick() {
    if (this.op !== null || !this.enabled()) return
    if (this.pendingStop && this.busy) {
      this.pendingStop = false
      if (!this.rm0390) this.clearRequest(V1_CR1_STOP)
      this.beginOp({ kind: "stop" })
      return
    }
    if (this.pendingStart) {
      // A START while the address is still awaited makes no sense; it waits for the byte.
      if (this.flavour === "v1" && this.sr1 & SR1_SB) return
      // A first START waits for the bus to be free (RM0090 §27.3.3, RM0385 §30.4.8): a slave
      // stuck holding SDA low keeps it waiting, and HAL times out with HAL_BUSY.
      if (!this.busy && this.lineBusy) return
      this.pendingStart = false
      this.clearRequest(V1_CR1_START)
      this.beginOp({ kind: "start", repeated: this.busy })
    }
  }

  // --- v2 front-end -------------------------------------------------------------------------

  private v2Write(d: RegDef, next: number, old: number, written: number): number | void {
    switch (d.name) {
      case "TIMINGR":
        return this.timingLock && this.enabled() ? old : next
      case "CR1":
        if (this.timingLock && old & V2_CR1_PE) next = keepBits(next, old, V2_CR1_ANFOFF | (15 << 8))
        if (!this.onDmaRequest && next & V2_CR1_DMA && !(old & V2_CR1_DMA)) this.onUnsupported(`${this.name} DMA`)
        if (next & V2_CR1_SMBUS && !(old & V2_CR1_SMBUS)) this.onUnsupported(`${this.name} SMBus`)
        this.regs[0] = next
        if (!(next & V2_CR1_PE) && old & V2_CR1_PE) {
          this.abort()
          this.isr = ISR_TXE
        }
        this.v2CheckIrq()
        return next
      case "CR2": {
        if (next & V2_CR2_ADD10 && !(old & V2_CR2_ADD10)) this.onUnsupported(`${this.name} 10-bit addressing`)
        if (next & V2_CR2_PECBYTE) this.onUnsupported(`${this.name} PEC`)
        this.regs[1] = (next & ~(V2_CR2_START | V2_CR2_STOP)) >>> 0
        if (!this.enabled()) return this.regs[1]
        const nbytes = (written >>> 16) & 0xff
        if (this.isr & ISR_TCR && nbytes && !(written & (V2_CR2_START | V2_CR2_STOP))) this.v2Reload(nbytes)
        if (written & V2_CR2_START) {
          this.nbytesLeft = nbytes
          this.transmitter = (next & V2_CR2_RD_WRN) === 0
          this.isr &= ~(ISR_TC | ISR_TCR)
          this.pendingStart = true
          this.regs[1] |= V2_CR2_START
          this.kick()
        }
        if (written & V2_CR2_STOP && this.busy) {
          this.isr &= ~(ISR_TC | ISR_TCR)
          this.pendingStop = true
          this.regs[1] |= V2_CR2_STOP
          this.kick()
        }
        return this.regs[1]
      }
      case "OAR1":
        if (next & (1 << 15)) this.onUnsupported(`${this.name} slave mode (own address)`)
        return
      case "ICR":
        this.isr &= ~(written & (ISR_NACKF | ISR_STOPF | ISR_BERR | ISR_ARLO | ISR_OVR))
        return 0
      case "TXDR":
        this.v2TxdrWrite(written & 0xff)
        return 0
    }
  }

  onDmaRequest?: (line: "TX" | "RX") => void
  dmaLevel(line: "TX" | "RX") {
    const tx = line === "TX"
    if (this.flavour === "v1") {
      if (!(this.regs[1] & V1_CR2_DMAEN) || this.sr1 & (SR1_SB | SR1_ADDR)) return false
      return tx ? this.busy && this.transmitter && !!(this.sr1 & SR1_TXE) : !!(this.sr1 & SR1_RXNE)
    }
    return !!(this.regs[0] & (tx ? 1 << 14 : 1 << 15)) && !!(this.isr & (tx ? ISR_TXIS : ISR_RXNE))
  }

  private requestDma() {
    if (this.dmaLevel("TX")) this.onDmaRequest?.("TX")
    if (this.dmaLevel("RX")) this.onDmaRequest?.("RX")
  }
  /** EOT_1: the stream has moved the last but one byte (RM0090 §27.3.7, RM0390 §24.3.8). */
  dmaLastButOneReceived() {
    this.nackAfterNextDmaByte = !!(this.regs[1] & V1_CR2_LAST)
  }

  private v2CheckIrq() {
    if (this.flavour !== "v2") return
    const cr1 = this.regs[0]
    const isr = this.isr
    this.requestDma()
    if ((cr1 & V2_CR1_TXIE && isr & ISR_TXIS) || (cr1 & V2_CR1_RXIE && isr & ISR_RXNE) || (cr1 & V2_CR1_NACKIE && isr & ISR_NACKF) || (cr1 & V2_CR1_STOPIE && isr & ISR_STOPF) || (cr1 & V2_CR1_TCIE && isr & (ISR_TC | ISR_TCR)))
      this.raiseIrq(this.spec.irqEvent)
    if (cr1 & V2_CR1_ERRIE && isr & (ISR_BERR | ISR_ARLO | ISR_OVR)) this.raiseIrq(this.spec.irqError)
  }
  private v2Set(bits: number) {
    const before = this.isr
    this.isr |= bits
    if (this.isr !== before) this.v2CheckIrq()
  }

  private v2TxdrWrite(byte: number) {
    this.isr &= ~(ISR_TXE | ISR_TXIS)
    if (this.op === null && this.busy && this.transmitter && this.nbytesLeft > 0 && !(this.isr & (ISR_TC | ISR_TCR))) {
      this.isr |= ISR_TXE
      this.startByte("tx", byte)
    } else this.txdr = byte
  }

  private v2RxdrRead() {
    this.isr &= ~ISR_RXNE
    if (this.rxnePending >= 0) {
      this.rxdr = this.rxnePending
      this.rxnePending = -1
      this.isr |= ISR_RXNE
    } else if (this.held >= 0) {
      this.rxdr = this.held
      this.held = -1
      this.isr |= ISR_RXNE
      this.resumeRx()
    }
    this.v2CheckIrq()
  }

  /** v2: the address was acknowledged, or a data byte finished: what next? */
  private v2Continue() {
    if (this.nbytesLeft === 0) {
      const cr2 = this.regs[1]
      if (cr2 & V2_CR2_RELOAD) {
        this.v2Set(ISR_TCR)
      } else if (cr2 & V2_CR2_AUTOEND) {
        this.beginOp({ kind: "stop" })
      } else {
        this.v2Set(ISR_TC)
      }
      return
    }
    if (this.transmitter) {
      if (this.txdr >= 0) {
        const b = this.txdr
        this.txdr = -1
        this.isr |= ISR_TXE
        this.startByte("tx", b)
      } else {
        this.v2Set(ISR_TXIS | ISR_TXE)
      }
    } else this.startByte("rx", 0)
  }

  /** v2: NBYTES reloaded while TCR is up. */
  private v2Reload(nbytes: number) {
    this.nbytesLeft = nbytes
    this.isr &= ~ISR_TCR
    this.v2Continue()
  }

  // --- the bit engine ----------------------------------------------------------------------

  private drive(line: I2cLine, level: boolean) {
    if (line === "SCL") {
      if (this.sclOut === level) return
      this.sclOut = level
    } else {
      if (this.sdaOut === level) return
      this.sdaOut = level
    }
    this.onOut(line, level)
  }

  private after(cycles: number, fn: () => void) {
    this.next = fn
    this.due = Math.max(1, cycles)
    this.setActive(true)
  }

  /** Release SCL and continue once it really is high (a slave may hold it). */
  private releaseScl(fn: () => void) {
    this.drive("SCL", true)
    if (this.sclIn) fn()
    else {
      this.awaitScl = fn
      this.setActive(true)
    }
  }

  private beginOp(op: Op) {
    this.op = op
    const { low, high } = this.timing()
    switch (op.kind) {
      case "start":
        if (op.repeated) {
          // SCL is low after the last byte: release SDA, then SCL, then pull SDA down.
          this.after(low / 2, () => {
            this.drive("SDA", true)
            this.after(low / 2, () =>
              this.releaseScl(() =>
                this.after(high / 2, () => {
                  this.drive("SDA", false)
                  this.after(high / 2, () => this.startDone())
                }),
              ),
            )
          })
        } else {
          this.drive("SDA", false)
          this.after(high, () => this.startDone())
        }
        return
      case "byte":
        this.after(low / 2, () => this.bitSetup())
        return
      case "stop":
        this.after(low / 2, () => {
          this.drive("SDA", false)
          this.after(low / 2, () =>
            this.releaseScl(() =>
              this.after(high / 2, () => {
                this.drive("SDA", true)
                this.stopDone()
              }),
            ),
          )
        })
        return
    }
  }

  private startDone() {
    this.drive("SCL", false)
    this.busy = true
    this.op = null
    this.next = null
    this.due = Infinity
    if (this.flavour === "v1") {
      this.v1Set(SR1_SB)
    } else {
      // v2 sends the address by itself.
      const cr2 = this.regs[1]
      const addr = ((cr2 >>> 1) & 0x7f) << 1
      this.startByte("tx", addr | (cr2 & V2_CR2_RD_WRN ? 1 : 0), true)
    }
    this.setActive(this.op !== null)
  }

  /** The byte in flight is the address (its ACK sets ADDR / NACKF rather than the data flags). */
  private isAddress = false
  private startByte(dir: "tx" | "rx", data: number, address = false) {
    this.isAddress = address
    this.beginOp({ kind: "byte", dir, data, bit: 0, ack: false })
  }

  /** SCL is low: put the bit (or the ACK) on SDA, then raise SCL. */
  private bitSetup() {
    const op = this.op as Extract<Op, { kind: "byte" }>
    const { low } = this.timing()
    if (op.bit < 8) {
      if (op.dir === "tx") this.drive("SDA", ((op.data >>> (7 - op.bit)) & 1) === 1)
      else this.drive("SDA", true)
    } else if (op.dir === "rx") {
      // Our ACK for the byte just received.
      const ack =
        this.flavour === "v1"
          ? this.regs[0] & V1_CR1_POS
            ? this.ackNext
            : (this.regs[0] & V1_CR1_ACK) !== 0
          : (this.nbytesLeft > 1 || (this.regs[1] & V2_CR2_RELOAD) !== 0) && !(this.regs[1] & V2_CR2_NACK)
      if (this.flavour === "v1") this.ackNext = (this.regs[0] & V1_CR1_ACK) !== 0
      op.ack = ack && !this.nackAfterNextDmaByte
      this.nackAfterNextDmaByte = false
      this.drive("SDA", !op.ack)
    } else this.drive("SDA", true)
    this.after(low / 2, () => this.releaseScl(() => this.bitHigh()))
  }

  /** SCL is high: sample SDA, then bring SCL low and move on. */
  private bitHigh() {
    const op = this.op as Extract<Op, { kind: "byte" }>
    const { high } = this.timing()
    // Sending a 1 (SDA released) and reading a 0: someone else pulls SDA — arbitration is lost
    // (RM0090 §27.3.4 ARLO, RM0385 §30.4.8).
    if (op.dir === "tx" && op.bit < 8 && ((op.data >>> (7 - op.bit)) & 1) === 1 && !this.sdaIn) {
      this.loseArbitration()
      return
    }
    if (op.bit < 8) {
      if (op.dir === "rx" && this.sdaIn) op.data |= 1 << (7 - op.bit)
    } else if (op.dir === "tx") op.ack = !this.sdaIn
    this.after(high, () => {
      this.drive("SCL", false)
      op.bit++
      if (op.bit < 9) this.after(this.timing().low / 2, () => this.bitSetup())
      else this.byteDone(op)
    })
  }

  private byteDone(op: Extract<Op, { kind: "byte" }>) {
    this.op = null
    this.next = null
    this.due = Infinity
    // SCL is low: let go of SDA (the last data bit, or our ACK).
    this.drive("SDA", true)
    if (this.flavour === "v1") this.v1ByteDone(op)
    else this.v2ByteDone(op)
    if (this.op === null) {
      this.kick()
      if (this.op === null) this.setActive(this.awaitScl !== null)
    }
  }

  private v1ByteDone(op: Extract<Op, { kind: "byte" }>) {
    if (this.isAddress) {
      this.isAddress = false
      if (op.ack) {
        this.v1Set(SR1_ADDR)
      } else {
        this.v1Set(SR1_AF)
      }
      return
    }
    if (op.dir === "tx") {
      if (!op.ack) {
        this.v1Set(SR1_AF)
        return
      }
      if (this.dr >= 0 && !this.pendingStop && !this.pendingStart) {
        const b = this.dr
        this.dr = -1
        this.sr1 |= SR1_TXE
        this.startByte("tx", b)
        this.v1CheckIrq()
      } else if (!this.rm0390 || this.dr < 0) {
        this.v1Set(SR1_TXE | SR1_BTF)
      }
      return
    }
    // Received a byte.
    if (this.sr1 & SR1_RXNE) {
      this.held = op.data
      this.v1Set(SR1_BTF)
      return
    }
    this.drData = op.data
    this.v1Set(SR1_RXNE)
    // After our NACK (or with a STOP/START pending) the clock stays low until told what next.
    if (op.ack && !this.pendingStop && !this.pendingStart) this.startByte("rx", 0)
  }

  private v2ByteDone(op: Extract<Op, { kind: "byte" }>) {
    if (this.isAddress) {
      this.isAddress = false
      if (!op.ack) {
        this.v2Set(ISR_NACKF)
        this.beginOp({ kind: "stop" })
        return
      }
      this.v2Continue()
      return
    }
    this.nbytesLeft--
    if (op.dir === "tx") {
      if (!op.ack) {
        this.v2Set(ISR_NACKF)
        this.beginOp({ kind: "stop" })
        return
      }
      this.v2Continue()
      return
    }
    if (this.isr & ISR_RXNE) {
      this.held = op.data
      return
    }
    this.rxdr = op.data
    this.v2Set(ISR_RXNE)
    this.v2Continue()
  }

  /** DR/RXDR was read while a byte was held: continue receiving. */
  private resumeRx() {
    if (this.op !== null || !this.busy) return
    if (this.flavour === "v1") {
      if (!this.pendingStop && !this.pendingStart) this.startByte("rx", 0)
    } else this.v2Continue()
  }

  private stopDone() {
    this.op = null
    this.next = null
    this.due = Infinity
    this.busy = false
    this.transmitter = false
    this.dr = -1
    this.txdr = -1
    this.held = -1
    if (this.flavour === "v1") {
      this.clearRequest(V1_CR1_STOP)
      this.sr1 &= ~(SR1_TXE | SR1_BTF)
      this.v1CheckIrq()
    } else {
      this.regs[1] &= ~(V2_CR2_STOP | V2_CR2_START)
      this.isr = (this.isr & ~(ISR_TC | ISR_TCR | ISR_TXIS)) | ISR_TXE
      this.v2Set(ISR_STOPF)
    }
    this.kick()
    if (this.op === null) this.setActive(false)
  }

  /** Arbitration lost: lines released, back to slave mode; the bus stays busy for the winner. */
  private loseArbitration() {
    this.op = null
    this.next = null
    this.awaitScl = null
    this.due = Infinity
    this.busy = false
    this.transmitter = false
    this.isAddress = false
    this.drive("SCL", true)
    this.drive("SDA", true)
    if (this.flavour === "v1") {
      this.sr1 |= SR1_ARLO
      this.v1CheckIrq()
    } else {
      this.regs[1] &= ~(V2_CR2_START | V2_CR2_STOP)
      this.isr |= ISR_ARLO
      this.v2CheckIrq()
    }
    this.setActive(false)
  }

  /** PE cleared: drop everything and release the bus. */
  private abort() {
    this.op = null
    this.next = null
    this.awaitScl = null
    this.due = Infinity
    this.busy = false
    this.pendingStart = this.pendingStop = false
    this.clearRequest(V1_CR1_START | V1_CR1_STOP)
    this.sr1 = 0
    if (this.rm0390) this.startArmed = this.addrArmed = this.stopfArmed = false
    this.dr = -1
    this.held = -1
    this.drive("SCL", true)
    this.drive("SDA", true)
    this.setActive(false)
  }

  // --- pins -------------------------------------------------------------------------------

  /** Resolved bus level of a line changed. */
  pinEdge(line: I2cLine, level: boolean) {
    if (line === "SDA") {
      const was = this.sdaIn
      this.sdaIn = level
      if (this.sclIn && was && !level) this.lineBusy = true // START
      else if (this.sclIn && !was && level) {
        // STOP: the bus is free; a START waiting for it goes now.
        this.lineBusy = false
        if (this.pendingStart && !this.busy) {
          this.kick()
          if (this.op !== null) this.reschedule()
        }
      } else if (!level && this.flavour === "v1") this.lineBusy = true
      return
    }
    this.sclIn = level
    if (!level && this.flavour === "v1") this.lineBusy = true
    if (level && this.awaitScl) {
      const fn = this.awaitScl
      this.awaitScl = null
      fn()
    }
  }

  // --- clocking -------------------------------------------------------------------------------

  private setActive(on: boolean) {
    if (on === this.active) return
    this.active = on
    this.onActive(on)
  }

  tick(cycles: number) {
    if (!this.next) return
    this.due -= cycles
    while (this.next && this.due <= 0) {
      const fn = this.next
      const carry = this.due
      this.next = null
      this.due = Infinity
      fn()
      if (this.next) this.due += carry
    }
  }

  cyclesUntilEvent(): number {
    return this.next ? Math.max(1, Math.ceil(this.due)) : Infinity
  }
}

// --- the STM32F4/F7 I²C set -----------------------------------------------------------------

export const I2C_SPECS: I2cSpec[] = [
  { name: "I2C1", base: 0x40005400, irqEvent: 31, irqError: 32 },
  { name: "I2C2", base: 0x40005800, irqEvent: 33, irqError: 34 },
  { name: "I2C3", base: 0x40005c00, irqEvent: 72, irqError: 73 },
  { name: "I2C4", base: 0x40006000, irqEvent: 95, irqError: 96 },
]

export type I2cPad = { port: number; pin: number; af: number; line: I2cLine }

/** Pads per line (DS9405 Table 12), AF4 unless marked. */
const I2C2_COMMON = "SCL PB10 PF1 PH4; SDA PB11 PF0 PH5"
const I2C3_COMMON = "SCL PA8 PH7; SDA PC9 PH8"

const F42X_PADS: Record<string, string> = {
  I2C1: "SCL PB6 PB8; SDA PB7 PB9 @4",
  I2C2: `${I2C2_COMMON} PB3@9 @4`,
  I2C3: `${I2C3_COMMON} PB4@9 @4`,
  I2C4: "SCL PD12 PF14 PH11; SDA PD13 PF15 PH12 @4",
}

const DS10693_REV11_PADS = {
  I2C1: F42X_PADS.I2C1,
  I2C2: `${I2C2_COMMON} PB3 PC12 @4`,
  I2C3: `${I2C3_COMMON} PB4 @4`,
}

const DS10916_REV5_PADS: Record<string, string> = {
  I2C1: "SCL PB6 PB8; SDA PB7 PB9 @4",
  I2C2: "SCL PB10 PF1 PH4; SDA PB11 PF0 PH5 @4",
  I2C3: "SCL PA8 PH7; SDA PC9 PH8 @4",
  I2C4: "SCL PD12 PF14 PH11; SDA PD13 PF15 PH12 @4",
}

/** F405/F407 (DS8626 Rev 12 Table 9): I2C1–3, no AF9 SDA pads. */
const DS8626_REV12_PADS: Record<string, string> = {
  I2C1: "SCL PB6 PB8; SDA PB7 PB9 @4",
  I2C2: "SCL PB10 PF1 PH4; SDA PB11 PF0 PH5 @4",
  I2C3: "SCL PA8 PH7; SDA PC9 PH8 @4",
}

/** F411 (DS10314 Rev 8 Table 9, UFQFPN48 pads): AF4, plus the AF9 SDA pads PB3/PB9 (I2C2) and PB4/PB8 (I2C3). */
const DS10314_REV8_PADS: Record<string, string> = {
  I2C1: "SCL PB6 PB8; SDA PB7 PB9 @4",
  I2C2: "SCL PB10; SDA PB3@9 PB9@9 @4",
  I2C3: "SCL PA8; SDA PB4@9 PB8@9 @4",
}

/** F401 (DS9716 Rev 11 / DS10086 Rev 5 Table 9, UFQFPN48 pads): AF4, plus AF9 SDA on PB3 (I2C2) and PB4 (I2C3) only. */
const DS10086_REV5_PADS: Record<string, string> = {
  I2C1: "SCL PB6 PB8; SDA PB7 PB9 @4",
  I2C2: "SCL PB10; SDA PB3@9 @4",
  I2C3: "SCL PA8; SDA PB4@9 @4",
}

const L4_PADS: Record<string, string> = {
  I2C1: "SCL PB6 PB8; SDA PB7 PB9 @4",
  I2C2: "SCL PB10 PB13; SDA PB11 PB14 @4",
  I2C3: "SCL PC0; SDA PC1 @4",
}

const DS11532_REV9_PADS: AfPadTable = {
  ...DS10916_REV5_PADS,
  I2C4: [DS10916_REV5_PADS.I2C4, "SCL PB6 PB8@1; SDA PB7 PB9@1 @11"],
}

const PADS: Record<AfMap, AfPadTable> = { l4: L4_PADS, f40x: DS8626_REV12_PADS, f401: DS10086_REV5_PADS, f411: DS10314_REV8_PADS, f42x: F42X_PADS, f446: DS10693_REV11_PADS, f74x: DS10916_REV5_PADS, f76x: DS11532_REV9_PADS }

export function i2cPads(name: string, map: AfMap): I2cPad[] {
  return parseAfPads(PADS[map][name], map).map(({ tag, ...pad }) => ({ ...pad, line: tag as I2cLine }))
}
