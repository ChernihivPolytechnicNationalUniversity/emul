import type { CoreDebugCommand, DebugStop, InspectReply, InspectRequest } from "@/debug/protocol"
import { blockName } from "@/mcu/blocks"
import { CpuHalt } from "@/mcu/faults"
import type { PadRef } from "@/mcu/pads"
import type { PadDrive } from "@/mcu/periph/gpio"
import { faultText } from "@/mcu/riscv/debug"
import type { RpProfile } from "@/mcu/rp2350/chip"
import { SWCLK, SWDIO } from "@/mcu/rp2350/debug/serial-wire"
import { RESET, Rp2350 } from "@/mcu/rp2350/mcu"
import { i2cPin } from "@/mcu/rp2350/periph/i2c"
import { FUNC } from "@/mcu/rp2350/periph/gpio"
import type { SerialPort } from "@/mcu/rp2350/periph/pio"
import { RADIO_LINE, RASPBERRY_PI, unheard } from "@/mcu/rp2350/radio"
import { boardMac } from "@/net/air"
import { RadioSeat } from "@/net/radio"
import { spiPin } from "@/mcu/rp2350/periph/spi"
import type { UsbCommand } from "@/usb/host"
import type { BusLine, CoreHost, CoreStatus, OutEdge, PanelWiring, UsartLine } from "./core-host"
import type { ClockSource } from "@/mcu/periph/rcc"
import { LINES } from "@/mcu/cyw43/chip"
import { FLASH_PROP } from "@/net/air-props"
import { SupplyLoad } from "./supply-load"

const PINS = 30
const FIRST_ANALOG = 26
const ADC_LEAST_VOLTS = 1.62
/** Less than this and the pin floats. */
const LEAST_SIEMENS = 1e-9
/** A pin slower than this keeps its voltage as a pull goes. */
const SETTLES_WITHIN = 1e-6
const isDebug = (key: number) => key === SWCLK || key === SWDIO
const RESET_LABEL: Record<number, string> = { [RESET.POWER_ON]: "power-on", [RESET.RUN]: "RUN pin", [RESET.WATCHDOG]: "watchdog", [RESET.SOFTWARE]: "software", [RESET.POWER_DOWN]: "wake from power-down", [RESET.DEBUGGER]: "debugger", [RESET.RESCUE]: "rescue by the debugger" }
const keyOf = (p: PadRef) => p.port * 16 + p.pin
const padOf = (key: number): PadRef => ({ port: key >> 4, pin: key & 15 })
type Duty = { level: boolean; since: number; high: number }

/** An RP2350 as the loop sees it. */
export class Rp2350Core implements CoreHost {
  readonly mcu: Rp2350
  readonly chip: RpProfile
  readonly sync = false
  readonly ready = true
  yieldOnOutput = false
  private edges: OutEdge[] = []
  private readonly watch = new Set<number>()
  private readonly duty = new Map<number, Duty>()
  private readonly seat = new RadioSeat()
  private meter = { time: 0, instructions: [0, 0] }
  private stepIdd: number | null = null
  private readonly supplyLoad: SupplyLoad

  constructor(chip: RpProfile) {
    this.chip = chip
    this.mcu = new Rp2350(chip.flash.bytes, chip.radio)
    this.supplyLoad = new SupplyLoad(chip.electrical.vdd)
    this.mcu.gpio.onDrive = (pin, drive) => this.driven(pin, drive)
    this.mcu.serialWire.onDrive = (drive, time) => {
      this.mcu.gpio.version++
      this.driven(SWDIO, drive, time)
    }
    const { radio } = this.mcu
    if (radio)
      radio.onLines = () => {
        this.mcu.gpio.version++
        for (let n = 0; n < LINES; n++) this.driven(RADIO_LINE + n, radio.lineDrive(n))
      }
    this.mcu.adc.volts = (pin) => this.analogAt(pin - FIRST_ANALOG)
  }
  private readonly volts = [0, 0, 0, 0]
  private readonly solvedUnder: PadDrive[] = [null, null, null, null]
  private readonly sources: ({ siemens: number; farads: number } | undefined)[] = []
  private supply = 0

