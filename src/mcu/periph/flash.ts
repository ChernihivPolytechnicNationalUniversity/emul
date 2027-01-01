/**
 * FLASH interface (RM0090 §3, RM0385 §3): the access-control bits, and the controller that
 * programs and erases the flash and the option bytes.
 */
import { BusFault, type Bus } from "../bus"
import type { ChipProfile } from "../chip"
import { RegBlock, type RegDef } from "./regblock"

const KEY1 = 0x45670123
const KEY2 = 0xcdef89ab
const OPTKEY1 = 0x08192a3b
const OPTKEY2 = 0x4c5d6e7f

const CR_PG = 1 << 0
const CR_SER = 1 << 1
const CR_MER = 1 << 2
const CR_ERASE_BANK2 = 1 << 15
const CR_STRT = 1 << 16
const CR_EOPIE = 1 << 24
const CR_ERRIE = 1 << 25
const CR_LOCK = 1 << 31

const SR_EOP = 1 << 0
const SR_BSY = 1 << 16
const SR_OPERR = 1 << 1
const SR_WRPERR = 1 << 4
const SR_PGAERR = 1 << 5
const SR_PGPERR = 1 << 6
const SR_PGSERR = 1 << 7
const SR_ERRORS = SR_OPERR | SR_WRPERR | SR_PGAERR | SR_PGPERR | SR_PGSERR

const OPT_LOCK = 1 << 0
const OPT_STRT = 1 << 1
const OPT_NDBANK = 1 << 29
const OPT_NDBOOT = 1 << 28

/** Datasheet typical times (DS9405 §6.3.15, DS10916 §6.3.15) for a x32 parallelism. */
const T_PROGRAM = 16e-6
const eraseTime = (size: number) => (size <= 32 * 1024 ? 0.25 : size <= 64 * 1024 ? 0.55 : size <= 128 * 1024 ? 1.0 : 2.0)
const T_MASS_ERASE = 8
const DS11532_ERASE_SECONDS = {
  small: [0.4, 0.25, 0.2, 0.18],
  medium: [1.1, 0.8, 0.5, 0.45],
  large: [2.1, 1.5, 1, 0.9],
  mass: [16, 11, 8, 6.9],
}

export type FlashSector = { snb: number; bank: number; start: number; size: number }

export class FlashIf extends RegBlock {
  readonly map: ChipProfile["flash"]["map"]
  readonly geometry: ChipProfile["flash"]
  readonly flashBase: number
  readonly sectors: FlashSector[] = []
  bus: Bus | null = null
  onBusyCycles?: (cycles: number) => void
  onBusy: (seconds: number, psize: number) => void = () => {}
  raiseIrq: (irq: number) => void = () => {}
  /** The option bytes changed (BOR level, watchdog mode): the SoC re-reads what it cares about. */
  onOptions: () => void = () => {}
  onUnsupported: (what: string) => void = () => {}
  onActive: (on: boolean) => void = () => {}
  sync: () => void = () => {}
  onStall: (seconds: number) => void = () => {}
  private readonly stalledWrites: (() => void)[] = []
  private remaining = 0
  private busyBanks = 0
  private operationBanks = 0
  private hclk = 16e6
  private operationCr = 0
  /** ACR changed: wait states, prefetch, the instruction/data caches (and their reset bits). */
  onAcr: (acr: number, reset: boolean, resetData?: boolean) => void = () => {}
  private keyStage = 0
  private firstWord: { address: number; value: number } | null = null
  private optKeyStage = 0
  /** The programmed option bytes, kept across resets. */
  private optcr: number
  private optcr1: number
  private watchdogOptions = 0
  private readonly optcrReset: number
  private readonly optcr1Reset: number

  /**
   * Single-bank v1 controllers, no FLASH_OPTCR1, SNB[3:0] and no MER1:
   * `f40x`, F405/F407 (RM0090 §3.9.x vs §3.9.(x+1)): no RDERR, OPTCR without SPRMOD/DB1M/BFB2 (bit 4 reads 0);
   * `f411` (RM0383 Rev 4 §3.8.4, §3.8.6): RDERR (bit 8) for PCROP, OPTCR SPRMOD (bit 31), nWRP[7:0], bit 4 reads 0.
   */
  readonly f40x: boolean
  readonly variant: "full" | "f40x" | "f411" | "rm0390"
  readonly timed: boolean

