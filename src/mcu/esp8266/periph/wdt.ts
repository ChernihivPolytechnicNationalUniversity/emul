import type { Soc } from "../soc"

const FEED = 0x73
const ENABLE = 1
const STAGE1_DISABLE = 4

export class Wdt {
  private readonly soc: Soc
  private control = 0
  private readonly reload = [0, 0]
  private stage = 0
  expiry = Infinity
  onInterrupt: () => void = () => {}
  onReset: () => void = () => {}

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.control = 0
    this.reload.fill(0)
    this.stage = 0
    this.expiry = Infinity
  }
  private span(stage: number) {
    return 2 ** (16 + (this.reload[stage] & 15))
  }
  private restart(stage: number) {
    this.stage = stage
    this.expiry = this.control & ENABLE ? this.soc.apb + this.span(stage) : Infinity
    this.soc.reschedule()
  }
  expire() {
    if (this.stage === 1) {
      this.expiry = Infinity
      return this.onReset()
    }
    this.restart(this.control & STAGE1_DISABLE ? 0 : 1)
    this.onInterrupt()
  }
  read(offset: number) {
    switch (offset) {
      case 0x00: return this.control
      case 0x04: return this.reload[0]
      case 0x08: return this.reload[1]
      case 0x0c: return this.expiry === Infinity ? 0 : Math.max(0, Math.floor(this.expiry - this.soc.apb)) | 0
      case 0x10: return this.stage
    }
    return 0
  }
  write(offset: number, v: number) {
    switch (offset) {
      case 0x00: {
        const was = this.control
        this.control = v
        if ((was ^ v) & ENABLE) this.restart(0)
        return
      }
      case 0x04:
        this.reload[0] = v
        return
      case 0x08:
        this.reload[1] = v
        return
      case 0x14:
        if ((v & 0xff) === FEED) this.restart(0)
        return
      case 0x18:
        if ((v & 0xff) === FEED) this.stage = 0
    }
  }
}
