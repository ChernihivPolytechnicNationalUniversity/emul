/**
 * LAN8742A, the 10/100 Ethernet PHY behind an STM32's RMII (Microchip DS00001989). Register numbers
 * and bits as in ST's driver for it (stm32-lan8742, lan8742.h). It has no memory of frames: it gives
 * the MAC the link, its speed, and the 50 MHz reference clock.
 */
import type { LinkPartner } from "@/net/wire"

const BCR = 0, BSR = 1, ID1 = 2, ID2 = 3, ANAR = 4, ANLPAR = 5, ANER = 6, MCSR = 17, SMR = 18, SECR = 26, SCSIR = 27, ISFR = 29, IMR = 30, PHYSCSR = 31
const RESET = 0x8000, LOOPBACK = 0x4000, SPEED_100 = 0x2000, AUTO = 0x1000, POWER_DOWN = 0x0800, ISOLATE = 0x0400, RESTART = 0x0200, FULL = 0x0100
const ID1_SMSC = 0x0007
const ID2_OF = { LAN8742A: 0xc131, LAN8710A: 0xc0f1 } as const
export type PhyModel = keyof typeof ID2_OF
/** 100BASE-TX and 10BASE-T, full and half duplex, able to negotiate, extended registers. */
const ABILITIES = 0x7809
const ADVERTISED = 0x01e1
const DONE = 0x0020, LINK = 0x0004
/** Interrupt sources: auto-negotiation complete, link down, energy detected. */
const INT_ENERGY = 0x80, INT_DONE = 0x40, INT_DOWN = 0x10
/**
 * Decision: how long the two ends take to agree. IEEE 802.3 clause 28 has both stay silent for
 * break_link_timer, 1.2 to 1.5 s, before they start.
 */
export const NEGOTIATION_S = 1.5

export type LinkMode = { mbps: 10 | 100; full: boolean }

export class Lan8742a {
  powered = true
  private readonly regs = new Uint16Array(32)
  private partner: LinkPartner | null = null
  private upAt = Infinity
  private shown: LinkMode | null = null
  /** Link status latches low until read (BSR bit 2, IEEE 802.3 clause 22). */
  private dropped = true
  onChange: () => void = () => {}

  readonly model: PhyModel

  constructor(model: PhyModel = "LAN8742A") {
    this.model = model
    this.reset(0)
  }

  /** nRST, tied to the board's NRST, or BCR bit 15. */
  reset(now: number) {
    this.regs.fill(0)
    this.regs[BCR] = SPEED_100 | AUTO
    this.regs[ANAR] = ADVERTISED
    this.regs[MCSR] = 0x0002
    this.regs[SMR] = 0x00e0
    this.train(now)
  }

  /** What is at the other end of the cable, or null without one. */
  plug(partner: LinkPartner | null, now: number) {
    if (partner === this.partner) return
    this.partner = partner
    this.train(now)
  }

  get asleep() {
    return (this.regs[BCR] & (POWER_DOWN | ISOLATE)) !== 0
  }

  /** When `run` has something to do. */
  due(): number {
    return this.upAt
  }
  run(now: number) {
    if (now < this.upAt) return
    this.upAt = Infinity
    this.shown = this.agreed()
    if (this.shown) this.regs[ISFR] |= INT_DONE | INT_ENERGY
    this.onChange()
  }
  link(): LinkMode | null {
    return this.shown
  }

  private train(now: number) {
    if (this.shown) this.regs[ISFR] |= INT_DOWN
    this.shown = null
    this.dropped = true
    const bcr = this.regs[BCR]
    const mayLink = this.powered && this.partner && !(bcr & (POWER_DOWN | ISOLATE)) && this.agreed()
    this.upAt = mayLink ? now + (bcr & AUTO ? NEGOTIATION_S : 0) : Infinity
    this.onChange()
  }

  /** The best mode both ends have. A 10BASE-T end that does not negotiate is found by its pulses: half duplex. */
  private agreed(): LinkMode | null {
    const bcr = this.regs[BCR]
    const can = this.regs[ANAR]
    if (!this.partner) return null
    if (!(bcr & AUTO)) {
      const mode: LinkMode = { mbps: bcr & SPEED_100 ? 100 : 10, full: (bcr & FULL) !== 0 }
      return this.partner === "10-half" && mode.mbps === 100 ? null : mode
    }
    if (this.partner === "10-half") return can & 0x60 ? { mbps: 10, full: false } : null
    if (can & 0x100) return { mbps: 100, full: true }
    if (can & 0x80) return { mbps: 100, full: false }
    if (can & 0x40) return { mbps: 10, full: true }
    return can & 0x20 ? { mbps: 10, full: false } : null
  }

  read(reg: number, now: number): number {
    this.run(now)
    const negotiated = this.shown !== null && (this.regs[BCR] & AUTO) !== 0
    switch (reg) {
      case BSR: {
        const up = this.shown !== null && !this.dropped
        this.dropped = this.shown === null
        return ABILITIES | (negotiated ? DONE : 0) | (up ? LINK : 0)
      }
      case ID1:
        return ID1_SMSC
      case ID2:
        return ID2_OF[this.model]
      case ANLPAR:
        return !negotiated ? 0 : this.partner === "10-half" ? 0x0021 : 0x45e1
      case ANER:
        return negotiated && this.partner !== "10-half" ? 0x0003 : 0
      case ISFR: {
        const flags = this.regs[ISFR]
        this.regs[ISFR] = 0
        return flags
      }
      case PHYSCSR: {
        if (!this.shown) return 0x0040
        const speed = this.shown.mbps === 100 ? 0x08 : 0x04
        return 0x0040 | (negotiated ? 0x1000 : 0) | speed | (this.shown.full ? 0x10 : 0)
      }
      default:
        return this.regs[reg]
    }
  }

  write(reg: number, value: number, now: number) {
    if (reg === BCR) {
      if (value & RESET) return this.reset(now)
      const before = this.regs[BCR]
      this.regs[BCR] = value & (LOOPBACK | SPEED_100 | AUTO | POWER_DOWN | ISOLATE | FULL)
      if (value & RESTART || before !== this.regs[BCR]) this.train(now)
    } else if (reg === ANAR || reg === MCSR || reg === SMR || reg === SECR || reg === SCSIR || reg === IMR) this.regs[reg] = value
  }
}
