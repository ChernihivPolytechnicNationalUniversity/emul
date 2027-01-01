import type { DigitalEdge, DigitalPart } from "./digital-part"
import { formatSI } from "./units"

const MB = 0x100000
export const PAGE = 256
export const SECTOR = 0x1000
const BLOCK32 = 0x8000
const BLOCK64 = 0x10000

type Chip = { bytes: number; erase: number; read: readonly (readonly [hz: number, amps: number])[] }
const READ: Chip["read"] = [[50e6, 8e-3], [80e6, 10e-3], [104e6, 12e-3]]
/** Winbond W25Q16JV rev. G, W25Q32JV rev. I, W25Q64JV rev. K, W25Q128JV rev. I: §9.4, §9.6, typical values. */
export const W25Q_CHIPS: Record<string, Chip> = {
  W25Q16JV: { bytes: 2 * MB, erase: 5, read: [[1e6, 2e-3], [50e6, 4e-3], [80e6, 6e-3], [104e6, 8e-3]] },
  W25Q32JV: { bytes: 4 * MB, erase: 10, read: READ },
  W25Q64JV: { bytes: 8 * MB, erase: 20, read: READ },
  W25Q128JV: { bytes: 16 * MB, erase: 40, read: READ },
}
export const w25qOfDef = (def: string): string | undefined => Object.keys(W25Q_CHIPS).find((part) => part.toLowerCase() === def)
export const W25Q_LOAD = "$iw25q"

/** W25Q128JV rev. I, §9.3 to §9.6. */
const LIMITS = { least: 2.7, good: 3, most: 3.6, holds: 2, over: 0.4 } as const
const TIMES = { wake: 20e-6, writable: 5e-3, sleep: 3e-6, rouse: 3e-6, rouseId: 1.8e-6, suspend: 20e-6, reset: 30e-6, status: 10e-3, page: 0.4e-3, sector: 45e-3, block32: 120e-3, block64: 150e-3 } as const
const AMPS = { standby: 10e-6, asleep: 1e-6, writing: 20e-3 } as const
const READ_HZ = 50e6
const FAST_HZ = { good: 133e6, low: 104e6 } as const
const OFF_OHMS = 1e9

const WINBOND = 0xef
const BUSY = 0x01
const WEL = 0x02
const QE = 0x02
const SRL = 0x01
const LOCKS = 0x38
const CMP = 0x40
const SUS = 0x80
const WPS = 0x04
const WRITABLE = [0xfc, 0x7b, 0x64] as const
const DRIVE_QUARTER = 0x60
const SHOWN_PAGES = 16
/** A supply that rises a little after the signals is no fault. */
const SURE = 1e-3

const DATA = ["IO0", "IO1", "IO2", "IO3"] as const
const PINS = ["CS", "CLK", ...DATA] as const
type Line = (typeof PINS)[number]
type Width = 1 | 2 | 4

/** `address` and `mode`: how many lines they come in on. `exact`: done only when /CS rises on the last bit. */
type Command = { name: string; address?: Width; mode?: Width; dummy?: number; out?: Width; in?: Width; quad?: true; writes?: true; slow?: true; whileBusy?: true }
const COMMANDS: Record<number, Command> = {
  0x06: { name: "write enable" },
  0x50: { name: "volatile write enable" },
  0x04: { name: "write disable" },
  0xab: { name: "release power-down", address: 1, out: 1 },
  0x90: { name: "read device ID", address: 1, out: 1 },
  0x92: { name: "read device ID", address: 2, mode: 2, out: 2 },
  0x94: { name: "read device ID", address: 4, mode: 4, dummy: 4, out: 4, quad: true },
  0x9f: { name: "read JEDEC ID", out: 1 },
  0x4b: { name: "read unique ID", dummy: 32, out: 1 },
  0x03: { name: "read", address: 1, out: 1, slow: true },
  0x0b: { name: "fast read", address: 1, dummy: 8, out: 1 },
  0x3b: { name: "fast read dual output", address: 1, dummy: 8, out: 2 },
  0x6b: { name: "fast read quad output", address: 1, dummy: 8, out: 4, quad: true },
  0xbb: { name: "fast read dual I/O", address: 2, mode: 2, out: 2 },
  0xeb: { name: "fast read quad I/O", address: 4, mode: 4, dummy: 4, out: 4, quad: true },
  0x77: { name: "set burst with wrap", address: 4, mode: 4, quad: true },
  0x02: { name: "page program", address: 1, in: 1, writes: true },
  0x32: { name: "quad page program", address: 1, in: 4, quad: true, writes: true },
  0x20: { name: "sector erase", address: 1, writes: true },
  0x52: { name: "32 KB block erase", address: 1, writes: true },
  0xd8: { name: "64 KB block erase", address: 1, writes: true },
  0xc7: { name: "chip erase", writes: true },
  0x60: { name: "chip erase", writes: true },
  0x05: { name: "read status 1", out: 1, whileBusy: true },
  0x35: { name: "read status 2", out: 1, whileBusy: true },
  0x15: { name: "read status 3", out: 1, whileBusy: true },
  0x01: { name: "write status 1", in: 1 },
  0x31: { name: "write status 2", in: 1 },
  0x11: { name: "write status 3", in: 1 },
  0x5a: { name: "read SFDP", address: 1, dummy: 8, out: 1 },
  0x44: { name: "erase security register", address: 1, writes: true },
  0x42: { name: "program security register", address: 1, in: 1, writes: true },
  0x48: { name: "read security register", address: 1, dummy: 8, out: 1 },
  0x7e: { name: "lock all blocks", writes: true },
  0x98: { name: "unlock all blocks", writes: true },
  0x3d: { name: "read block lock", address: 1, out: 1 },
  0x36: { name: "lock a block", address: 1, writes: true },
  0x39: { name: "unlock a block", address: 1, writes: true },
  0x75: { name: "suspend", whileBusy: true },
  0x7a: { name: "resume" },
  0xb9: { name: "power-down" },
  0x66: { name: "enable reset", whileBusy: true },
  0x99: { name: "reset", whileBusy: true },
}
export const w25qCommand = (code: number): { name: string; address: boolean; dummy: number; reads: boolean } | undefined => {
  const c = COMMANDS[code]
  return c && { name: c.name, address: c.address !== undefined, dummy: Math.ceil((c.dummy ?? 0) / 8), reads: c.out !== undefined }
}
/** What masters send to get a chip out of a mode this one has not. */
const HARMLESS = new Set([0x00, 0xff])

