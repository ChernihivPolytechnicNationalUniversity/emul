/**
 * USB OTG full-speed core in device mode (RM0090 §34, RM0383 §22, RM0385 §42): Synopsys'
 * DWC2 as ST integrates it, slave mode (no DMA on the FS core), at the register level HAL PCD,
 * TinyUSB's dwc2 driver and libopencm3 program it.
 *
 * What the host's transactions do (DWC2 programming model, RM0090 §34.17.6):
 *  - SETUP on EP0 is always taken when the address matches: an RX status entry "SETUP data"
 *    (PKTSTS 6) with the 8 bytes, EP0 IN and OUT go to NAK and lose their STALL. The "SETUP
 *    done" entry (PKTSTS 4) follows at the next IN or OUT token to EP0 — the data stage
 *    beginning — and popping it raises DOEPINT.STUP.
 *  - IN: STALL, else NAK unless the endpoint is enabled, not NAKing and the packet is whole in
 *    its TX FIFO; a packet is min(MPS, XFRSIZ left); PKTCNT reaching 0 clears EPENA and raises
 *    XFRC. TXFE follows the FIFO's level (half or completely empty, GAHBCFG.TXFELVL).
 *  - OUT: STALL, else NAK unless enabled and the RX FIFO has room; the packet goes into the RX
 *    FIFO behind a status entry (PKTSTS 2), and when PKTCNT runs out or the packet is short an
 *    "OUT transfer completed" entry (PKTSTS 3), whose popping raises XFRC. A DATA PID out of
 *    sequence is a retransmission: ACKed and dropped.
 *  - Bus reset raises USBRST, its end ENUMDNE with DSTS.ENUMSPD = full speed (48 MHz PHY).
 *  - A new address (DCFG.DAD, written while SET_ADDRESS is handled) takes over after the
 *    request's status stage, so that stage still answers at the old address.
 *
 * The D+ pull-up (the device "attached") needs the transceiver on (GCCFG.PWRDWN), the core in
 * device mode, no soft disconnect (DCTL.SDIS), a valid B session — VBUS sensed on PA9
 * (VBUSBSEN / F7 VBDEN), or sensing switched off (NOVBUSSENS, F7 B-valid override) — and the
 * DP/DM pads in AF10. With sensing on and PA9 not at VBUS (a Black Pill: PA9 is free) the device
 * never pulls up, as on the board.
 *
 * The 48 MHz clock (PLL Q) sets whether the PHY can talk: USB 2.0 §7.1.11 gives a full-speed
 * function ±0.25 %; further off, the receiver loses bit sync over long packets (CRC errors on
 * data packets of 32 bytes and more) and from 2 % nothing gets through; no 48 MHz at all, or an
 * AHB below 14.2 MHz (RM0090 §34.3), and the core answers nothing.
 */
import type { Handshake, InResult, Pid, UsbFunction } from "@/usb/host"
import { RegBlock, type RegDef } from "./regblock"

export type OtgProfile = {
  base: number
  irq: number
  endpoints: number
  /** FIFO RAM in 32-bit words (1.25 KB on both). */
  fifoWords: number
  cid: number
  /**
   * GSNPSID and GHWCFG1–4, which TinyUSB reads to size the core: register dumps of real chips in
   * TinyUSB's src/portable/synopsys/dwc2/dwc2_info.md ("ST F207/F407/411/429 FS", 2.81a; "ST
   * F412/76x FS", 3.20a — not the F76x's HS core, whose GHWCFG2 says ULPI and 8 host channels).
   */
  snpsid: number
  hwcfg: [number, number, number, number]
  gccfg: "f4" | "f7" | "f446"
}

export const OTG_FS_F4: OtgProfile = { base: 0x50000000, irq: 67, endpoints: 4, fifoWords: 320, cid: 0x00001200, snpsid: 0x4f54281a, hwcfg: [0x00000000, 0x229dcd20, 0x020001e8, 0x0ff08030], gccfg: "f4" }
export const OTG_FS_F7: OtgProfile = { base: 0x50000000, irq: 67, endpoints: 6, fifoWords: 320, cid: 0x00002000, snpsid: 0x4f54320a, hwcfg: [0x00000000, 0x229ed520, 0x0200d1e8, 0x17f08030], gccfg: "f7" }
export const OTG_FS_F446: OtgProfile = { ...OTG_FS_F7, gccfg: "f446" }

/** DP/DM on PA12/PA11 in AF10 (DS10314 Table 9, DS8626 Table 9, DS10916 Table 12). */
export const OTG_FS_PADS = { dp: "PA12", dm: "PA11", vbus: "PA9", af: 10 }

/** Volts on VBUS that make a B session valid (DS8626 Table 61: VBUS 4.4–5.25 V). */
export const VBUS_VALID_VOLTS = 4.4
export const B_SESSION_END_VOLTS = 0.8
const PHY_HZ = 48e6
/** USB 2.0 §7.1.11: a full-speed function's data rate is 12 Mb/s ±0.25 %. */
export const FS_CLOCK_TOLERANCE = 0.0025
const FS_CLOCK_LOST = 0.02
const LONG_PACKET_BYTES = 32
/** RM0090 §34.3: the AHB must run at 14.2 MHz or more for the FS core. */
export const AHB_MIN_HZ = 14.2e6
/** D+ above this reads as a full-speed device's J state to the host's receiver (USB 2.0 Table 7-7, VIH). */
export const DP_ATTACH_VOLTS = 2.0
const SUSPEND_STAGE_S = 3e-3

// GINTSTS
const CMOD = 1 << 0
const MMIS = 1 << 1
const OTGINT = 1 << 2
const SOF = 1 << 3
const RXFLVL = 1 << 4
const NPTXFE = 1 << 5
const GINAKEFF = 1 << 6
const GONAKEFF = 1 << 7
const ESUSP = 1 << 10
const USBSUSP = 1 << 11
const USBRST = 1 << 12
const ENUMDNE = 1 << 13
const IEPINT = 1 << 18
const OEPINT = 1 << 19
const PTXFE = 1 << 26
const SRQINT = 1 << 30
const WKUINT = 1 << 31
const GINTSTS_W1C = (MMIS | SOF | ESUSP | USBSUSP | USBRST | ENUMDNE | (1 << 14) | (1 << 15) | (1 << 20) | (1 << 21) | (1 << 28) | (1 << 29) | SRQINT | WKUINT) >>> 0
// GOTGINT
const SEDET = 1 << 2
// GOTGCTL
const BVALOEN = 1 << 6
const BVALOVAL = 1 << 7
// GUSBCFG
const FHMOD = 1 << 29
// GRSTCTL
const CSRST = 1 << 0
const PSRST = 1 << 1
const RXFFLSH = 1 << 4
const TXFFLSH = 1 << 5
const AHBIDL = 1 << 31
// GCCFG
const PWRDWN = 1 << 16
const F4_VBUSBSEN = 1 << 19
const F4_NOVBUSSENS = 1 << 21
const VBDEN = 1 << 21
// DCTL
const RWUSIG = 1 << 0
const SDIS = 1 << 1
const GINSTS = 1 << 2
const GONSTS = 1 << 3
const SGINAK = 1 << 7
const CGINAK = 1 << 8
const SGONAK = 1 << 9
const CGONAK = 1 << 10
// DIEPCTL / DOEPCTL
const USBAEP = 1 << 15
const DPID = 1 << 16
const NAKSTS = 1 << 17
const STALL = 1 << 21
const CNAK = 1 << 26
const SNAK = 1 << 27
const SD0PID = 1 << 28
const SD1PID = 1 << 29
const EPDIS = 1 << 30
const EPENA = 1 << 31
// DIEPINT / DOEPINT
const XFRC = 1 << 0
const EPDISD = 1 << 1
const STUP = 1 << 3
const ITTXFE = 1 << 4
const INEPNE = 1 << 6
const TXFE = 1 << 7
const B2BSTUP = 1 << 6
// GAHBCFG
const GINT = 1 << 0
const TXFELVL = 1 << 7

