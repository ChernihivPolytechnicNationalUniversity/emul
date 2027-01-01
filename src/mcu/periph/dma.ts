/**
 * Requests: a peripheral whose request line is level-type (USART TXE/RXNE, SPI TXE/RXNE)
 * is asked for its level when the stream starts and after every transfer; pulse-type sources
 * (timer update/compare events) count requests. One transfer every few AHB cycles, so a
 * 100-byte USART transmit paces itself on TXE as on the hardware.
 *
 * Not modelled (reported through `onUnsupported`): the FIFO (data lands as in direct mode),
 * bursts, double-buffer mode, peripheral flow control, PSIZE ≠ MSIZE packing (the value is
 * widened or truncated instead).
 */
import type { ChipProfile } from "../chip"
import type { Clocked } from "./clocked"
import { RegBlock, type RegDef } from "./regblock"

export type DmaSpec = { name: string; base: number; irqs: number[] }

/** Request routing: `table[stream][channel]` names the source(s), "/"-separated (RM0090 tables 42/43). */
export type DmaRequestTable = string[][]

const CR_EN = 1 << 0
const CR_HTIE = 1 << 3
const CR_TCIE = 1 << 4
const CR_PFCTRL = 1 << 5
const CR_CIRC = 1 << 8
const CR_PINC = 1 << 9
const CR_MINC = 1 << 10
const CR_DBM = 1 << 18
const CR_PINCOS = 1 << 15
const CR_INTERRUPTS = 0x1e
const CR_BURSTS = 15 << 21
const FCR_DMDIS = 4
const CR_TEIE = 1 << 2
const F_TEIF = 1 << 3
const F_HTIF = 1 << 4
const F_TCIF = 1 << 5

/** Flag positions of stream `s` inside LISR/HISR. */
const flagShift = (s: number) => [0, 6, 16, 22][s & 3]

const CYCLES_PER_TRANSFER = 4
const STORE_CYCLES = 2

type Stream = {
  index: number
  /** Latched at EN for circular reload. */
  ndtr0: number
  par0: number
  m0ar0: number
  /** Working pointers and count. */
  par: number
  m0ar: number
  ndtr: number
  /** Pulse requests not yet served. */
  requests: number
  source: string
  preload?: number
  stopping?: boolean
}

export class Dma extends RegBlock implements Clocked {
  readonly spec: DmaSpec
  private readonly table: DmaRequestTable
  private readonly apb1Only: boolean
  private readonly rm0390: boolean
  private inFlight?: Stream
  private readonly streams: Stream[] = []
  private isr = [0, 0]

  raiseIrq: (irq: number) => void = () => {}
  sync: () => void = () => {}
  reschedule: () => void = () => {}
  onActive: (on: boolean) => void = () => {}
  onUnsupported: (what: string) => void = () => {}
  /** Bus access for the transfers. */
  readBus: (addr: number, size: 1 | 2 | 4) => number = () => 0
  writeBus: (addr: number, value: number, size: 1 | 2 | 4) => void = () => {}
  cyclesUntilReadable: (addr: number) => number = () => 0
  acknowledge?: (source: string) => void
  coreCycles: () => number = () => 0
  private memoryCopyEnabled = { offset: -1, at: 0 }
  /** Whether a level-type source is asserting its request right now (null: a pulse source or unknown). */
  levelOf: (source: string) => boolean | null = () => null
  private active = false

  constructor(spec: DmaSpec, table: DmaRequestTable, model?: ChipProfile["dma"]) {
    const streamMask = model === "rm0410" ? 0x1fefffff : 0x0fefffff
    const defs: RegDef[] = [
      { name: "LISR", offset: 0x00, rw: 0 },
      { name: "HISR", offset: 0x04, rw: 0 },
      { name: "LIFCR", offset: 0x08, rw: 0 },
      { name: "HIFCR", offset: 0x0c, rw: 0 },
    ]
    for (let s = 0; s < 8; s++) {
      const b = 0x10 + 0x18 * s
      defs.push({ name: `S${s}CR`, offset: b, rw: streamMask }, { name: `S${s}NDTR`, offset: b + 4, rw: 0xffff }, { name: `S${s}PAR`, offset: b + 8 }, { name: `S${s}M0AR`, offset: b + 12 }, { name: `S${s}M1AR`, offset: b + 16 }, { name: `S${s}FCR`, offset: b + 20, reset: 0x21, rw: 0x87 })
    }
    super(spec.name, spec.base, 0x400, defs)
    this.spec = spec
    this.table = table
    this.rm0390 = model === "rm0390"
    this.apb1Only = !!model && spec.name === "DMA1"
    for (let s = 0; s < 8; s++) this.streams.push({ index: s, ndtr0: 0, par0: 0, m0ar0: 0, par: 0, m0ar: 0, ndtr: 0, requests: 0, source: "" })
  }

