/** STM32L476 channel DMA, RM0351 §11, Tables 46–47. Each row is a CSELR
 * selection, each column a channel. Shared requests are wired OR. */
import { BusFault } from "../bus"
import type { Clocked } from "./clocked"
import type { DmaSpec } from "./dma"
import { keepBits, RegBlock, type RegDef } from "./regblock"

const ROUTES = [
  [
    "ADC1 ADC2 ADC3 - - - -",
    "- SPI1_RX SPI1_TX SPI2_RX SPI2_TX - -",
    "- USART3_TX USART3_RX USART1_TX USART1_RX USART2_RX USART2_TX",
    "- I2C3_TX I2C3_RX I2C2_TX I2C2_RX I2C1_TX I2C1_RX",
    "TIM2_CH3 TIM2_UP TIM16_CH1/TIM16_UP - TIM2_CH1 TIM16_CH1/TIM16_UP TIM2_CH2/TIM2_CH4",
    "TIM17_CH1/TIM17_UP TIM3_CH3 TIM3_CH4/TIM3_UP TIM7_UP/DAC2 - TIM3_CH1/TIM3_TRIG TIM17_CH1/TIM17_UP",
    "TIM4_CH1 - TIM6_UP/DAC1 TIM4_CH2 TIM4_CH3 - TIM4_UP",
    "- TIM1_CH1 TIM1_CH2 TIM1_CH4/TIM1_TRIG/TIM1_COM TIM15_CH1/TIM15_UP/TIM15_TRIG/TIM15_COM TIM1_UP TIM1_CH3",
  ],
  [
    "- - ADC1 ADC2 ADC3 - -",
    "- - - - - - -",
    "UART5_TX UART5_RX UART4_TX - UART4_RX USART1_TX USART1_RX",
    "SPI3_RX SPI3_TX - TIM6_UP/DAC1 TIM7_UP/DAC2 - -",
    "- - SPI1_RX SPI1_TX - LPUART1_TX LPUART1_RX",
    "TIM5_CH4/TIM5_TRIG TIM5_CH3/TIM5_UP - TIM5_CH2 TIM5_CH1 I2C1_RX I2C1_TX",
    "- - - - - - -",
    "TIM8_CH3/TIM8_UP TIM8_CH4/TIM8_TRIG/TIM8_COM - - - TIM8_CH1 TIM8_CH2",
  ],
].map((controller) => controller.map((row) => row.split(" ").map((cell) => cell === "-" ? [] : cell.split("/"))))

export const L4_DMA_SPECS: DmaSpec[] = [
  { name: "DMA1", base: 0x40020000, irqs: [11, 12, 13, 14, 15, 16, 17] },
  { name: "DMA2", base: 0x40020400, irqs: [56, 57, 58, 59, 60, 68, 69] },
]

const EN = 1, TC = 2, HT = 4, TE = 8
const WRITABLE_WHILE_ENABLED = 0x2f
const DIR = 16, CIRC = 32, PINC = 64, MINC = 128, MEM2MEM = 1 << 14
const CSELR = 0xa8 / 4
const BEAT = 4 // Approximate HCLK cycles per transfer, as on the stream model.
const base = (i: number) => 2 + 5 * i
const sizes = [1, 2, 4] as const
const defs: RegDef[] = [
  { name: "ISR", offset: 0, rw: 0 },
  { name: "IFCR", offset: 4, rw: 0 },
  { name: "CSELR", offset: 0xa8, rw: 0x0fffffff },
]
for (let i = 0; i < 7; i++) {
  const offset = base(i) * 4
  defs.push(
    { name: "CCR" + (i + 1), offset, rw: 0x7fff },
    { name: "CNDTR" + (i + 1), offset: offset + 4, rw: 0xffff },
    { name: "CPAR" + (i + 1), offset: offset + 8 },
    { name: "CMAR" + (i + 1), offset: offset + 12 },
  )
}

export class L4Dma extends RegBlock implements Clocked {
  readonly spec: DmaSpec
  private readonly routes: string[][][]
  private readonly counts = new Uint16Array(7)
  private readonly pending = new Uint8Array(7)
  private remaining = Infinity
  raiseIrq: (irq: number) => void = () => {}
  sync: () => void = () => {}
  reschedule: () => void = () => {}
  onActive: (on: boolean) => void = () => {}
  clocked: () => boolean = () => true
  readBus: (addr: number, size: 1 | 2 | 4) => number = () => 0
  writeBus: (addr: number, value: number, size: 1 | 2 | 4) => void = () => {}
  cyclesUntilReadable: (addr: number) => number = () => 0
  levelOf: (source: string) => boolean | null = () => null

  constructor(spec: DmaSpec, index: number) {
    super(spec.name, spec.base, 0x400, defs)
    this.spec = spec
    this.routes = ROUTES[index]
  }

  reset() {
    super.reset()
    this.counts?.fill(0)
    this.pending?.fill(0)
    this.remaining = Infinity
    this.onActive?.(false)
  }