const PKT = { GLOBAL_NAK: 1, OUT_DATA: 2, OUT_DONE: 3, SETUP_DONE: 4, SETUP_DATA: 6 } as const

type RxEntry = { status: number; words: number[] }

const RM0390_FS_REGS: Record<string, Pick<RegDef, "reset" | "rw">> = {
  GOTGCTL: { reset: 0x10000, rw: 0x101efe },
  GAHBCFG: { rw: 0x181 },
  GUSBCFG: { reset: 0x1440, rw: 0x60003f07 },
  GRSTCTL: { rw: 0x7f7 },
  GINTMSK: { rw: 0xffbcfcfe },
  GCCFG: { rw: VBDEN | PWRDWN },
  HPTXFSIZ: { reset: 0x02000400 },
  DCFG: { rw: 0x9ff7 },
  DCTL: { reset: SDIS, rw: 0x40ff3 },
  DIEPMSK: { rw: 0x207b },
  DOEPMSK: { rw: 0x313b },
  DAINTMSK: { rw: 0x003f003f },
  DVBUSDIS: { rw: 0xffff },
  DVBUSPULSE: { rw: 0xffff },
  DIEPEMPMSK: { rw: 0x3f },
  PCGCCTL: { reset: 0x200b8000, rw: 0x23 },
}

type InEp = { ctl: number; int: number; tsiz: number; nak: boolean; toggle: Pid }
type OutEp = { ctl: number; int: number; tsiz: number; nak: boolean; toggle: Pid }

const ep0Mps = (ctl: number) => [64, 32, 16, 8][ctl & 3]

export type OtgStatus = {
  /** The D+ pull-up is on: a PC sees a device. */
  pulledUp: boolean
  /** Why it is not, or what keeps it from talking, as a person would want to hear it. */
  problems: string[]
  clock48: number
}

export class OtgFs extends RegBlock {
  readonly profile: OtgProfile
  raiseIrq: (irq: number) => void = () => {}
  onUnsupported: (what: string) => void = () => {}
  sync: () => void = () => {}
  reschedule: () => void = () => {}
  /** The core's clock gate (RCC AHB2ENR.OTGFSEN). */
  clocked: () => boolean = () => true
  private packetWordsLeft = 0
  /** PLL48CLK in Hz, 0 while the PLL is off. */
  clock48: () => number = () => PHY_HZ
  /** The F7's 48 MHz mux (RCC_DCKCFGR2.CK48MSEL): which PLL output PLL48CLK is; null on a chip where it is PLLQ alone. */
  clock48Source: () => "PLLQ" | "PLLSAI P" | null = () => null
  hclk: () => number = () => 168e6
  /** Whether PA11/PA12 are in AF10. */
  padsRouted: () => boolean = () => true
  /** Volts on PA9 (VBUS sensing), null when nothing is wired there. */
  vbusPin: () => number | null = () => null
  /**
   * Volts the board's own circuit puts on D+ (PA12's net), null when nothing is wired there: an
   * external 1.5 kΩ pull-up (an Olimex H405's DISC transistor, a Maple's) attaches the device
   * whatever the core is doing.
   */
  dpPin: () => number | null = () => null
  dmPin: () => number | null = () => null
  /** Simulated time now. */
  now: () => number = () => 0
  /** The host on the other end of the cable, told when the pull-up or the endpoints change. */
  peer: { wake(now: number): void; sofEpoch: number | null; powered: boolean } | null = null

  private readonly inEp: InEp[]
  private readonly outEp: OutEp[]
  private readonly txFifo: number[][]
  private rx: RxEntry[] = []
  /** Data words of the RX entry last popped by GRXSTSP, read through the FIFO window. */
  private rxData: number[] = []
  private draining = 0
  private controlWriteLeft = 0
  private outNakEffective = false
  private sessionStarted = false

  private get rm0390() {
    return this.profile.gccfg === "f446"
  }
  private gintsts = 0
  private gotgint = 0
  private dctl = 0
  /** A SETUP was taken and its "done" entry waits for the next token to EP0. */
  private setupPending = false
  private backToBack = 0
  /** The address DCFG had before SET_ADDRESS wrote the new one: the status stage still answers to it. */
  private oldAddress: number | null = null
  private suspended = false
  private earlySuspend = false
  /** When the bus went quiet with the device still pulled up (the host gone without VBUS sensing to tell). */
  private idleSince: number | null = null
  private lastSofSeen = -1
  private wasPulledUp = false
  private wasPowered = false
  /** Messages already given once, so the unmodelled list does not grow per access. */
  private warned = new Set<string>()

