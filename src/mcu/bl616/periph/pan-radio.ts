import type { PanTuning } from "@/net/pan"
import { CIPHER, CIPHER_END, PanCipher, type PanMemory } from "./pan-cipher"
import { NEVER, type Peripheral, type Soc } from "../soc"

const CONTROL = 0x000
const RESET = 0x008
const MASK = 0x020
const CLEAR = 0x024
const PENDING = 0x030
const CLOCK = 0x040
const RX_STARTED_AT = 0x050
const RX_DONE_AT = 0x054
const TX_DONE_AT = 0x060
const ALARM = 0x064
const ALARMS = 10
const CSMA = 0x090
const BACKOFF = 0x094
const STATE = 0x0b0
const TRANSMIT = 0x0b4
const START_AT = 0x0b8
const RECEIVING = 0x0bc
const BUSY = 0x0c0
const CRC_FAILED = 0x0c4
const ADDRESS = 0x0cc
const LONG_ADDRESS = 0x0d0
const RECEIVE = 0x0e4
const TIMING = 0x0fc
const TX_DATA = 0x200
const TX_LENGTH = 0x27c
const RATE = 0x280
const RX_DATA = 0x400
const RX_LENGTH = 0x47c
const RX_RATE = 0x480

const MODEM_CCA = 0x834
const MODEM_LEVEL = 0x860

const START = 1 << 0
const TIMED = 1 << 2
const RESET_TRANSMITTER = 1 << 3
const HARDWARE_ACK = 1 << 4
const TURN_OFF = 1 << 8
const TURN_ON = 1 << 12
const EVERYTHING = 0x06000000
const SENDING = 1 << 10
const ACKNOWLEDGING = 1 << 11
const IN_CSMA = 1 << 20
const CCA_DONE = 1 << 2
const CCA_BUSY = 1 << 7

const IRQ_RX_START = 1 << 16
const IRQ_ACK = 1 << 22
const IRQ_ACK_SENT = 1 << 29
const IRQ_SENT = 1 << 28
/** By the frame type of IEEE 802.15.4-2020, table 7-1. */
const IRQ_RECEIVED: Record<number, number> = { 0: 1 << 20, 1: 1 << 21, 2: IRQ_ACK, 3: 1 << 23 }
const ACK_REQUESTED = 0x20
const ACK_TYPE = 2
const COMMAND_TYPE = 3
const FRAME_PENDING = 0x10

const SYMBOL = 16e-6
/** Assumed: how long a radio that is off for its own acknowledgement still counts as listening. */
const LINGER = 5e-3
const BACKOFF_SYMBOLS = 20
const CCA_SYMBOLS = 8
const TURNAROUND_SYMBOLS = 12
const SYNC_BYTES = 6
const FCS = 2
const ACK_BYTES = 3
const BYTES_PER_SECOND = [31250, 62500, 125000, 250000]
const RATE_CODES: Record<number, number> = { 0xa7: 0, 0x1e1: 1, 0x228: 2 }
/** The modem gives the level as its distance below +5 dBm (lmac154_getRSSI). */
const LEVEL_TOP = 5
const NOISE_DBM = -95
/** Assumed: 54 symbols, the macAckWaitDuration of the 2.4 GHz band, in microseconds. */
const ACK_WAIT_US = 54 * 16
const AT_RESET: [number, number][] = [[BACKOFF, (4 << 24) | (5 << 20) | (3 << 16)], [TRANSMIT, HARDWARE_ACK], [RECEIVING, 1], [TIMING, ACK_WAIT_US << 16]]

/** CRC of IEEE 802.15.4-2020, 7.2.11: x^16 + x^12 + x^5 + 1, least significant bit first. */
export function frameCheck(frame: Uint8Array) {
  let crc = 0
  for (const byte of frame) {
    crc ^= byte
    for (let n = 0; n < 8; n++) crc = crc & 1 ? (crc >>> 1) ^ 0x8408 : crc >>> 1
  }
  return crc
}

/** The immediate acknowledgement. To a data request it says that data is pending, as a radio that has not looked yet does (IEEE 802.15.4-2020, 6.7.3 and 7.3.3). */
export function acknowledgement(frame: Uint8Array) {
  return Uint8Array.of(ACK_TYPE | ((frame[0] & 7) === COMMAND_TYPE ? FRAME_PENDING : 0), 0, frame[2])
}

type Step = { at: number; run: () => void }

