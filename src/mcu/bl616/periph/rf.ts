import { NEVER, type Peripheral, type Soc, XTAL_HZ } from "../soc"

const LO = 0xa0
const AMPLITUDE = 0xa4
const COUNTER = 0xa8
const COUNTER_CONTROL = 0xac
const METER = 0x618
const METER_I = 0x620
const METER_Q = 0x624

const COUNT = 1 << 4
const COUNTED = 1 << 20
const TOO_STRONG = 1 << 12
const MEASURE = 1 << 29
const MEASURED = 1 << 28

/** Assumed: Bouffalo Lab publishes neither the range of the oscillator nor the current it needs. */
const OSCILLATOR = { code: 128, hz: 2402e6, stepHz: 3e6, current: 30 }
const METER_SECONDS = 25e-6
const DONE = 0

/** The analog front end at 0x20001000, by what libbl616_phyrf.a (rf_pri.o) starts, waits for and reads back. */
export class RadioFront implements Peripheral {
  private readonly soc: Soc
  private count = 0
  private counted = NEVER
  private measured = NEVER

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.count = 0
    this.counted = this.measured = NEVER
  }
  get expiry() {
    return Math.min(this.counted || NEVER, this.measured || NEVER)
  }
  expire() {
    const { time } = this.soc
    if (this.counted <= time) this.counted = DONE
    if (this.measured <= time) this.measured = DONE
  }
  /** Every register reads back what was written, but for the results the front end puts in. */
  read(offset: number, held: (offset: number) => number = () => 0) {
    const v = held(offset)
    const { time } = this.soc
    switch (offset) {
      case AMPLITUDE: return ((held(LO) >>> 16) & 63) > OSCILLATOR.current ? v | TOO_STRONG : v & ~TOO_STRONG
      case COUNTER: return (this.count << 16) | (v & 0xffff)
      case COUNTER_CONTROL: return time >= this.counted ? v | COUNTED : v & ~COUNTED
      case METER: return time >= this.measured ? v | MEASURED : v & ~MEASURED
      case METER_I:
      case METER_Q: return 0
      default: return v
    }
  }
  write(offset: number, v: number, held: (offset: number) => number = () => 0) {
    const rose = (bit: number) => (v & ~held(offset) & bit) !== 0
    if (offset === COUNTER_CONTROL) {
      if (rose(COUNT)) this.startCount(held(LO) & 0xff, held(COUNTER) & 0xffff)
      else if (!(v & COUNT)) this.counted = NEVER
    }
    if (offset === METER) {
      if (rose(MEASURE)) this.measured = this.soc.time + METER_SECONDS
      else if (!(v & MEASURE)) this.measured = NEVER
    }
    this.soc.reschedule()
  }
  /** The counter runs for the given number of crystal periods on a third of the carrier, as channel_cnt_table has it. */
  private startCount(code: number, periods: number) {
    const hz = OSCILLATOR.hz - (code - OSCILLATOR.code) * OSCILLATOR.stepHz
    this.count = Math.floor((periods * hz) / (3 * XTAL_HZ)) & 0xffff
    this.counted = this.soc.time + periods / XTAL_HZ
  }
}