const hex = (v: number, digits = 2) => v.toString(16).toUpperCase().padStart(digits, "0")
const at = (address: number) => `0x${hex(address, 6)}`

/** JEDEC JESD216, first edition: a header and nine words, filled from the data sheet. */
function discoverable(bytes: number): Uint8Array {
  const table = new Uint8Array(PAGE).fill(0xff)
  const bits = bytes * 8 - 1
  table.set([0x53, 0x46, 0x44, 0x50, 0x00, 0x01, 0x00, 0xff, 0x00, 0x00, 0x01, 0x09, 0x80, 0x00, 0x00, 0xff])
  table.set([0xe5, 0x20, 0xf1, 0xff, bits & 0xff, (bits >>> 8) & 0xff, (bits >>> 16) & 0xff, (bits >>> 24) & 0xff, 0x44, 0xeb, 0x08, 0x6b, 0x08, 0x3b, 0x80, 0xbb], 0x80)
  table.set([0xee, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00, 0xff, 0xff, 0xff, 0x00, 0xff, 0x0c, 0x20, 0x0f, 0x52, 0x10, 0xd8, 0x00, 0xff], 0x90)
  return table
}

function serialOf(object: string): number[] {
  let h = 0x811c9dc5
  const mix = (v: number) => (h = Math.imul(h ^ v, 0x01000193) >>> 0)
  for (let i = 0; i < object.length; i++) mix(object.charCodeAt(i))
  return Array.from({ length: 8 }, (_, i) => mix(i) >>> 24)
}

type Work = { name: string; from: number; to: number; end: number; kind: "program" | "erase" | "chip" | "other"; apply(): void; spoil(): void }
export type FlashTrouble = { key: string; pin: string; title: string; detail: string; fix: string }
export type FlashSnapshot = {
  part: string
  jedec: string
  bytes: number
  powered: boolean
  vcc: number
  amps: number
  status: [number, number, number]
  work: string | null
  written: number
  erased: number
  used: number
  pages: { at: number; bytes: number[] }[]
  serving: boolean
  troubles: FlashTrouble[]
  state: "off" | "ready" | "selected" | "busy" | "suspended" | "asleep"
}

