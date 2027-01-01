import type { RvCpu } from "./cpu"

export const DEBUG_CAUSE = { EBREAK: 1, TRIGGER: 2, HALT: 3, STEP: 4 } as const
const CSR = { TSELECT: 0x7a0, TDATA1: 0x7a1, TDATA2: 0x7a2, TINFO: 0x7a4, TCONTROL: 0x7a5, DCSR: 0x7b0, DPC: 0x7b1, DATA0: 0xbff } as const
const MACHINE = 3
const ADDRESS_MATCH = 2
const DMODE = 1 << 27
const ACTION = 1 << 12
const IN_M = 1 << 6
const IN_U = 1 << 3
const EXECUTE = 1 << 2
const MTE = 1 << 3
const MPTE = 1 << 7
const EBREAKM = 1 << 15
const EBREAKU = 1 << 12
const STEP = 1 << 2
const STOPPED_CLOCKS = 3 << 9
const VERSION_0_13 = 4 << 28
const BREAKPOINT = 3

type Trigger = { control: number; address: number }

/** The debug side of a Hazard3 core: Debug Mode, its registers and the instruction address triggers (RISC-V debug spec 0.13.2, §4 and §5; Hazard3 v1.0-rc1). */
export class HartDebug {
  private readonly cpu: RvCpu
  private readonly triggers: Trigger[]
  private selected = 0
  private tcontrol = 0
  private dcsr = 0
  private cause = 0
  private dpc = 0
  data0: { read(): number; write(v: number): void } = { read: () => 0, write: () => {} }
  onChange: () => void = () => {}

  constructor(cpu: RvCpu, triggers: number) {
    this.cpu = cpu
    this.triggers = Array.from({ length: triggers }, () => ({ control: 0, address: 0 }))
  }
  reset() {
    this.selected = this.tcontrol = this.dcsr = this.cause = this.dpc = 0
    for (const t of this.triggers) t.control = t.address = 0
    this.cpu.single = false
    this.arm()
  }
  enter(cause: number) {
    const c = this.cpu
    if (c.parked) return
    this.cause = cause
    this.dpc = c.pc
    this.dcsr = (this.dcsr & ~3) | c.mode
    c.mode = MACHINE
    c.park()
    this.onChange()
  }
  leave(cycle: number) {
    const c = this.cpu
    if (!c.parked) return
    c.pc = this.dpc >>> 0
    c.mode = this.dcsr & 3
    c.unpark(cycle)
    this.onChange()
  }
  /** Whether an ebreak goes to the debugger rather than to the program's handler. */
  get caught() {
    return (this.dcsr & (this.cpu.mode === MACHINE ? EBREAKM : EBREAKU)) !== 0
  }
  trapped() {
    this.tcontrol = this.tcontrol & MTE ? MPTE : 0
  }
  returned() {
    this.tcontrol = this.tcontrol & MPTE ? MPTE | MTE : 0
  }
  /** Fires the triggers set on an address; whether one did. */
  tripped(pc: number) {
    const here = this.triggers.filter((t) => t.address >>> 0 === pc && t.control & EXECUTE && t.control & (this.cpu.mode === MACHINE ? IN_M : IN_U))
    if (here.some((t) => t.control & ACTION && t.control & DMODE)) {
      this.enter(DEBUG_CAUSE.TRIGGER)
      return true
    }
    if (!(this.tcontrol & MTE) || !here.some((t) => !(t.control & ACTION))) return false
    this.cpu.raise(BREAKPOINT, pc)
    return true
  }
  private arm() {
    const on = this.triggers.filter((t) => t.control & EXECUTE && t.control & (IN_M | IN_U)).map((t) => t.address >>> 0)
    if (!on.length && !this.cpu.armed) return
    this.cpu.armed = on.length ? new Set(on) : null
    this.cpu.invalidate()
  }
  read(n: number): number | null {
    const t = this.triggers[this.selected]
    switch (n) {
      case CSR.TSELECT: return this.selected
      case CSR.TDATA1: return t ? t.control | (ADDRESS_MATCH << 28) : 0
      case CSR.TDATA2: return t?.address ?? 0
      case CSR.TINFO: return t ? 1 << ADDRESS_MATCH : 1
      case CSR.TCONTROL: return this.tcontrol
    }
    if (!this.cpu.parked) return null
    switch (n) {
      case CSR.DCSR: return VERSION_0_13 | STOPPED_CLOCKS | this.dcsr | (this.cause << 6)
      case CSR.DPC: return this.dpc | 0
      case CSR.DATA0: return this.data0.read()
    }
    return null
  }
  write(n: number, v: number): boolean {
    const { parked } = this.cpu
    const t = this.triggers[this.selected]
    const open = t && (parked || !(t.control & DMODE))
    switch (n) {
      case CSR.TSELECT: this.selected = v & (this.triggers.length - 1); return true
      case CSR.TDATA1:
        if (!open) return true
        t.control = (v & (ACTION | IN_M | IN_U | EXECUTE)) | (parked ? v & DMODE : 0)
        this.arm()
        return true
      case CSR.TDATA2:
        if (!open) return true
        t.address = v
        this.arm()
        return true
      case CSR.TINFO: return true
      case CSR.TCONTROL: this.tcontrol = v & (MTE | MPTE); return true
    }
    if (!parked) return false
    switch (n) {
      case CSR.DCSR:
        this.dcsr = (v & (EBREAKM | EBREAKU | STEP)) | (v & 2 ? MACHINE : 0)
        this.cpu.single = (v & STEP) !== 0
        return true
      case CSR.DPC: this.dpc = v & ~1; return true
      case CSR.DATA0: this.data0.write(v); return true
    }
    return false
  }
}
