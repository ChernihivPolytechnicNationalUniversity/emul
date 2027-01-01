import type { CoreDebugCommand, DebugStop, InspectReply, InspectRequest } from "@/debug/protocol"
import { CpuHalt } from "@/mcu/faults"
import type { BlProfile } from "@/mcu/bl616/chip"
import { Bl616, RESET } from "@/mcu/bl616/mcu"
import { FUNC } from "@/mcu/bl616/periph/gpio"
import { hotspotPassword, stationPassword } from "@/mcu/bl616/passwords"
import { ADC_PINS } from "@/mcu/bl616/periph/adc"
import type { PadRef } from "@/mcu/pads"
import type { PadDrive } from "@/mcu/periph/gpio"
import { faultText } from "@/mcu/riscv/debug"
import { boardMac } from "@/net/air"
import { RadioSeat } from "@/net/radio"
import type { UsbCommand } from "@/usb/host"
import type { BusLine, CoreHost, CoreStatus, OutEdge, PanelWiring, UsartLine } from "./core-host"
import { SupplyLoad } from "./supply-load"

const PINS = 31
/** The range Bouffalo Lab's own chips carry in their fuses. */
const BOUFFALO = [0xb4, 0x0e, 0xcf]
const FULL_SPEED = 320e6
const RESET_LABEL: Record<number, string> = { [RESET.POWER_ON]: "power-on", [RESET.PIN]: "CHIP_EN pin", [RESET.WATCHDOG]: "watchdog", [RESET.SOFTWARE]: "software", [RESET.HIBERNATE]: "wake from hibernation", [RESET.BROWN_OUT]: "brown-out", [RESET.SLEEP]: "wake from power-down sleep" }
const POWER_LABEL = { sleep: () => "waiting for an interrupt", stop: (level: number) => `power-down sleep, PDS${level}`, standby: (level: number) => `hibernation, HBN${level}` } as const
const BLOCKS: [number, string][] = [[0x20000000, "GLB"], [0x20001000, "RF"], [0x20002000, "GPIP"], [0x20002800, "PHY"], [0x20003000, "SEC_DBG"], [0x20004000, "SEC_ENG"], [0x20005000, "TZC"], [0x20008000, "CCI"], [0x20009000, "MCU_MISC"], [0x2000a600, "IR"], [0x2000a700, "CRC"], [0x2000aa00, "CAN"], [0x2000ab00, "I2S"], [0x2000b000, "SF_CTRL"], [0x2000c000, "DMA"], [0x2000d000, "SDU"], [0x2000e000, "PDS"], [0x2000f000, "HBN"], [0x20010000, "HBN RAM"], [0x20050000, "MM_MISC"], [0x20056000, "eFuse"], [0x20060000, "SDH"], [0x20072000, "USB"], [0x24000000, "Wi-Fi"], [0x28000000, "Bluetooth"]]
/** Settings of what the model has: PLL and 1.8 V supply, clock dividers, memory split, the front end and the tables of the PHY (Bouffalo SDK, glb_reg.h). */
const SETTINGS: [from: number, to: number][] = [[0x200001f0, 0x200001f3], [0x20000250, 0x20000253], [0x20000420, 0x20000423], [0x200005c4, 0x200005c7], [0x2000060c, 0x2000060f], [0x20000810, 0x2000084b], [0x20000884, 0x20000887], [0x20000968, 0x2000096b], [0x20001000, 0x20001fff], [0x24c0a000, 0x24c0bfff]]
const isSetting = (addr: number) => SETTINGS.some(([from, to]) => addr >>> 0 >= from && addr >>> 0 <= to)
const blockOf = (addr: number) => BLOCKS.findLast(([base]) => base <= addr >>> 0)?.[1] ?? `0x${(addr >>> 0).toString(16)}`
const keyOf = (p: PadRef) => p.port * 16 + p.pin
const padOf = (key: number): PadRef => ({ port: key >> 4, pin: key & 15 })
type Duty = { level: boolean; since: number; high: number }

/** A BL616 as the loop sees it. */
export class Bl616Core implements CoreHost {
  readonly mcu: Bl616
  readonly chip: BlProfile
  readonly sync = false
  readonly ready = true
  yieldOnOutput = false
  private edges: OutEdge[] = []
  private readonly seat = new RadioSeat()
  private readonly watch = new Set<number>()
  private readonly duty = new Map<number, Duty>()
  private meter = { time: 0, instructions: 0 }
  private stepIdd: number | null = null
  private readonly supplyLoad: SupplyLoad
  private readonly volts = new Float64Array(PINS)

