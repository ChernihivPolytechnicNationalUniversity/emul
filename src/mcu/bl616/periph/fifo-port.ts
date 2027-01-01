import type { Peripheral, Soc } from "../soc"

const TX_OVER = 0x10
const TX_UNDER = 0x20
const RX_OVER = 0x40
const RX_UNDER = 0x80
const TX_FLAGS = TX_OVER | TX_UNDER
const RX_FLAGS = RX_OVER | RX_UNDER

export type PortLayout = { line: number; flags: number; ready: number; threshold: number; clears: number; options?: number }

/** The FIFOs, DMA requests and interrupt register SPI, I2C and I2S share (BL616 reference manual 0.98 §9.4, §11.9, §14.4). */
export abstract class FifoPort implements Peripheral {
  protected readonly soc: Soc
  private readonly layout: PortLayout
  protected readonly tx: number[] = []
  private readonly rx: number[] = []
  protected raw = 0
  protected options = 0
  private mask = 0
  private enable = 0
  private errors = 0
  private dma = 0
  private levels = 0

  constructor(soc: Soc, layout: PortLayout) {
    this.soc = soc
    this.layout = layout
  }
  abstract readonly expiry: number
  abstract expire(): void
  protected abstract readonly depth: number
  protected abstract readonly unit: number
  protected abstract pushed(): void
  protected abstract readOwn(offset: number): number
  protected abstract writeOwn(offset: number, v: number): void

  reset() {
    this.tx.length = this.rx.length = 0
    this.raw = this.options = this.errors = this.dma = this.levels = 0
    this.mask = this.enable = this.all
  }
  private get all() {
    return 2 ** this.layout.flags - 1
  }
  private get space() {
    return (this.depth - this.tx.length) * this.unit
  }
  private get held() {
    return this.rx.length * this.unit
  }
  private get txReady() {
    return this.space > ((this.levels >> 16) & this.layout.threshold)
  }
  private get rxReady() {
    return this.held > ((this.levels >> 24) & this.layout.threshold)
  }
  get requests() {
    return { tx: (this.dma & 1) !== 0 && this.txReady, rx: (this.dma & 2) !== 0 && this.rxReady }
  }
  private get status() {
    const { flags, ready } = this.layout
    return this.raw | (this.txReady ? 1 << ready : 0) | (this.rxReady ? 2 << ready : 0) | (this.errors ? 1 << (flags - 1) : 0)
  }
  protected update() {
    this.soc.interrupt(this.layout.line, (this.status & ~this.mask & this.enable) !== 0)
    this.soc.requestChanged()
    this.soc.reschedule()
  }
  protected take() {
    const v = this.tx.shift()
    if (v === undefined) this.errors |= TX_UNDER
    this.update()
    return v
  }
  protected received(v: number) {
    if (this.rx.length < this.depth) this.rx.push(v)
    else this.errors |= RX_OVER
    this.update()
  }
  read(offset: number) {
    switch (offset) {
      case 0x04: return this.status | (this.mask << 8) | (this.enable << 24)
      case 0x80: return this.dma | this.errors | this.options
      case 0x84: return this.space | (this.held << 8) | this.levels
      case 0x8c: {
        const v = this.rx.shift()
        if (v === undefined) this.errors |= RX_UNDER
        this.update()
        return v ?? 0
      }
    }
    return this.readOwn(offset)
  }
  write(offset: number, v: number) {
    const { threshold, clears, options } = this.layout
    switch (offset) {
      case 0x04:
        this.mask = (v >> 8) & this.all
        this.enable = (v >> 24) & this.all
        this.raw &= ~((v >> 16) & clears)
        break
      case 0x80:
        this.dma = v & 3
        this.options = v & (options ?? 0)
        if (v & 4) {
          this.tx.length = 0
          this.errors &= ~TX_FLAGS
        }
        if (v & 8) {
          this.rx.length = 0
          this.errors &= ~RX_FLAGS
        }
        break
      case 0x84: this.levels = v & ((threshold << 16) | (threshold << 24)); break
      case 0x88:
        if (this.tx.length < this.depth) this.tx.push(v)
        else this.errors |= TX_OVER
        this.pushed()
        break
      default: this.writeOwn(offset, v)
    }
    this.update()
  }
}