  constructor(map: ChipProfile["flash"]["map"], geometry: ChipProfile["flash"], flashBase: number, variant: FlashIf["variant"] = "full") {
    const f40x = variant !== "full"
    const selectable = geometry.bankSelect
    const rm0390 = variant === "rm0390"
    const optcrReset = selectable?.optcr ?? (map === "v1" ? 0x0fffaaed : 0xc0ffaafd)
    const regs: RegDef[] = [
      { name: "ACR", offset: 0x00, reset: map === "l4" ? 0x600 : 0, rw: (selectable ? 0xb00 : 0x1f00) | ((1 << geometry.latencyBits) - 1) },
      { name: "KEYR", offset: 0x04 },
      { name: "OPTKEYR", offset: 0x08 },
      { name: "SR", offset: 0x0c, reset: 0, rw: selectable || rm0390 ? 0 : undefined, w1c: SR_ERRORS | SR_EOP | (variant === "f40x" || selectable ? 0 : 1 << 8) },
      { name: "CR", offset: 0x10, reset: CR_LOCK, rw: selectable ? 0x830183ff : rm0390 ? 0x8301037f : undefined },
      variant === "f411" || rm0390
        ? { name: "OPTCR", offset: 0x14, reset: 0x0fffaaed, rw: 0x80ffffef }
        : f40x
        ? { name: "OPTCR", offset: 0x14, reset: 0x0fffaaed, rw: 0x0fffffef }
        : { name: "OPTCR", offset: 0x14, reset: optcrReset },
    ]
    if (!f40x) regs.push({ name: "OPTCR1", offset: 0x18, reset: map === "v1" ? 0x0fff0000 : 0x00400080 })
    // RM0351 §3.7. The option configuration stays at the default dual-bank setting.
    const l4: RegDef[] = [
      regs[0],
      { name: "KEYR", offset: 0x08 },
      { name: "OPTKEYR", offset: 0x0c, rw: 0 },
      { name: "SR", offset: 0x10, rw: 0, w1c: 0xc3fb },
      { name: "CR", offset: 0x14, reset: 0xc0000000, rw: 0x87058fff },
      { name: "ECCR", offset: 0x18, rw: 0 },
      { name: "OPTR", offset: 0x20, reset: 0xffeff8aa, rw: 0 },
    ]
    super("FLASH", map === "l4" ? 0x40022000 : 0x40023c00, 0x400, map === "l4" ? l4 : regs)
    this.f40x = f40x
    this.variant = variant
    this.timed = !!selectable || rm0390
    this.map = map
    this.geometry = geometry
    this.flashBase = flashBase
    this.optcrReset = optcrReset
    this.optcr1Reset = map === "v1" ? 0x0fff0000 : 0x00400080
    this.optcr = this.optcrReset
    this.optcr1 = this.optcr1Reset
    this.layoutSectors()
    this.reset()
  }

  get dualBank() {
    return !!this.geometry.bankSelect && !(this.optcr & OPT_NDBANK)
  }

  private layoutSectors() {
    const { bankSelect, sectors, banks } = this.geometry
    const sizes = bankSelect && this.dualBank ? bankSelect.dualSectors : sectors
    const count = this.dualBank ? 2 : banks
    this.sectors.length = 0
    let offset = 0
    for (let bank = 0; bank < count; bank++)
      sizes.forEach((size, i) => {
        this.sectors.push({ snb: bank * (this.map === "l4" ? sizes.length : 16) + i, bank, start: offset, size })
        offset += size
      })
  }

  reset() {
    super.reset()
    if (this.optcr === undefined) return
    this.stalledWrites.length = 0
    this.watchdogOptions = this.optcr
    this.keyStage = this.optKeyStage = 0
    this.remaining = this.busyBanks = 0
    this.firstWord = null
    this.onAcr(this.regs[0], true)
    if (this.map === "l4") return
    // Option bytes come back locked with what was programmed into them.
    this.regs[0x14 >>> 2] = (this.optcr | OPT_LOCK) >>> 0
    if (!this.f40x) this.regs[0x18 >>> 2] = this.optcr1 >>> 0
    this.publishOptions()
  }

  setClock(hclk: number) {
    this.hclk = hclk
  }

  cyclesUntilEvent() {
    return this.remaining > 0 ? Math.max(1, Math.round(this.remaining * this.hclk)) : Infinity
  }