  constructor(chip: BlProfile) {
    this.chip = chip
    this.mcu = new Bl616(chip.flash.bytes)
    this.supplyLoad = new SupplyLoad(chip.electrical.vdd)
    this.mcu.gpio.onDrive = (pin, drive) => this.driven(pin, drive)
    this.mcu.wifi.passwordOf = (ssid) => stationPassword(this.mcu.ram, ssid)
    this.mcu.wifi.ownPasswordOf = (ssid) => hotspotPassword(this.mcu.ram, ssid)
    this.mcu.adc.volts = (pin) => this.volts[pin] ?? 0
  }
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
    return this.mcu.boot
  }
  set boot0(on: boolean) {
    this.mcu.boot = on
  }

  configure(props: Record<string, string>) {
    this.seat.take(props, { wifi: this.mcu.wifi, ble: this.mcu.ble, pan: this.mcu.pan }, (board) => this.mcu.setMac(boardMac(BOUFFALO, board)))
  }
  attachImage(data: ArrayBuffer, name: string) {
    this.mcu.attachImage(data, name)
  }
  load(data: ArrayBuffer, name: string) {
    try {
      this.mcu.load(data, name)
    } catch (e) {
      this.mcu.firmware = null
      this.mcu.halted = new CpuHalt("fault", `cannot load firmware: ${(e as Error).message}`, 0)
    }
    this.cleared()
  }
  reset(opts?: { backup?: boolean; supplyKept?: boolean }) {
    this.mcu.reset(opts?.supplyKept ? RESET.PIN : RESET.POWER_ON)
    this.cleared()
  }
  private cleared() {
    this.edges = []
    this.duty.clear()
    this.meter = { time: 0, instructions: 0 }
    this.supplyLoad.reset()
  }
  runOnBattery() {}
  halt(reason: string) {
    this.mcu.halted = new CpuHalt("fault", reason, this.mcu.cpu.pc)
  }
  setClockSources() {}
  setSupply(volts: number) {
    this.mcu.setSupply(volts)
  }
  setBattery() {}
  setReference() {}
  setReadback() {}
  setAnalogSource() {}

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
    const { wired } = this.mcu.gpio
    wired.fill(0)
    for (const k of keys) if (k < PINS) wired[k] = 1
    this.mcu.gpio.refresh()
  }
  setPad(pad: PadRef, level: boolean, sampledUnder?: PadDrive) {
    if (keyOf(pad) < PINS) this.mcu.gpio.setExternal(keyOf(pad), level, sampledUnder)
  }
  setPadAt(pad: PadRef, level: boolean, time: number) {
    if (keyOf(pad) < PINS) this.mcu.setPadAt(keyOf(pad), level, time)
  }
  setAnalog(pad: PadRef, volts: number) {
    if ((ADC_PINS as readonly number[]).includes(keyOf(pad))) this.volts[keyOf(pad)] = volts
    this.mcu.analogMoved()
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

  private driven(pin: number, drive: PadDrive) {
    const { time } = this.mcu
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

  private busyShare() {
    const { cpu, time } = this.mcu
    const passed = (time - this.meter.time) * this.mcu.systemHz
    const share = passed > 0 ? Math.min(1, (cpu.instructions - this.meter.instructions) / passed) : 0
    this.meter = { time, instructions: cpu.instructions }
    return share
  }
  private get mode(): "run" | "sleep" | "stop" | "standby" {
    const { powerMode } = this.mcu
    return powerMode === "run" ? "run" : powerMode === "wait" ? "sleep" : powerMode.startsWith("pds") ? "stop" : "standby"
  }
  private current() {
    const e = this.chip.electrical
    const { powerMode, hbn } = this.mcu
    const level = Number(powerMode.slice(3))
    const compared = e.comparators[hbn.comparing]
    if (powerMode.startsWith("hbn")) return e.hibernation[level] + (level ? 0 : compared)
    if (powerMode.startsWith("pds")) return compared + (e.powerDown[level] ?? e.powerDown[level & 2 ? 2 : 1])
    return Math.max(e.sleep, (this.mode === "run" ? e.run : e.sleep) * (this.mcu.systemHz / FULL_SPEED))
  }
  supplyCurrent() {
    if (this.stepIdd !== null) {
      const v = this.stepIdd
      this.stepIdd = null
      return v
    }
    return this.supplyLoad.next(this.mode === "run" ? 0 : 1, this.time, this.chip.electrical.vdd, () => this.current())
  }

  private roleOf(pin: number) {
    return this.mcu.gpio.func(pin) === FUNC.UART ? this.mcu.uartSignal(pin) : null
  }
  sendingBaud(pad: PadRef) {
    const role = this.roleOf(keyOf(pad))
    return role?.endsWith("tx") ? this.mcu.uarts[Number(role[0])].baud : null
  }
  private uarts(): UsartLine[] {
    return this.mcu.uarts.map((u, n) => {
      const { data, parity, stop } = u.format
      const pads: UsartLine["pads"] = []
      for (let pin = 0; pin < PINS; pin++) {
        const role = this.roleOf(pin)
        for (const dir of ["tx", "rx"] as const) {
          const usual = n === 0 && pin === (dir === "tx" ? 21 : 22)
          const routed = role === `${n}${dir}`
          if (routed || (usual && role === null)) pads.push({ pad: padOf(pin), dir, routed, mode: routed ? `UART${n} ${dir.toUpperCase()}` : "GPIO" })
        }
      }
      const tx = pads.some((p) => p.dir === "tx" && p.routed) && u.sends
      const rx = pads.some((p) => p.dir === "rx" && p.routed) && u.receives
      return { name: `UART${n}`, enabled: u.sends || u.receives, tx, rx, baud: u.baud, dataBits: data, parity, stopBits: stop as UsartLine["stopBits"], invert: false, pads }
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
      if (f === FUNC.I2C0 || f === FUNC.I2C1) add(`I2C${f - FUNC.I2C0}`, "i2c", pin, pin & 1 ? "sda" : "scl")
      if (f === FUNC.SPI) add("SPI", "spi", pin, (["cs", "sck", "miso", "mosi"] as const)[pin & 3])
    }
    return [...found.values()]
  }
  private unmodelled() {
    const blocks = new Map<string, { reads: number; writes: number }>()
    for (const [what, writes] of this.mcu.limitations) blocks.set(what, { reads: 0, writes })
    for (const [addr, hit] of this.mcu.unmodelled) {
      if (isSetting(addr)) continue
      const block = blockOf(addr)
      const sum = blocks.get(block) ?? { reads: 0, writes: 0 }
      blocks.set(block, { reads: sum.reads + hit.reads, writes: sum.writes + hit.writes })
    }
    return [...blocks].map(([block, hit]) => ({ block, ...hit })).sort((a, b) => b.reads + b.writes - (a.reads + a.writes))
  }
  private problems() {
    const m = this.mcu
    const found: string[] = []
    if (m.problem) found.push(m.problem)
    if (m.cpu.lockup) found.push(`the core stopped: ${faultText(m.cpu.lockup.cause)} at 0x${m.cpu.lockup.pc.toString(16)}, and the program has no handler for it`)
    return found
  }
  status(): CoreStatus {
    const m = this.mcu
    const { mode } = this
    const busy = this.busyShare()
    const usb = m.usbHost
    const loader = m.bootloader && !m.problem
    return {
      running: this.running,
      halted: m.halted?.message ?? null,
      time: m.time,
      pc: m.cpu.pc,
      instructions: m.cpu.instructions,
      sysclk: this.loaded ? m.systemHz : 0,
      faults: this.problems(),
      unmodelled: this.unmodelled(),
      resets: m.resets,
      lastReset: this.loaded ? (RESET_LABEL[m.resetReason] ?? null) : null,
      backupKept: false,
      power: { mode, asleep: mode === "run" ? Math.max(0, 1 - busy) : 1, current: this.current(), regulator: "main" },
      clock: { source: "HSE", pllSource: "HSE", sysclk: m.systemHz, hse: null, lse: null, problems: [], waiting: false },
      debug: this.debugStop,
      host: "in-process",
      uarts: this.uarts(),
      buses: this.buses(),
      usb: { state: usb.state, pulledUp: m.usb.attached(), device: usb.device, failure: usb.failure, problems: [] },
      labels: {
        clock: `${Math.round(m.systemHz / 1e4) / 100} MHz from the module's 40 MHz crystal`,
        power: loader ? "waiting for an upload: BOOT was held at power-up" : mode === "run" ? "active" : POWER_LABEL[mode](Number(m.powerMode.slice(3))),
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