  constructor(profile: OtgProfile) {
    const rm0390 = profile.gccfg === "f446"
    const defs: RegDef[] = [
      { name: "GOTGCTL", offset: 0x000, reset: 0x00000800 },
      { name: "GOTGINT", offset: 0x004 },
      { name: "GAHBCFG", offset: 0x008, rw: 0x000001bf },
      { name: "GUSBCFG", offset: 0x00c, reset: 0x00000a00 },
      { name: "GRSTCTL", offset: 0x010, reset: AHBIDL >>> 0 },
      { name: "GINTSTS", offset: 0x014, reset: 0x04000020 },
      { name: "GINTMSK", offset: 0x018 },
      { name: "GRXSTSR", offset: 0x01c, rw: 0 },
      { name: "GRXSTSP", offset: 0x020, rw: 0 },
      { name: "GRXFSIZ", offset: 0x024, reset: 0x200, rw: 0xffff },
      { name: "DIEPTXF0", offset: 0x028, reset: 0x02000200 },
      { name: "HNPTXSTS", offset: 0x02c, reset: 0x00080200, rw: 0 },
      { name: "GCCFG", offset: 0x038 },
      { name: "CID", offset: 0x03c, reset: profile.cid },
      { name: "GSNPSID", offset: 0x040, reset: profile.snpsid, rw: 0 },
      ...profile.hwcfg.map((reset, i) => ({ name: `GHWCFG${i + 1}`, offset: 0x044 + 4 * i, reset, rw: 0 })),
      ...(rm0390 ? [
        { name: "GLPMCFG", offset: 0x054, rw: 0x11fe1fff },
        { name: "GDFIFOCFG", offset: 0x05c, reset: 0x03f40140 },
      ] : []),
      { name: "HPTXFSIZ", offset: 0x100, reset: 0x02000600 },
      // Host mode's registers hold what is written; the host role itself is not modelled.
      { name: "HCFG", offset: 0x400 },
      { name: "HFIR", offset: 0x404, reset: 0xea60 },
      { name: "HFNUM", offset: 0x408, reset: 0x3fff, rw: 0 },
      { name: "HPTXSTS", offset: 0x410, reset: 0x00080100, rw: 0 },
      { name: "HAINT", offset: 0x414, rw: 0 },
      { name: "HAINTMSK", offset: 0x418 },
      { name: "HPRT", offset: 0x440 },
      { name: "DCFG", offset: 0x800, reset: 0x02200000 },
      { name: "DCTL", offset: 0x804 },
      { name: "DSTS", offset: 0x808, reset: 0x10, rw: 0 },
      { name: "DIEPMSK", offset: 0x810 },
      { name: "DOEPMSK", offset: 0x814 },
      { name: "DAINT", offset: 0x818, rw: 0 },
      { name: "DAINTMSK", offset: 0x81c },
      { name: "DVBUSDIS", offset: 0x828, reset: 0x17d7 },
      { name: "DVBUSPULSE", offset: 0x82c, reset: 0x5b8 },
      { name: "DIEPEMPMSK", offset: 0x834, rw: 0xffff },
      { name: "PCGCCTL", offset: 0xe00 },
    ]
    if (rm0390) for (const def of defs) Object.assign(def, RM0390_FS_REGS[def.name])
    for (let n = 1; n < profile.endpoints; n++) {
      const reset = rm0390 ? 0x02000200 + n * 0x200 : 0x02000400
      defs.push({ name: `DIEPTXF${n}`, offset: 0x100 + 4 * n, reset })
    }
    for (let n = 0; n < (profile.endpoints > 4 ? 12 : 8); n++) {
      const at = 0x500 + 0x20 * n
      defs.push({ name: `HCCHAR${n}`, offset: at }, { name: `HCINT${n}`, offset: at + 8 }, { name: `HCINTMSK${n}`, offset: at + 0xc }, { name: `HCTSIZ${n}`, offset: at + 0x10 })
    }
    for (let n = 0; n < profile.endpoints; n++) {
      const i = 0x900 + 0x20 * n
      const o = 0xb00 + 0x20 * n
      defs.push(
        { name: `DIEPCTL${n}`, offset: i, reset: n === 0 ? USBAEP : 0 },
        { name: `DIEPINT${n}`, offset: i + 8, reset: TXFE },
        { name: `DIEPTSIZ${n}`, offset: i + 0x10 },
        { name: `DTXFSTS${n}`, offset: i + 0x18, rw: 0 },
        { name: `DOEPCTL${n}`, offset: o, reset: n === 0 ? USBAEP : 0 },
        { name: `DOEPINT${n}`, offset: o + 8 },
        { name: `DOEPTSIZ${n}`, offset: o + 0x10 },
      )
    }
    super("OTG_FS", profile.base, 0x1000, defs)
    this.profile = profile
    this.inEp = Array.from({ length: profile.endpoints }, () => ({ ctl: 0, int: TXFE, tsiz: 0, nak: true, toggle: 0 as Pid }))
    this.outEp = Array.from({ length: profile.endpoints }, () => ({ ctl: 0, int: 0, tsiz: 0, nak: true, toggle: 0 as Pid }))
    this.txFifo = Array.from({ length: profile.endpoints }, () => [])
    this.reset()
  }

  reset() {
    super.reset()
    if (this.profile) this.resetCore()
    this.gintsts = 0
    this.gotgint = 0
    this.dctl = this.regs[0x804 >>> 2]
    if (this.profile?.gccfg === "f446") {
      this.enumerated = false
      this.sessionStarted = false
    }
    this.suspended = false
    this.idleSince = null
    this.lastSofSeen = -1
    this.packetWordsLeft = 0
    this.lineChanged()
  }

  /** What CSRST clears (the core's state machines and FIFOs); the configuration registers stay. */
  private resetCore() {
    if (!this.inEp) return
    const nak = this.profile.gccfg !== "f446"
    for (let n = 0; n < this.profile.endpoints; n++) {
      this.inEp[n] = { ctl: n === 0 ? USBAEP : 0, int: TXFE, tsiz: 0, nak, toggle: 0 }
      this.outEp[n] = { ctl: n === 0 ? USBAEP : 0, int: 0, tsiz: 0, nak, toggle: 0 }
      this.txFifo[n] = []
    }
    this.flushRx()
    this.outNakEffective = false
    this.controlWriteLeft = 0
    this.setupPending = false
    this.backToBack = 0
    this.oldAddress = null
  }

  private flushRx() {
    this.rx = []
    this.rxData = []
    this.draining = 0
  }

  private softReset() {
    const power = this.regs[0xe00 >>> 2] & 3
    const speed = this.regs[0x800 >>> 2] & 3
    const phy = this.regs[0x38 >>> 2]
    this.dctl &= SDIS
    super.reset()
    this.resetCore()
    this.regs[0xe00 >>> 2] |= power
    this.regs[0x800 >>> 2] |= speed
    this.regs[0x804 >>> 2] = this.dctl
    this.regs[0x38 >>> 2] = phy
    this.gintsts = this.gotgint = 0
    this.suspended = this.earlySuspend = this.enumerated = false
    this.idleSince = null
    this.lastSofSeen = -1
  }

  private partialReset() {
    this.setupPending = false
    this.backToBack = this.controlWriteLeft = 0
    this.outNakEffective = false
    this.dctl &= ~(GINSTS | GONSTS)
    for (const ep of [...this.inEp, ...this.outEp]) ep.ctl &= ~EPENA
    this.flushRx()
    for (const fifo of this.txFifo) fifo.length = 0
  }

  acceptsSubword() {
    return false
  }

  read(offset: number, size: 1 | 2 | 4): number {
    if (!this.clocked()) return 0
    this.sync()
    this.noteFifoSequenceBroken(offset)
    return super.read(offset, size)
  }
  write(offset: number, value: number, size: 1 | 2 | 4): void {
    if (!this.clocked()) return
    this.sync()
    this.noteFifoSequenceBroken(offset)
    super.write(offset, value, size)
    this.afterAccess(offset)
  }

  // --- registers -----------------------------------------------------------------------------

  private epOf(offset: number): { dir: "in" | "out"; n: number; reg: number } | null {
    if (offset >= 0x900 && offset < 0x900 + 0x20 * this.profile.endpoints) return { dir: "in", n: (offset - 0x900) >>> 5, reg: (offset - 0x900) & 0x1f }
    if (offset >= 0xb00 && offset < 0xb00 + 0x20 * this.profile.endpoints) return { dir: "out", n: (offset - 0xb00) >>> 5, reg: (offset - 0xb00) & 0x1f }
    return null
  }

  protected onRead(d: RegDef, current: number): number {
    return this.value(d, current)
  }
  protected peekValue(d: RegDef, current: number): number {
    if (d.name === "GRXSTSP") return this.rx.length ? this.rx[0].status : 0
    return this.value(d, current, true)
  }

