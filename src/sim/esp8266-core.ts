import type { CoreDebugCommand, DebugStop, InspectReply, InspectRequest } from "@/debug/protocol"
import type { EspProfile } from "@/mcu/esp8266/chip"
import { BOOT_FLASH, BOOT_UART, Esp8266 } from "@/mcu/esp8266/mcu"
import { APB_HZ } from "@/mcu/esp8266/soc"
import { CpuHalt } from "@/mcu/faults"
import { ANALOG_PORT, type PadRef } from "@/mcu/pads"
import type { PadDrive } from "@/mcu/periph/gpio"
import { AIR_PROP, EXACT_PROP, OBJECT_PROP } from "@/net/air-props"
import type { CoreHost, CoreStatus, OutEdge, PanelWiring, UsartLine } from "./core-host"
import { BoardAir, openAir } from "@/net/air"
import { SupplyLoad } from "./supply-load"

const PINS = 17
const ESPRESSIF = [0x5c, 0xcf, 0x7f]
function macFor(board: string) {
  let h = 0x811c9dc5
  for (const c of board) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193)
  return [...ESPRESSIF, (h >>> 16) & 255, (h >>> 8) & 255, h & 255]
}
const bootLevels = (mode: number) => `GPIO15 ${mode & 4 ? "high" : "low"}, GPIO0 ${mode & 2 ? "high" : "low"} and GPIO2 ${mode & 1 ? "high" : "low"}`
const RESET_LABEL: Record<number, string> = { 1: "power-on", 2: "software or RST", 4: "watchdog", 5: "deep-sleep wake" }
const keyOf = (p: PadRef) => p.port * 16 + p.pin
const padOf = (key: number): PadRef => ({ port: key >> 4, pin: key & 15 })
const SDK_INTERNAL: [number, number][] = [
  [0x3ff00000, 0x3ff00100],
  [0x3ff20000, 0x3ff22000],
  [0x60000400, 0x60000434],
  [0x60000500, 0x60000600],
  [0x60000a00, 0x60000b00],
  [0x60000d00, 0x60000e00],
  [0x60009800, 0x6000a000],
]
const BLOCKS: [number, number, string][] = [
  [0x60000b00, 0x60000c00, "SLC DMA"],
  [0x60000e00, 0x60000f00, "I²S"],
]
const blockOf = (addr: number) => BLOCKS.find(([from, to]) => addr >= from && addr < to)?.[2] ?? `0x${addr.toString(16)}`
type Duty = { level: boolean; since: number; high: number }

export class Esp8266Core implements CoreHost {
  readonly mcu: Esp8266
  readonly chip: EspProfile
  readonly sync = false
  readonly ready = true
  boot0 = false
  yieldOnOutput = false
  private edges: OutEdge[] = []
  private readonly watch = new Set<number>()
  private readonly duty = new Map<number, Duty>()
  private readonly averaged = new Map<number, { high: number; time: number; share: number }>()
  private meter = { cycles: 0, idle: 0 }
  private statusMeter = { cycles: 0, idle: 0 }
  private stepIdd: number | null = null
  private air: BoardAir | null = null
  private airKey = "/"
  private readonly supplyLoad: SupplyLoad

  constructor(chip: EspProfile) {
    this.chip = chip
    this.mcu = new Esp8266(chip.flash)
    this.supplyLoad = new SupplyLoad(chip.electrical.vdd)
    this.mcu.gpio.onDrive = (pin, drive) => this.driven(pin, drive)
    this.mcu.uarts[0].onByte = () => {}
  }