/** Winbond W25QxxJV serial NOR flash on its pins: SPI modes 0 and 3, dual and quad. */
export class W25q implements DigitalPart {
  readonly object: string
  readonly pins = PINS
  readonly outputs = DATA
  readonly supply = { vcc: "VCC", gnd: "GND" }
  readonly out: DigitalEdge[] = []
  private readonly part: string
  private readonly chip: Chip
  private quadFixed = true
  private readonly sectors = new Map<number, Uint8Array>()
  private readonly security = [0, 1, 2].map(() => new Uint8Array(PAGE).fill(0xff))
  private readonly kept = [0, QE, DRIVE_QUARTER]
  private readonly registers = [0, QE, DRIVE_QUARTER]
  private readonly unlocked = new Set<number>()
  private readonly serial: number[]
  private readonly level: Record<Line, boolean> = { CS: true, CLK: false, IO0: false, IO1: false, IO2: true, IO3: true }
  private readonly driven: (boolean | null)[] = [null, null, null, null]
  private readonly open = new Set<string>()
  private readonly noted = new Map<string, FlashTrouble>()
  private readonly standing = new Map<string, FlashTrouble>()
  private vcc = 0
  private throughSince = Infinity
  private dead = false
  private alive = false
  private readyAt = Infinity
  private writableAt = Infinity
  private asleep = false
  private volatileNext = false
  private resetNext = false
  private wrap = 0
  private work: Work | null = null
  private held: { work: Work; left: number } | null = null
  private pausing: number | null = null
  private serving = false
  private now = 0
  private amps = 0
  private written = 0
  private erased = 0
  private shown: FlashSnapshot["pages"] | null = null

  private heard: Command | null = null
  private code = 0
  private phase: "code" | "address" | "mode" | "dummy" | "in" | "out" | "over" | "ignored" = "ignored"
  private bits = 0
  private shift = 0
  private clocks = 0
  private address = 0
  private modeBits = 0
  private readonly taken: number[] = []
  private takenCount = 0
  private given = 0
  private current = 0
  private lastRise = -Infinity
  private period = Infinity

  constructor(object: string, part: string, props: Record<string, string>) {
    this.object = object
    this.part = part
    this.chip = W25Q_CHIPS[part]
    this.serial = serialOf(object)
    this.configure(props)
  }

  configure(props: Record<string, string>) {
    const fixed = props.order !== "IM"
    if (fixed !== this.quadFixed) for (const set of [this.kept, this.registers]) set[1] = fixed ? set[1] | QE : set[1] & ~QE
    this.quadFixed = fixed
  }

  reset() {
    this.now = this.vcc = this.amps = 0
    this.dead = false
    this.serving = false
    this.noted.clear()
    this.throughSince = Infinity
    this.standing.clear()
    this.open.clear()
    this.work = this.held = null
    this.lose()
    this.driven.fill(null)
    this.out.length = 0
  }

  burn() {
    this.dead = true
    this.lose()
  }

  serve(on: boolean) {
    this.serving = on
  }

  prime(levels: Map<string, boolean>) {
    for (const pin of PINS) this.level[pin] = levels.get(pin) ?? this.level[pin]
  }

  drive(pin: string) {
    const line = DATA.indexOf(pin as (typeof DATA)[number])
    return line < 0 ? null : this.driven[line]
  }

  thresholds(vcc = this.vcc): [falling: number, rising: number] {
    const supply = Math.max(vcc, 0)
    return [0.3 * supply, 0.7 * supply]
  }

  supplyPast(vcc: number) {
    return this.alive ? LIMITS.holds - vcc : vcc - LIMITS.least
  }

  private lose() {
    if (this.work) {
      this.work.spoil()
      this.note("lost", "VCC", `it lost its supply while it was busy`, `The ${this.work.name} at ${at(this.work.from)} was cut short. What is left there is neither the old nor the new data.`, "Keep the supply up until bit 0 of status register 1 reads 0.")
    } else this.held?.work.spoil()
    this.alive = false
    this.readyAt = this.writableAt = Infinity
    this.kept[1] &= ~SRL
    this.restart()
  }

  /** §8.2, Enable Reset and Reset Device: all that a reset or a new supply takes back to how it was. */
  private restart() {
    this.work = this.held = null
    this.pausing = null
    this.asleep = this.volatileNext = this.resetNext = false
    this.wrap = 0
    this.unlocked.clear()
    for (let i = 0; i < 3; i++) this.registers[i] = this.kept[i]
    this.phase = "ignored"
    this.release(this.now)
  }