  private value(d: RegDef, current: number, peek = false): number {
    const ep = this.epOf(d.offset)
    if (ep) {
      if (ep.dir === "in") {
        const e = this.inEp[ep.n]
        if (ep.reg === 0) return (e.ctl | (e.nak ? NAKSTS : 0) | (e.toggle ? DPID : 0) | (ep.n === 0 ? USBAEP : 0)) >>> 0
        if (ep.reg === 8) return (e.int & ~TXFE) | (this.txEmpty(ep.n) ? TXFE : 0)
        if (ep.reg === 0x10) return (e.tsiz - this.inFifo(ep.n)) >>> 0
        if (ep.reg === 0x18) return this.txSpace(ep.n)
      } else {
        const e = this.outEp[ep.n]
        if (ep.reg === 0) {
          const ctl = ep.n === 0 ? (e.ctl & ~3) | (this.inEp[0].ctl & 3) : this.rm0390 ? e.ctl : e.ctl & ~3
          return (ctl | (e.nak ? NAKSTS : 0) | (e.toggle ? DPID : 0) | (ep.n === 0 ? USBAEP : 0)) >>> 0
        }
        if (ep.reg === 8) return e.int
        if (ep.reg === 0x10) return e.tsiz
      }
      return current
    }
    switch (d.name) {
      case "GOTGCTL": {
        // CIDSTS: the ID pin high (no OTG A plug: a B-device); BSVLD from the session.
        const writable = this.profile.gccfg === "f446" ? current : current & 0xffff
        const aValid = this.rm0390 && (current & 0x30) === 0x30 ? 1 << 18 : 0
        return (writable | aValid | (1 << 16) | (this.bSessionValid() ? 1 << 19 : 0)) >>> 0
      }
      case "GOTGINT":
        return this.gotgint
      case "GRSTCTL":
        return (current & ~(CSRST | RXFFLSH | TXFFLSH) | AHBIDL) >>> 0
      case "GINTSTS":
        return this.gintstsNow()
      case "GRXSTSR":
        return this.rx.length ? this.rx[0].status : 0
      case "GRXSTSP":
        return peek ? (this.rx[0]?.status ?? 0) : this.popRx()
      case "DCTL":
        return (this.dctl & ~(SGINAK | CGINAK | SGONAK | CGONAK)) >>> 0
      case "DSTS": {
        const frame = this.frameNow()
        const dp = this.rm0390 && (this.dpPin() ?? (this.wantsPullUp() ? DP_ATTACH_VOLTS : 0)) >= DP_ATTACH_VOLTS
        const dm = this.rm0390 && (this.dmPin() ?? 0) >= DP_ATTACH_VOLTS
        return (dp ? 1 << 23 : 0) | (dm ? 1 << 22 : 0) | (this.suspended ? 1 : 0) | (this.enumerated ? 3 << 1 : 0) | ((frame ?? 0) << 8)
      }
      case "DAINT":
        return this.daint()
      case "HNPTXSTS":
        return 0x00080000 | (this.regs[0x28 >>> 2] >>> 16)
    }
    return current
  }