  get loaded() {
    return this.mcu.firmware !== null
  }
  get debugStop(): DebugStop | null {
    return this.mcu.debugStop
  }
  get halted() {
    return this.mcu.cpu.halted !== null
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

  configure(props: Record<string, string>) {
    this.mcu.idle.exact = EXACT_PROP in props
    const key = `${props[AIR_PROP] ?? ""}/${props[OBJECT_PROP] ?? ""}`
    if (key === this.airKey) return
    this.airKey = key
    this.air?.close()
    this.air = null
    const name = props[AIR_PROP]
    const board = props[OBJECT_PROP]
    if (!name || !board) return
    this.mcu.setMac(macFor(board))
    this.air = new BoardAir(board, openAir(name), this.mcu.wifi)
  }
  attachImage(data: ArrayBuffer, name: string) {
    this.mcu.attachImage(data, name)
  }
  load(data: ArrayBuffer, name: string) {
    try {
      this.mcu.load(data, name)
    } catch (e) {
      this.mcu.firmware = null
      this.mcu.cpu.halted = new CpuHalt("fault", `cannot load firmware: ${(e as Error).message}`, 0)
    }
    this.cleared()
  }
  reset(opts?: { backup?: boolean; supplyKept?: boolean }) {
    this.mcu.reset(opts?.supplyKept ? 2 : 1)
    this.cleared()
  }
  private cleared() {
    this.edges = []
    this.duty.clear()
    this.averaged.clear()
    this.meter = { cycles: 0, idle: 0 }
    this.statusMeter = { cycles: 0, idle: 0 }
    this.supplyLoad.reset()
  }
  runOnBattery() {}
  halt(reason: string) {
    this.mcu.cpu.halted = new CpuHalt("fault", reason, this.mcu.cpu.pc)
  }
  setClockSources() {}
  setSupply() {}
  setBattery() {}
  setReference() {}
  setReadback() {}
  setAnalogSource() {}

  setDigitalWatch(keys: Iterable<number>) {
    this.watch.clear()
    let heard = 0
    for (const k of keys) {
      this.watch.add(k)
      if (k < 16) heard |= 1 << k
    }
    this.mcu.gpio.edgesHeard = heard
  }
  setPads(keys: Iterable<number>) {
    let wired = 0
    for (const k of keys) if (k < PINS) wired |= 1 << k
    const held = this.chip.heldLow ?? []
    for (const p of held) wired |= 1 << p
    this.mcu.gpio.wired = wired
    this.mcu.gpio.refresh()
    for (const p of held) this.mcu.gpio.setExternal(p, false)
  }
  setPad(pad: PadRef, level: boolean, sampledUnder?: PadDrive) {
    if (keyOf(pad) < PINS) this.mcu.gpio.setExternal(keyOf(pad), level, sampledUnder)
  }
  setPadAt(pad: PadRef, level: boolean, time: number) {
    if (keyOf(pad) < PINS) this.mcu.setPadAt(keyOf(pad), level, time)
  }
  setAnalog(pad: PadRef, volts: number) {
    if (pad.port === ANALOG_PORT && pad.pin === 0) this.mcu.analogVolts = volts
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
    this.mcu.undisturbed = time + n * dt - base
    let t = time
    for (let k = 1; ; k++) {
      const end = t + dt - base
      this.runUntil(end)
      const load = this.supplyCurrent()
      if (k >= n || !this.running || this.time < end || this.edges.length !== 0 || this.padVersion() !== version || load !== idd || !quiet()) {
        this.stepIdd = load
        this.mcu.undisturbed = 0
        return k
      }
      step()
      t += dt
    }
  }

  private unmodelled() {
    const blocks = new Map<string, { reads: number; writes: number }>()
    for (const [block, writes] of this.mcu.limitations) blocks.set(block, { reads: 0, writes })
    for (const [addr, hit] of this.mcu.unmodelled) {
      if (SDK_INTERNAL.some(([from, to]) => addr >>> 0 >= from && addr >>> 0 < to)) continue
      const block = blockOf(addr >>> 0)
      const sum = blocks.get(block)
      if (sum) {
        sum.reads += hit.reads
        sum.writes += hit.writes
      } else blocks.set(block, { ...hit })
    }
    return [...blocks].map(([block, hit]) => ({ block, ...hit })).sort((a, b) => b.reads + b.writes - (a.reads + a.writes))
  }
  private driven(pin: number, drive: PadDrive) {
    this.mcu.undisturbed = 0
    const time = this.mcu.edgeTime
    const level = drive === "high" ? true : drive === "low" ? false : null
    if (level === null || !this.mcu.gpio.toggles(pin)) this.duty.delete(pin)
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
    return this.mcu.gpio.drive[keyOf(pad)] ?? null
  }
  padVersion() {
    return this.mcu.gpio.version
  }
  dutyPads() {
    const { averagedPins } = this.mcu.gpio
    return averagedPins.length ? [...new Set([...this.duty.keys(), ...averagedPins])] : [...this.duty.keys()]
  }
  /** The share of its time the pin was high since it was last asked, the last answer while the core stands ahead of the circuit. */
  private averageShare(pin: number): number {
    const seen = this.averaged.get(pin) ?? { high: 0, time: 0, share: 0 }
    const passed = this.time - seen.time
    if (passed <= 0) return seen.share
    return Math.min(1, Math.max(0, (this.mcu.gpio.highCycles(pin) - seen.high) / APB_HZ / passed))
  }
  peekDuty(pad: PadRef, interval: number) {
    if (this.mcu.gpio.averages(keyOf(pad)) && interval > 0) return this.averageShare(keyOf(pad))
    const d = this.duty.get(keyOf(pad))
    if (!d) return null
    const high = d.high + (d.level ? this.time - d.since : 0)
    return interval > 0 ? Math.min(1, high / interval) : d.level ? 1 : 0
  }
  takeDuty(pad: PadRef, interval: number) {
    const v = this.peekDuty(pad, interval)
    if (this.mcu.gpio.averages(keyOf(pad))) this.averaged.set(keyOf(pad), { high: this.mcu.gpio.highCycles(keyOf(pad)), time: this.time, share: this.averageShare(keyOf(pad)) })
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

  private asleep(meter: { cycles: number; idle: number }) {
    const cpu = this.mcu.cpu
    const cycles = cpu.cycles - meter.cycles
    const share = cycles > 0 ? Math.min(1, Math.max(0, (this.mcu.sleepCycles - meter.idle) / cycles)) : 0
    meter.cycles = cpu.cycles
    meter.idle = this.mcu.sleepCycles
    return share
  }
  private current(asleep: number) {
    const e = this.chip.electrical
    const awake = this.mcu.radioOn ? e.receive : e.modemSleep
    return asleep * (this.mcu.rtc.deepSleep ? e.deepSleep : e.lightSleep) + (1 - asleep) * awake
  }
  supplyCurrent() {
    if (this.stepIdd !== null) {
      const v = this.stepIdd
      this.stepIdd = null
      return v
    }
    return this.supplyLoad.next(this.asleep(this.meter), this.time, this.chip.electrical.vdd, (share) => this.current(share))
  }

  sendingBaud(pad: PadRef) {
    return this.mcu.txUart(keyOf(pad))?.baud ?? null
  }
  private uarts(): UsartLine[] {
    const { gpio, uarts, swapped } = this.mcu
    return uarts.map((u, i) => {
      const { data, parity, stop } = u.format
      const txPins = [i === 1 ? 2 : swapped ? 15 : 1]
      if (i === 0 && this.mcu.txUart(2) === u) txPins.push(2)
      const line = (pin: number, dir: "tx" | "rx", routed: boolean) => ({ pad: padOf(pin), dir, routed, mode: routed ? `U${i}${dir === "tx" ? "TXD" : "RXD"}` : "GPIO" })
      const pads = txPins.map((pin) => line(pin, "tx", this.mcu.txUart(pin) === u))
      const tx = pads.some((p) => p.routed)
      const rxPin = swapped ? 13 : 3
      const rx = i === 0 && gpio.func(rxPin) === (swapped ? 4 : 0)
      if (i === 0) pads.push(line(rxPin, "rx", rx))
      return { name: `UART${i}`, enabled: tx || rx, tx, rx, baud: u.baud, dataBits: data, parity, stopBits: stop, invert: u.txInverted, pads }
    })
  }
  status(): CoreStatus {
    const m = this.mcu
    const asleep = this.asleep(this.statusMeter)
    const problem =
      m.bootMode === null || m.bootMode === BOOT_FLASH
        ? []
        : [m.bootMode === BOOT_UART ? "GPIO0 was low at reset: the chip waits for an upload over UART0 instead of running the sketch" : `the boot pins read ${bootLevels(m.bootMode)} at reset; running the sketch needs GPIO15 low, GPIO0 and GPIO2 high`]
    return {
      running: this.running,
      halted: m.cpu.halted?.message ?? null,
      time: m.time,
      pc: m.cpu.pc,
      instructions: m.cpu.instructions,
      sysclk: this.loaded ? m.hz : 0,
      faults: problem,
      unmodelled: this.unmodelled(),
      resets: m.resets,
      lastReset: this.loaded ? RESET_LABEL[m.resetReason] : null,
      backupKept: false,
      power: { mode: asleep > 0.5 ? "stop" : "run", asleep, current: this.current(asleep), regulator: "main" },
      clock: { source: "HSE", pllSource: "HSE", sysclk: m.hz, hse: null, lse: null, problems: [], waiting: false },
      debug: this.debugStop,
      host: "in-process",
      uarts: this.uarts(),
      labels: { clock: `${m.hz / 1e6} MHz from the module's 26 MHz crystal`, power: m.rtc.deepSleep ? "deep sleep" : asleep > 0.5 ? "light sleep" : "active", reset: this.loaded ? RESET_LABEL[m.resetReason] : undefined },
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
    this.air?.close()
    this.air = null
  }
}