/** The IEEE 802.15.4 MAC at 0x2c000000 with its part of the modem at 0x20002000, by what liblmac154_bl616.a writes there and waits for. */
export class PanMac implements Peripheral {
  private readonly soc: Soc
  private readonly line: number
  private readonly regs = new Map<number, number>()
  private readonly buffers = new Uint8Array(0x100)
  private readonly received = new Uint8Array(0x100)
  private readonly alarms = new Float64Array(ALARMS).fill(NEVER)
  private startedAt = 0
  private pending = 0
  private on = false
  private offAt = NEVER
  private step: Step | null = null
  private level = NOISE_DBM
  private readonly random: () => number
  private readonly cipher: PanCipher
  private readonly waiting: { frame: Uint8Array; rssi: number }[] = []
  onTransmit: (frame: Uint8Array, mhz: number) => void = () => {}
  onTune: () => void = () => {}
  acknowledged: (frame: Uint8Array, mhz: number) => boolean = () => false

  constructor(soc: Soc, line: number, random: () => number, memory: PanMemory) {
    this.cipher = new PanCipher(memory)
    this.soc = soc
    this.random = random
    this.line = line
  }
  reset() {
    this.cipher.reset()
    this.regs.clear()
    for (const [offset, v] of AT_RESET) this.regs.set(offset, v)
    this.buffers.fill(0)
    this.received.fill(0)
    this.alarms.fill(NEVER)
    this.startedAt = this.soc.time
    this.pending = 0
    this.on = false
    this.offAt = NEVER
    this.step = null
    this.waiting.length = 0
    this.onTune()
    this.update()
  }
  private held(offset: number) {
    return this.regs.get(offset) ?? 0
  }
  private get ticks() {
    return Math.floor((this.soc.time - this.startedAt) / SYMBOL + 1e-6)
  }
  private get mhz() {
    return (this.held(CONTROL) >>> 16) & 0xfff
  }
  get tuning(): PanTuning | null {
    if (!this.on && this.offAt === NEVER) return null
    const address = this.held(ADDRESS)
    const long = [LONG_ADDRESS, LONG_ADDRESS + 4].flatMap((o) => [0, 8, 16, 24].map((n) => ((this.held(o) >>> n) & 255).toString(16).padStart(2, "0"))).join("")
    return { mhz: this.mhz, pan: address >>> 16, short: address & 0xffff, long, everything: (this.held(RECEIVE) & EVERYTHING) === EVERYTHING }
  }

  get expiry() {
    return Math.min(this.step?.at ?? NEVER, this.offAt, ...this.alarms)
  }
  expire() {
    const now = this.soc.time
    this.alarms.forEach((at, n) => {
      if (at > now) return
      this.alarms[n] = NEVER
      this.pending |= this.held(MASK) & (1 << n)
    })
    if (this.offAt <= now) {
      this.offAt = NEVER
      this.waiting.length = 0
      this.onTune()
    }
    if (this.step && this.step.at <= now) {
      const { run } = this.step
      this.step = null
      run()
    }
    this.update()
  }
  private after(symbols: number, run: () => void) {
    this.step = { at: this.soc.time + symbols * SYMBOL, run }
    this.soc.reschedule()
  }
  private update() {
    this.soc.interrupt(this.line, (this.pending & this.held(MASK)) !== 0)
    this.soc.reschedule()
  }

  read(offset: number): number {
    if (offset >= CIPHER && offset < CIPHER_END) return this.cipher.read(offset)
    if (offset >= TX_DATA && offset < TX_LENGTH) return new DataView(this.buffers.buffer).getInt32(offset - TX_DATA, true)
    if (offset >= RX_DATA && offset < RX_LENGTH) return new DataView(this.received.buffer).getInt32(offset - RX_DATA, true)
    switch (offset) {
      case PENDING: return this.pending & this.held(MASK)
      case CLOCK: return this.ticks | 0
      case BUSY: return 0
    }
    return this.held(offset)
  }
  write(offset: number, v: number) {
    if (offset >= CIPHER && offset < CIPHER_END) return this.cipher.write(offset, v)
    if (offset >= TX_DATA && offset < TX_LENGTH) return new DataView(this.buffers.buffer).setInt32(offset - TX_DATA, v, true)
    const alarm = (offset - ALARM) >> 2
    this.regs.set(offset, v)
    if (alarm >= 0 && alarm < ALARMS) {
      const ahead = (v - (this.ticks | 0)) | 0
      this.alarms[alarm] = ahead < 0 ? NEVER : this.soc.time + ahead * SYMBOL
    } else if (offset === CLEAR) this.pending &= ~v
    else if (offset === CLOCK) this.startedAt = this.soc.time - (v >>> 0) * SYMBOL
    else if (offset === RESET) {
      if (v & RESET_TRANSMITTER) this.stop()
    }
    else if (offset === TRANSMIT && v & START) {
      this.regs.set(TRANSMIT, v & ~START)
      this.begin()
    } else if (offset === RECEIVE) {
      this.regs.set(RECEIVE, v & ~(TURN_ON | TURN_OFF))
      if (v & TURN_OFF) {
        if (this.on) this.offAt = this.soc.time + LINGER
        this.on = false
      } else if (v & TURN_ON) {
        this.on = true
        this.offAt = NEVER
        if (!this.step) this.next()
      }
      this.onTune()
    } else if (offset === CONTROL || (offset >= ADDRESS && offset < LONG_ADDRESS + 8)) this.onTune()
    this.update()
  }
  /** The registers of the modem that carry a result; null for any other. */
  readModem(offset: number, held: number): number | null {
    if (offset === MODEM_CCA) return (held & 0xffff0000) | (held & 3) | CCA_DONE | (this.step ? CCA_BUSY : 0) | ((LEVEL_TOP - NOISE_DBM) << 8)
    if (offset === MODEM_LEVEL) return (held & ~0xff00) | ((LEVEL_TOP - this.level) << 8)
    return null
  }