  senseSupply(vcc: number, read: (pin: string) => number, time: number) {
    this.vcc = vcc
    this.advance(time)
    if (this.dead) return
    if (!this.alive && vcc >= LIMITS.least) {
      this.alive = true
      this.readyAt = time + TIMES.wake
      this.writableAt = time + TIMES.writable
    } else if (this.alive && vcc < LIMITS.holds) this.lose()
    this.stand("supply", this.alive && (vcc < LIMITS.least || vcc > LIMITS.most), () => ({ pin: "VCC", title: `VCC is at ${vcc.toFixed(2)} V`, detail: `The chip is made for ${LIMITS.least} to ${LIMITS.most} V.`, fix: "Feed VCC with 3.3 V." }))
    let high: [Line, number] | null = null
    for (const pin of PINS) {
      const volts = read(pin)
      if (Number.isNaN(volts)) this.open.add(pin)
      else {
        this.open.delete(pin)
        if (volts > vcc + LIMITS.over && (!high || volts > high[1])) high = [pin, volts]
      }
    }
    const through = high !== null && high[1] <= LIMITS.most
    if (!through) this.throughSince = Infinity
    else if (time - (this.throughSince = Math.min(this.throughSince, time)) >= SURE)
      this.note("unfed", "VCC", "VCC has no supply of its own", `The chip lives on ${formatSI(high![1], "V")} from ${label(high![0])}, which leaves ${vcc.toFixed(2)} V on VCC. A real one then works badly or not at all.`, "Wire VCC to the supply of the board.")
    this.stand("volts", high !== null && !through, () => ({ pin: high![0], title: `${formatSI(high![1], "V")} on ${label(high![0])}`, detail: `A pin takes at most ${LIMITS.over} V more than VCC, which is ${vcc.toFixed(2)} V here.`, fix: "Put a level shifter between a 5 V board and the flash." }))
    this.stand("hold", this.alive && !this.quad && (this.open.has("IO3") || (!this.level.IO3 && !this.level.CS)), () => ({ pin: "IO3", title: this.open.has("IO3") ? "/HOLD is not connected" : "/HOLD is low", detail: "While /HOLD is low the chip takes no clock and gives no data. An open input can read as low.", fix: "Wire /HOLD to 3.3 V." }))
  }

  private stand(key: string, wrong: boolean, say: () => Omit<FlashTrouble, "key">) {
    if (!wrong) this.standing.delete(key)
    else this.standing.set(key, { key, ...say() })
  }

  private note(key: string, pin: string, title: string, detail: string, fix: string) {
    if (!this.noted.has(key)) this.noted.set(key, { key, pin, title, detail, fix })
  }

  private get quad() {
    return (this.registers[1] & QE) !== 0
  }

  private status(n: 0 | 1 | 2) {
    if (n === 0) return (this.registers[0] & ~BUSY) | (this.work ? BUSY : 0)
    if (n === 1) return this.registers[1] | (this.held ? SUS : 0)
    return this.registers[2]
  }

  /** Time passes: what the chip does by itself comes to its end. */
  private advance(time: number) {
    if (time > this.now) this.now = time
    if (this.pausing !== null && this.now >= this.pausing) {
      const { work } = this
      if (work) {
        this.held = { work, left: Math.max(0, work.end - this.pausing) }
        this.work = null
        this.registers[0] &= ~WEL
      }
      this.pausing = null
    }
    if (this.work && this.now >= this.work.end) {
      const { work } = this
      this.work = null
      this.pausing = null
      this.registers[0] &= ~WEL
      work.apply()
      this.shown = null
    }
  }

  private load(): number {
    if (!this.alive) return 0
    if (this.work) return AMPS.writing
    if (this.asleep) return AMPS.asleep
    const { read } = this.chip
    if (this.serving) return read.find(([hz]) => hz === READ_HZ)![1]
    if (this.level.CS) return AMPS.standby
    const hz = 1 / this.period
    const k = read.findIndex(([f]) => f >= hz)
    if (k === 0 || !(hz > 0)) return read[0][1]
    if (k < 0) return read.at(-1)![1]
    const [[f0, a0], [f1, a1]] = [read[k - 1], read[k]]
    return a0 + ((a1 - a0) * (hz - f0)) / (f1 - f0)
  }

  tick(time: number) {
    this.advance(time)
    const amps = Number(this.load().toPrecision(2))
    if (amps === this.amps) return false
    this.amps = amps
    return true
  }

  quietUntil() {
    return Math.min(this.work?.end ?? Infinity, this.pausing ?? Infinity)
  }

  analog(key: string) {
    if (key !== W25Q_LOAD) return undefined
    return this.amps > 0 ? Math.max(this.vcc, LIMITS.holds) / this.amps : OFF_OHMS
  }

  input(pin: string, level: boolean, time: number) {
    const line = pin as Line
    if (this.level[line] === level) return
    this.advance(time)
    const held = this.paused
    this.level[line] = level
    if (line === "IO3" && this.paused !== held) {
      if (!held) this.release(time)
      else if (this.phase === "out" && this.given) this.put(time)
      return
    }
    if (line === "CS") {
      if (level) this.deselect(time)
      else this.select()
      return
    }
    if (line !== "CLK" || this.level.CS || held || !this.alive) return
    if (level) this.rise(time)
    else if (this.phase === "out") this.give(time)
  }

  /** §4.4: /HOLD works only while the chip is selected and its pin is not IO3. */
  private get paused() {
    return !this.level.CS && !this.quad && !this.level.IO3 && !this.open.has("IO3")
  }

