import { NEVER, type Peripheral, type Soc } from "../soc"

const DEPTH = 8
const RESET = 0x10050600

/** The high-speed serial transmitter: its FIFO empties at the pace of the real one, the bits it would put on the pins are not drawn (RP2350 datasheet §12.11). */
export class Hstx implements Peripheral {
  private readonly soc: Soc
  private csr = RESET
  private readonly regs = new Map<number, number>()
  private level = 0
  private overflow = false
  private at = NEVER
  onUsed: () => void = () => {}

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.csr = RESET
    this.regs.clear()
    this.level = 0
    this.overflow = false
    this.at = NEVER
    this.soc.reschedule()
  }
  get request() {
    return this.level < DEPTH
  }
  get expiry() {
    return this.at
  }
  private get word() {
    const hz = this.soc.clock("hstx")
    return hz && this.csr & 1 ? ((this.csr >> 16) & 31 || 32) / hz : NEVER
  }
  private begin(at: number) {
    this.at = this.level ? at + this.word : NEVER
    this.soc.reschedule()
  }
  expire() {
    const at = this.at
    this.level--
    this.begin(at)
    this.soc.requestChanged()
  }
  read(offset: number) {
    return offset === 0 ? this.csr : (this.regs.get(offset) ?? (offset === 0x24 ? 0x01000100 : 0))
  }
  write(offset: number, v: number) {
    if (offset) return void this.regs.set(offset, v)
    this.csr = v
    if (v & 1) this.onUsed()
    if (this.at === NEVER || !(v & 1)) this.begin(this.soc.time)
  }
  readFifo(offset: number) {
    return offset === 0 ? this.level | (this.level === DEPTH ? 1 << 8 : 0) | (this.level ? 0 : 1 << 9) | (this.overflow ? 1 << 10 : 0) : 0
  }
  writeFifo(offset: number, v: number) {
    if (offset === 0) {
      if (v & (1 << 10)) this.overflow = false
      return
    }
    if (this.level === DEPTH) {
      this.overflow = true
      return
    }
    this.level++
    if (this.at === NEVER) this.begin(this.soc.time)
  }
}