  get loaded() {
    return this.mcu.firmware !== null
  }
  get debugStop(): DebugStop | null {
    return this.mcu.debugStop
  }
  get halted() {
    return this.mcu.halted !== null
  }
  get running() {
    return this.loaded && !this.halted && !this.debugStop
  }
  get time() {
    return this.mcu.time
  }
  get porThreshold() {
    return this.chip.electrical.por
  }
  get boot0() {
    return this.mcu.bootsel
  }
  set boot0(on: boolean) {
    this.mcu.bootsel = on
  }

  attachImage(data: ArrayBuffer, name: string) {
    this.mcu.attachImage(data, name)
  }
  load(data: ArrayBuffer, name: string) {
    try {
      if (data.byteLength) this.mcu.load(data, name)
      else this.mcu.erase()
    } catch (e) {
      this.mcu.firmware = null
      this.mcu.halted = new CpuHalt("fault", `cannot load firmware: ${(e as Error).message}`, 0)
    }
    this.cleared()
  }
  reset(opts?: { backup?: boolean; supplyKept?: boolean }) {
    this.mcu.reset(opts?.supplyKept ? RESET.RUN : RESET.POWER_ON)
    this.cleared()
  }
  private cleared() {
    this.edges = []
    this.duty.clear()
    this.meter = { time: 0, instructions: [0, 0] }
    this.supplyLoad.reset()
  }
  runOnBattery() {}
  halt(reason: string) {
    this.mcu.halted = new CpuHalt("fault", reason, this.mcu.sockets[0].pc)
  }
  setClockSources(hse: ClockSource | null) {
    if (!this.chip.bare) return
    this.crystal = hse
    this.mcu.setCrystal(hse?.hz ?? 0)
  }
  private crystal: ClockSource | null = null
  configure(props: Record<string, string>) {
    const radio = this.mcu.radio?.chip
    if (radio) this.seat.take(props, { wifi: radio.wifi, ble: radio.ble }, (board) => (radio.control.mac = Uint8Array.from(boardMac(RASPBERRY_PI, board))))
    if (!this.chip.bare || !(FLASH_PROP in props)) return
    const bytes = Math.min(Number(props[FLASH_PROP]), this.chip.flash.bytes)
    if (bytes === this.mcu.fitted) return
    this.mcu.fitted = bytes
    if (!bytes && this.running && !this.mcu.bootloader && this.mcu.runsFromFlash) this.halt("the flash with the program is gone: its supply or a wire to it")
  }
  setWordBus(bus: Parameters<NonNullable<CoreHost["setWordBus"]>>[0]) {
    const { mcu } = this
    if (mcu.radio) return
    mcu.gpio.shifted = bus ? 1 << keyOf(bus.data) : 0
    const port: SerialPort | null = bus && {
      clock: keyOf(bus.clock),
      data: keyOf(bus.data),
      send: (value, count) => bus.part.take(value, count),
      read: (count) => {
        const word = bus.part.give(count)
        const level = bus.part.level()
        if (level !== null) mcu.gpio.setExternal(keyOf(bus.data), level)
        return word
      },
      quiet: (block) => bus.sound() && unheard(mcu, block, port!),
    }
    for (const p of mcu.pios) p.port = port
  }
  setSupply(volts: number) {
    this.supply = volts
    this.mcu.adc.reference = volts
  }
  setBattery() {}
  referenceProblem(volts: number, { grounded }: { grounded: boolean }) {
    return grounded || volts < ADC_LEAST_VOLTS ? `the ADC's supply is at ${grounded ? "ground" : `${volts.toFixed(2)} V`}: it needs ${ADC_LEAST_VOLTS} V (RP2350 datasheet, table 1688)` : null
  }
  setReference(volts: number) {
    this.mcu.adc.reference = volts
  }
  setReadback() {}
  setAnalogSource(pad: PadRef, ohms: number, farads: number) {
    const n = keyOf(pad) - FIRST_ANALOG
    if (n >= 0 && n < this.volts.length) this.sources[n] = { siemens: 1 / ohms - this.pullOf(this.mcu.gpio.shown(keyOf(pad))), farads }
  }
  private pullOf(drive: PadDrive) {
    const { pullUpOhms, pullDownOhms } = this.chip.electrical
    return drive === "pullup" || drive === "pulldown" ? 2 / (pullUpOhms + pullDownOhms) : 0
  }
  /** The voltage on an analog pin now: as the circuit was last solved, less the pull the program has let go since. */
  private analogAt(n: number) {
    const volts = this.volts[n]
    const under = this.solvedUnder[n]
    const { gpio, radio } = this.mcu
    if (radio?.clock === FIRST_ANALOG + n) {
      const driven = gpio.drive[radio.clock]
      if (driven === "high") return this.supply
      if (driven === "low" || !radio.sensing) return 0
    }
    const now = gpio.shown(FIRST_ANALOG + n)
    const source = this.sources[n]
    if (now === under || !source || [now, under].some((d) => d === "high" || d === "low")) return volts
    const after = source.siemens + this.pullOf(now)
    if (!(after > LEAST_SIEMENS) || source.farads / after > SETTLES_WITHIN) return volts
    const pulled = (drive: PadDrive) => (drive === "pullup" ? this.supply * this.pullOf(drive) : 0)
    return (volts * (source.siemens + this.pullOf(under)) - pulled(under) + pulled(now)) / after
  }

