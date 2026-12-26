/** STM32L476 ADCs, RM0351 §18. The three instances and common
 * registers share one 1 KiB bus slot. Each rank completes on the core scheduler. */
import { WordPeripheral } from "../bus"
import type { AdcProfile } from "../chip"
import { heldVolts, type AdcSource } from "./adc"
import type { Clocked } from "./clocked"
import { RegBlock, type RegDef } from "./regblock"

const PADS = ["", "PC0", "PC1", "PC2", "PC3", "PA0", "PA1", "PA2", "PA3", "PA4", "PA5", "PA6", "PA7", "PC4", "PC5", "PB0", "PB1"]
export function l4AdcPad(adc: number, channel: number) {
  const name = PADS[channel]
  if (!name || (adc === 3 && channel > 4)) return null
  return { port: name.charCodeAt(1) - 65, pin: Number(name[2]) }
}

const READY = 1, EOSMP = 2, EOC = 4, EOS = 8, OVR = 16, JEOC = 32, JEOS = 64
const EN = 1, DIS = 2, START = 4, JSTART = 8, STOP = 16, JSTOP = 32
const REGULATOR = 1 << 28, POWER_DOWN = 1 << 29, CALIBRATE = 1 << 31
const DMAEN = 1, DMACFG = 2, ALIGN = 32, OVRMOD = 1 << 12, CONT = 1 << 13, WAIT = 1 << 14
const SAMPLE = [2.5, 6.5, 12.5, 24.5, 47.5, 92.5, 247.5, 640.5]
const PRESCALER = [1, 2, 4, 6, 8, 10, 12, 16, 32, 64, 128, 256]
const HOLD = { switchOhms: 1000, farads: 5e-12 }
const LEFT_SHIFT = { 12: 4, 10: 6, 8: 8, 6: 2 } as Record<number, number>
const LEFT_SHIFT_SIGNED = { 12: 3, 10: 5, 8: 7, 6: 1 } as Record<number, number>
const JDISCEN = 1 << 20
const JQDIS = 1 << 31
const DAC_CHANNELS = [[], [17, 18], [14, 15]]
const REGS: RegDef[] = [
  { name: "ISR", offset: 0, rw: 0, w1c: 0x7ff },
  { name: "IER", offset: 4, rw: 0x7ff },
  { name: "CR", offset: 8, reset: POWER_DOWN, rw: 0xf000003f },
  { name: "CFGR", offset: 0xc, reset: 0x80000000, rw: 0xffff7ffb },
  { name: "CFGR2", offset: 0x10, rw: 0x7ff },
  { name: "SMPR1", offset: 0x14, rw: 0x3fffffff }, { name: "SMPR2", offset: 0x18, rw: 0x07ffffff },
  { name: "TR1", offset: 0x20, reset: 0x0fff0000, rw: 0x0fff0fff },
  { name: "TR2", offset: 0x24, reset: 0xff0000, rw: 0xff00ff }, { name: "TR3", offset: 0x28, reset: 0xff0000, rw: 0xff00ff },
  { name: "SQR1", offset: 0x30, rw: 0x1f7df7cf }, { name: "SQR2", offset: 0x34, rw: 0x1f7df7df },
  { name: "SQR3", offset: 0x38, rw: 0x1f7df7df }, { name: "SQR4", offset: 0x3c, rw: 0x7df },
  { name: "DR", offset: 0x40, rw: 0 },
  { name: "JSQR", offset: 0x4c, rw: 0x7df7dfff },
  ...Array.from({ length: 4 }, (_, i) => ({ name: "OFR" + (i + 1), offset: 0x60 + i * 4, rw: 0xfc000fff })),
  ...Array.from({ length: 4 }, (_, i) => ({ name: "JDR" + (i + 1), offset: 0x80 + i * 4, rw: 0 })),
  { name: "AWD2CR", offset: 0xa0, rw: 0x7ffff }, { name: "AWD3CR", offset: 0xa4, rw: 0x7ffff },
  { name: "DIFSEL", offset: 0xb0, rw: 0x7ffff }, { name: "CALFACT", offset: 0xb4, rw: 0x7f007f },
]

export class L4Adc extends RegBlock implements Clocked {
  readonly index: number
  readonly converted = { regular: 0, injected: 0 }
  private readonly block: L4AdcBlock
  private readonly profile: AdcProfile
  private regular = 0
  private discontinuous = false
  private injected = 0
  private group: "regular" | "injected" | null = null
  private resume = false
  private waiting = false
  // ADC kernel cycles, including the sampling phase.
  private remaining = Infinity
  private sample = 0
  private coreHz = 4e6
  private asyncHz = 0
  private dmaDone = false
  vref = 3.3
  vbat = 0
  internal = { vrefint: 1.21, temperature: 0.76 }
  readSource: (channel: number) => AdcSource | null = () => null
  raiseIrq: (irq: number) => void = () => {}
  sync: () => void = () => {}
  reschedule: () => void = () => {}
  onActive: (active: boolean) => void = () => {}
  onUnsupported: (feature: string) => void = () => {}
  onDmaRequest: () => void = () => {}
  dmaTransfersLeft: () => number = () => 0

