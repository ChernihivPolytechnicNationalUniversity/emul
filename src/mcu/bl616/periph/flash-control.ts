import type { Nor } from "../nor"
import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const BUFFER = 0x600
const BUFFER_BYTES = 256
const BUSY = 1
const TRIGGER = 2
const DATA_OUT = 1 << 23
const DATA = 1 << 24
const DUMMY = 1 << 25
const ADDRESS = 1 << 26
const COMMAND = 1 << 27
const QUAD_COMMAND = 1 << 31
const DONE = 1 << 16
const DONE_CLEAR = 1 << 17
const DONE_SET = 1 << 18
const CORE_OWNS = 1 << 28
const ENABLED = 1 << 29
const OFFSET_LOCKED = 1 << 7
const DECRYPTS = 1
const CONTROL = 0x00, OWNER = 0x04, SEND = 0x08, FIRST = 0x0c, SECOND = 0x10, AES = 0x28, PADS = 0x70, IMAGE = 0xa0, IMAGE2 = 0xa4, SEND2 = 0xc8
/** Lines that carry the address and the data in each of the bus modes. */
const LINES: readonly [address: number, data: number][] = [[1, 1], [1, 2], [1, 4], [2, 2], [4, 4]]
const AFTER_BOOT = 0xf0000000 | 0

/** SF_CTRL, which sends commands to the flash and maps it for the core (Bouffalo SDK, bflb_sf_ctrl.c and sf_ctrl_reg.h). */
export class FlashControl implements Peripheral {
  private readonly soc: Soc
  private readonly nor: Nor
  private readonly clock: () => number
  private readonly regs = new Map<number, number>()
  private readonly buffer = new Uint8Array(BUFFER_BYTES)
  private until = NEVER
  private done = false
  /** Where in the flash the core's view of it starts, by the register for its group. */
  onOffset: (offset: number) => void = () => {}
  onUnsupported: (what: string) => void = () => {}

  constructor(soc: Soc, nor: Nor, clock: () => number) {
    this.soc = soc
    this.nor = nor
    this.clock = clock
  }
  reset() {
    this.regs.clear()
    this.regs.set(SEND, COMMAND)
    this.buffer.fill(0)
    this.until = NEVER
    this.done = false
    this.interrupts()
  }
  /** What the boot ROM leaves when it starts a program: the core reads the flash. */
  booted(offset: number) {
    this.regs.set(OWNER, AFTER_BOOT)
    this.regs.set(IMAGE, offset)
  }
  private get(o: number) {
    return this.regs.get(o) ?? 0
  }
  get offset() {
    return this.get(IMAGE)
  }
  get expiry() {
    return this.until
  }
  expire() {
    this.until = NEVER
    this.done = true
    this.interrupts()
    this.soc.reschedule()
  }
  private interrupts() {
    this.soc.interrupt(IRQ.SF1, this.done)
    this.soc.interrupt(IRQ.SF0, this.done)
  }
  private send(v: number) {
    if (this.until !== NEVER || !(this.get(OWNER) & ENABLED) || this.get(OWNER) & CORE_OWNS || !this.clock()) return
    const field = (at: number, width: number) => ((v >>> at) & (2 ** width - 1)) + 1
    const [first, second] = [this.get(FIRST), this.get(SECOND)]
    const out = [24, 16, 8, 0].flatMap((s) => (first >>> s) & 255).concat([24, 16, 8, 0].map((s) => (second >>> s) & 255))
    const commands = v & COMMAND ? field(20, 3) : 0
    const addresses = v & ADDRESS ? field(17, 3) : 0
    const dummies = v & DUMMY ? field(12, 5) : 0
    const count = v & DATA ? field(2, 10) : 0
    if (count > BUFFER_BYTES) this.onUnsupported("a flash command with more data than the controller's 256-byte buffer")
    const length = Math.min(count, BUFFER_BYTES)
    const address = out.slice(commands, commands + Math.min(addresses, 3)).reduce((a, b) => a * 256 + b, 0)
    if (commands) {
      const answer = this.nor.command(out[0], address, v & DATA_OUT ? this.buffer.subarray(0, length) : [], v & DATA_OUT ? 0 : length)
      if (!(v & DATA_OUT)) this.buffer.set(answer)
    }
    const [address4, data4] = LINES[(v >>> 28) & 7] ?? LINES[0]
    const clocks = (commands * 8) / (v & QUAD_COMMAND ? 4 : 1) + ((addresses + dummies) * 8) / address4 + (count * 8) / data4
    this.until = this.soc.time + clocks / this.clock()
    this.soc.reschedule()
  }
  read(o: number) {
    if (o >= BUFFER) return o < BUFFER + BUFFER_BYTES ? new DataView(this.buffer.buffer).getInt32(o - BUFFER, true) : 0
    if (o === CONTROL) return this.get(o) | (this.done ? DONE : 0)
    if (o === SEND) return this.get(o) | (this.until === NEVER ? 0 : BUSY)
    return this.get(o)
  }
  write(o: number, v: number) {
    if (o >= BUFFER) {
      if (o < BUFFER + BUFFER_BYTES) new DataView(this.buffer.buffer).setInt32(o - BUFFER, v, true)
      return
    }
    if (o === CONTROL) {
      if (v & DONE_CLEAR) this.done = false
      if (v & DONE_SET) this.done = true
      this.regs.set(o, v & ~(DONE | DONE_CLEAR | DONE_SET))
      return this.interrupts()
    }
    if ((o === IMAGE || o === IMAGE2) && this.get(PADS) & OFFSET_LOCKED) return
    const before = this.get(o)
    this.regs.set(o, o === SEND ? v & ~BUSY : v)
    if (o === SEND && v & TRIGGER && !(before & TRIGGER)) this.send(v)
    else if (o === SEND2 && v & TRIGGER) this.onUnsupported("the second flash port")
    else if (o === IMAGE && v !== before) this.onOffset(v)
    else if (o === AES && v & DECRYPTS && !(before & DECRYPTS)) this.onUnsupported("flash decrypted on the fly")
  }
}
