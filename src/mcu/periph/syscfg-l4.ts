import { Syscfg } from "./misc"
import type { RegDef } from "./regblock"

const REGS: RegDef[] = [
  { name: "MEMRMP", offset: 0x00, rw: 0x107 },
  { name: "CFGR1", offset: 0x04, reset: 0x7c000001, rw: 0xfc7f0101 },
  { name: "EXTICR1", offset: 0x08, rw: 0x7777 },
  { name: "EXTICR2", offset: 0x0c, rw: 0x7777 },
  { name: "EXTICR3", offset: 0x10, rw: 0x7777 },
  { name: "EXTICR4", offset: 0x14, rw: 0x7777 },
  { name: "SCSR", offset: 0x18, rw: 0 },
  { name: "CFGR2", offset: 0x1c, rw: 0xf },
  { name: "SWPR", offset: 0x20 },
  { name: "SKR", offset: 0x24, rw: 0 },
]

const FB_MODE = 1 << 8
const FWDIS = 1
const SRAM2ER = 1
const PVDL = 1 << 2
const UNLOCK_KEYS = [0xca, 0x53]

const UNMODELLED_LOCKS: [bit: number, what: string][] = [
  [1 << 0, "CLL: core lockup to the timer break inputs"],
  [1 << 1, "SPL: SRAM2 parity error to the timer break inputs"],
  [1 << 3, "ECCL: flash ECC error to the timer break inputs"],
]

export class L4Syscfg extends Syscfg {
  onUnsupported: (what: string) => void = () => {}
  onSram2Erase: () => void = () => {}
  private keysMatched = 0

  constructor() {
    super("l4", 0x40010000, REGS)
  }

  reset() {
    super.reset()
    this.keysMatched = 0
  }

  pvdLocked(): boolean {
    return (this.regs[0x1c >>> 2] & PVDL) !== 0
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    const turnedOn = next & ~old
    switch (d.name) {
      case "MEMRMP":
        if (turnedOn & FB_MODE) this.onUnsupported("SYSCFG MEMRMP FB_MODE: flash banks swapped")
        if ((next & 7) !== (old & 7)) this.onRemap(next & 7)
        return
      case "CFGR1":
        if (old & ~next & FWDIS) this.onUnsupported("SYSCFG CFGR1 FWDIS: firewall")
        return next & (old | ~FWDIS)
      case "SCSR":
        if (written & SRAM2ER && this.keysMatched === UNLOCK_KEYS.length) this.onSram2Erase()
        return
      case "CFGR2":
        for (const [bit, what] of UNMODELLED_LOCKS) if (turnedOn & bit) this.onUnsupported(`SYSCFG CFGR2 ${what}`)
        return next | old
      case "SWPR":
        if (turnedOn) this.onUnsupported("SYSCFG SWPR: SRAM2 write protection")
        return next | old
      case "SKR":
        this.keysMatched = (written & 0xff) === UNLOCK_KEYS[this.keysMatched] ? this.keysMatched + 1 : 0
    }
  }
}
