import type { Soc } from "../soc"

const USR = 1 << 18
const RDID = 1 << 28
const RDSR = 1 << 27
const WREN = 1 << 30
const WRDI = 1 << 29
const IDLE_HIGH = 1 << 29
const LSB_OUT = 1 << 26
const LSB_IN = 1 << 25
const COMMAND = 1 << 31
const ADDRESS = 1 << 30
const DUMMY = 1 << 29
const MISO = 1 << 28
const MOSI = 1 << 27
const MOSI_HIGH = 1 << 25
const MISO_HIGH = 1 << 24
const OUT_EDGE = 1 << 7
const CS_SETUP = 1 << 5
const CS_HOLD = 1 << 4
const CS0_DISABLE = 1
const DUPLEX = 1
const TRANS_DONE = 1 << 4

type Step = { out: number; into: number }

export class Spi {
  private readonly soc: Soc
  readonly regs = new Int32Array(64)
  flashId = 0
  private steps: Step[] = []
  private at = 0
  private half = 0
  private start = 0
  expiry = Infinity
  busy = false
  clk = false
  mosi = false
  cs = true
  sample: () => boolean = () => false
  csRouted: () => boolean = () => false

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.regs.fill(0)
    this.steps = []
    this.busy = false
    this.cs = true
    this.expiry = Infinity
    this.clk = false
  }
  get pending() {
    return (this.regs[0x30 >> 2] & TRANS_DONE) !== 0 && (this.regs[0x30 >> 2] & (TRANS_DONE << 5)) !== 0
  }
  private get divider() {
    const clk = this.regs[0x18 >> 2]
    if (clk >>> 31) return 1
    return (((clk >> 18) & 0x1fff) + 1) * (((clk >> 12) & 0x3f) + 1)
  }
  read(offset: number) {
    return offset === 0 ? (this.busy ? USR : 0) : this.regs[offset >> 2]
  }
  write(offset: number, v: number) {
    if (offset !== 0) {
      this.regs[offset >> 2] = v
      if (offset === 0x2c && !this.busy) this.idle()
      if (offset === 0x30) this.soc.levelChanged()
      return
    }
    if (v & RDID) this.regs[0x40 >> 2] = this.flashId
    if (v & RDSR) this.regs[0x10 >> 2] &= ~0xffff
    if (v & (WREN | WRDI)) this.regs[0x10 >> 2] = v & WREN ? this.regs[0x10 >> 2] | 2 : this.regs[0x10 >> 2] & ~2
    if (v & USR) this.begin()
  }
  private idle() {
    this.clk = (this.regs[0x2c >> 2] & IDLE_HIGH) !== 0
    this.soc.padsChanged(0xf000)
  }

  private bitIndex(i: number, lsbFirst: boolean) {
    return lsbFirst ? i : (i & ~7) | (7 - (i & 7))
  }
  private begin() {
    const user = this.regs[0x1c >> 2]
    const lengths = this.regs[0x20 >> 2]
    const command = this.regs[0x24 >> 2]
    const ctrl = this.regs[0x08 >> 2]
    const steps: Step[] = []
    if (user & COMMAND) {
      const n = (command >>> 28) + 1
      for (let i = 0; i < n; i++) steps.push({ out: (command >> this.bitIndex(i, false)) & 1, into: -1 })
    }
    if (user & ADDRESS) {
      const n = (lengths >>> 26) + 1
      for (let i = 0; i < n; i++) steps.push({ out: (this.regs[0x04 >> 2] >>> (31 - i)) & 1, into: -1 })
    }
    if (user & DUMMY) for (let i = 0; i <= (lengths & 0xff); i++) steps.push({ out: 0, into: -1 })
    const word = (bit: number, high: boolean) => (0x40 >> 2) + (((bit >> 5) + (high ? 8 : 0)) & 15)
    const outBits = user & MOSI ? ((lengths >> 17) & 0x1ff) + 1 : 0
    const inBits = user & (MISO | DUPLEX) ? (user & DUPLEX && !(user & MISO) ? outBits : ((lengths >> 8) & 0x1ff) + 1) : 0
    const outAt = (i: number) => {
      const b = this.bitIndex(i, (ctrl & LSB_OUT) !== 0)
      return (this.regs[word(b, (user & MOSI_HIGH) !== 0)] >>> (b & 31)) & 1
    }
    const inAt = (i: number) => {
      const b = this.bitIndex(i, (ctrl & LSB_IN) !== 0)
      return word(b, (user & MISO_HIGH) !== 0) * 32 + (b & 31)
    }
    if (user & DUPLEX) {
      for (let i = 0; i < Math.max(outBits, inBits); i++) steps.push({ out: i < outBits ? outAt(i) : 0, into: i < inBits ? inAt(i) : -1 })
    } else {
      for (let i = 0; i < outBits; i++) steps.push({ out: outAt(i), into: -1 })
      for (let i = 0; i < inBits; i++) steps.push({ out: 0, into: inAt(i) })
    }
    if (!steps.length) return
    if ((user & (CS_SETUP | CS_HOLD)) && !(this.regs[0x2c >> 2] & CS0_DISABLE) && this.csRouted()) this.soc.unsupported("SPI CS setup/hold timing")
    this.steps = steps
    this.busy = true
    this.cs = false
    this.at = 0
    this.half = 0
    this.start = this.soc.apb
    if (!this.trailing) this.mosi = steps[0].out === 1
    this.soc.padsChanged(0xf000)
    this.plan()
  }
  private get trailing() {
    const idleHigh = (this.regs[0x2c >> 2] & IDLE_HIGH) !== 0
    return ((this.regs[0x1c >> 2] & OUT_EDGE) !== 0) !== idleHigh
  }
  private plan() {
    this.expiry = this.busy ? this.start + ((this.at * 2 + this.half + 1) * this.divider) / 2 : Infinity
    this.soc.reschedule()
  }
  expire() {
    const step = this.steps[this.at]
    const capture = this.trailing ? 1 : 0
    if (this.half === capture && step.into >= 0) {
      const bit = 1 << (step.into & 31)
      if (this.sample()) this.regs[step.into >> 5] |= bit
      else this.regs[step.into >> 5] &= ~bit
    }
    this.clk = !this.clk
    if (this.half === 0) {
      if (this.trailing) this.mosi = step.out === 1
      this.half = 1
    } else {
      this.half = 0
      this.at++
      if (this.at < this.steps.length) {
        if (!this.trailing) this.mosi = this.steps[this.at].out === 1
      } else {
        this.busy = false
        this.cs = true
        this.regs[0x30 >> 2] |= TRANS_DONE
        this.soc.levelChanged()
      }
    }
    this.soc.padsChanged(0xf000)
    this.plan()
  }
}