  private select() {
    this.heard = null
    this.phase = this.alive && this.now >= this.readyAt ? "code" : "ignored"
    this.bits = this.shift = this.clocks = this.takenCount = this.given = 0
    this.taken.length = 0
    this.lastRise = -Infinity
    this.period = Infinity
  }

  private take(width: Width) {
    if (width === 1) this.shift = (this.shift << 1) | (this.level.IO0 ? 1 : 0)
    else for (let i = width - 1; i >= 0; i--) this.shift = (this.shift << 1) | (this.level[DATA[i]] ? 1 : 0)
    this.bits += width
  }

  private rise(time: number) {
    this.period = time - this.lastRise
    this.lastRise = time
    this.clocks++
    const c = this.heard
    if (c) this.checkClock(c)
    switch (this.phase) {
      case "code":
        this.take(1)
        if (this.bits === 8) this.start(this.shift & 0xff)
        break
      case "address":
        this.take(c!.address!)
        if (this.bits < 24) break
        this.address = this.shift & 0xffffff
        this.next("address")
        break
      case "mode":
        this.take(c!.mode!)
        if (this.bits < 8) break
        this.modeBits = this.shift & 0xff
        this.next("mode")
        break
      case "dummy":
        if (++this.bits === c!.dummy) this.next("dummy")
        break
      case "in":
        this.take(c!.in!)
        if (this.bits < 8) break
        this.taken[this.takenCount++ % PAGE] = this.shift & 0xff
        this.bits = this.shift = 0
        break
    }
  }

  private checkClock(c: Command) {
    const most = c.slow ? READ_HZ : this.vcc >= LIMITS.good ? FAST_HZ.good : FAST_HZ.low
    if (1 / this.period > most * 1.001) this.note("clock", "CLK", `its clock is too fast for ${hex(this.code)}h`, `It runs at ${formatSI(1 / this.period, "Hz")}. The ${c.name} takes at most ${formatSI(most, "Hz")} at this supply.`, c.slow ? "Slow the clock down, or read with 0Bh." : "Slow the clock down.")
  }

  private next(after: "code" | "address" | "mode" | "dummy") {
    const c = this.heard!
    this.bits = this.shift = 0
    const order = ["code", "address", "mode", "dummy"] as const
    for (const phase of order.slice(order.indexOf(after) + 1)) if (c[phase as "address" | "mode" | "dummy"]) {
      this.phase = phase
      return
    }
    this.phase = c.in ? "in" : c.out ? "out" : "over"
    if (this.phase === "out") this.current = this.byteAt(0)
  }

  private refuse(code: number, c: Command): string | null {
    const name = `${hex(code)}h, ${c.name},`
    if (this.now < this.readyAt) return ""
    if (this.asleep) {
      if (code === 0xab) return null
      this.note("asleep", "CS", `it sleeps and ignores ${hex(code)}h`, "After B9h the chip answers only ABh.", "Send ABh and wait 3 µs first.")
      return ""
    }
    if (this.work && !c.whileBusy) {
      this.note("busy", "CS", `it is busy and ignores ${hex(code)}h`, `The ${this.work.name} at ${at(this.work.from)} is not done yet.`, "Read status register 1 with 05h until bit 0 is 0.")
      return ""
    }
    if (c.quad && !this.quad) {
      this.note("quad", "IO2", `${name} needs four data lines`, "Bit QE in status register 2 is 0, so /WP and /HOLD are not data lines.", "Set bit 1 of status register 2 with 06h and 31h.")
      return ""
    }
    return null
  }

  private start(code: number) {
    this.code = code
    const c = COMMANDS[code]
    if (!c) {
      if (!HARMLESS.has(code) && !this.work && !this.asleep) this.note(`unknown ${code}`, "IO0", `it does not know command ${hex(code)}h`, `No W25QxxJV has it. The chip ignores it until /CS goes high.`, "Check the command against the data sheet, and that the clock is mode 0 or 3.")
      this.phase = "ignored"
      return
    }
    if (this.refuse(code, c) !== null) {
      this.phase = "ignored"
      return
    }
    this.heard = c
    this.next("code")
  }

  private give(time: number) {
    const width = this.heard!.out!
    if (this.given === 8) {
      this.given = 0
      this.takenCount++
      this.current = this.byteAt(this.takenCount)
    }
    this.given += width
    this.put(time)
  }

  private put(time: number) {
    const width = this.heard!.out!
    const nibble = this.current >>> (8 - this.given)
    if (width === 1) this.set(1, (nibble & 1) === 1, time)
    else for (let i = 0; i < width; i++) this.set(i, ((nibble >> i) & 1) === 1, time)
  }

  private set(line: number, level: boolean | null, time: number) {
    if (this.driven[line] === level) return
    this.driven[line] = level
    this.out.push({ pin: DATA[line], level, time })
  }