  constructor(index: number, block: L4AdcBlock, profile: AdcProfile) {
    super("ADC" + index, block.base + (index - 1) * 256, 256, REGS)
    this.index = index
    this.block = block
    this.profile = profile
  }

  reset() {
    super.reset()
    if (!this.converted) return
    this.converted.regular = this.converted.injected = 0
    this.regular = this.injected = this.sample = 0
    this.resume = this.waiting = this.dmaDone = this.discontinuous = false
    this.finish()
  }

  private get hz() {
    const ccr = this.block.common.ccr
    const mode = (ccr >>> 16) & 3
    return mode ? this.coreHz / (1 << (mode - 1)) : this.asyncHz / (PRESCALER[(ccr >>> 18) & 15] ?? 1)
  }
  setClock(asyncHz: number, coreHz: number) {
    this.asyncHz = asyncHz
    this.coreHz = coreHz
    this.refresh()
  }
  refresh() {
    this.onActive(this.group !== null && this.block.clocked() && this.hz > 0)
  }
  get converting() { return !!this.group }
  get regularTrigger() {
    const cfgr = this.regs[3]
    return cfgr & (3 << 10) ? this.profile.regularTriggers[(cfgr >>> 6) & 15] : null
  }
  get injectedTrigger() {
    const jsqr = this.regs[19]
    return jsqr & (3 << 6) ? this.profile.injectedTriggers[(jsqr >>> 2) & 15] : null
  }
  trigger(event: string) {
    if (!this.block.clocked()) return
    if ((this.regs[2] & JSTART) && this.injectedTrigger === event && this.group !== "injected") this.startGroup("injected")
    if ((this.regs[2] & START) && this.regularTrigger === event && !this.group && !this.waiting) this.startGroup("regular")
  }

  private irq() {
    if (this.regs[0] & this.regs[1]) this.raiseIrq(this.index === 3 ? 47 : 18)
  }

  protected peekValue(_d: RegDef, value: number) { return value }
  protected onRead(d: RegDef, value: number) {
    if (d.name === "DR") {
      this.regs[0] &= ~EOC
      if (this.waiting) {
        this.waiting = false
        this.begin("regular")
      }
    }
    if (d.name.startsWith("JDR")) this.regs[0] &= ~JEOC
    return value
  }
  protected onWrite(d: RegDef, next: number, old: number, written: number) {
    if (d.name === "IER") {
      this.regs[1] = next
      this.irq()
    }
    if (d.name === "CFGR" && !(next & DMAEN)) this.dmaDone = false
    if (d.name === "CFGR2" && (next & (1 << 9))) this.onUnsupported(this.name + " triggered oversampling")
    if (d.name === "CFGR" && (next & (1 << 25))) this.onUnsupported(this.name + " automatic injection")
    if (d.name === "CFGR" && (next & JDISCEN)) this.onUnsupported(this.name + " injected discontinuous mode")
    if (d.name === "CFGR" && !(next & JQDIS)) this.onUnsupported(this.name + " injected context queue")
    if (d.name === "DIFSEL" && next) this.onUnsupported(this.name + " differential inputs")
    if (d.name !== "CR") return next

    // ADEN, ADSTART and JADSTART are set by software and cleared by hardware.
    const power = next & 0x70000000
    if ((power & POWER_DOWN) || !(power & REGULATOR) || (written & DIS)) {
      this.finish()
      this.resume = this.waiting = this.discontinuous = false
      this.regs[0] &= ~READY
      return power & POWER_DOWN ? POWER_DOWN : power
    }
    let cr = power | (old & (EN | START | JSTART))
    if ((written & CALIBRATE) && !(cr & EN)) {
      // Ideal converter, zero offset. The calibration hand-shake completes immediately.
      this.regs[0xb4 / 4] = 0
      return power
    }
    if ((written & EN) && !(old & EN) && this.hz) {
      cr |= EN
      this.regs[0] |= READY
      this.irq()
    }
    if (!(cr & EN)) return cr
    if (written & STOP) {
      cr &= ~START
      this.waiting = this.resume = this.discontinuous = false
      if (this.group === "regular") this.finish()
    }
    if (written & JSTOP) {
      cr &= ~JSTART
      if (this.group === "injected") this.finish()
    }
    if ((written & START) && !(old & START)) {
      cr |= START
      if (!this.discontinuous) {
        this.regular = 0
        this.dmaDone = false
      }
      if (!this.regularTrigger) this.startGroup("regular")
    }
    if ((written & JSTART) && !(old & JSTART)) {
      cr |= JSTART
      this.injected = 0
      if (!this.injectedTrigger) this.startGroup("injected")
    }
    return cr
  }