  reset() {
    super.reset()
    if (!this.streams) return
    this.isr = [0, 0]
    this.inFlight = undefined
    this.stall = 0
    if (this.rm0390) this.budget = 0
    for (const s of this.streams) {
      s.ndtr = s.ndtr0 = 0
      s.requests = 0
      s.source = ""
    }
    this.setActive(false)
  }

  // --- registers ------------------------------------------------------------------------------

  private cr(s: number) {
    return this.regs[(0x10 + 0x18 * s) >>> 2]
  }

  read(offset: number, size: 1 | 2 | 4): number {
    if (this.rm0390 && size !== 4) return 0
    if (this.rm0390 && offset === this.memoryCopyEnabled.offset) this.reportReadBack()
    this.sync()
    return super.read(offset, size)
  }
  peek(offset: number, size: 1 | 2 | 4): number {
    this.sync()
    return super.peek(offset, size)
  }
  write(offset: number, value: number, size: 1 | 2 | 4): void {
    if (this.rm0390 && size !== 4) return
    this.sync()
    super.write(offset, value, size)
    this.stall = 0
    this.reschedule()
  }

  private reportReadBack() {
    const stream = (this.memoryCopyEnabled.offset - 0x10) / 0x18
    const elapsed = this.coreCycles() - this.memoryCopyEnabled.at
    this.memoryCopyEnabled.offset = -1
    if (elapsed > 0 && elapsed <= STORE_CYCLES)
      this.onUnsupported(`${this.name} S${stream}CR read in the instruction after EN starts a memory-to-memory copy: the real stream may hang after 16 bytes until an RCC reset (measured on a NUCLEO-F446RE, not in ES0298)`)
  }

  irqAsserted(irq: number) {
    const index = this.spec.irqs.indexOf(irq)
    if (index < 0) return false
    const enabled = ((this.cr(index) & CR_INTERRUPTS) << 1) | (this.regs[(0x24 + index * 0x18) >>> 2] >>> 7)
    return !!(this.isr[index >> 2] & (enabled << flagShift(index)))
  }

  protected onRead(d: RegDef, current: number): number {
    if (d.name === "LISR") return this.isr[0]
    if (d.name === "HISR") return this.isr[1]
    const m = /^S(\d)NDTR$/.exec(d.name)
    if (m) return this.streams[Number(m[1])].ndtr
    return current
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    if (d.name === "LIFCR" || d.name === "HIFCR") {
      this.isr[d.name === "LIFCR" ? 0 : 1] &= ~written
      return 0
    }
    const m = /^S(\d)(CR|NDTR|FCR|PAR|M0AR|M1AR)$/.exec(d.name)
    if (!m) return
    const s = this.streams[Number(m[1])]
    const reg = m[2]
    const cr = this.cr(s.index)
    if (this.rm0390) {
      if (cr & CR_EN) {
        if (reg === "CR") next = (cr & ~0x1f) | (next & 0x1f)
        else if (reg === "FCR") next = (old & ~0x80) | (next & 0x80)
        else if (reg === "M0AR" || reg === "M1AR") {
          const active = reg === (cr & (1 << 19) ? "M1AR" : "M0AR")
          if (active) this.transferError(s, (0x10 + 0x18 * s.index) >>> 2)
          return !active && cr & CR_DBM ? next : old
        } else return old
      }
      if (reg === "CR" || reg === "FCR") {
        const irq = this.spec.irqs[s.index]
        const asserted = this.irqAsserted(irq)
        this.regs[d.offset >>> 2] = next
        if (!asserted && this.irqAsserted(irq)) this.raiseIrq(irq)
      }
    }
    if (reg === "NDTR") {
      s.ndtr = next & 0xffff
      return
    }
    if (reg === "FCR") {
      if (next & 4 && !(old & 4)) this.onUnsupported(`${this.name} FIFO mode`)
      return next
    }
    if (reg !== "CR") return
    if (next & CR_EN) {
      const report = this.rm0390 && !(old & CR_EN) ? 0 : old
      if (next & CR_DBM && !(report & CR_DBM)) this.onUnsupported(`${this.name} double-buffer mode`)
      if (next & CR_PFCTRL && !(report & CR_PFCTRL)) this.onUnsupported(`${this.name} peripheral flow control`)
      if (next & CR_BURSTS && !(report & CR_BURSTS)) this.onUnsupported(`${this.name} bursts`)
    }
    if (next & CR_EN && !(old & CR_EN)) return this.start(s, next)
    if (old & CR_EN && !(next & CR_EN)) {
      if (this.inFlight === s) {
        s.stopping = true
        return next | CR_EN
      }
      s.requests = 0
      this.regs[d.offset >>> 2] = next
      this.flag(s, F_TCIF, CR_TCIE)
    }
    return next
  }