  tick(cycles: number) {
    this.onBusyCycles?.(Math.min(cycles, this.remaining * this.hclk))
    this.remaining -= cycles / this.hclk
    if (this.remaining * this.hclk > 0.5) return
    this.remaining = this.busyBanks = 0
    this.regs[3] &= ~SR_BSY
    if (this.variant === "rm0390") this.regs[4] &= ~CR_STRT
    this.onActive(false)
    this.finish(SR_EOP, this.operationCr)
    while (!this.remaining && this.stalledWrites.length) this.stalledWrites.shift()!()
    if (this.stalledWrites.length) this.onStall(this.remaining)
  }

  private waitForIdle(write: () => void) {
    this.sync()
    if (!this.remaining) return false
    this.stalledWrites.push(write)
    this.onStall(this.remaining)
    return true
  }

  get busy() {
    return this.remaining > 0
  }

  stallOnRead(addr: number) {
    if (!this.busyAt(addr)) return false
    this.sync()
    if (!this.remaining) return false
    this.onStall(this.remaining)
    return true
  }

  busyAt(addr: number) {
    if (!this.busyBanks) return false
    const offset = this.bus!.flash.offsetOf(addr)
    const bank = this.dualBank && offset >= this.bus!.flash.bytes.length / 2 ? 1 : 0
    return offset >= 0 && !!(this.busyBanks & (1 << bank))
  }

  isInOperatedBank(addr: number) {
    const offset = this.bus!.flash.offsetOf(addr)
    const sector = this.sectors.find((s) => offset >= s.start && offset < s.start + s.size)
    return !!sector && !!(this.operationBanks & (1 << sector.bank))
  }

  private startOperation(seconds: number, cr: number, banks: number) {
    this.operationBanks = banks
    if (this.timed) {
      this.remaining = seconds
      this.busyBanks = banks
      this.operationCr = cr
      this.regs[3] |= SR_BSY
      this.onActive(true)
    }
    this.onBusy(seconds, (cr >>> 8) & 3)
    if (!this.timed) this.finish(SR_EOP)
  }

  /** New firmware loaded: a fresh part, factory option bytes. */
  restoreOptions() {
    this.optcr = this.optcrReset
    this.optcr1 = this.optcr1Reset
    if (this.geometry.bankSelect) this.layoutSectors()
    this.reset()
  }

  // --- what the SoC asks ------------------------------------------------------------------

  /** BOOT0 (and BOOT1 = PB2 on the F4) → the vector table the core boots from. */
  bootAddress(boot0: boolean, boot1: boolean): number {
    if (this.map === "v2") {
      const add = this.selectAdd1(boot0) ? this.optcr1 >>> 16 : this.optcr1 & 0xffff
      const address = add << 14
      if (!this.geometry.bankSelect) return address
      const memory = this.bus?.memoryAt(address)
      if (!memory || memory.external || (memory.kind === "rom" && memory.name !== "SYSTEM")) return this.selectAdd1(boot0) ? 0 : 0x00200000
      if (this.dualBoot() && memory.isFlash) return this.geometry.system.base
      return address
    }
    if (!boot0) return this.flashBase
    return boot1 && this.map !== "l4" ? 0x20000000 : this.geometry.system.base
  }
  private dualBoot() {
    return this.dualBank && !(this.optcr & OPT_NDBOOT)
  }
  selectAdd1(boot0: boolean) {
    return boot0 && !this.dualBoot()
  }
  /** WDG_SW (F4) / IWDG_SW (F7) clear: the independent watchdog runs from reset. */
  iwdgHardware() {
    return (this.optcr & (1 << 5)) === 0
  }
  wwdgHardware() {
    return !!this.geometry.bankSelect && !(this.watchdogOptions & (1 << 4))
  }
  iwdgRunsInSleep(standby: boolean) {
    return !this.geometry.bankSelect || !!(this.watchdogOptions & (1 << (standby ? 30 : 31)))
  }
  /** nRST_STOP / nRST_STDBY clear: entering the mode resets the chip instead. */
  resetOnStop() {
    return (this.optcr & (1 << 6)) === 0
  }
  resetOnStandby() {
    return (this.optcr & (1 << 7)) === 0
  }
  get borLevel() {
    return (this.optcr >>> 2) & 3
  }

  /** BOR_LEV as the VDD the chip is held in reset below (V); "off" is the bare POR threshold. */
  borThreshold(): number {
    return [2.7, 2.4, 2.1, 1.7][this.borLevel]
  }
  /** RDP level (0, 1, or 2 when 0xCC) — stored for the firmware to read, not enforced. */
  rdpLevel(): 0 | 1 | 2 {
    const rdp = (this.optcr >>> 8) & 0xff
    return rdp === 0xaa ? 0 : rdp === 0xcc ? 2 : 1
  }

