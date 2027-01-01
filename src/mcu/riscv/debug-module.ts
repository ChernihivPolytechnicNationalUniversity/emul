import { RvTrap, type RvCpu } from "./cpu"

const REG = { DATA0: 0x04, DMCONTROL: 0x10, DMSTATUS: 0x11, HARTINFO: 0x12, HALTSUM1: 0x13, HAWINDOW: 0x15, ABSTRACTCS: 0x16, COMMAND: 0x17, ABSTRACTAUTO: 0x18, CONFSTRPTR0: 0x19, PROGBUF0: 0x20, PROGBUF1: 0x21, SBCS: 0x38, SBADDRESS0: 0x39, SBDATA0: 0x3c, HALTSUM0: 0x40 } as const
const HALTREQ = 1 << 31
const RESUMEREQ = 1 << 30
const HARTRESET = 1 << 29
const ACKHAVERESET = 1 << 28
const HASEL = 1 << 26
const SETRESETHALTREQ = 1 << 3
const CLRRESETHALTREQ = 1 << 2
const NDMRESET = 1 << 1
const DMACTIVE = 1
const ERROR = { NONE: 0, BUSY: 1, UNSUPPORTED: 2, EXCEPTION: 3, HALTRESUME: 4 } as const
const SBERROR = { ADDRESS: 2, ALIGNMENT: 3, SIZE: 4 } as const
const POSTEXEC = 1 << 18
const TRANSFER = 1 << 17
const WRITE = 1 << 16
const REGISTERS = 0x1000
const WORDS = 2
const DATA0_CSR = 0xbff
const IDENTITY = [0x4c296328, 0x20656b75, 0x6e657257, 0x31322720]
const COMMAND_CYCLES = 6
const BUS_CYCLES = 2
const SBCS_FIXED = (1 << 29) | (32 << 5) | 7

/** What the module acts on. */
export interface DebugHost {
  readonly harts: readonly RvCpu[]
  /** The clock the module and the harts run on. */
  readonly cycle: number
  /** Whether another processor has the hart's place, which keeps it in reset. */
  absent?(hart: number): boolean
  halt(hart: number): void
  resume(hart: number): void
  /** Holds a hart in reset or lets it go; the host answers with `released`. */
  hold(hart: number, on: boolean): void
  inject(hart: number, code: readonly number[]): boolean
  busRead(addr: number): number
  busWrite(addr: number, value: number, size: 1 | 2 | 4): void
}

/** The RISC-V Debug Module 0.13.2 as Hazard3 has it (hdl/debug/dm/hazard3_dm.v). `early` is v1.0-rc1, where an error does not keep a system bus read from starting. */
export class DebugModule {
  private readonly host: DebugHost
  private readonly early: boolean
  private readonly all: number
  private active = false
  private selected = 0
  private hasel = false
  private window = 0
  private haltreq = 0
  private hartreset = 0
  private resethaltreq = 0
  private ndmreset = false
  private havereset = 0
  private resumeack = 0
  private resuming = 0
  private inReset = 0
  private data = 0
  private readonly progbuf = [0, 0]
  private auto = 0
  private error: number = ERROR.NONE
  private busyUntil = 0
  private command = -1
  private sbcs = 0
  private sberror = 0
  private sbbusyerror = false
  private sbaddress = 0
  private sbdata = 0
  private sbUntil = 0

  constructor(host: DebugHost, early = false) {
    this.host = host
    this.early = early
    this.all = 2 ** host.harts.length - 1
    host.harts.forEach((c, n) => {
      if (c.debug) c.debug.data0 = { read: () => this.data, write: (v) => void (n === this.selected && (this.data = v)) }
    })
  }
  /** A reset of the module itself. */
  reset() {
    this.active = this.hasel = this.sbbusyerror = false
    this.selected = this.window = this.haltreq = this.resethaltreq = 0
    this.havereset = this.resumeack = this.resuming = 0
    this.data = this.auto = this.busyUntil = this.sbcs = this.sberror = this.sbaddress = this.sbdata = this.sbUntil = 0
    this.progbuf.fill(0)
    this.error = ERROR.NONE
    this.command = -1
    this.hartreset = 0
    this.ndmreset = false
    this.resets()
  }
  /** Whether the module holds a hart in reset. */
  holds(hart: number) {
    return ((this.inReset >> hart) & 1) !== 0
  }
  /** A hart has come out of reset, whoever caused it. */
  released(hart: number) {
    const bit = 1 << hart
    if (this.active) this.havereset |= bit
    if ((this.haltreq | this.resethaltreq) & bit && !this.host.absent?.(hart)) this.host.halt(hart)
    else this.resumed(bit)
  }
  private resumed(harts: number) {
    this.resumeack |= this.resuming & harts
    this.resuming &= ~harts
  }
  private resets() {
    const now = this.ndmreset ? this.all : this.hartreset
    const changed = now ^ this.inReset
    this.inReset = now
    this.host.harts.forEach((_, n) => {
      if ((changed >> n) & 1) this.host.hold(n, this.holds(n))
    })
  }
  private get chosen() {
    return (1 << this.selected) | (this.hasel ? this.window : 0)
  }
  private get absent() {
    return this.host.harts.reduce((v, _, n) => v | (this.host.absent?.(n) ? 1 << n : 0), 0)
  }
  private get halted() {
    return this.host.harts.reduce((v, c, n) => v | (c.parked && !this.holds(n) ? 1 << n : 0), 0)
  }