  /** EN set: latch the addresses and count; the stream runs while EN reads back as 1. */
  private start(s: Stream, cr: number): number {
    const b = (0x10 + 0x18 * s.index) >>> 2
    s.ndtr0 = s.ndtr = this.regs[b + 1] & 0xffff
    s.par0 = s.par = this.regs[b + 2]
    s.m0ar0 = s.m0ar = this.regs[b + 3]
    s.source = this.table[s.index][cr >>> 25] ?? ""
    s.requests = 0
    if (s.ndtr === 0) return cr & ~CR_EN
    if (this.rm0390) {
      const dir = (cr >>> 6) & 3
      s.preload = undefined
      s.stopping = false
      if (dir === 2) {
        this.memoryCopyEnabled = { offset: 0x10 + 0x18 * s.index, at: this.coreCycles() }
        cr &= ~(CR_CIRC | CR_PFCTRL | CR_DBM)
        this.regs[b + 5] |= FCR_DMDIS
      }
      if (!(this.regs[b + 5] & FCR_DMDIS)) {
        cr = (cr & ~(CR_BURSTS | CR_PINCOS | (3 << 13))) | ((cr & (3 << 11)) << 2)
      } else {
        if (cr & (3 << 21)) cr &= ~CR_PINCOS
        if (((cr >>> 11) & 3) !== ((cr >>> 13) & 3)) this.onUnsupported(`${this.name} FIFO packing`)
      }
      this.regs[b] = cr
      if (dir === 3 || (dir === 2 && this.apb1Only) || !this.validPorts(s) || !this.prefetch(s, cr)) {
        this.transferError(s, b)
        return cr & ~CR_EN
      }
    }
    this.regs[b] = cr
    this.poll(s)
    this.setActive(true)
    return cr
  }

  transfersLeft(source: string): number {
    let left = 0
    for (const s of this.streams) {
      const cr = this.cr(s.index)
      if (cr & CR_EN && this.table[s.index][cr >>> 25]?.split("/").includes(source)) left = Math.max(left, s.ndtr)
    }
    return left
  }

  /** Refresh a level-type source's request. */
  private poll(s: Stream) {
    const dir = (this.cr(s.index) >>> 6) & 3
    if (dir === 2) return
    let level: boolean | null = null
    for (const src of s.source.split("/")) {
      const l = this.levelOf(src)
      if (l !== null) level = level || l
    }
    if (level === true) s.requests = Math.max(s.requests, 1)
    else if (level === false) s.requests = 0
  }

  /** A pulse-type source (timer event) or a level source turning on: one request for its streams. */
  request(source: string) {
    let any = false
    for (const s of this.streams) {
      const cr = this.cr(s.index)
      if (!(cr & CR_EN) || s.ndtr === 0 || !s.source.split("/").includes(source)) continue
      const level = this.levelOf(source)
      if (level === null) s.requests++
      else if (level) s.requests = Math.max(s.requests, 1)
      any = true
    }
    if (any) this.setActive(true)
  }