  sectorOf(addr: number): FlashSector | null {
    const off = (addr - this.flashBase) ^ (this.bus?.flash.bankXor ?? 0)
    for (const s of this.sectors) if (off >= s.start && off < s.start + s.size) return s
    return null
  }
  private writeProtected(s: FlashSector) {
    if (this.dualBank) return !(this.optcr & (1 << (16 + (this.sectors.indexOf(s) >>> 1))))
    const nwrp = s.bank === 0 ? this.optcr : this.optcr1
    return (nwrp & (1 << (16 + (s.snb & 15)))) === 0
  }

  // --- register file ----------------------------------------------------------------------

  write(offset: number, value: number, size: 1 | 2 | 4) {
    if (this.variant === "rm0390" && size < 4) {
      const aligned = offset & ~3
      if (aligned === 4 || aligned === 8) throw new BusFault(this.base + offset, true, size, "word-only flash key")
      if (aligned === 12) return this.writeWord(aligned, (value & (size === 1 ? 0xff : 0xffff)) << (8 * (offset & 3)))
    }
    super.write(offset, value, size)
  }

  protectedWrite(addr: number) {
    if (addr >= 0x1fff7800 && addr < 0x1fff7a10) this.onUnsupported("FLASH OTP programming and locks")
    else this.finish(SR_WRPERR)
  }

  irqAsserted() {
    return !!((this.regs[3] & SR_EOP && this.regs[4] & CR_EOPIE) || (this.regs[3] & SR_ERRORS && this.regs[4] & CR_ERRIE))
  }

  protected onRead(d: RegDef, current: number): number {
    // Cache reset bits read as zero; keys read as zero.
    if (d.name === "ACR") return current & ~(this.variant === "rm0390" ? 0x800 : 0x1800)
    if (d.name === "KEYR" || d.name === "OPTKEYR") return 0
    return current
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    if (this.map === "l4" && d.name === "CR") {
      if (old & CR_LOCK) return old
      if (!(next & CR_PG) || (next & CR_LOCK)) this.firstWord = null
      if (next & CR_STRT) this.eraseL4(next)
      return next & ~CR_STRT
    }
    if (this.map === "l4" && d.name === "OPTKEYR") return 0
    switch (d.name) {
      case "ACR":
        if (this.variant === "rm0390") {
          if (next & (1 << 10)) next &= ~(1 << 12)
          this.onAcr(next, (next & 0xa00) === 0x800, !!(next & (1 << 12)))
          return next & ~0x800
        }
        this.onAcr(next, this.geometry.bankSelect ? (next & 0xa00) === 0x800 : (written & 0x1800) !== 0)
        return
      case "KEYR":
        if (this.keyStage < 0) return 0
        if (this.keyStage === 0 && written === KEY1) this.keyStage = 1
        else if (this.keyStage === 1 && written === KEY2) {
          this.keyStage = 0
          this.regs[this.map === "l4" ? 5 : 4] &= ~CR_LOCK
        } else if (this.variant === "rm0390") {
          this.keyStage = -1
          this.regs[4] |= CR_LOCK
          throw new BusFault(this.base + d.offset, true, 4, "invalid flash unlock sequence")
        } else this.keyStage = 0
        return 0
      case "OPTKEYR":
        if (this.optKeyStage === 0 && written === OPTKEY1) this.optKeyStage = 1
        else if (this.optKeyStage === 1 && written === OPTKEY2) {
          this.optKeyStage = 0
          this.regs[0x14 >>> 2] &= ~OPT_LOCK
        } else if (this.variant === "rm0390") {
          this.optKeyStage = -1
          this.regs[5] |= OPT_LOCK
        } else this.optKeyStage = 0
        return 0
      case "CR": {
        if (this.remaining && this.waitForIdle(() => this.writeWord(d.offset, written))) return old
        if (this.variant === "rm0390" && old & CR_LOCK) return old
        if (old & CR_LOCK) return ((old & ~(CR_EOPIE | CR_ERRIE)) | (next & (CR_EOPIE | CR_ERRIE))) >>> 0
        let v = next
        if (this.geometry.bankSelect && !this.dualBank) v &= ~CR_ERASE_BANK2
        if (v & CR_STRT) {
          v &= ~CR_STRT
          if (this.variant === "rm0390" && v & CR_SER && v & CR_MER) {
            this.onUnsupported("FLASH simultaneous mass and sector erase")
            return v
          }
          this.erase(v)
          if (this.variant === "rm0390" && this.remaining) v |= CR_STRT
        }
        return v >>> 0
      }
      case "OPTCR": {
        if (this.variant === "rm0390" && this.remaining) return old
        if (old & OPT_LOCK) return (old | (next & OPT_LOCK)) >>> 0
        let v = next
        if (v & OPT_STRT) {
          v &= ~OPT_STRT
          const changed = this.optcr ^ v
          this.optcr = v & ~OPT_LOCK
          if (!this.f40x) this.optcr1 = this.regs[0x18 >>> 2]
          if (this.geometry.bankSelect && changed & OPT_NDBANK) {
            this.layoutSectors()
            this.onAcr(this.regs[0], true)
            this.onUnsupported("FLASH nDBANK changed: contents kept in place, silicon data is undefined until erased")
          }
          if (this.variant === "rm0390") {
            this.onUnsupported("FLASH option programming time")
            if (v & (1 << 31)) this.onUnsupported("FLASH PCROP and RDERR")
          }
          if (this.timed && this.rdpLevel()) this.onUnsupported("FLASH read protection (RDP) not enforced")
          this.publishOptions()
          this.onOptions()
        }
        return v >>> 0
      }
      case "OPTCR1":
        return this.regs[0x14 >>> 2] & OPT_LOCK ? old : next
    }
  }