  private channel() {
    if (this.group === "injected") return (this.regs[19] >>> (8 + 6 * this.injected)) & 31
    // SQR1 starts at bit 6, SQR2–4 at bit 0. Five ranks fit per word.
    const slot = this.regular + 1
    return (this.regs[12 + Math.floor(slot / 5)] >>> (6 * (slot % 5))) & 31
  }
  private sampleTime(channel: number) {
    return SAMPLE[(this.regs[channel < 10 ? 5 : 6] >>> (3 * (channel % 10))) & 7]
  }
  private get bits() { return 12 - 2 * ((this.regs[3] >>> 3) & 3) }
  private get repetitions() {
    const cfg = this.regs[4]
    return cfg & (this.group === "regular" ? 1 : 2) ? 2 << ((cfg >>> 2) & 7) : 1
  }

  // In simultaneous mode only the master accepts the trigger. Each ADC still
  // runs its own sequencer, with its own channel selection and sampling times.
  private startGroup(group: "regular" | "injected") {
    if (this.index === 1 && this.block.simultaneous(group)) {
      const slave = this.block.adcs[1]
      slave.sync()
      if (slave.regs[2] & EN) {
        slave.regs[2] |= group === "regular" ? START : JSTART
        slave.begin(group)
      }
    }
    this.begin(group)
  }

  private begin(group: "regular" | "injected") {
    if (group === "injected" && this.group === "regular") this.resume = true
    this.group = group
    this.remaining = (this.sampleTime(this.channel()) + this.bits + 0.5) * this.repetitions
    this.refresh()
  }
  private finish() {
    this.group = null
    this.remaining = Infinity
    this.onActive(false)
  }
  cyclesUntilEvent() {
    return Math.max(1, Math.ceil(this.remaining * this.coreHz / this.hz))
  }
  tick(cycles: number) {
    if (!this.group || !this.block.clocked()) return
    let elapsed = cycles * this.hz / this.coreHz
    while (this.group && elapsed >= this.remaining) {
      elapsed -= this.remaining
      this.complete()
    }
    this.remaining -= elapsed
  }

  private voltage(ch: number) {
    const ccr = this.block.common.ccr
    if (DAC_CHANNELS[this.index - 1].includes(ch)) this.onUnsupported(this.name + " DAC output channel")
    if (ch === 0) return this.index === 1 && (ccr & (1 << 22)) ? this.internal.vrefint : 0
    if (ch === 17) return this.index !== 2 && (ccr & (1 << 23)) ? this.internal.temperature : 0
    if (ch === 18) return this.index !== 2 && (ccr & (1 << 24)) ? this.vbat / 3 : 0
    const source = this.readSource(ch)
    if (!source) return 0
    this.sample = heldVolts(this.sample, source, HOLD, this.sampleTime(ch) / this.hz)
    return this.sample
  }

  private oversample(code: number) {
    const shift = (this.regs[4] >>> 5) & 15
    return (code * this.repetitions + ((1 << shift) >>> 1)) >>> shift
  }

  private align(code: number, ch: number) {
    const left = (this.regs[3] & ALIGN) !== 0
    for (let i = 0x60 / 4; i < 0x70 / 4; i++) {
      const offset = this.regs[i]
      if (!(offset >>> 31) || ((offset >>> 26) & 31) !== ch) continue
      return (code - ((offset & 4095) >>> (12 - this.bits))) << (left ? LEFT_SHIFT_SIGNED[this.bits] : 0)
    }
    return code << (left ? LEFT_SHIFT[this.bits] : 0)
  }