  /** Whether any enabled stream has something to move. */
  private busy() {
    for (const s of this.streams) {
      const cr = this.cr(s.index)
      if (!(cr & CR_EN) || s.ndtr === 0) continue
      if (((cr >>> 6) & 3) === 2 || s.requests > 0) return true
    }
    return false
  }

  // --- transfers ------------------------------------------------------------------------------

  private validPorts(s: Stream) {
    const memory = (addr: number) => addr < 0x10000000 || (addr >= 0x20000000 && addr < 0x20020000) || (addr >= 0x90000000 && addr < 0xa0000000)
    if (this.apb1Only) return memory(s.m0ar) && s.par >= 0x40000000 && s.par < 0x40010000
    const matrix = (addr: number) => memory(addr) || (addr >= 0x40000000 && addr < 0x40080000) || (addr >= 0x50000000 && addr < 0x50050400)
    return matrix(s.m0ar) && matrix(s.par)
  }

  private prefetch(s: Stream, cr: number) {
    s.preload = undefined
    if (((cr >>> 6) & 3) !== 1 || this.regs[(0x24 + 0x18 * s.index) >>> 2] & FCR_DMDIS) return true
    if (this.cyclesUntilReadable(s.m0ar)) return true
    try {
      s.preload = this.readBus(s.m0ar, (1 << ((cr >>> 11) & 3)) as 1 | 2 | 4)
      return true
    } catch {
      return false
    }
  }

  private stalledCycles(s: Stream) {
    const memoryToPeripheral = ((this.cr(s.index) >>> 6) & 3) === 1
    if (memoryToPeripheral && s.preload !== undefined) return 0
    return this.cyclesUntilReadable(memoryToPeripheral ? s.m0ar : s.par)
  }

  private transfer(s: Stream) {
    const b = (0x10 + 0x18 * s.index) >>> 2
    const cr = this.regs[b]
    const dir = (cr >>> 6) & 3
    const psize = (1 << ((cr >>> 11) & 3)) as 1 | 2 | 4
    const msize = (1 << ((cr >>> 13) & 3)) as 1 | 2 | 4
    if (this.rm0390) {
      if (!this.validPorts(s)) return this.transferError(s, b)
    } else if (this.apb1Only) {
      if (dir === 2 || s.par < 0x40000000 || s.par >= 0x40010000) return this.transferError(s, b)
      if (s.m0ar >= 0x40000000 && s.m0ar < 0x60000000) return this.transferError(s, b)
    }
    try {
      if (dir === 0) {
        // Peripheral → memory.
        const v = this.readBus(s.par, psize)
        this.writeBus(s.m0ar, v, msize)
      } else if (dir === 1) {
        const v = s.preload ?? this.readBus(s.m0ar, msize)
        this.writeBus(s.par, v, psize)
      } else {
        // Memory → memory: PAR is the source, M0AR the destination.
        const v = this.readBus(s.par, psize)
        this.writeBus(s.m0ar, v, msize)
      }
    } catch {
      // An address nothing answers: transfer error, stream disabled.
      return this.transferError(s, b)
    }
    if (dir !== 2) this.acknowledge?.(s.source)
    if (cr & CR_PINC) s.par += this.rm0390 && cr & CR_PINCOS ? 4 : psize
    if (cr & CR_MINC) s.m0ar += msize
    s.ndtr--
    if (s.requests > 0) s.requests--
    const half = s.ndtr0 >>> 1
    if (s.ndtr === s.ndtr0 - half && half > 0) this.flag(s, F_HTIF, CR_HTIE)
    if (s.ndtr === 0 || s.stopping) {
      this.flag(s, F_TCIF, CR_TCIE)
      if (cr & CR_CIRC && !s.stopping) {
        s.ndtr = s.ndtr0
        s.par = s.par0
        s.m0ar = s.m0ar0
      } else {
        this.regs[b] &= ~CR_EN
        s.requests = 0
        return
      }
    }
    if (this.rm0390 && (!this.validPorts(s) || !this.prefetch(s, cr))) return this.transferError(s, b)
    this.poll(s)
  }

  private transferError(s: Stream, crIndex: number) {
    if (this.inFlight === s) this.inFlight = undefined
    this.flag(s, F_TEIF, CR_TEIE)
    this.regs[crIndex] &= ~CR_EN
    s.requests = 0
  }