  /** The option bytes as they read back from their memory (RM0090 Table 15, RM0385 Table 9). */
  private publishOptions() {
    const at = this.bus?.bytesAt(this.geometry.optionBytes)
    if (!at) return
    const view = new DataView(at.bytes.buffer, at.offset, at.bytes.length - at.offset)
    const half = (off: number, v: number) => {
      view.setUint16(off, v & 0xffff, true)
      view.setUint16(off + 2, ~v & 0xffff, true)
    }
    if (this.map === "v1") {
      half(0, (this.optcr & 0xfffc) | (this.variant === "rm0390" ? 1 : 0))
      half(8, (this.optcr >>> 16) & (this.variant === "rm0390" ? 0x80ff : 0x0fff))
    } else {
      half(0, this.geometry.bankSelect ? this.optcr | 3 : this.optcr)
      half(8, (this.optcr >>> 16) & 0xffff)
      half(16, this.optcr1 & 0xffff)
      half(24, (this.optcr1 >>> 16) & 0xffff)
    }
  }

  // --- the operations ---------------------------------------------------------------------

  private finish(flags: number, cr = this.regs[0x10 >>> 2]) {
    if (this.timed) {
      if (!(cr & CR_EOPIE)) flags &= ~SR_EOP
      if (flags & SR_ERRORS && cr & CR_ERRIE) flags |= SR_OPERR
    }
    this.regs[0x0c >>> 2] |= flags
    if ((flags & SR_EOP && cr & CR_EOPIE) || (flags & SR_ERRORS && cr & CR_ERRIE)) this.raiseIrq(4)
  }

  private finishL4(flags: number) {
    this.firstWord = null
    this.regs[4] |= flags
    if (this.regs[5] & (flags === SR_EOP ? CR_EOPIE : CR_ERRIE)) this.raiseIrq(4)
  }

  private eraseL4(cr: number) {
    const mass = cr & (CR_MER | CR_ERASE_BANK2)
    if ((cr & CR_PG) || !!mass === !!(cr & CR_SER)) return this.finishL4(SR_PGSERR)
    const page = (cr >>> 3) & 0x1ff // PNB[7:0] followed by BKER
    const pages = mass ? this.sectors.filter((s) => cr & (s.bank ? CR_ERASE_BANK2 : CR_MER)) : [this.sectors[page]]
    for (const sector of pages) {
      const at = this.bus!.bytesAt(this.flashBase + sector.start)!
      at.bytes.fill(0xff, at.offset, at.offset + sector.size)
    }
    this.bus!.flashDirty = true
    this.onBusy(mass ? 0.025 : 0.022, 3)
    this.finishL4(SR_EOP)
  }