  setDigitalWatch(keys: Iterable<number>) {
    this.watch.clear()
    let heard = 0
    for (const k of keys) {
      this.watch.add(k)
      if (k < PINS) heard |= 1 << k
    }
    this.mcu.hear(heard)
  }
  setPads(keys: Iterable<number>) {
    let wired = 0
    for (const k of keys) if (k < PINS) wired |= 1 << k
    this.mcu.gpio.wired = wired
    this.mcu.gpio.refresh()
  }
  setPad(pad: PadRef, level: boolean, sampledUnder?: PadDrive) {
    const key = keyOf(pad)
    if (key < PINS) this.mcu.gpio.setExternal(key, level, sampledUnder)
    else if (key >= RADIO_LINE) this.mcu.radio?.setLine(key - RADIO_LINE, level)
    else if (isDebug(key) && (sampledUnder === undefined || sampledUnder === this.padDrive(pad))) this.mcu.setPadAt(key, level, this.time)
  }
  setPadAt(pad: PadRef, level: boolean, time: number) {
    if (keyOf(pad) >= RADIO_LINE) this.setPad(pad, level)
    else if (keyOf(pad) < PINS || isDebug(keyOf(pad))) this.mcu.setPadAt(keyOf(pad), level, time)
  }
  setAnalog(pad: PadRef, volts: number) {
    const n = keyOf(pad) - FIRST_ANALOG
    if (n < 0 || n >= this.volts.length) return
    this.volts[n] = volts
    this.solvedUnder[n] = this.mcu.gpio.shown(keyOf(pad))
  }

  runUntil(end: number) {
    while (this.time < end) {
      if (!this.mcu.runUntil(end)) return false
      if (this.yieldOnOutput && this.edges.length) return true
    }
    return !this.halted
  }
  runSteps(time: number, base: number, dt: number, n: number, version: number, idd: number, quiet: () => boolean, step: () => void) {
    if (!this.running || this.padVersion() !== version) return 0
    let t = time
    for (let k = 1; ; k++) {
      const end = t + dt - base
      this.runUntil(end)
      const load = this.supplyCurrent()
      if (k >= n || !this.running || this.time < end || this.edges.length !== 0 || this.padVersion() !== version || load !== idd || !quiet()) {
        this.stepIdd = load
        return k
      }
      step()
      t += dt
    }
  }

  private driven(pin: number, drive: PadDrive, time = this.mcu.edgeTime) {
    const level = drive === "high" ? true : drive === "low" ? false : null
    if (level === null || pin >= RADIO_LINE || !this.mcu.gpio.toggles(pin)) this.duty.delete(pin)
    else {
      const d = this.duty.get(pin)
      if (!d) this.duty.set(pin, { level, since: time, high: 0 })
      else {
        if (d.level) d.high += time - d.since
        d.since = time
        d.level = level
      }
    }
    if (!this.watch.has(pin)) return
    this.edges.push({ pad: padOf(pin), level, time, drive })
    if (this.yieldOnOutput) this.mcu.requestStop()
  }
  padDrive(pad: PadRef) {
    const key = keyOf(pad)
    if (key >= RADIO_LINE) return this.mcu.radio?.lineDrive(key - RADIO_LINE) ?? null
    return isDebug(key) ? this.mcu.serialWire.drive(key === SWDIO ? 1 : 0) : this.mcu.gpio.shown(key)
  }
  padStrength(pad: PadRef) {
    return this.mcu.gpio.strength(keyOf(pad))
  }
  padVersion() {
    return this.mcu.gpio.version
  }
  dutyPads() {
    return this.duty.keys()
  }
  peekDuty(pad: PadRef, interval: number) {
    const average = this.mcu.averageOf(keyOf(pad))
    if (average !== null) return average
    const d = this.duty.get(keyOf(pad))
    if (!d) return null
    const high = d.high + (d.level ? this.time - d.since : 0)
    return interval > 0 ? Math.min(1, high / interval) : d.level ? 1 : 0
  }
  takeDuty(pad: PadRef, interval: number) {
    const v = this.peekDuty(pad, interval)
    const d = this.duty.get(keyOf(pad))
    if (d) {
      d.high = 0
      d.since = this.time
    }
    return v
  }
  drainEdges() {
    const out = this.edges
    this.edges = []
    return out
  }