  private flag(s: Stream, bit: number, enable: number) {
    const half = s.index >> 2
    this.isr[half] |= bit << flagShift(s.index)
    if (this.cr(s.index) & enable) this.raiseIrq(this.spec.irqs[s.index])
  }

  // --- clocking -------------------------------------------------------------------------------

  private setActive(on: boolean) {
    if (on === this.active) return
    this.active = on
    this.onActive(on)
  }
  private budget = 0
  private stall = 0

  private highestPriority() {
    let best: Stream | undefined
    let priority = -1
    for (const s of this.streams) {
      const cr = this.cr(s.index)
      const pl = (cr >>> 16) & 3
      if (!(cr & CR_EN) || !s.ndtr || pl <= priority) continue
      if (((cr >>> 6) & 3) !== 2 && !s.requests) continue
      best = s
      priority = pl
    }
    return best
  }

  tick(cycles: number) {
    this.stall = Math.max(0, this.stall - cycles)
    if (this.stall) return
    this.budget += cycles
    if (this.rm0390) {
      while (this.budget > 0) {
        this.inFlight ??= this.highestPriority()
        if (!this.inFlight) {
          this.budget = 0
          this.setActive(false)
          return
        }
        if (this.budget < CYCLES_PER_TRANSFER) return
        this.stall = this.stalledCycles(this.inFlight)
        if (this.stall) {
          this.budget = 0
          return
        }
        const stream = this.inFlight
        this.inFlight = undefined
        this.budget -= CYCLES_PER_TRANSFER
        this.transfer(stream)
      }
      if (!this.busy()) this.setActive(false)
      return
    }
    while (this.budget >= CYCLES_PER_TRANSFER) {
      let moved = false
      for (const s of this.streams) {
        const cr = this.cr(s.index)
        if (!(cr & CR_EN) || s.ndtr === 0) continue
        if (((cr >>> 6) & 3) === 2 || s.requests > 0) {
          this.stall = this.stalledCycles(s)
          if (this.stall) {
            this.budget = 0
            return
          }
          this.transfer(s)
          moved = true
          this.budget -= CYCLES_PER_TRANSFER
          if (this.budget < CYCLES_PER_TRANSFER) break
        }
      }
      if (!moved) break
    }
    if (!this.busy()) {
      this.budget = 0
      this.setActive(false)
    }
  }

  cyclesUntilEvent(): number {
    return this.busy() ? Math.max(1, this.stall, CYCLES_PER_TRANSFER - this.budget) : Infinity
  }
}

// --- the STM32F4/F7 controllers ---------------------------------------------------------------

export const DMA_SPECS: DmaSpec[] = [
  { name: "DMA1", base: 0x40026000, irqs: [11, 12, 13, 14, 15, 16, 17, 47] },
  { name: "DMA2", base: 0x40026400, irqs: [56, 57, 58, 59, 60, 68, 69, 70] },
]

