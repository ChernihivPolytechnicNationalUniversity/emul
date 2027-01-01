import type { PadDrive } from "../../periph/gpio"
import type { SwDp } from "./sw-dp"

/** The pads after the GPIOs, by their number in the simulator. */
export const SWCLK = 48
export const SWDIO = 49
const FORCE = { ATTACH: 8, CLOCK: 4, DATA: 2, RESET: 6 } as const
const IE = 1 << 6
const OD = 1 << 7
const PUE = 1 << 3
const PDE = 1 << 2

/** The debug port's two lines: the pads, or SYSCFG DBGFORCE when the program has taken them (RP2350 datasheet, 3.5.5). */
export class SerialWire {
  private readonly dp: SwDp
  private readonly pad: (n: 0 | 1) => number
  private readonly external: (boolean | undefined)[] = [undefined, undefined]
  private force: number = FORCE.RESET
  private clock = true
  private shown: PadDrive = null
  onDrive: (drive: PadDrive, time: number) => void = () => {}

  constructor(dp: SwDp, pad: (n: 0 | 1) => number) {
    this.dp = dp
    this.pad = pad
  }
  private get attached() {
    return (this.force & FORCE.ATTACH) !== 0
  }
  private input(n: 0 | 1) {
    const pad = this.pad(n)
    return (pad & IE) !== 0 && (this.external[n] ?? (pad & PUE) !== 0)
  }
  private pull(n: 0 | 1): PadDrive {
    return (this.pad(n) & (PUE | PDE)) === PDE ? "pulldown" : null
  }
  /** What a pad puts on its contact; its pull-up is a part of the board's model. */
  drive(n: 0 | 1): PadDrive {
    const level = n && !this.attached && !(this.pad(1) & OD) ? this.dp.drive : null
    return level === null ? this.pull(n) : level ? "high" : "low"
  }
  setPad(n: 0 | 1, level: boolean, time: number) {
    this.external[n] = level
    this.moved(time)
  }
  writeForce(v: number, time: number) {
    this.force = v & 14
    this.moved(time)
  }
  readForce() {
    return this.force | ((this.dp.drive ?? true) ? 1 : 0)
  }
  resetForce(time: number) {
    this.writeForce(FORCE.RESET, time)
  }
  /** The port was reset, or a pad set up anew. */
  refresh(time: number) {
    const now = this.drive(1)
    if (now === this.shown) return
    this.shown = now
    this.onDrive(now, time)
  }
  private moved(time: number) {
    const clock = this.attached ? (this.force & FORCE.CLOCK) !== 0 : this.input(0)
    if (clock && !this.clock) this.dp.rise(this.attached ? (this.force & FORCE.DATA) !== 0 : (this.dp.drive ?? this.input(1)), time)
    this.clock = clock
    this.refresh(time)
  }
}