  usbCommand(cmd: UsbCommand) {
    if (cmd.kind === "vbus") this.mcu.setVbus(cmd.on)
    this.mcu.usbCommand(cmd)
  }
  drainUsbEvents() {
    return this.mcu.usbHost.events.length ? this.mcu.usbHost.events.splice(0) : []
  }

  private busyShares() {
    const { sockets: cores, time } = this.mcu
    const passed = (time - this.meter.time) * this.mcu.systemHz
    const share = (n: number) => (passed > 0 ? Math.min(1, (cores[n].instructions - this.meter.instructions[n]) / passed) : 0)
    const busy = [share(0), share(1)]
    this.meter = { time, instructions: [cores[0].instructions, cores[1].instructions] }
    return busy
  }
  private current() {
    const e = this.chip.electrical
    const mode = this.mcu.powerMode
    if (mode === "off") return e.powerDown
    if (mode === "dormant") return e.dormant
    const scale = this.mcu.systemHz / 150e6
    return Math.max(e.dormant, (mode === "sleep" ? e.sleep : e.run + (this.mcu.sockets[1].waiting ? 0 : e.secondCore)) * scale)
  }
  supplyCurrent() {
    if (this.stepIdd !== null) {
      const v = this.stepIdd
      this.stepIdd = null
      return v
    }
    return this.supplyLoad.next(this.mcu.powerMode === "run" ? 0 : 1, this.time, this.chip.electrical.vdd, () => this.current())
  }