  private complete() {
    const cfgr = this.regs[3], ch = this.channel(), max = (1 << this.bits) - 1
    const code = Math.min(max, Math.max(0, Math.round(max * this.voltage(ch) / (this.vref || 3.3))))
    const oversampled = this.repetitions > 1
    const data = (oversampled ? this.oversample(code) : this.align(code, ch)) & 0xffff
    const compared = oversampled ? data >>> 4 : code << (12 - this.bits)
    const injected = this.group === "injected"
    const tr = this.regs[8]
    if ((cfgr & (1 << (injected ? 24 : 23))) && (!(cfgr & (1 << 22)) || ch === (cfgr >>> 26 & 31))
      && (compared < (tr & 4095) || compared > (tr >>> 16))) this.regs[0] |= 1 << 7
    for (let i = 0; i < 2; i++) {
      if (!(this.regs[40 + i] & (1 << ch))) continue
      const range = this.regs[9 + i]
      const highByte = compared >>> 4
      if (highByte < (range & 255) || highByte > (range >>> 16)) this.regs[0] |= 1 << (8 + i)
    }
    if (injected) {
      this.converted.injected++
      this.regs[32 + this.injected] = data
      this.regs[0] |= JEOC
      if (this.injected++ < (this.regs[19] & 3)) this.begin("injected")
      else {
        this.regs[0] |= JEOS
        this.injected = 0
        if (!this.injectedTrigger) this.regs[2] &= ~JSTART
        if (this.resume) {
          this.resume = false
          this.begin("regular")
        } else this.finish()
      }
    } else {
      this.converted.regular++
      const last = this.regular === (this.regs[12] & 15)
      if (this.regs[0] & EOC) this.regs[0] |= OVR
      if (!(this.regs[0] & OVR) || (cfgr & OVRMOD)) this.regs[16] = data
      this.regs[0] |= EOC | EOSMP | (last ? EOS : 0)
      if (this.index <= 2 && this.block.simultaneous("regular")) this.block.collect(this.index)
      else if ((cfgr & DMAEN) && !this.dmaDone && !(this.regs[0] & OVR)) {
        this.dmaDone = !(cfgr & DMACFG) && this.dmaTransfersLeft() === 1
        this.onDmaRequest()
      }
      this.regular = last ? 0 : this.regular + 1
      const subGroup = 1 + ((cfgr >>> 17) & 7)
      this.discontinuous = !last && !!(cfgr & (1 << 16)) && this.regular % subGroup === 0
      if (this.discontinuous || (last && !(cfgr & CONT))) {
        if (!this.regularTrigger) this.regs[2] &= ~START
        this.finish()
      } else if (cfgr & WAIT) {
        this.waiting = true
        this.finish()
      } else this.begin("regular")
    }
    this.irq()
  }
}

const CCR_BITS = 0x01ffef1f

export class L4AdcBlock extends WordPeripheral {
  readonly adcs: L4Adc[]
  readonly common = {
    ccr: 0,
    onDmaRequest: () => {},
    dmaTransfersLeft: () => Infinity,
    onUnsupported: (_name: string) => {},
  }
  private pair = 0
  private dmaDone = false
  clocked: () => boolean = () => true

  constructor(profile: AdcProfile) {
    super("ADC", 0x50040000, 0x400)
    this.adcs = [1, 2, 3].map((n) => new L4Adc(n, this, profile))
  }
  reset() {
    this.common.ccr = this.pair = 0
    this.dmaDone = false
    for (const a of this.adcs) a.reset()
  }
  simultaneous(group: "regular" | "injected") {
    const mode = this.common.ccr & 31
    return mode === 1 || mode === (group === "regular" ? 6 : 5)
  }

  collect(index: number) {
    this.pair |= 1 << (index - 1)
    if (this.pair !== 3) return
    this.pair = 0
    if ((this.common.ccr & (1 << 15)) && !this.dmaDone) {
      this.dmaDone = !(this.common.ccr & (1 << 13)) && this.common.dmaTransfersLeft() === 1
      this.common.onDmaRequest()
    }
  }

  readWord(offset: number) { return this.readRegister(offset, false) }
  peekWord(offset: number) { return this.readRegister(offset, true) }
  private readRegister(offset: number, peek: boolean) {
    if (!this.clocked()) return 0
    const a = this.adcs[offset >>> 8]
    if (a) {
      a.sync()
      return peek ? a.peekWord(offset & 255) : a.readWord(offset & 255)
    }
    if (offset === 0x308) return this.common.ccr
    if (offset !== 0x300 && offset !== 0x30c) return 0
    const [master, slave] = this.adcs
    master.sync()
    slave.sync()
    if (offset === 0x300) return master.regs[0] | (slave.regs[0] << 16)
    const dr = (adc: L4Adc) => peek ? adc.peekWord(0x40) : adc.readWord(0x40)
    return dr(master) | (dr(slave) << ((this.common.ccr & 0xc000) === 0xc000 ? 8 : 16))
  }
  writeWord(offset: number, value: number) {
    if (!this.clocked()) return
    const a = this.adcs[offset >>> 8]
    if (a) {
      a.sync()
      a.writeWord(offset & 255, value)
      a.reschedule()
    } else if (offset === 0x308) {
      for (const adc of this.adcs) adc.sync()
      this.common.ccr = value & CCR_BITS
      this.dmaDone = false
      this.pair = 0
      if (![0, 1, 5, 6].includes(value & 31)) this.common.onUnsupported("L4 ADC interleaved or alternate trigger mode")
      for (const adc of this.adcs) adc.refresh()
    }
  }
}