  /** The two consecutive stores form one aligned double word. An interrupted
   * sequence or invalid second address must not leave a half-programmed page. */
  private programL4(addr: number, value: number, size: number) {
    const cr = this.regs[5]
    if ((cr & (CR_LOCK | CR_PG | CR_SER | CR_MER | CR_ERASE_BANK2)) !== CR_PG) return this.finishL4(SR_PGSERR)
    if (size !== 4) return this.finishL4(1 << 6) // SIZERR
    if (!this.firstWord) {
      if (addr & 7) return this.finishL4(SR_PGAERR)
      this.firstWord = { address: addr, value }
      return
    }
    const first = this.firstWord
    if (addr !== first.address + 4) return this.finishL4(SR_PGAERR)
    const at = this.bus!.bytesAt(first.address)!
    const data = new DataView(at.bytes.buffer, at.bytes.byteOffset + at.offset, 8)
    if ((first.value || value) && (data.getUint32(0) !== 0xffffffff || data.getUint32(4) !== 0xffffffff)) return this.finishL4(1 << 3) // PROGERR
    data.setUint32(0, first.value, true)
    data.setUint32(4, value, true)
    this.bus!.flashDirty = true
    this.onBusy(82e-6, 3)
    this.finishL4(SR_EOP)
  }

  /** A store into flash (from the bus): programs the word when the sequence is right. */
  programWrite(addr: number, value: number, size: 1 | 2 | 4) {
    if (this.map === "l4") return this.programL4(addr, value, size)
    if (this.remaining && this.waitForIdle(() => this.programWrite(addr, value, size))) return
    if (this.geometry.bankSelect && addr < this.flashBase) throw new BusFault(addr, true, size, "read-only ITCM flash")
    const cr = this.regs[0x10 >>> 2]
    if (cr & CR_LOCK || !(cr & CR_PG)) {
      this.finish(SR_PGSERR)
      return
    }
    const psize = 1 << ((cr >>> 8) & 3)
    if (this.timed && (addr & 15) + size > 16) return this.finish(SR_PGAERR)
    if (this.timed && psize === 8) this.onUnsupported("FLASH x64 programming requires external VPP")
    if (psize !== size) {
      this.finish(SR_PGPERR)
      return
    }
    if (this.variant === "rm0390" && addr < this.flashBase) addr += this.flashBase
    const sector = this.sectorOf(addr)
    const at = this.bus?.bytesAt(addr)
    if (!sector || !at) {
      this.finish(SR_PGAERR)
      return
    }
    if (this.writeProtected(sector)) {
      this.finish(SR_WRPERR)
      return
    }
    // Programming can only clear bits.
    for (let i = 0; i < size; i++) at.bytes[at.offset + i] &= (value >>> (8 * i)) & 0xff
    this.bus!.flashDirty = true
    this.startOperation(T_PROGRAM, cr, 1 << sector.bank)
  }

  /** STRT with SER (one sector) or MER/MER1 (a bank). */
  private erase(cr: number) {
    let targets: FlashSector[] = []
    const selectable = this.geometry.bankSelect
    if (cr & CR_SER && !(selectable && cr & (CR_MER | CR_ERASE_BANK2))) {
      const snb = (cr >>> 3) & (this.f40x ? 0xf : 0x1f)
      const s = this.sectors.find((x) => x.snb === snb)
      if (!s) {
        // RM0090 §3.7.4: "a sector erase is requested and the Sector Number SNB field is not valid" → WRPERR.
        this.finish(this.map === "v1" || selectable ? SR_WRPERR : SR_PGSERR, this.timed ? cr : undefined)
        return
      }
      targets = [s]
    }
    if (cr & CR_MER) targets.push(...this.sectors.filter((s) => s.bank === 0))
    if (((this.map === "v1" && !this.f40x) || this.dualBank) && cr & CR_ERASE_BANK2) targets.push(...this.sectors.filter((s) => s.bank === 1))
    if (!targets.length) {
      this.finish(SR_PGSERR)
      return
    }
    if (targets.some((s) => this.writeProtected(s))) {
      this.finish(SR_WRPERR, this.timed ? cr : undefined)
      return
    }
    for (const s of targets) {
      this.bus?.flash.bytes.fill(0xff, s.start, s.start + s.size)
    }
    this.bus!.flashDirty = true
    const psize = (cr >>> 8) & 3
    let seconds = targets.length === 1 ? eraseTime(targets[0].size) : T_MASS_ERASE
    if (this.timed) {
      const local = targets[0].snb & 15
      const kind = targets.length > 1 ? "mass" : local < 4 ? "small" : local === 4 ? "medium" : "large"
      seconds = (this.geometry.eraseSeconds ?? DS11532_ERASE_SECONDS)[kind][psize]
      if (psize === 3) this.onUnsupported("FLASH x64 erase assumes external VPP")
    }
    this.startOperation(seconds, cr, targets.reduce((banks, s) => banks | (1 << s.bank), 0))
  }
}