  private release(time: number) {
    for (let i = 0; i < DATA.length; i++) this.set(i, null, time)
  }

  private byteAt(n: number): number {
    const { code, address } = this
    const device = [WINBOND, this.capacity - 1]
    switch (code) {
      case 0x9f:
        return n < 3 ? [WINBOND, this.quadFixed ? 0x40 : 0x70, this.capacity][n] : 0xff
      case 0x90:
      case 0x92:
      case 0x94:
        return device[n % 2]
      case 0xab:
        return device[1]
      case 0x4b:
        return this.serial[n % 8]
      case 0x05:
        return this.status(0)
      case 0x35:
        return this.status(1)
      case 0x15:
        return this.status(2)
      case 0x5a:
        return discoverable(this.chip.bytes)[(address + n) & 0xff]
      case 0x48: {
        const register = this.securityOf(address)
        return register === null ? 0xff : this.security[register][(address + n) & 0xff]
      }
      case 0x3d:
        return this.unlocked.has(this.blockOf(address)) ? 0 : 1
      case 0xeb:
        if (this.wrap) return this.cell((address & ~(this.wrap - 1)) | ((address + n) & (this.wrap - 1)))
    }
    return this.cell(address + n)
  }

  /** The third byte of the JEDEC ID: log2 of the size in bytes. */
  private get capacity() {
    return Math.log2(this.chip.bytes)
  }

  private cell(address: number) {
    const a = address % this.chip.bytes
    return this.sectors.get(Math.floor(a / SECTOR))?.[a % SECTOR] ?? 0xff
  }

  private securityOf(address: number): number | null {
    const n = address >>> 12
    return n >= 1 && n <= 3 && ((address >>> 8) & 0xf) === 0 ? n - 1 : null
  }

  /** §7.1.10: 4 KB locks in the first and the last 64 KB, one for each 64 KB between them. */
  private blockOf(address: number) {
    const a = address % this.chip.bytes
    return a < BLOCK64 || a >= this.chip.bytes - BLOCK64 ? a - (a % SECTOR) : a - (a % BLOCK64)
  }

  /** §7.1.8 and §7.1.9: what the block protect bits cover, before CMP turns it round. */
  private covered(): [from: number, to: number] {
    const sr = this.registers[0]
    const [level, bottom, small] = [(sr >> 2) & 7, (sr & 0x20) !== 0, (sr & 0x40) !== 0]
    const { bytes } = this.chip
    if (!level) return [0, 0]
    if (level === 7 || (level === 6 && bytes === 2 * MB)) return [0, bytes]
    const size = small ? Math.min(BLOCK32, SECTOR << (level - 1)) : Math.max(BLOCK64, bytes / 64) << (level - 1)
    return bottom ? [0, size] : [bytes - size, bytes]
  }

  private isProtected(from: number, to: number) {
    if (this.registers[2] & WPS) {
      for (let a = from; a < to; a += SECTOR) if (!this.unlocked.has(this.blockOf(a))) return true
      return false
    }
    const [low, high] = this.covered()
    const complement = (this.registers[1] & CMP) !== 0
    return complement ? from < low || to > high || low === high : from < high && to > low
  }

  private deselect(time: number) {
    const { heard: c, code, clocks, phase } = this
    this.release(time)
    this.phase = "ignored"
    if (!c) return
    this.heard = null
    const whole = (phase === "in" && this.bits === 0 && this.takenCount > 0) || (phase === "over" && clocks === this.length(c))
    if (!c.in || c.writes) this.volatileNext = false
    if (code !== 0x99) this.resetNext = false
    if (code === 0xab) {
      if (this.asleep && (clocks === 8 || phase === "out")) {
        this.asleep = false
        this.readyAt = time + (clocks === 8 ? TIMES.rouse : TIMES.rouseId)
      }
      return
    }
    if (c.out) return
    if (!whole) {
      this.note("cut", "CS", `${hex(code)}h was cut short`, `/CS went high after ${clocks} clocks. The ${c.name} is done only when /CS rises right after its last byte.`, "Send whole bytes, and raise /CS after the last one.")
      return
    }
    this.execute(code, c, time)
  }

  private length(c: Command) {
    return 8 + (c.address ? 24 / c.address : 0) + (c.mode ? 8 / c.mode : 0) + (c.dummy ?? 0)
  }