// [stream][channel] → request source (RM0090 tables 42 and 43; "" = none).
export const DMA1_REQUESTS: DmaRequestTable = [
  ["SPI3_RX", "I2C1_RX", "TIM4_CH1", "I2S3_EXT_RX", "UART5_RX", "UART8_TX", "TIM5_CH3/TIM5_UP", ""],
  ["", "", "", "TIM2_UP/TIM2_CH3", "USART3_RX", "UART7_TX", "TIM5_CH4/TIM5_TRIG", "TIM6_UP"],
  ["SPI3_RX", "TIM7_UP", "I2S3_EXT_RX", "I2C3_RX", "UART4_RX", "TIM3_CH4/TIM3_UP", "TIM5_CH1", "I2C2_RX"],
  ["SPI2_RX", "", "TIM4_CH2", "I2S2_EXT_RX", "USART3_TX", "UART7_RX", "TIM5_CH4/TIM5_TRIG", "I2C2_RX"],
  ["SPI2_TX", "TIM7_UP", "I2S2_EXT_TX", "I2C3_TX", "UART4_TX", "TIM3_CH1/TIM3_TRIG", "TIM5_CH2", "USART3_TX"],
  ["SPI3_TX", "I2C1_RX", "I2S3_EXT_TX", "TIM2_CH1", "USART2_RX", "TIM3_CH2", "", "DAC1"],
  ["", "I2C1_TX", "TIM4_UP", "TIM2_CH2/TIM2_CH4", "USART2_TX", "UART8_RX", "TIM5_UP", "DAC2"],
  ["SPI3_TX", "I2C1_TX", "TIM4_CH3", "TIM2_UP/TIM2_CH4", "UART5_TX", "TIM3_CH3", "", "I2C2_TX"],
]
export const DMA2_REQUESTS: DmaRequestTable = [
  ["ADC1", "", "ADC3", "SPI1_RX", "SPI4_RX", "", "TIM1_TRIG", ""],
  ["", "DCMI", "ADC3", "", "SPI4_TX", "USART6_RX", "TIM1_CH1", "TIM8_UP"],
  ["TIM8_CH1/TIM8_CH2/TIM8_CH3", "ADC2", "", "SPI1_RX", "USART1_RX", "USART6_RX", "TIM1_CH2", "TIM8_CH1"],
  ["", "ADC2", "SPI5_RX", "SPI1_TX", "SDIO", "SPI4_RX", "TIM1_CH1", "TIM8_CH2"],
  ["ADC1", "", "SPI5_TX", "", "", "SPI4_TX", "TIM1_CH4/TIM1_TRIG/TIM1_COM", "TIM8_CH3"],
  ["", "SPI6_TX", "CRYP_OUT", "SPI1_TX", "USART1_RX", "", "TIM1_UP", "SPI5_RX"],
  ["TIM1_CH1/TIM1_CH2/TIM1_CH3", "SPI6_RX", "CRYP_IN", "", "SDIO", "USART6_TX", "TIM1_CH3", "SPI5_TX"],
  ["", "DCMI", "HASH_IN", "", "USART1_TX", "USART6_TX", "", "TIM8_CH4/TIM8_TRIG/TIM8_COM"],
]

export const RM0390_REQUESTS: DmaRequestTable[] = [
  [
    ["SPI3_RX", "I2C1_RX", "TIM4_CH1", "", "UART5_RX", "", "TIM5_CH3/TIM5_UP", ""],
    ["SPDIFRX_DT", "I2C3_RX", "", "TIM2_UP/TIM2_CH3", "USART3_RX", "", "TIM5_CH4/TIM5_TRIG", "TIM6_UP"],
    ["SPI3_RX", "TIM7_UP", "FMPI2C1_RX", "I2C3_RX", "UART4_RX", "TIM3_CH4/TIM3_UP", "TIM5_CH1", "I2C2_RX"],
    ["SPI2_RX", "", "TIM4_CH2", "", "USART3_TX", "", "TIM5_CH4/TIM5_TRIG", "I2C2_RX"],
    ["SPI2_TX", "TIM7_UP", "", "I2C3_TX", "UART4_TX", "TIM3_CH1/TIM3_TRIG", "TIM5_CH2", "USART3_TX"],
    ["SPI3_TX", "I2C1_RX", "FMPI2C1_TX", "TIM2_CH1", "USART2_RX", "TIM3_CH2", "", "DAC1"],
    ["SPDIFRX_CS", "I2C1_TX", "TIM4_UP", "TIM2_CH2/TIM2_CH4", "USART2_TX", "", "TIM5_UP", "DAC2"],
    ["SPI3_TX", "I2C1_TX", "TIM4_CH3", "TIM2_UP/TIM2_CH4", "UART5_TX", "TIM3_CH3", "", "I2C2_TX"],
  ],
  [
    ["ADC1", "", "ADC3", "SPI1_RX", "SPI4_RX", "", "TIM1_TRIG", ""],
    ["SAI1_A", "DCMI", "ADC3", "", "SPI4_TX", "USART6_RX", "TIM1_CH1", "TIM8_UP"],
    ["TIM8_CH1/TIM8_CH2/TIM8_CH3", "ADC2", "", "SPI1_RX", "USART1_RX", "USART6_RX", "TIM1_CH2", "TIM8_CH1"],
    ["SAI1_A", "ADC2", "", "SPI1_TX", "SDIO", "SPI4_RX", "TIM1_CH1", "TIM8_CH2"],
    ["ADC1", "SAI1_B", "", "SAI2_A", "", "SPI4_TX", "TIM1_CH4/TIM1_TRIG/TIM1_COM", "TIM8_CH3"],
    ["SAI1_B", "", "", "SPI1_TX", "USART1_RX", "", "TIM1_UP", ""],
    ["TIM1_CH1/TIM1_CH2/TIM1_CH3", "", "", "SAI2_B", "SDIO", "USART6_TX", "TIM1_CH3", ""],
    ["SAI2_B", "DCMI", "", "QUADSPI", "USART1_TX", "USART6_TX", "", "TIM8_CH4/TIM8_TRIG/TIM8_COM"],
  ],
]