  sendingBaud(pad: PadRef) {
    const pin = keyOf(pad)
    const role = this.mcu.uartPin(pin, this.mcu.gpio.func(pin))
    return role?.endsWith("tx") ? this.mcu.uarts[Number(role[0])].baud : null
  }
  private uarts(): UsartLine[] {
    const { gpio, uarts } = this.mcu
    return uarts.map((u, n) => {
      const { data, parity, stop } = u.format
      const pads: UsartLine["pads"] = []
      for (let pin = 0; pin < PINS; pin++) {
        const f = gpio.func(pin)
        const main = this.mcu.uartPin(pin, FUNC.UART)
        const now = this.mcu.uartPin(pin, f)
        for (const dir of ["tx", "rx"] as const) if (main === `${n}${dir}` || now === `${n}${dir}`) pads.push({ pad: padOf(pin), dir, routed: now === `${n}${dir}`, mode: now === `${n}${dir}` ? `UART${n} ${dir.toUpperCase()}` : "GPIO" })
      }
      const tx = pads.some((p) => p.dir === "tx" && p.routed) && u.sends
      const rx = pads.some((p) => p.dir === "rx" && p.routed) && u.receives
      return { name: `UART${n}`, enabled: u.enabled, tx, rx, baud: u.baud, dataBits: data, parity, stopBits: stop, invert: false, pads }
    })
  }
  private buses(): BusLine[] {
    const { gpio } = this.mcu
    const found = new Map<string, BusLine>()
    const add = (name: string, protocol: BusLine["protocol"], pin: number, role: BusLine["pads"][number]["role"]) => {
      if (!found.has(name)) found.set(name, { name, protocol, pads: [] })
      found.get(name)!.pads.push({ pad: padOf(pin), role })
    }
    for (let pin = 0; pin < PINS; pin++) {
      const f = gpio.func(pin)
      if (f === FUNC.I2C) add(`I2C${i2cPin(pin).unit}`, "i2c", pin, i2cPin(pin).role)
      if (f !== FUNC.SPI) continue
      const { unit, role } = spiPin(pin)
      const { master } = this.mcu.spis[unit]
      add(`SPI${unit}`, "spi", pin, role === "tx" ? (master ? "mosi" : "miso") : role === "rx" ? (master ? "miso" : "mosi") : role)
    }
    return [...found.values()]
  }
  private unmodelled() {
    const blocks = new Map<string, { reads: number; writes: number }>()
    for (const [what, writes] of this.mcu.limitations) blocks.set(what, { reads: 0, writes })
    for (const [addr, hit] of this.mcu.unmodelled) {
      const block = blockName(addr >>> 0, undefined, this.chip.id)
      const sum = blocks.get(block)
      if (sum) {
        sum.reads += hit.reads
        sum.writes += hit.writes
      } else blocks.set(block, { ...hit })
    }
    return [...blocks].map(([block, hit]) => ({ block, ...hit })).sort((a, b) => b.reads + b.writes - (a.reads + a.writes))
  }
  private problems() {
    const m = this.mcu
    const found: string[] = []
    if (m.problem) found.push(m.problem)
    m.sockets.forEach((c, n) => {
      if (!c.lockup) return
      const at = `at 0x${c.lockup.pc.toString(16)}`
      found.push("detail" in c.lockup ? `core ${n} stopped ${at}: ${c.lockup.detail}` : `core ${n} stopped: ${faultText(c.lockup.cause)} ${at}, and the program has no handler for it`)
    })
    return found
  }
  status(): CoreStatus {
    const m = this.mcu
    const mode = m.powerMode
    const [first] = this.busyShares()
    const asleep = mode === "run" ? 0 : 1
    const usb = m.usbHost
    return {
      running: this.running && !m.bootloader,
      halted: m.halted?.message ?? null,
      time: m.time,
      pc: m.sockets[0].pc,
      instructions: m.sockets[0].instructions + m.sockets[1].instructions,
      sysclk: this.loaded ? m.systemHz : 0,
      faults: this.problems(),
      waiting: m.bootloader && m.problem ? { state: "not running", detail: m.problem } : m.bootloader && m.erased ? { state: "USB boot", detail: "There is no program in the flash, so the chip waits in its USB bootloader for a UF2 file." } : m.bootloader ? { state: "USB boot", detail: "The chip was started in its USB bootloader (BOOTSEL held, or the program asked for it) and waits for a UF2 file instead of running the program." } : undefined,
      refused: m.radio?.refused.size ? [...m.radio.refused] : undefined,
      unmodelled: this.unmodelled(),
      resets: m.resets,
      lastReset: this.loaded ? (RESET_LABEL[m.resetReason] ?? null) : null,
      backupKept: false,
      power: { mode: mode === "run" ? "run" : mode === "sleep" ? "sleep" : "stop", asleep: mode === "run" ? Math.max(0, 1 - first) : asleep, current: this.current(), regulator: "main" },
      clock: { source: "HSE", pllSource: "HSE", sysclk: m.systemHz, hse: this.crystal, lse: null, problems: m.crystalMissed ? ["XOSC on: no crystal on XIN and XOUT"] : [], waiting: m.crystalMissed },
      debug: this.debugStop,
      host: "in-process",
      uarts: this.uarts(),
      buses: this.buses(),
      usb: { state: usb.state, pulledUp: m.usb.attached(), device: usb.device, failure: usb.failure, problems: m.bootloader ? ["The chip is in USB boot. A real board shows up as a drive now, which εmul does not have: load the UF2 in the board's Firmware section."] : [] },
      labels: {
        clock: `${Math.round(m.systemHz / 1e4) / 100} MHz from ${this.chip.bare ? (this.crystal ? `the ${this.crystal.hz / 1e6} MHz ${this.crystal.kind === "clock" ? "clock on XIN" : "crystal"}` : "the ring oscillator inside") : "the board's 12 MHz crystal"}`,
        power: mode === "off" ? "powered down" : mode === "run" ? "active" : mode,
        reset: this.loaded ? RESET_LABEL[m.resetReason] : undefined,
      },
    }
  }

  capturePanel(_panel: PanelWiring) {
    return { frame: null, status: "no display controller on this MCU" }
  }
  dropPanel() {}
  debug(cmd: CoreDebugCommand) {
    this.mcu.debug(cmd)
  }
  inspect(req: InspectRequest): Promise<InspectReply> {
    return Promise.resolve(this.mcu.inspect(req))
  }
  dispose() {
    this.seat.leave()
  }
}