  private execute(code: number, c: Command, time: number) {
    if (c.writes) {
      if (!this.mayWrite(code, c, time)) return
      if (this.held && !(this.held.work.kind === "erase" && (code === 0x02 || code === 0x32))) return
    }
    switch (code) {
      case 0x06:
        if (time >= this.writableAt) this.registers[0] |= WEL
        else this.early(code, c)
        return
      case 0x04:
        this.registers[0] &= ~WEL
        return
      case 0x50:
        this.volatileNext = true
        return
      case 0xb9:
        this.asleep = true
        this.readyAt = time + TIMES.sleep
        return
      case 0x66:
        this.resetNext = true
        return
      case 0x99:
        if (!this.resetNext) return
        this.work?.spoil()
        this.held?.work.spoil()
        this.restart()
        this.readyAt = time + TIMES.reset
        return
      case 0x77:
        this.wrap = this.modeBits & 0x10 ? 0 : 8 << ((this.modeBits >> 5) & 3)
        return
      case 0x75:
        if (this.work && !this.held && (this.work.kind === "erase" || this.work.kind === "program")) this.pausing = time + TIMES.suspend
        return
      case 0x7a:
        if (!this.held || this.work) return
        this.work = { ...this.held.work, end: time + this.held.left }
        this.held = null
        return
      case 0x01:
      case 0x31:
      case 0x11:
        this.writeStatus(code, c, time)
        return
      case 0x7e:
        this.unlocked.clear()
        return
      case 0x98:
        for (let a = 0; a < this.chip.bytes; a += a < BLOCK64 || a >= this.chip.bytes - BLOCK64 ? SECTOR : BLOCK64) this.unlocked.add(a)
        return
      case 0x36:
        this.unlocked.delete(this.blockOf(this.address))
        return
      case 0x39:
        this.unlocked.add(this.blockOf(this.address))
        return
      case 0x42:
      case 0x44:
        this.workOnSecurity(code, c, time)
        return
      case 0x02:
      case 0x32:
        this.program(c, time)
        return
      case 0x20:
        this.erase(c, SECTOR, TIMES.sector, time)
        return
      case 0x52:
        this.erase(c, BLOCK32, TIMES.block32, time)
        return
      case 0xd8:
        this.erase(c, BLOCK64, TIMES.block64, time)
        return
      case 0xc7:
      case 0x60:
        this.erase(c, this.chip.bytes, this.chip.erase, time)
    }
  }

  private early(code: number, c: Command) {
    this.note("early", "VCC", `it ignores ${hex(code)}h this soon after power-up`, `The ${c.name} works from 5 ms after VCC has come up.`, "Wait 5 ms before the first write.")
  }

  private mayWrite(code: number, c: Command, time: number) {
    if (time < this.writableAt) {
      this.early(code, c)
      return false
    }
    if (this.registers[0] & WEL) return true
    this.note("enable", "CS", `it ignores ${hex(code)}h: writing is not enabled`, `The ${c.name} needs bit WEL. Each write and erase clears it again.`, "Send 06h in a frame of its own before every write and erase.")
    return false
  }

  private writeStatus(code: number, c: Command, time: number) {
    const passing = this.volatileNext
    this.volatileNext = false
    if (this.held || (!passing && !this.mayWrite(code, c, time))) return
    const count = this.takenCount
    if (count > (code === 0x01 ? 2 : 1)) return
    const shut = this.registers[1] & SRL || (this.registers[0] & 0x80 && !this.level.IO2 && !this.quad)
    if (shut) {
      this.note("locked", "IO2", "its status registers are locked", this.registers[1] & SRL ? "Bit SRL is set. It goes back to 0 when the supply is switched off and on." : "Bit SRP is set and /WP is low.", this.registers[1] & SRL ? "Switch the supply off and on." : "Wire /WP to 3.3 V.")
      return
    }
    const first = code === 0x01 ? 0 : code === 0x31 ? 1 : 2
    const values = this.taken.slice(0, count)
    const write = (set: number[]) =>
      values.forEach((value, i) => {
        const n = first + i
        const mask = WRITABLE[n] & (passing && n === 1 ? ~LOCKS : 0xff)
        const once = n === 1 ? this.kept[1] & LOCKS : 0
        set[n] = (set[n] & ~mask) | (value & mask) | once | (n === 1 && this.quadFixed ? QE : 0)
      })
    if (passing) {
      write(this.registers)
      return
    }
    this.begin({ name: c.name, from: 0, to: 0, end: time + TIMES.status, kind: "other", apply: () => (write(this.kept), write(this.registers)), spoil: () => {} })
  }

  private begin(work: Work) {
    this.work = work
    this.pausing = null
  }

  private guarded(c: Command, from: number, to: number) {
    if (!this.isProtected(from, to)) return false
    this.note("protected", "CS", `${hex(this.code)}h hit a protected area`, `The ${c.name} at ${at(from)} was ignored: the protect bits in the status registers cover it.`, this.registers[2] & WPS ? "Unlock the block with 06h and 39h." : "Clear the protect bits with 06h and 01h.")
    return true
  }