export const RM0410_REQUESTS: DmaRequestTable[] = [
  [
    ["SPI3_RX", "I2C1_RX", "TIM4_CH1", "", "UART5_RX", "UART8_TX", "TIM5_CH3/TIM5_UP", "", "I2C3_TX", ""],
    ["SPDIFRX_DT", "I2C3_RX", "", "TIM2_UP/TIM2_CH3", "USART3_RX", "UART7_TX", "TIM5_CH4/TIM5_TRIG", "TIM6_UP", "I2C4_RX", "SPI2_RX"],
    ["SPI3_RX", "TIM7_UP", "I2C4_RX", "I2C3_RX", "UART4_RX", "TIM3_CH4/TIM3_UP", "TIM5_CH1", "I2C2_RX", "", ""],
    ["SPI2_RX", "", "TIM4_CH2", "", "USART3_TX", "UART7_RX", "TIM5_CH4/TIM5_TRIG", "I2C2_RX", "", ""],
    ["SPI2_TX", "TIM7_UP", "", "I2C3_TX", "UART4_TX", "TIM3_CH1/TIM3_TRIG", "TIM5_CH2", "USART3_TX", "I2C2_TX", ""],
    ["SPI3_TX", "I2C1_RX", "I2C4_TX", "TIM2_CH1", "USART2_RX", "TIM3_CH2", "", "DAC1", "", ""],
    ["SPDIFRX_CS", "I2C1_TX", "TIM4_UP", "TIM2_CH2/TIM2_CH4", "USART2_TX", "UART8_RX", "TIM5_UP", "DAC2", "I2C4_TX", "SPI2_TX"],
    ["SPI3_TX", "I2C1_TX", "TIM4_CH3", "TIM2_UP/TIM2_CH4", "UART5_TX", "TIM3_CH3", "", "I2C2_TX", "", ""],
  ],
  [
    ["ADC1", "", "ADC3", "SPI1_RX", "SPI4_RX", "", "TIM1_TRIG", "", "DFSDM1_FLT0", "JPEG_IN", "SAI1_B", "SDMMC2"],
    ["SAI1_A", "DCMI", "ADC3", "", "SPI4_TX", "USART6_RX", "TIM1_CH1", "TIM8_UP", "DFSDM1_FLT1", "JPEG_OUT", "SAI2_B", ""],
    ["TIM8_CH1/TIM8_CH2/TIM8_CH3", "ADC2", "", "SPI1_RX", "USART1_RX", "USART6_RX", "TIM1_CH2", "TIM8_CH1", "DFSDM1_FLT2", "SPI4_TX", "SAI2_A", "QUADSPI"],
    ["SAI1_A", "ADC2", "SPI5_RX", "SPI1_TX", "SDMMC1", "SPI4_RX", "TIM1_CH1", "TIM8_CH2", "DFSDM1_FLT3", "JPEG_IN", "", ""],
    ["ADC1", "SAI1_B", "SPI5_TX", "SAI2_A", "", "SPI4_TX", "TIM1_CH4/TIM1_TRIG/TIM1_COM", "TIM8_CH3", "DFSDM1_FLT0", "JPEG_OUT", "", ""],
    ["SAI1_B", "SPI6_TX", "", "SPI1_TX", "USART1_RX", "", "TIM1_UP", "SPI5_RX", "DFSDM1_FLT1", "SPI5_RX", "", "SDMMC2"],
    ["TIM1_CH1/TIM1_CH2/TIM1_CH3", "SPI6_RX", "", "SAI2_B", "SDMMC1", "USART6_TX", "TIM1_CH3", "SPI5_TX", "DFSDM1_FLT2", "", "SAI1_A", ""],
    ["SAI2_B", "DCMI", "", "QUADSPI", "USART1_TX", "USART6_TX", "", "TIM8_CH4/TIM8_TRIG/TIM8_COM", "DFSDM1_FLT3", "", "", ""],
  ],
]