  read(reg: number): number {
    const v = this.peek(reg)
    if (reg === REG.SBDATA0) this.busTouched(false, true)
    if (reg === REG.DATA0 || reg === REG.PROGBUF0 || reg === REG.PROGBUF1) this.touched(reg, false)
    return v | 0
  }
  private peek(reg: number): number {
    switch (reg) {
      case REG.DATA0: return this.data
      case REG.DMCONTROL: return (this.hartreset & this.chosen ? HARTRESET : 0) | (this.hasel ? HASEL : 0) | (this.selected << 16) | (this.ndmreset ? NDMRESET : 0) | (this.active ? DMACTIVE : 0)
      case REG.DMSTATUS: return this.status()
      case REG.HARTINFO: return (1 << 12) | DATA0_CSR
      case REG.HALTSUM0: return this.halted
      case REG.HALTSUM1: return this.halted ? 1 : 0
      case REG.HAWINDOW: return this.window
      case REG.ABSTRACTCS: return (WORDS << 24) | (this.busy ? 1 << 12 : 0) | (this.error << 8) | 1
      case REG.ABSTRACTAUTO: return this.auto
      case REG.PROGBUF0: return this.progbuf[0]
      case REG.PROGBUF1: return this.progbuf[1]
      case REG.SBCS: return SBCS_FIXED | this.sbcs | (this.sbbusyerror ? 1 << 22 : 0) | (this.sbBusy ? 1 << 21 : 0) | (this.sberror << 12)
      case REG.SBADDRESS0: return this.sbaddress
      case REG.SBDATA0: return this.sbdata
    }
    return IDENTITY[reg - REG.CONFSTRPTR0] ?? 0
  }
  private status() {
    const both = (mask: number, at: number) => {
      const { chosen } = this
      return ((mask & chosen) !== 0 ? 1 << at : 0) | ((mask & chosen) === chosen ? 2 << at : 0)
    }
    const { halted } = this
    const inReset = this.inReset | this.absent
    return (1 << 22) | both(this.havereset, 18) | both(this.resumeack, 16) | both(inReset, 12) | both(this.all & ~halted & ~inReset, 10) | both(halted, 8) | (1 << 7) | (1 << 5) | 2
  }