  private sectorOf(address: number) {
    const key = Math.floor(address / SECTOR)
    let sector = this.sectors.get(key)
    if (!sector) this.sectors.set(key, (sector = new Uint8Array(SECTOR).fill(0xff)))
    return sector
  }

  /** §8.2.13: past the end of the page the address goes back to its start, and later data takes the place of earlier. */
  private gathered(): Map<number, number> {
    const start = this.address & 0xff
    const kept = Math.min(PAGE, this.takenCount)
    const data = new Map<number, number>()
    for (let i = this.takenCount - kept; i < this.takenCount; i++) data.set((start + i) % PAGE, this.taken[i % PAGE])
    return data
  }

  private program(c: Command, time: number) {
    const page = (this.address - (this.address & 0xff)) % this.chip.bytes
    if (this.guarded(c, page, page + PAGE)) return
    const data = this.gathered()
    const write = (share: number) => {
      const sector = this.sectorOf(page)
      let left = Math.ceil(data.size * share)
      for (const [offset, byte] of data) {
        if (left-- <= 0) break
        const cell = (page % SECTOR) + offset
        const now = sector[cell] & byte
        if (now !== byte && byte !== 0xff && share === 1)
          this.note("erase", "IO0", `it wrote over bytes that were not erased`, `At ${at(page + offset)} ${hex(byte)}h was sent and ${hex(now)}h is there now. A write only turns ones into zeros.`, "Erase the sector before you write to it again.")
        sector[cell] = now
      }
      this.written += data.size
      this.shown = null
    }
    this.begin({ name: c.name, from: page, to: page + PAGE, end: time + TIMES.page, kind: "program", apply: () => write(1), spoil: () => write(0.5) })
  }

  private erase(c: Command, size: number, seconds: number, time: number) {
    const all = size === this.chip.bytes
    const from = all ? 0 : (this.address - (this.address % size)) % this.chip.bytes
    if (this.guarded(c, from, from + size)) return
    const clear = () => {
      for (const key of this.sectors.keys()) if (key * SECTOR >= from && key * SECTOR < from + size) this.sectors.delete(key)
      this.erased++
      this.shown = null
    }
    const spoil = () => {
      for (const [key, sector] of this.sectors) if (key * SECTOR >= from && key * SECTOR < from + size) for (let i = 0; i < SECTOR; i++) sector[i] |= Math.imul(i + key, 0x9e3779b1) >>> 24
      this.shown = null
    }
    this.begin({ name: c.name, from, to: from + size, end: time + seconds, kind: all ? "chip" : "erase", apply: clear, spoil })
  }

  private workOnSecurity(code: number, c: Command, time: number) {
    const register = this.securityOf(this.address)
    if (register === null || this.kept[1] & (0x08 << register)) return
    const cells = this.security[register]
    const data = this.gathered()
    const apply = code === 0x44 ? () => void cells.fill(0xff) : () => data.forEach((byte, offset) => (cells[offset] &= byte))
    this.begin({ name: c.name, from: this.address, to: this.address, end: time + (code === 0x44 ? TIMES.sector : TIMES.page), kind: "other", apply, spoil: apply })
  }

  private pagesShown() {
    if (this.shown) return this.shown
    const pages: FlashSnapshot["pages"] = []
    for (const key of [...this.sectors.keys()].sort((a, b) => a - b))
      for (let p = 0; p < SECTOR && pages.length < SHOWN_PAGES; p += PAGE) {
        const bytes = this.sectors.get(key)!.subarray(p, p + PAGE)
        if (bytes.some((b) => b !== 0xff)) pages.push({ at: key * SECTOR + p, bytes: [...bytes] })
      }
    return (this.shown = pages)
  }

  snapshot(): FlashSnapshot {
    const work = this.work?.name ?? null
    const state = !this.alive ? "off" : work ? "busy" : this.asleep ? "asleep" : this.held ? "suspended" : this.level.CS ? "ready" : "selected"
    return {
      part: this.part, jedec: [WINBOND, this.quadFixed ? 0x40 : 0x70, this.capacity].map((b) => hex(b)).join(" "), bytes: this.chip.bytes, powered: this.alive, vcc: this.vcc, amps: this.amps,
      status: [this.status(0), this.status(1), this.status(2)], work, written: this.written, erased: this.erased, used: this.sectors.size, pages: this.pagesShown(), serving: this.serving,
      troubles: [...this.standing.values(), ...this.noted.values()], state,
    }
  }
}

const label = (pin: Line) => ({ CS: "/CS", CLK: "CLK", IO0: "DI", IO1: "DO", IO2: "/WP", IO3: "/HOLD" })[pin]