/** STM32F411xC/E, RM0383 Rev 3 Table 27 (DMA1) and Table 28 (DMA2): [stream][channel]. */
export const F411_DMA1_REQUESTS: DmaRequestTable = [
  ["SPI3_RX", "I2C1_RX", "TIM4_CH1", "I2S3_EXT_RX", "", "", "TIM5_CH3/TIM5_UP", ""],
  ["I2C1_TX", "I2C3_RX", "", "TIM2_UP/TIM2_CH3", "", "", "TIM5_CH4/TIM5_TRIG", ""],
  ["SPI3_RX", "", "I2S3_EXT_RX", "I2C3_RX", "", "TIM3_CH4/TIM3_UP", "TIM5_CH1", "I2C2_RX"],
  ["SPI2_RX", "", "TIM4_CH2", "I2S2_EXT_RX", "", "", "TIM5_CH4/TIM5_TRIG", "I2C2_RX"],
  ["SPI2_TX", "", "I2S2_EXT_TX", "I2C3_TX", "", "TIM3_CH1/TIM3_TRIG", "TIM5_CH2", ""],
  ["SPI3_TX", "I2C1_RX", "I2S3_EXT_TX", "TIM2_CH1", "USART2_RX", "TIM3_CH2", "I2C3_TX", ""],
  ["", "I2C1_TX", "TIM4_UP", "TIM2_CH2/TIM2_CH4", "USART2_TX", "", "TIM5_UP", ""],
  ["SPI3_TX", "I2C1_TX", "TIM4_CH3", "TIM2_UP/TIM2_CH4", "", "TIM3_CH3", "USART2_RX", "I2C2_TX"],
]
export const F411_DMA2_REQUESTS: DmaRequestTable = [
  ["ADC1", "", "", "SPI1_RX", "SPI4_RX", "", "TIM1_TRIG", ""],
  ["", "", "", "", "SPI4_TX", "USART6_RX", "TIM1_CH1", ""],
  ["", "", "SPI1_TX", "SPI1_RX", "USART1_RX", "USART6_RX", "TIM1_CH2", ""],
  ["", "", "SPI5_RX", "SPI1_TX", "SDIO", "SPI4_RX", "TIM1_CH1", ""],
  ["ADC1", "", "SPI5_TX", "", "SPI4_RX", "SPI4_TX", "TIM1_CH4/TIM1_TRIG/TIM1_COM", ""],
  ["", "", "", "SPI1_TX", "USART1_RX", "SPI5_TX", "TIM1_UP", "SPI5_RX"],
  ["TIM1_CH1/TIM1_CH2/TIM1_CH3", "", "", "", "SDIO", "USART6_TX", "TIM1_CH3", "SPI5_TX"],
  ["", "", "", "", "USART1_TX", "USART6_TX", "", ""],
]

/**
 * STM32F401xB/C/D/E, RM0368 Rev 6 Tables 28/29: the F411's map without SPI5 and with nine cells empty
 * (DMA1 S1 ch0 I2C1_TX, S7 ch6 USART2_RX; DMA2 S2 ch2 SPI1_TX, S4 ch4 SPI4_RX and every SPI5 request).
 */
const F401_EMPTY: [table: 1 | 2, stream: number, channel: number][] = [
  [1, 1, 0], [1, 7, 6], [2, 2, 2], [2, 3, 2], [2, 4, 2], [2, 4, 4], [2, 5, 5], [2, 5, 7], [2, 6, 7],
]
const without = (table: DmaRequestTable, n: 1 | 2): DmaRequestTable => table.map((stream, s) => stream.map((source, c) => (F401_EMPTY.some(([t, ss, cc]) => t === n && ss === s && cc === c) ? "" : source)))
export const F401_DMA1_REQUESTS: DmaRequestTable = without(F411_DMA1_REQUESTS, 1)
export const F401_DMA2_REQUESTS: DmaRequestTable = without(F411_DMA2_REQUESTS, 2)