  private enumerated = false

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    const ep = this.epOf(d.offset)
    if (ep) return this.writeEp(ep, written)
    switch (d.name) {
      case "GOTGINT":
        this.gotgint &= ~written
        return 0
      case "GUSBCFG":
        if (next & FHMOD) this.warn("OTG_FS host mode (FHMOD)")
        return next
      case "GRSTCTL":
        if (this.rm0390 && written & CSRST) {
          this.softReset()
          return AHBIDL
        }
        if (this.rm0390 && written & PSRST) {
          this.partialReset()
          next &= ~PSRST
        }
        if (written & CSRST) {
          this.resetCore()
          this.gintsts &= ~(USBRST | ENUMDNE | USBSUSP | ESUSP | SOF)
        }
        if (written & RXFFLSH) this.flushRx()
        if (written & TXFFLSH) {
          this.packetWordsLeft = 0
          const n = (written >>> 6) & 0x1f
          for (let i = 0; i < this.txFifo.length; i++) if (n === 0x10 || this.fifoOf(i) === n) this.txFifo[i] = []
        }
        return (next & ~(CSRST | RXFFLSH | TXFFLSH)) >>> 0
      case "GINTSTS":
        this.gintsts &= ~(written & (this.rm0390 ? GINTSTS_W1C | (1 << 27) | (1 << 23) : GINTSTS_W1C))
        return 0
      case "GAHBCFG":
        if (next & (1 << 5)) this.warn("OTG_FS DMA (GAHBCFG.DMAEN): the FS core has none")
        return next
      case "DCTL": {
        let v = next & ~(SGINAK | CGINAK | SGONAK | CGONAK | GINSTS | GONSTS)
        const keep = this.dctl & (GINSTS | GONSTS)
        v |= keep
        if (written & SGINAK) v |= GINSTS
        if (written & CGINAK) v &= ~GINSTS
        if (written & SGONAK) {
          if (this.rm0390 && !(v & GONSTS)) this.pushRx(PKT.GLOBAL_NAK, 0, null, 0)
          v |= GONSTS
        }
        if (written & CGONAK) {
          v &= ~GONSTS
          this.outNakEffective = false
        }
        if (written & RWUSIG && this.suspended) this.resume()
        this.dctl = v >>> 0
        return this.dctl
      }
      case "DCFG": {
        const was = (old >>> 4) & 0x7f
        const now = (next >>> 4) & 0x7f
        if (was !== now) this.oldAddress = was
        return next
      }
      case "GLPMCFG":
        if (next & 1) this.warn("OTG_FS link power management (LPM)")
        return next
      case "PCGCCTL":
        return this.profile.gccfg === "f446" ? next : next & 0x13
    }
    return next
  }

  private writeEp(ep: { dir: "in" | "out"; n: number; reg: number }, written: number): number {
    const n = ep.n
    if (this.rm0390 && ep.reg === 0x10) {
      const current = ep.dir === "in" ? this.inEp[n] : this.outEp[n]
      if (current.ctl & EPENA) return current.tsiz
    }
    if (ep.dir === "in") {
      const e = this.inEp[n]
      if (ep.reg === 0) {
        const rw = n === 0 ? 0x03e00003 & ~(3 << 18) : 0x03ef87ff
        let ctl = (e.ctl & ~rw) | (written & rw)
        if (n === 0) ctl &= ~(3 << 18)
        if (written & CNAK) e.nak = false
        if (written & SNAK) {
          e.nak = true
          e.int |= INEPNE
        }
        if (written & SD0PID) e.toggle = 0
        if (written & SD1PID && n > 0) e.toggle = 1
        if (written & EPENA) ctl |= EPENA
        if (written & EPDIS && ctl & EPENA) {
          ctl &= ~EPENA
          e.int |= EPDISD
        }
        if (!(ctl & USBAEP) && n > 0) ctl &= ~EPENA
        e.ctl = (ctl & ~(EPDIS | CNAK | SNAK | SD0PID | SD1PID | NAKSTS | DPID)) >>> 0
        return e.ctl
      }
      if (ep.reg === 8) {
        e.int &= ~(written & (this.profile.gccfg === "f446" ? 0x287b : 0x7b))
        return e.int
      }
      if (ep.reg === 0x10) {
        e.tsiz = (n === 0 ? written & 0x0018007f : written & 0x7fffffff) >>> 0
        return e.tsiz
      }
      return 0
    }
    const e = this.outEp[n]
    if (ep.reg === 0) {
      const rw = n === 0 ? STALL | (this.profile.gccfg === "f446" ? 1 << 20 : 0) : 0x003f87ff
      let ctl = (e.ctl & ~rw) | (written & rw)
      if (written & CNAK) e.nak = false
      if (written & SNAK) e.nak = true
      if (written & SD0PID) e.toggle = 0
      if (written & SD1PID && n > 0) e.toggle = 1
      if (written & EPENA) ctl |= EPENA
      if (written & EPDIS && n > 0 && ctl & EPENA) {
        ctl &= ~EPENA
        e.int |= EPDISD
      }
      if (!(ctl & USBAEP) && n > 0) ctl &= ~EPENA
      e.ctl = (ctl & ~(EPDIS | CNAK | SNAK | SD0PID | SD1PID | NAKSTS | DPID)) >>> 0
      return e.ctl
    }
    if (ep.reg === 8) {
      e.int &= ~(this.rm0390 ? written & 0x303b : written)
      return e.int
    }
    if (ep.reg === 0x10) {
      const mask = n === 0 ? 0x6008007f : this.profile.gccfg === "f446" ? 0x1fffffff : 0x7fffffff
      e.tsiz = written & mask
      return e.tsiz
    }
    return 0
  }

  /** After a write: the interrupt line, the pull-up, and the host's parked pipes. */
  private afterAccess(offset: number) {
    this.lineChanged()
    const settles = offset === 0x004 || offset === 0x014 || offset === 0x018 || offset === 0x810 || offset === 0x814 || offset === 0x81c || offset === 0x834
    const epInt = (offset >= 0x900 && (offset & 0x1f) === 8) || offset === 0x008
    if (!settles && !epInt) this.peer?.wake(this.now())
    this.updateIrq()
  }

  // --- FIFOs ---------------------------------------------------------------------------------

  /** The TX FIFO an IN endpoint uses (DIEPCTL.TXFNUM; EP0 always FIFO 0). */
  private fifoOf(n: number) {
    return n === 0 ? 0 : (this.inEp[n].ctl >>> 22) & 0xf
  }
  private fifoDepth(f: number): number {
    if (f === 0) return this.regs[0x28 >>> 2] >>> 16
    return this.regs[(0x100 + 4 * f) >>> 2] >>> 16
  }
  private fifoWordsOf(n: number) {
    return this.txFifo[this.fifoOf(n)] ?? []
  }
  /**
   * Bytes of an IN transfer waiting in the FIFO as whole packets. XFRSIZ reads without them: it counts down as
   * packets are written to the FIFO, PKTCNT as they leave it (RM0090, OTG_FS_DIEPTSIZx). TinyUSB goes by that.
   */
  private inFifo(n: number): number {
    const e = this.inEp[n]
    const mps = n === 0 ? ep0Mps(e.ctl) : e.ctl & 0x7ff
    const left = e.tsiz & (n === 0 ? 0x7f : 0x7ffff)
    const words = this.fifoWordsOf(n).length
    if (!words || !mps) return 0
    const whole = Math.floor(words / Math.ceil(mps / 4))
    const last = left - whole * mps
    return last <= 0 || (last < mps && words - whole * Math.ceil(mps / 4) >= Math.ceil(last / 4)) ? left : whole * mps
  }
  private wordsOfNextPacket(n: number, queued: number) {
    const mps = n === 0 ? ep0Mps(this.inEp[0].ctl) : this.inEp[n].ctl & 0x7ff
    return Math.min(Math.ceil(mps / 4), Math.ceil((this.inEp[n].tsiz & 0x7ffff) / 4) - queued)
  }
  private noteFifoSequenceBroken(offset: number) {
    if (!this.packetWordsLeft || !this.epOf(offset)) return
    this.packetWordsLeft = 0
    this.warn("OTG_FS endpoint register accessed in the middle of a packet written to the TX FIFO: the next word is corrupted on the chip (silicon erratum ES0298 2.16.1)")
  }
  private txSpace(n: number) {
    const f = this.fifoOf(n)
    const used = this.txFifo[f]?.length ?? 0
    const mps = n === 0 ? ep0Mps(this.inEp[0].ctl) : this.inEp[n].ctl & 0x7ff
    if (this.rm0390 && mps && used >= 8 * Math.ceil(mps / 4)) return 0
    return Math.max(0, this.fifoDepth(f) - used)
  }
  private txEmpty(n: number) {
    const f = this.fifoOf(n)
    const used = this.txFifo[f]?.length ?? 0
    return this.regs[0x08 >>> 2] & TXFELVL ? used === 0 : used <= this.fifoDepth(f) / 2
  }
  private rxFree() {
    const depth = this.regs[0x24 >>> 2] & 0xffff
    let used = this.rm0390 ? 13 + (this.draining ? this.rxData.length : 0) : this.rxData.length
    for (const e of this.rx) {
      const kind = (e.status >>> 17) & 15
      if (this.rm0390 && (kind === PKT.SETUP_DATA || kind === PKT.SETUP_DONE)) continue
      used += 1 + e.words.length
    }
    return depth - used
  }

  /** A word written to FIFO window `window` (0x1000 × (n + 1)): the TX FIFO of IN endpoint n. */
  fifoWrite(window: number, value: number) {
    if (!this.clocked()) return
    this.sync()
    if (window >= this.profile.endpoints) return
    const f = this.fifoOf(window)
    const fifo = this.txFifo[f]
    if (!fifo || fifo.length >= this.fifoDepth(f)) {
      this.warn(`OTG_FS TX FIFO ${f} written past its ${this.fifoDepth(f)} words`)
      return
    }
    if (this.rm0390 && !this.txSpace(window)) {
      this.warn(`OTG_FS TX FIFO ${f} already holds eight packets`)
      return
    }
    if (this.rm0390) this.packetWordsLeft = Math.max(0, (this.packetWordsLeft || this.wordsOfNextPacket(window, fifo.length)) - 1)
    fifo.push(value >>> 0)
    this.peer?.wake(this.now())
    this.updateIrq()
  }
  /** A read of any FIFO window: the next data word of the RX entry popped last. */
  fifoRead(): number {
    if (!this.clocked()) return 0
    this.sync()
    const v = this.rxData.shift() ?? 0
    if (this.draining && this.rxData.length === 0) this.finishPacket()
    this.updateIrq()
    return v
  }

  private popRx(): number {
    const e = this.rx.shift()
    if (!e) return 0
    this.rxData = e.words
    const ep = e.status & 0xf
    const kind = (e.status >>> 17) & 0xf
    if (kind === PKT.GLOBAL_NAK) this.outNakEffective = !!(this.dctl & GONSTS)
    if (this.rm0390 && kind === PKT.OUT_DATA) {
      this.draining = e.status
      if (!this.rxData.length) this.finishPacket()
    }
    if (kind === PKT.OUT_DONE || kind === PKT.SETUP_DONE) {
      this.outEp[ep].int |= kind === PKT.OUT_DONE ? XFRC : STUP
      if (this.rm0390) this.outEp[ep].ctl &= ~EPENA
    }
    // Room in the RX FIFO: an OUT it NAKed for want of space can come now.
    this.peer?.wake(this.now())
    this.updateIrq()
    return e.status
  }

  private finishPacket() {
    const n = this.draining & 15
    const bytes = (this.draining >>> 4) & 0x7ff
    this.draining = 0
    const e = this.outEp[n]
    const mask = n ? 0x7ffff : 0x7f
    const left = Math.max(0, (e.tsiz & mask) - bytes)
    e.tsiz = (e.tsiz & ~mask) | left
    const packets = (e.tsiz >>> 19) & (n ? 0x3ff : 1)
    const mps = n ? e.ctl & 0x7ff : ep0Mps(this.inEp[0].ctl)
    const controlWrite = n === 0 && this.controlWriteLeft > 0
    if (controlWrite) this.controlWriteLeft = Math.max(0, this.controlWriteLeft - bytes)
    if (bytes < mps || (!packets && !left)) {
      const statusPhase = controlWrite && (!this.controlWriteLeft || bytes < mps)
      this.pushRx(PKT.OUT_DONE, n, null, 0, statusPhase)
    }
  }

  private pushRx(kind: number, ep: number, data: Uint8Array | null, pid: Pid, statusPhase = false) {
    const words: number[] = []
    if (data) for (let i = 0; i < data.length; i += 4) words.push((data[i] | ((data[i + 1] ?? 0) << 8) | ((data[i + 2] ?? 0) << 16) | ((data[i + 3] ?? 0) << 24)) >>> 0)
    const frame = (this.frameNow() ?? 0) & 0xf
    this.rx.push({ status: (ep | ((data?.length ?? 0) << 4) | ((pid ? 2 : 0) << 15) | (kind << 17) | (frame << 21) | (statusPhase ? 1 << 27 : 0)) >>> 0, words })
  }

  // --- interrupts ----------------------------------------------------------------------------

  private daint(): number {
    const empmsk = this.regs[0x834 >>> 2]
    const imsk = this.regs[0x810 >>> 2]
    const omsk = this.regs[0x814 >>> 2]
    let v = 0
    for (let n = 0; n < this.profile.endpoints; n++) {
      const i = this.inEp[n]
      const txfe = empmsk & (1 << n) && this.txEmpty(n) ? TXFE : 0
      if ((i.int & imsk) | txfe) v |= 1 << n
      if (this.outEp[n].int & omsk) v |= 1 << (16 + n)
    }
    return v >>> 0
  }

  private gintstsNow(): number {
    this.catchUpSof()
    const daint = this.daint() & this.regs[0x81c >>> 2]
    let v = this.gintsts & ~(CMOD | OTGINT | RXFLVL | GINAKEFF | GONAKEFF | IEPINT | OEPINT)
    if (this.regs[0x0c >>> 2] & FHMOD) v |= CMOD
    if (this.gotgint) v |= OTGINT
    if (this.rx.length) v |= RXFLVL
    if (this.dctl & GINSTS) v |= GINAKEFF
    if (this.rm0390 ? this.outNakEffective : this.dctl & GONSTS) v |= GONAKEFF
    if (daint & 0xffff) v |= IEPINT
    if (daint >>> 16) v |= OEPINT
    return (v | NPTXFE | PTXFE) >>> 0
  }

  irqAsserted() {
    const mask = this.rm0390 ? ~(NPTXFE | PTXFE) : -1
    return !!(this.regs[0x08 >>> 2] & GINT && this.gintstsNow() & this.regs[0x18 >>> 2] & mask)
  }

  private updateIrq() {
    if (this.irqAsserted()) this.raiseIrq(this.profile.irq)
  }

  private warn(what: string) {
    if (this.warned.has(what)) return
    this.warned.add(what)
    this.onUnsupported(what)
  }

  // --- the line ------------------------------------------------------------------------------

  private bSessionValid(): boolean {
    if (!this.rm0390 && !this.peer?.powered) return false
    const gccfg = this.regs[0x38 >>> 2]
    if (this.profile.gccfg === "f4") {
      if (gccfg & F4_NOVBUSSENS) return true
      if (!(gccfg & F4_VBUSBSEN)) return false
    } else {
      const ctl = this.regs[0]
      if (ctl & BVALOEN) return (ctl & BVALOVAL) !== 0
      if (!(gccfg & VBDEN)) return false
    }
    return (this.vbusPin() ?? 0) >= VBUS_VALID_VOLTS
  }

  /** Without the host's VBUS (cable out) the session is gone even with sensing off: nothing answers on a dead cable. */
  private wantsPullUp(): boolean {
    if (!this.clocked()) return false
    const gccfg = this.regs[0x38 >>> 2]
    if (!(gccfg & PWRDWN)) return false
    if (this.regs[0x0c >>> 2] & FHMOD) return false
    if (this.dctl & SDIS) return false
    // PCGCCTL.STPPCLK (CubeMX's SuspendCallback gates it) stops the PHY's clock, not the analog pull-up. Its effect on
    // tokens is not modelled: HAL v1.8.5 clears it only in USB_DevConnect/DevDisconnect, never on resume or reset, yet
    // CubeMX devices come back from suspend, so on the FS core's embedded PHY a gated clock does not lose the bus.
    if (!this.padsRouted()) return false
    return this.inSession()
  }

  /** A B session as the core sees it: assumed with sensing off (NOVBUSSENS, the F7's B-valid override), else PA9 at VBUS. */
  private inSession(): boolean {
    const gccfg = this.regs[0x38 >>> 2]
    const assumed = this.profile.gccfg === "f4" ? gccfg & F4_NOVBUSSENS : this.regs[0] & BVALOEN && this.regs[0] & BVALOVAL
    return assumed ? true : this.bSessionValid()
  }

  /** D+ held up by the board itself, with the host's VBUS on the cable. */
  private externallyPulledUp(): boolean {
    return !!this.peer?.powered && (this.dpPin() ?? 0) >= DP_ATTACH_VOLTS
  }

  attached(): boolean {
    return this.wantsPullUp() || this.externallyPulledUp()
  }

  /** The core can answer a token: clocked, its PHY powered, in device mode, on its pads. */
  private answering(): boolean {
    // Without a B session (sensing on, no VBUS on PA9) the device side sits in B-idle and answers nothing, whoever pulls D+ up.
    return this.clocked() && (this.regs[0x38 >>> 2] & PWRDWN) !== 0 && !(this.regs[0x0c >>> 2] & FHMOD) && this.padsRouted() && this.inSession()
  }

  /** Something that sets the pull-up changed (a register, a pad's AF, the cable): tell the host, raise session events. */
  lineChanged() {
    if (!this.profile) return
    if (this.rm0390 && (!this.sensing() || this.regs[0] & BVALOEN)) this.sessionStarted = false
    if (this.rm0390 && this.sensing() && !(this.regs[0] & BVALOEN)) {
      const volts = this.vbusPin() ?? 0
      if (volts >= VBUS_VALID_VOLTS) this.sessionStarted = true
      if (this.sessionStarted && volts < B_SESSION_END_VOLTS) {
        this.sessionStarted = false
        this.gotgint |= SEDET
        this.enumerated = false
      }
    }
    const powered = this.peer?.powered ?? false
    if (powered !== this.wasPowered) {
      this.wasPowered = powered
      if (!powered) {
        if (this.sensing()) {
          if (!this.rm0390) {
            this.gotgint |= SEDET
            this.enumerated = false
          }
        } else if (this.wasPulledUp) {
          this.idleSince = this.now()
          this.earlySuspend = false
        }
      } else {
        if (this.sensing()) this.gintsts |= SRQINT
        this.idleSince = null
      }
      this.reschedule()
    }
    const up = this.attached()
    if (up !== this.wasPulledUp) {
      this.wasPulledUp = up
      this.peer?.wake(this.now())
    }
    this.updateIrq()
  }

  private sensing(): boolean {
    const gccfg = this.regs[0x38 >>> 2]
    return this.profile.gccfg === "f4" ? !(gccfg & F4_NOVBUSSENS) && (gccfg & F4_VBUSBSEN) !== 0 : (gccfg & VBDEN) !== 0
  }

  /** The link: whether the PHY's clock lets a packet of `bytes` through. */
  private linkCarries(bytes: number): boolean {
    const f = this.clock48()
    if (f <= 0 || this.hclk() < AHB_MIN_HZ) return false
    const err = Math.abs(f - PHY_HZ) / PHY_HZ
    if (err > FS_CLOCK_LOST) return false
    if (err > FS_CLOCK_TOLERANCE && bytes >= LONG_PACKET_BYTES) return false
    return true
  }

  status(): OtgStatus {
    const problems: string[] = []
    const gccfg = this.regs[0x38 >>> 2]
    const f = this.clock48()
    if (this.clocked() && gccfg & PWRDWN) {
      if (!this.padsRouted()) problems.push(`${OTG_FS_PADS.dm}/${OTG_FS_PADS.dp} are not in AF10 (OTG_FS): the transceiver has no pads`)
      const mux = this.clock48Source()
      if (f <= 0)
        problems.push(
          mux === "PLLSAI P"
            ? "No 48 MHz for the USB PHY: PLLSAI is off (PLL48CLK comes from PLLSAI P, RCC_DCKCFGR2.CK48MSEL = 1)"
            : `No 48 MHz for the USB PHY: the PLL is off (PLL48CLK comes from PLLQ${mux ? ", RCC_DCKCFGR2.CK48MSEL = 0" : ""})`,
        )
      else {
        const err = Math.abs(f - PHY_HZ) / PHY_HZ
        // On the F7 PLLSAI P is the way out when the SYSCLK the PLL is set for leaves no PLLQ that divides to 48 MHz.
        const hint = mux === "PLLQ" ? "; PLLSAI P can give 48 MHz instead (RCC_DCKCFGR2.CK48MSEL = 1)" : ""
        if (err > FS_CLOCK_TOLERANCE)
          problems.push(`PLL48CLK${mux ? ` from ${mux}` : ""} is ${(f / 1e6).toFixed(3)} MHz (${((f / PHY_HZ - 1) * 100).toFixed(2)} %): USB full speed allows ±0.25 % — ${err > FS_CLOCK_LOST ? "nothing gets through" : "long packets fail CRC"}${hint}`)
      }
      if (this.rm0390 && this.hclk() <= AHB_MIN_HZ) problems.push("OTG_FS requires HCLK above 14.2 MHz (RM0390 p. 1069)")
      else if (this.hclk() < AHB_MIN_HZ) problems.push(`HCLK ${(this.hclk() / 1e6).toFixed(1)} MHz: the FS core needs 14.2 MHz or more`)
      if (this.peer?.powered && !this.wantsPullUp() && !(this.dctl & SDIS) && this.sensing() && (this.vbusPin() ?? 0) < VBUS_VALID_VOLTS)
        problems.push(`VBUS sensing is on but ${OTG_FS_PADS.vbus} is at ${(this.vbusPin() ?? 0).toFixed(1)} V: no B session, no pull-up on D+`)
      problems.push(...this.fifoProblems())
    }
    if (this.externallyPulledUp() && !this.wantsPullUp())
      problems.push(
        this.answering()
          ? `Something on the board holds D+ up (${OTG_FS_PADS.dp} at ${(this.dpPin() ?? 0).toFixed(1)} V): the PC sees a device even while the firmware keeps its own pull-up off`
          : `The board pulls D+ up (${OTG_FS_PADS.dp} at ${(this.dpPin() ?? 0).toFixed(1)} V) but the OTG FS core ${this.clocked() && this.regs[0x38 >>> 2] & PWRDWN && this.padsRouted() ? "has no B session (VBUS sensing on, no VBUS on " + OTG_FS_PADS.vbus + ")" : "is not running"}: the PC sees a device that never answers`,
      )
    return { pulledUp: this.attached(), problems, clock48: f }
  }

  /** The FIFO RAM layout HAL_PCDEx_SetRxFiFo/SetTxFiFo gave: overlaps and overflows corrupt packets on the chip. */
  private fifoProblems(): string[] {
    const out: string[] = []
    const spans: { name: string; start: number; depth: number }[] = [{ name: "RX", start: 0, depth: this.regs[0x24 >>> 2] & 0xffff }]
    const tx0 = this.regs[0x28 >>> 2]
    spans.push({ name: "TX0", start: tx0 & 0xffff, depth: tx0 >>> 16 })
    for (let n = 1; n < this.profile.endpoints; n++) {
      if (!(this.inEp[n].ctl & USBAEP)) continue
      const v = this.regs[(0x100 + 4 * n) >>> 2]
      spans.push({ name: `TX${n}`, start: v & 0xffff, depth: v >>> 16 })
    }
    if (this.rm0390) for (const s of spans) if (s.depth < 16) out.push(`OTG_FS ${s.name} FIFO needs at least 16 words`)
    for (const s of spans) if (s.start + s.depth > this.profile.fifoWords) out.push(`OTG_FS ${s.name} FIFO ends at word ${s.start + s.depth}, past the ${this.profile.fifoWords}-word RAM`)
    for (let i = 0; i < spans.length; i++)
      for (let j = i + 1; j < spans.length; j++) {
        const a = spans[i]
        const b = spans[j]
        if (a.depth && b.depth && a.start < b.start + b.depth && b.start < a.start + a.depth) out.push(`OTG_FS ${a.name} and ${b.name} FIFOs overlap`)
      }
    return out
  }

  // --- the host's transactions (UsbFunction) -------------------------------------------------

  private address() {
    return (this.regs[0x800 >>> 2] >>> 4) & 0x7f
  }
  private addressed(addr: number) {
    return addr === this.address() || addr === this.oldAddress
  }

  busReset(active: boolean) {
    this.sync()
    if (active) {
      if (this.suspended) {
        this.suspended = false
        this.gintsts |= WKUINT
      }
      this.gintsts |= USBRST
      this.enumerated = false
      this.setupPending = false
      this.oldAddress = null
      this.idleSince = null
      if (this.rm0390) {
        for (const e of [...this.inEp.slice(1), ...this.outEp.slice(1)]) e.ctl &= ~(EPENA | USBAEP)
        this.controlWriteLeft = 0
      }
      for (const e of this.inEp) e.toggle = 0
      for (const e of this.outEp) e.toggle = 0
    } else {
      this.gintsts |= ENUMDNE
      this.enumerated = true
      this.lastSofSeen = this.frameCount()
    }
    this.updateIrq()
  }

  setup(addr: number, data: Uint8Array): Handshake {
    this.sync()
    if (!this.answering() || !this.addressed(addr) || !this.linkCarries(8)) return "error"
    this.wakeFromSuspend()
    if (this.setupPending) this.backToBack++
    else this.backToBack = 0
    // The core always takes a SETUP (it keeps room for three in the RX FIFO).
    if (this.rm0390) this.controlWriteLeft = data[0] & 0x80 ? 0 : data[6] | (data[7] << 8)
    this.pushRx(PKT.SETUP_DATA, 0, data, 0)
    this.setupPending = true
    const o = this.outEp[0]
    const stupcnt = (o.tsiz >>> 29) & 3
    o.tsiz = ((o.tsiz & ~(3 << 29)) | ((stupcnt > 0 ? stupcnt - 1 : 0) << 29)) >>> 0
    if (this.profile.gccfg !== "f446" && this.backToBack >= 3) o.int |= B2BSTUP
    // A SETUP ends a STALL on EP0 and NAKs both directions until the firmware answers it.
    this.inEp[0].ctl &= ~STALL
    o.ctl &= ~STALL
    this.inEp[0].nak = true
    o.nak = true
    this.inEp[0].toggle = 1
    o.toggle = 1
    this.updateIrq()
    return "ack"
  }

  /** The token after a SETUP marks the data stage: the "SETUP done" entry goes in now. */
  private setupDone() {
    if (!this.setupPending) return
    this.setupPending = false
    this.pushRx(PKT.SETUP_DONE, 0, null, 0)
    this.updateIrq()
  }

  inToken(addr: number, n: number): InResult {
    this.sync()
    if (!this.answering() || !this.addressed(addr) || n >= this.profile.endpoints) return { kind: "error" }
    const e = this.inEp[n]
    if (n > 0 && !(e.ctl & USBAEP)) return { kind: "error" }
    if (!this.linkCarries(1)) return { kind: "error" }
    this.wakeFromSuspend()
    if (n === 0 && this.setupPending) {
      this.setupDone()
      return { kind: "nak" }
    }
    if (e.ctl & STALL) return { kind: "stall" }
    const empty = this.rm0390 && !((e.tsiz >>> 19) & (n ? 0x3ff : 3))
    if (!(e.ctl & EPENA) || e.nak || this.dctl & GINSTS || empty) {
      if (!this.fifoWordsOf(n).length && (!this.rm0390 || (empty && !e.nak && !(this.dctl & GINSTS)))) e.int |= ITTXFE
      this.updateIrq()
      return { kind: "nak" }
    }
    const mps = n === 0 ? ep0Mps(e.ctl) : e.ctl & 0x7ff
    const left = n === 0 ? e.tsiz & 0x7f : e.tsiz & 0x7ffff
    const len = Math.min(mps, left)
    const fifo = this.fifoWordsOf(n)
    const words = (len + 3) >>> 2
    if (fifo.length < words) {
      // Slave mode sends a packet only when it is whole in the FIFO.
      return { kind: "nak" }
    }
    if (!this.linkCarries(len)) return { kind: "error" }
    const data = new Uint8Array(len)
    for (let w = 0; w < words; w++) {
      const v = fifo.shift()!
      for (let b = 0; b < 4 && w * 4 + b < len; b++) data[w * 4 + b] = (v >>> (8 * b)) & 0xff
    }
    const pid = e.toggle
    e.toggle = (e.toggle ^ 1) as Pid
    const pktShift = 19
    const pktMask = n === 0 ? 3 : 0x3ff
    const pkt = Math.max(0, ((e.tsiz >>> pktShift) & pktMask) - 1)
    const xfr = left - len
    e.tsiz = ((e.tsiz & ~((pktMask << pktShift) | (n === 0 ? 0x7f : 0x7ffff))) | (pkt << pktShift) | xfr) >>> 0
    if (pkt === 0) {
      e.ctl &= ~EPENA
      e.int |= XFRC
      // The status stage of SET_ADDRESS went out at the old address: from now on, only the new one.
      if (n === 0) this.oldAddress = null
    }
    this.updateIrq()
    return { kind: "data", data, pid }
  }

  outToken(addr: number, n: number, data: Uint8Array, pid: Pid): Handshake {
    this.sync()
    if (!this.answering() || !this.addressed(addr) || n >= this.profile.endpoints) return "error"
    const e = this.outEp[n]
    if (n > 0 && !(e.ctl & USBAEP)) return "error"
    if (!this.linkCarries(data.length)) return "error"
    this.wakeFromSuspend()
    if (n === 0 && this.setupPending) {
      this.setupDone()
      return "nak"
    }
    if (e.ctl & STALL) return "stall"
    if (!(e.ctl & EPENA) || e.nak || this.dctl & GONSTS) return "nak"
    if (pid !== e.toggle) return "ack"
    const words = (data.length + 3) >>> 2
    if (this.rxFree() < words + 2) return "nak"
    this.pushRx(PKT.OUT_DATA, n, data, pid)
    e.toggle = (e.toggle ^ 1) as Pid
    const mps = n === 0 ? ep0Mps(this.inEp[0].ctl) : e.ctl & 0x7ff
    const pktMask = n === 0 ? 1 : 0x3ff
    const xfrMask = n === 0 ? 0x7f : 0x7ffff
    const pkt = Math.max(0, ((e.tsiz >>> 19) & pktMask) - 1)
    if (this.rm0390) {
      e.tsiz = (e.tsiz & ~(pktMask << 19)) | (pkt << 19)
      if (!pkt || data.length < mps) e.nak = true
      this.updateIrq()
      return "ack"
    }
    const xfr = Math.max(0, (e.tsiz & xfrMask) - data.length)
    e.tsiz = ((e.tsiz & ~((pktMask << 19) | xfrMask)) | (pkt << 19) | xfr) >>> 0
    if (pkt === 0 || data.length < mps) {
      this.pushRx(PKT.OUT_DONE, n, null, pid)
      e.ctl &= ~EPENA
    }
    this.updateIrq()
    return "ack"
  }

  private wakeFromSuspend() {
    this.idleSince = null
    if (!this.suspended) return
    this.suspended = false
    this.gintsts |= WKUINT
  }

  private resume() {
    this.suspended = false
    this.idleSince = null
  }

  // --- time: SOF and suspend -----------------------------------------------------------------

  private frameCount(): number {
    const epoch = this.peer?.sofEpoch ?? null
    if (epoch === null) return -1
    return Math.floor((this.now() - epoch) / 1e-3)
  }

  private frameNow(): number | null {
    const c = this.frameCount()
    return c < 0 ? null : c & 0x3fff
  }

  /** SOFs that went by since GINTSTS was last looked at set its SOF flag; nobody needs one per frame unless SOFM asks. */
  private catchUpSof() {
    const c = this.frameCount()
    if (c >= 0 && c !== this.lastSofSeen) {
      if (this.lastSofSeen >= 0) this.gintsts |= SOF
      this.lastSofSeen = c
    }
  }

  tick(_cycles: number) {
    const now = this.now()
    if (this.idleSince !== null && !this.suspended) {
      const idle = now - this.idleSince + 1e-12
      if (!this.earlySuspend && idle >= SUSPEND_STAGE_S) {
        this.earlySuspend = true
        this.gintsts |= ESUSP
      }
      if (idle >= 2 * SUSPEND_STAGE_S) {
        this.suspended = true
        this.gintsts |= USBSUSP
        this.enumerated = false
      }
    }
    this.catchUpSof()
    this.updateIrq()
  }

  /** Seconds until the next thing that changes visible state on its own (suspend, an SOF someone listens to). */
  secondsUntilEvent(): number {
    const now = this.now()
    let next = Infinity
    if (this.idleSince !== null && !this.suspended) next = Math.max(0, this.idleSince + (this.earlySuspend ? 2 : 1) * SUSPEND_STAGE_S - now)
    const epoch = this.peer?.sofEpoch ?? null
    if (epoch !== null && this.regs[0x18 >>> 2] & SOF && this.regs[0x08 >>> 2] & GINT) {
      const k = Math.floor((now - epoch) / 1e-3) + 1
      next = Math.min(next, epoch + k * 1e-3 - now)
    }
    return next
  }
}

/** The data FIFO windows above the registers: 0x1000 per endpoint (RM0090 Figure 401). */
export class OtgFifo {
  readonly name = "OTG_FS FIFO"
  readonly base: number
  readonly size = 0x3f000
  private readonly core: OtgFs
  constructor(core: OtgFs) {
    this.core = core
    this.base = core.base + 0x1000
  }
  acceptsSubword() {
    return false
  }
  read(_offset: number, size: 1 | 2 | 4): number {
    const v = this.core.fifoRead()
    return size === 4 ? v : v & (size === 1 ? 0xff : 0xffff)
  }
  peek(): number {
    return 0
  }
  write(offset: number, value: number): void {
    if (offset < 0x1f000) this.core.fifoWrite(offset >>> 12, value)
  }
  reset() {}
}

export type { UsbFunction }