  write(reg: number, v: number) {
    if (reg === REG.DMCONTROL) return this.control(v)
    if (!this.active) return
    switch (reg) {
      case REG.HAWINDOW: this.window = v & this.all; return
      case REG.DATA0: case REG.PROGBUF0: case REG.PROGBUF1: return this.touched(reg, true, v)
      case REG.ABSTRACTAUTO:
        this.collide()
        this.auto = v & 0x30001
        return
      case REG.ABSTRACTCS:
        if (!this.collide()) this.error &= ~(v >> 8) & 7
        return
      case REG.COMMAND: if (!this.collide() && this.error === ERROR.NONE) this.start((this.command = v)); return
      case REG.SBCS:
        if (v & (1 << 22)) this.sbbusyerror = false
        this.sberror &= ~(v >> 12) & 7
        this.sbcs = v & 0x1f8000
        return
      case REG.SBADDRESS0:
        if (this.sbBusy) this.sbbusyerror = true
        else {
          this.sbaddress = v
          this.busTouched(true, false)
        }
        return
      case REG.SBDATA0:
        if (this.sbBusy) this.sbbusyerror = true
        else if (!this.sbbusyerror && !this.sberror) {
          this.sbdata = v
          this.bus(true)
        }
    }
  }
  private control(v: number) {
    if (!this.active) {
      this.active = (v & DMACTIVE) !== 0
      return
    }
    if (!(v & DMACTIVE)) return this.reset()
    this.selected = (v >> 16) & (this.host.harts.length - 1)
    this.hasel = this.host.harts.length > 1 && (v & HASEL) !== 0
    const { chosen } = this
    const set = (mask: number, on: number) => (on ? mask | chosen : mask & ~chosen)
    this.haltreq = set(this.haltreq, v & HALTREQ)
    if (v & CLRRESETHALTREQ) this.resethaltreq &= ~chosen
    if (v & SETRESETHALTREQ) this.resethaltreq |= chosen
    if (v & ACKHAVERESET) this.havereset &= ~chosen
    this.hartreset = set(this.hartreset, v & HARTRESET)
    this.ndmreset = (v & NDMRESET) !== 0
    this.resets()
    const resume = (v & RESUMEREQ) !== 0 && (v & HALTREQ) === 0
    if (resume) {
      this.resumeack &= ~chosen
      this.resuming |= chosen
    }
    this.host.harts.forEach((c, n) => {
      const bit = 1 << n
      if (this.holds(n) || this.host.absent?.(n)) return
      if (this.haltreq & bit && !c.parked) this.host.halt(n)
      if (!(resume && chosen & bit)) return
      if (c.parked) this.host.resume(n)
      this.resumed(bit)
    })
  }

  private get busy() {
    return this.host.cycle < this.busyUntil
  }
  private collide() {
    if (!this.busy) return false
    if (this.error === ERROR.NONE) this.error = ERROR.BUSY
    return true
  }
  private touched(reg: number, writing: boolean, v = 0) {
    const auto = this.auto & (reg === REG.DATA0 ? 1 : reg === REG.PROGBUF0 ? 1 << 16 : 1 << 17)
    const busy = this.busy && this.early && reg === REG.PROGBUF1 ? true : this.collide()
    if (writing && reg === REG.DATA0) this.data = v
    else if (writing && !busy) this.progbuf[reg - REG.PROGBUF0] = v
    if (auto && !busy && this.error === ERROR.NONE) this.start(this.command)
  }
  private start(command: number) {
    const c = this.host.harts[this.selected]
    if (!c.parked || this.holds(this.selected)) return void (this.error = ERROR.HALTRESUME)
    const transfer = (command & TRANSFER) !== 0
    const register = (command & 0xffff) - REGISTERS
    if (command >>> 24 || command & (1 << 19) || (transfer && (((command >> 20) & 7) !== 2 || register < 0 || register > 31))) return void (this.error = ERROR.UNSUPPORTED)
    let cycles = 0
    if (transfer) {
      if (!(command & WRITE)) this.data = c.x[register]
      else if (register) c.x[register] = this.data
      cycles += COMMAND_CYCLES
    }
    if (command & POSTEXEC) {
      if (!this.host.inject(this.selected, this.progbuf)) this.error = ERROR.EXCEPTION
      cycles += COMMAND_CYCLES
    }
    this.busyUntil = this.host.cycle + cycles
  }

  private get sbBusy() {
    return this.host.cycle < this.sbUntil
  }
  private busTouched(address: boolean, data: boolean) {
    if (data && this.sbBusy) this.sbbusyerror = true
    else if (this.active && ((address && this.sbcs & (1 << 20)) || (data && this.sbcs & (1 << 15)))) this.bus(false)
  }
  private bus(writing: boolean) {
    if ((this.sberror || this.sbbusyerror) && !(this.early && !writing)) return
    const access = (this.sbcs >> 17) & 7
    const at = this.sbaddress >>> 0
    if (access > 2) return void (this.sberror = SBERROR.SIZE)
    const size = (1 << access) as 1 | 2 | 4
    if (at & (size - 1)) return void (this.sberror = SBERROR.ALIGNMENT)
    this.sbUntil = this.host.cycle + BUS_CYCLES
    try {
      if (writing) this.host.busWrite(at, this.sbdata, size)
      else {
        const word = this.host.busRead((at & ~3) >>> 0)
        const lane = at & 3
        this.sbdata = lane === 0 ? word : lane === 2 ? (word & 0xffff0000) | (word >>> 16) : (word & 0xffffff00) | ((word >>> (8 * lane)) & 255)
      }
    } catch (e) {
      if (!(e instanceof RvTrap)) throw e
      this.sberror = SBERROR.ADDRESS
      return
    }
    if (this.sbcs & (1 << 16)) this.sbaddress = (at + size) | 0
  }
}
