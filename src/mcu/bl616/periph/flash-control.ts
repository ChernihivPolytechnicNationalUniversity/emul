import type { CipherRegion } from "../flash-cipher"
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
const BY_UNITS = 1 << 3
const TWEAK_KEY_CHOICE = 1 << 4
/** The order of the key, the vector and the data in which the SDK runs the AES. */
const BIG_ENDIAN = 15 << 20
const KEY_BYTES = [16, 32, 24, 0]
const REGIONS = 3
const REGION = 0x200, REGION_SIZE = 0x80, VECTOR = 0x20, BASE = 0x2c, START = 0x30, END = 0x34
const KIB = 1024
const KIB_MASK = 0x7ffff
const FUSED_KEY = 1 << 29
const IN_USE = 1 << 30
const LOCKED = 1 << 31
const KEYS_MOVED = 3 << 12
const CONTROL = 0x00, OWNER = 0x04, SEND = 0x08, FIRST = 0x0c, SECOND = 0x10, AES = 0x28, PADS = 0x70, IMAGE = 0xa0, IMAGE2 = 0xa4, SEND2 = 0xc8
/** Lines that carry the address and the data in each of the bus modes. */
const LINES: readonly [address: number, data: number][] = [[1, 1], [1, 2], [1, 4], [2, 2], [4, 4]]
const AFTER_BOOT = 0xf0000000 | 0
/** Where the fuses keep the key of a region, 0 when that is not published (bflb_sp_port.c for the regions, bflb_fw_post_proc 1.4.8 for the fuses). */
const fusedAt = (region: number, bytes: number) => (region === 0 ? 0x3c : region === 1 ? ({ 16: 0x4c, 32: 0x80 }[bytes] ?? 0) : 0)
const swapped = (v: number) => ((v & 255) << 24) | ((v & 0xff00) << 8) | ((v >> 8) & 0xff00) | (v >>> 24)

/** An encrypted program as the loader has found it. */
export type Encrypted = { region: number; bytes: number; xts: boolean; locks: boolean; vector: Uint8Array; from: number; length: number }

/** SF_CTRL, which sends commands to the flash and maps it for the core (Bouffalo SDK, bflb_sf_ctrl.c and sf_ctrl_reg.h). */
export class FlashControl implements Peripheral {
  private readonly soc: Soc
  private readonly nor: Nor
  private readonly clock: () => number
  private readonly regs = new Map<number, number>()
  private readonly buffer = new Uint8Array(BUFFER_BYTES)
  private until = NEVER
  private done = false
  private readonly fuses: Uint8Array
  /** The core's view of the flash has another start or another cipher. */
  onView: () => void = () => {}
  onUnsupported: (what: string) => void = () => {}

  constructor(soc: Soc, nor: Nor, clock: () => number, fuses: Uint8Array) {
    this.fuses = fuses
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
  /** What a loader sets for an encrypted program (Bouffalo SDK, boot2_isp, bflb_sp_boot2_set_encrypt). */
  decipher({ region, bytes, xts, locks, vector, from, length }: Encrypted) {
    const at = REGION + REGION_SIZE * region
    const words = new DataView(vector.buffer, vector.byteOffset)
    for (let n = 0; n < 3; n++) this.regs.set(at + VECTOR + 4 * n, words.getInt32(4 * n, true))
    this.regs.set(at + BASE, swapped(from))
    this.regs.set(at + END, Math.floor((from + length - 1) / KIB))
    this.regs.set(at + START, Math.floor(from / KIB) | FUSED_KEY | IN_USE | (locks ? LOCKED : 0))
    this.regs.set(CONTROL, this.get(CONTROL) | BIG_ENDIAN)
    this.regs.set(AES, (KEY_BYTES.indexOf(bytes) << 1) | (xts ? BY_UNITS : 0) | DECRYPTS)
  }
  /** The stretches of the flash the core reads deciphered, none while the AES is off (bflb_sf_ctrl.c, bflb_sf_ctrl_aes_*). */
  get regions(): CipherRegion[] {
    const how = this.get(AES)
    if (!(how & DECRYPTS)) return []
    const xts = (how & BY_UNITS) !== 0
    const bytes = KEY_BYTES[(how >> 1) & 3]
    if ((this.get(CONTROL) & BIG_ENDIAN) !== BIG_ENDIAN) return this.obscure("the flash deciphered in little-endian order")
    if (xts ? bytes !== 16 || how & TWEAK_KEY_CHOICE : !bytes) return this.obscure("this kind of AES key for the flash")
    return Array.from({ length: REGIONS }, (_, n) => n).flatMap((n) => {
      const at = REGION + REGION_SIZE * n
      const start = this.get(at + START)
      if (!(start & IN_USE)) return []
      const key = start & FUSED_KEY ? this.fused(n, xts ? 32 : bytes) : this.stored(at, xts ? 32 : bytes)
      if (!key) return this.obscure("the key fuses of this flash region")
      const from = (start & KIB_MASK) * KIB
      const to = ((this.get(at + END) & KIB_MASK) + 1) * KIB
      return [{ from, to, base: swapped(this.get(at + BASE)) >>> 0, key: xts ? key.slice(0, 16) : key, tweak: xts ? key.slice(16) : null, vector: this.stored(at + VECTOR, 12) }]
    })
  }
  private obscure(what: string): CipherRegion[] {
    this.onUnsupported(what)
    return []
  }
  private stored(from: number, bytes: number) {
    return new Uint8Array(Int32Array.from({ length: bytes / 4 }, (_, n) => this.get(from + 4 * n)).buffer)
  }
  private fused(region: number, bytes: number) {
    const at = fusedAt(region, bytes)
    return at && !(new DataView(this.fuses.buffer).getInt32(0, true) & KEYS_MOVED) ? this.fuses.slice(at, at + bytes) : null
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
      const turned = (v ^ this.get(o)) & BIG_ENDIAN
      this.regs.set(o, v & ~(DONE | DONE_CLEAR | DONE_SET))
      if (turned && this.get(AES) & DECRYPTS) this.onView()
      return this.interrupts()
    }
    if ((o === IMAGE || o === IMAGE2) && this.get(PADS) & OFFSET_LOCKED) return
    const inRegion = o >= REGION && o < REGION + REGIONS * REGION_SIZE
    if (inRegion && this.get((o & -REGION_SIZE) + START) & LOCKED) return
    const before = this.get(o)
    this.regs.set(o, o === SEND ? v & ~BUSY : v)
    if (o === SEND && v & TRIGGER && !(before & TRIGGER)) this.send(v)
    else if (o === SEND2 && v & TRIGGER) this.onUnsupported("the second flash port")
    else if (v === before) return
    else if (o === IMAGE || (o === AES && (v | before) & DECRYPTS) || (inRegion && this.get(AES) & DECRYPTS)) this.onView()
  }
}