  private stop() {
    this.step = null
    this.regs.set(STATE, 0)
    this.next()
  }
  private get rate() {
    const code = this.held(RATE) & 0x3ff
    return (code & 0xff) === 0xf6 ? 3 : (RATE_CODES[code] ?? 0)
  }
  private airtime(bytes: number) {
    return (SYNC_BYTES + bytes) / BYTES_PER_SECOND[this.rate] / SYMBOL
  }
  private begin() {
    const send = () => {
      const length = (this.held(TX_LENGTH) >>> 24) - FCS
      if (length < 1) return this.stop()
      const frame = this.buffers.slice(0, length)
      this.regs.set(STATE, SENDING)
      this.after(this.airtime(length + FCS), () => this.sent(frame))
    }
    if (this.held(TRANSMIT) & TIMED) return this.after(Math.max(0, (this.held(START_AT) - this.ticks) | 0), send)
    if (!(this.held(CSMA) & 1)) return send()
    this.regs.set(STATE, SENDING | IN_CSMA)
    this.after(((this.random() >>> 0) % (1 << ((this.held(BACKOFF) >>> 16) & 15))) * BACKOFF_SYMBOLS + CCA_SYMBOLS, send)
  }
  private sent(frame: Uint8Array) {
    this.regs.set(STATE, 0)
    this.regs.set(TX_DONE_AT, this.ticks)
    this.pending |= IRQ_SENT
    this.onTransmit(frame, this.mhz)
    if (frame[0] & ACK_REQUESTED && this.acknowledged(frame, this.mhz)) this.after(TURNAROUND_SYMBOLS + this.airtime(ACK_BYTES + FCS), () => this.deliver(acknowledgement(frame), this.level))
    else this.next()
  }
  receive(frame: Uint8Array, rssi: number) {
    if ((frame[0] & 7) === ACK_TYPE) return
    this.waiting.push({ frame, rssi })
    if (!this.step) this.next()
  }
  private next(): void {
    if (!this.on) return
    const arrived = this.waiting.shift()
    if (arrived) this.deliver(arrived.frame, arrived.rssi)
  }
  private deliver(frame: Uint8Array, rssi: number) {
    this.level = rssi
    const check = frameCheck(frame)
    this.received.fill(0)
    this.received.set(frame)
    this.regs.set(RX_LENGTH, ((frame.length + FCS) << 24) | (check << 8))
    this.regs.set(RX_RATE, this.rate)
    this.regs.set(CRC_FAILED, 0)
    this.regs.set(RX_DONE_AT, this.ticks)
    this.regs.set(RX_STARTED_AT, this.ticks - Math.round(this.airtime(frame.length + FCS)))
    this.pending |= IRQ_RX_START | (IRQ_RECEIVED[frame[0] & 7] ?? 0)
    if ((frame[0] & 7) !== ACK_TYPE && frame[0] & ACK_REQUESTED && this.held(TRANSMIT) & HARDWARE_ACK) {
      this.regs.set(STATE, ACKNOWLEDGING)
      this.after(TURNAROUND_SYMBOLS + this.airtime(ACK_BYTES + FCS), () => {
        this.regs.set(STATE, 0)
        this.pending |= IRQ_ACK_SENT
        this.next()
      })
    } else if (this.waiting.length) this.after(this.airtime(this.waiting[0].frame.length + FCS), () => this.next())
    this.update()
  }
}