  readWord(offset: number) {
    if (!this.clocked()) return 0
    this.sync()
    return super.readWord(offset)
  }

  writeWord(offset: number, value: number) {
    if (!this.clocked()) return
    this.sync()
    super.writeWord(offset, value)
    this.refresh()
    this.reschedule()
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number) {
    if (d.offset === 4) {
      for (let i = 0; i < 7; i++) {
        const shift = 4 * i
        const clear = (written >>> shift) & 15
        this.regs[0] &= ~((clear & 1 ? 15 : clear) << shift)
        if (!(this.regs[0] & (14 << shift))) this.regs[0] &= ~(1 << shift)
      }
      return 0
    }
    if (d.offset === 0xa8) {
      for (let i = 0; i < 7; i++) if (this.regs[base(i)] & EN) {
        const mask = 15 << (4 * i)
        next = (next & ~mask) | (old & mask)
      }
      return next
    }
    if (d.offset < 8) return old
    const i = Math.floor((d.offset - 8) / 20)
    const b = base(i)
    if (d.offset === b * 4 + 4) return this.regs[b] & EN ? old : next
    if (d.offset !== b * 4) return next
    if (old & EN) next = keepBits(next, old, ~WRITABLE_WHILE_ENABLED)
    else if (this.regs[0] & (TE << (4 * i))) next &= ~EN
    if ((next ^ old) & EN) {
      this.pending[i] = 0
      if (next & EN) this.counts[i] = this.regs[b + 1]
    }
    return next
  }

  private sources(i: number) {
    return this.routes[(this.regs[CSELR] >>> (4 * i)) & 15]?.[i] ?? []
  }

  transfersLeft(source: string) {
    let left = 0
    for (let i = 0; i < 7; i++) {
      if ((this.regs[base(i)] & EN) && this.sources(i).includes(source)) left = Math.max(left, this.regs[base(i) + 1])
    }
    return left
  }

  request(source: string) {
    if (!this.clocked()) return
    for (let i = 0; i < 7; i++) {
      const cr = this.regs[base(i)]
      if ((cr & EN) && !(cr & MEM2MEM) && this.sources(i).includes(source) && this.levelOf(source) === null) this.pending[i] = 1
    }
    this.refresh()
  }

  private select() {
    let winner = -1, best = -1
    for (let i = 0; i < 7; i++) {
      const cr = this.regs[base(i)]
      if (!(cr & EN) || !this.regs[base(i) + 1]) continue
      const priority = (cr >>> 12) & 3
      if (priority <= best) continue
      if (!(cr & MEM2MEM) && !this.pending[i] && !this.sources(i).some((s) => this.levelOf(s))) continue
      winner = i
      best = priority
    }
    return winner
  }

  refresh() {
    const ready = this.clocked() && this.select() >= 0
    this.remaining = ready ? Math.min(this.remaining, BEAT) : Infinity
    this.onActive(ready)
  }

  cyclesUntilEvent() {
    return this.remaining
  }

  tick(cycles: number) {
    if (!this.clocked()) return
    while (cycles >= this.remaining) {
      cycles -= this.remaining
      this.remaining = Infinity
      const i = this.select()
      if (i < 0) break
      const stalled = this.cyclesUntilReadable(this.addresses(i).from)
      if (stalled) {
        this.remaining = cycles + stalled
        break
      }
      this.transfer(i)
      this.refresh()
    }
    this.remaining -= cycles
  }

  private flag(i: number, flag: number) {
    this.regs[0] |= (1 | flag) << (4 * i)
    if (this.regs[base(i)] & flag) this.raiseIrq(this.spec.irqs[i])
  }

  private addresses(i: number) {
    const b = base(i), cr = this.regs[b]
    const done = this.counts[i] - this.regs[b + 1]
    const ps = sizes[(cr >>> 8) & 3], ms = sizes[(cr >>> 10) & 3]
    const p = ((this.regs[b + 2] & -ps) + (cr & PINC ? done * ps : 0)) >>> 0
    const m = ((this.regs[b + 3] & -ms) + (cr & MINC ? done * ms : 0)) >>> 0
    return { ps, ms, p, m, from: cr & DIR ? m : p }
  }

  private transfer(i: number) {
    const b = base(i), cr = this.regs[b]
    this.pending[i] = 0
    const { ps, ms, p, m } = this.addresses(i)
    if (!ps || !ms) {
      this.regs[b] &= ~EN
      this.flag(i, TE)
      return
    }
    try {
      if (cr & DIR) this.writeBus(p, this.readBus(m, ms), ps)
      else this.writeBus(m, this.readBus(p, ps), ms)
    } catch (error) {
      if (!(error instanceof BusFault)) throw error
      this.regs[b] &= ~EN
      this.flag(i, TE)
      return
    }
    const left = --this.regs[b + 1]
    if (left === (this.counts[i] >>> 1)) this.flag(i, HT)
    if (!left) {
      this.flag(i, TC)
      if ((cr & CIRC) && !(cr & MEM2MEM)) this.regs[b + 1] = this.counts[i]
    }
  }
}
