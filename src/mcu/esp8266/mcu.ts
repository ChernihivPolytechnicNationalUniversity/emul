import type { CoreDebugCommand, DebugStop, DebugWrite, InspectReply, InspectRequest, MemoryChunk, XtensaRegisters } from "@/debug/protocol"
import { CoreDebugger, DBG_STEP_QUIET, DBG_STOP } from "../debugger"
import { CpuHalt, emulatorError } from "../faults"
import { parseFirmware, type Firmware } from "../elf"
import type { PadDrive } from "../periph/gpio"
import { CAUSE, LxCpu, LxException, PS_EXCM, PS_INTLEVEL, PS_UM, SR, VEC_KERNEL, VEC_USER, type LxBus, type LxSystem } from "./cpu"
import { LxDebugTarget } from "./debug"
import { decode, instructionLength, type Insn } from "./decode"
import { Gpio } from "./periph/gpio"
import { I2s } from "./periph/i2s"
import { stagedUpdate } from "./boot"
import { ESP8266EX, type EspFlash } from "./chip"
import { appImageOf, EM_XTENSA, parseFlashImage } from "./image"
import { Mac } from "./periph/mac"
import { Radio } from "./periph/radio"
import { Rtc, sarWord } from "./periph/rtc"
import { Spi } from "./periph/spi"
import { Frc1, Frc2 } from "./periph/timers"
import { Wdt } from "./periph/wdt"
import { Uart } from "./periph/uart"
import { ROM_ADDRESSES } from "./rom-addresses"
import { AES_ROUNDS, AES_TABLE, createRom, ROM, ROM_TEXTS, type RomCall, type RomRoutine } from "./rom"
import { IdleLoop } from "./idle"
import { TRAP, WAIT } from "./rom-exits"
import { APB_HZ, FLASH, FLASH_WINDOW, INT, type Soc } from "./soc"

const DRAM = 0x3ffe8000
const REGISTERS = 0x60000000
const REGISTERS_END = 0x60001000
const unmapped = (addr: number) => addr < 0x20000000 || (addr >= FLASH && addr < FLASH + ESP8266EX.flash.bytes)
const AUDIO_CLOCK = "103.4.4"
const AUDIO_CLOCK_ON = 0x80
const STATION_NAME = 32
const STATION_PASSWORD = 64
const HOTSPOT_PASSWORD = 44
const DRAM_SIZE = 0x18000
const IRAM = 0x40100000
const IRAM_SIZE = 0x10000
const APP_OFFSET = 0x1000
const BOOT_COMMAND = 0x200
const STACK_TOP = 0x3ffffff0
const ROM_BASE = 0x40000000
const ROM_SIZE = 0x10000
const RTC_MEM = 0x60001000
const RTC_MEM_SIZE = 0x400
const IRQ_LEVEL1 = 0x3fff
const EDGE_INTERRUPTS = (1 << INT.CCOMPARE) | (1 << INT.SOFT) | (1 << INT.WDT) | (1 << INT.FRC1) | (1 << INT.FRC2)
const STRAP_DELAY = 100e-6
const BOOT_BAUD = 74880
export const BOOT_FLASH = 3
export const BOOT_UART = 1
export const RESET = { POWER_ON: 1, EXTERNAL: 2, WATCHDOG: 4, DEEP_SLEEP: 5 } as const
const ELF_MAGIC = 0x7f454c46
const WDEV = 0x3ff20000
const RANDOM_SEED = 0x2545f491
const START_SPREAD = 0.25
const NOISE_FLOOR = 0x60009b60
const NOISE_FLOOR_BUSY = 2
const DEFAULT_MAC = [0x5c, 0xcf, 0x7f, 0x12, 0x34, 0x56]
const efuseOf = (mac: readonly number[]): Record<number, number> => ({
  0x50: (mac[5] << 24) | 1,
  0x54: (mac[3] << 8) | mac[4],
  0x58: (1 << 15) | (1 << 12),
  0x5c: (mac[0] << 16) | (mac[1] << 8) | mac[2],
})

type Memory = { bytes: Uint8Array; view: DataView; base: number; byteAccess: boolean; readonly: boolean }
type Task = { fn: number; queue: number; length: number; head: number; count: number }
type RomFrame = { routine: RomRoutine; ret: number }
export type PinEdge = { pin: number; drive: PadDrive; time: number }

const NEVER = Infinity

const ROM_ARITHMETIC = new Map<number, number>([
  [ROM_ADDRESSES.__umulsidi3, 2],
  [ROM_ADDRESSES.__muldi3, 4],
])
const PURE_ROM = new Map<number, number>([
  [TRAP, 1],
  [ROM_ADDRESSES.ets_post_rom, 3],
  [ROM_ADDRESSES.ets_update_cpu_frequency, 1],
  [ROM_ADDRESSES.ets_get_cpu_frequency, 0],
  [ROM_ADDRESSES.ets_intr_lock, 0],
  [ROM_ADDRESSES.ets_intr_unlock, 0],
])

export class Esp8266 implements LxBus, LxSystem, Soc {
  readonly cpu = new LxCpu(this, this)
  readonly dram = new Uint8Array(DRAM_SIZE)
  readonly iram = new Uint8Array(IRAM_SIZE)
  readonly flash: Uint8Array
  private readonly chipFlash: EspFlash
  readonly rtcMemory = new Uint8Array(RTC_MEM_SIZE)
  readonly gpio: Gpio = new Gpio(this)
  readonly rtc = new Rtc(this)
  readonly wdt = new Wdt(this)
  readonly mac = new Mac(this)
  readonly wifi: Radio = new Radio(this)
  readonly frc1 = new Frc1(this)
  readonly frc2 = new Frc2(this)
  readonly uarts = [new Uart(this, 0), new Uart(this, 1)]
  readonly spi0 = new Spi(this)
  readonly spi1 = new Spi(this)
  readonly i2s: I2s = new I2s(this, {
    load: (addr) => (this.memory(addr) === this.memories[0] && !(addr & 3) ? this.memories[0].view.getInt32(addr - DRAM, true) : null),
    store: (addr, v) => {
      if (this.memory(addr) !== this.memories[0] || addr & 3) return false
      this.memories[0].view.setInt32(addr - DRAM, v, true)
      this.epoch++
      return true
    },
  })
  readonly edges: PinEdge[] = []
  private ownSeed = RANDOM_SEED
  private seed = RANDOM_SEED
  private startLag = 0
  private efuse = efuseOf(DEFAULT_MAC)
  readonly unmodelled = new Map<number, { reads: number; writes: number }>()
  readonly limitations = new Map<string, number>()
  readonly analogRegisters = new Map<string, number>()
  readonly handlers = new Map<number, { fn: number; arg: number }>()
  firmware: Firmware | null = null
  serial = ""
  putc = 0
  consoleUart = 0
  cpuFrequency = 80
  resetReason: number = RESET.POWER_ON
  bootMode: number | null = null
  resets = 0
  private held = true
  private restartWith: number | null = null
  stop = false
  private target: LxDebugTarget | null = null
  idleCallback: { fn: number; arg: number } | null = null
  analogVolts = 0
  sleepCycles = 0

  private readonly memories: Memory[]
  private readonly regs = new Map<number, number>()
  private readonly hooks: (RomCall | undefined)[] = new Array(ROM_SIZE)
  private readonly symbols = new Map<string, number>()
  private readonly tasks = new Map<number, Task>()
  private readonly frames: RomFrame[] = []
  private latched = 0
  private nmiPending = false
  private nextEvent = 0
  private until = 0
  private busyFor = 0
  private ccompareAt = NEVER
  private double = false
  private baseCycles = 0
  private baseApb = 0
  private idled = false
  private resuming = false
  private epoch = 0
  readonly idle: IdleLoop
  undisturbed = 0
  private shown = 0
  private bootAt = NEVER
  private readonly inputs: { pin: number; level: boolean; at: number }[] = []

  constructor(flash: EspFlash = ESP8266EX.flash) {
    this.chipFlash = flash
    this.flash = new Uint8Array(flash.bytes)
    const mappedFlash = this.flash.subarray(0, FLASH_WINDOW)
    const memory = (bytes: Uint8Array, base: number, byteAccess: boolean, readonly = false): Memory => ({ bytes, view: new DataView(bytes.buffer, bytes.byteOffset, bytes.length), base, byteAccess, readonly })
    this.memories = [memory(this.dram, DRAM, true), memory(mappedFlash, FLASH, false, true), memory(this.iram, IRAM, false), memory(this.rtcMemory, RTC_MEM, false)]
    this.cpu.memory = {
      dram: new Int32Array(this.dram.buffer),
      dram16: new Uint16Array(this.dram.buffer),
      dram8: this.dram,
      iram: new Int32Array(this.iram.buffer),
      flash: new Int32Array(this.flash.buffer, 0, mappedFlash.length / 4),
    }
    this.idle = new IdleLoop(this.cpu, this.cpu.memory.dram, {
      epoch: () => this.epoch,
      romState: () => this.romState(),
      romArguments: (pc) => PURE_ROM.get(pc),
      romArithmetic: (pc) => ROM_ARITHMETIC.get(pc),
      millis: () => this.symbols.get("millis"),
      systemTime: () => this.symbols.get("system_get_time"),
      cycleAtMicros: (us) => Math.ceil(this.cycleOf((us * APB_HZ) / 1e6)),
      micros: () => Math.floor(this.time * 1e6),
    })
    this.gpio.alternate = (pin, fn) => this.alternate(pin, fn)
    this.gpio.onDrive = (pin, drive) => this.edges.push({ pin, drive, time: this.edgeTime })
    this.gpio.stream = this.i2s
    this.i2s.onSignal = (signals, at) => this.gpio.streamed(signals, at)
    this.gpio.onLevel = (pin, level) => {
      if (pin === 12) this.i2s.input(level)
      if (pin === (this.swapped ? 13 : 3)) this.uarts[0].setRx(level, this.apb)
    }
    this.wdt.onInterrupt = () => this.timerEnabled(0) && this.latch(INT.WDT)
    this.mac.onInterrupt = () => this.levelChanged()
    this.wifi.raise = (bits) => this.mac.raise(bits)
    this.wifi.raised = () => this.mac.raised
    this.wifi.passwordOf = (ssid) => this.stationPassword(ssid)
    this.wifi.ownPasswordOf = (ssid) => this.hotspotPassword(ssid)
    this.rtc.onDeepSleep = () => this.powerDown()
    this.rtc.onWake = () => {
      if (this.rtc.deepSleep) this.gpio.sleep("low")
    }
    this.wdt.onReset = () => this.requestRestart(RESET.WATCHDOG)
    this.uarts[0].onByte = (b) => void (this.serial += String.fromCharCode(b))
    this.spi0.flashId = flash.id
    this.spi1.sample = () => this.gpio.input(12)
    this.spi1.csRouted = () => this.gpio.func(14) === 2 && this.gpio.func(15) === 2
  }

  get hz() {
    return this.double ? 160e6 : 80e6
  }
  get apb() {
    const cycles = this.cpu.cycles - this.baseCycles
    return this.baseApb + (this.double ? cycles / 2 : cycles)
  }
  get time() {
    return this.apb / APB_HZ
  }
  get edgeTime() {
    const at = this.gpio.edgeAt
    return at === null ? this.time : Math.max(at / APB_HZ, this.shown)
  }
  private cycleOf(apb: number) {
    const d = apb - this.baseApb
    return this.baseCycles + (this.double ? d * 2 : d)
  }

  private stationPassword(ssid: Uint8Array): string {
    const bytes = this.dram
    const sizes = new Int32Array(bytes.buffer)
    for (let word = 0; word * 4 + 4 + STATION_NAME + STATION_PASSWORD <= bytes.length; word++) {
      const at = word * 4 + 4
      if (sizes[word] !== ssid.length || ssid.some((v, i) => bytes[at + i] !== v)) continue
      const secret = this.secretAt(at + STATION_NAME)
      if (secret) return secret
    }
    return ""
  }
  private hotspotPassword(ssid: Uint8Array): string {
    const bytes = this.dram
    const sizes = new Int32Array(bytes.buffer)
    for (let at = 0; at + HOTSPOT_PASSWORD + 4 <= bytes.length; at += 4) {
      if (sizes[(at + STATION_NAME) >> 2] !== ssid.length || ssid.some((v, i) => bytes[at + i] !== v)) continue
      const pointer = sizes[(at + HOTSPOT_PASSWORD) >> 2] - DRAM
      if (pointer < 0 || pointer + STATION_PASSWORD > bytes.length) continue
      const secret = this.secretAt(pointer)
      if (secret) return secret
    }
    return ""
  }
  private secretAt(at: number): string {
    const bytes = this.dram
    let n = 0
    while (n < STATION_PASSWORD && bytes[at + n] >= 32 && bytes[at + n] < 127) n++
    return n >= 8 && n < STATION_PASSWORD && bytes[at + n] === 0 ? new TextDecoder().decode(bytes.subarray(at, at + n)) : ""
  }
  private cycleReaching(time: number) {
    const cycle = Math.ceil(this.cycleOf(time * APB_HZ))
    const d = cycle - this.baseCycles
    return (this.baseApb + (this.double ? d / 2 : d)) / APB_HZ < time ? cycle + 1 : cycle
  }

  attachImage(image: ArrayBuffer, name: string) {
    if (this.firmware?.format !== "elf") return
    this.firmware = parseFirmware(image, name, [EM_XTENSA])
    this.cpu.dbg?.onImage(this.firmware)
  }

  load(image: ArrayBuffer, name = "firmware.elf") {
    const elf = new DataView(image).byteLength >= 4 && new DataView(image).getUint32(0) === ELF_MAGIC
    const bin = elf ? null : parseFlashImage(image)
    const fw = bin ?? parseFirmware(image, name, [EM_XTENSA])
    if (bin && bin.flash.length > this.flash.length) throw new Error(`the image is larger than the ${this.flash.length >> 20} MB flash`)
    if (fw.entry === null) throw new Error("the image has no entry point")
    for (const { addr, data } of fw.segments) {
      const m = this.memory(addr, true)
      if (!m || addr + data.length > m.base + m.bytes.length) throw new Error(`segment outside memory: 0x${addr.toString(16)}`)
    }
    const end = Math.max(0, ...fw.segments.filter((s) => s.addr >= FLASH).map((s) => s.addr + s.data.length - FLASH))
    if (end > this.flash.length) throw new Error(`the program ends at ${Math.ceil(end / 1024)} KB, past the ${this.flash.length >> 20} MB flash of this board`)
    this.firmware = fw
    this.cpu.dbg?.onLoad(fw)
    this.symbols.clear()
    for (const s of fw.symbols) this.symbols.set(s.name, s.value)
    const app = bin ? null : appImageOf(fw, this.chipFlash.header)
    if (app && APP_OFFSET + app.length > this.flash.length) throw new Error(`the image is larger than the ${this.flash.length >> 20} MB flash`)
    this.flash.fill(0xff)
    this.flash.set(bin?.flash ?? this.chipFlash.header)
    if (app) this.flash.set(app, APP_OFFSET)
    this.reset()
  }
  reset(reason: number = RESET.POWER_ON) {
    if (!this.firmware) return
    if (reason === RESET.EXTERNAL && (this.rtc.deepSleep || (this.held && this.resetReason === RESET.DEEP_SLEEP))) reason = RESET.DEEP_SLEEP
    this.cpu.cycles = 0
    this.shown = 0
    this.cpu.instructions = 0
    this.baseCycles = 0
    this.baseApb = 0
    this.double = false
    this.resets = 0
    this.sleepCycles = 0
    this.serial = ""
    this.edges.length = 0
    this.inputs.length = 0
    this.unmodelled.clear()
    this.limitations.clear()
    if (reason === RESET.POWER_ON) this.rtcMemory.fill(0)
    this.rtc.reset()
    this.seed = this.ownSeed
    this.start(reason)
  }
  setMac(mac: readonly number[]) {
    this.efuse = efuseOf(mac)
    const own = mac.reduce((h, v) => Math.imul(h ^ v, 0x01000193), 0x811c9dc5)
    this.seed = this.ownSeed = own ^ RANDOM_SEED || RANDOM_SEED
    this.startLag = ((Math.imul(own, 0x9e3779b1) >>> 0) / 2 ** 32) * START_SPREAD
  }
  requestStop() {
    this.stop = true
    this.cpu.limit = 0
  }
  get radioOn() {
    return !this.held && this.wifi.listening
  }
  private powerDown() {
    this.held = true
    this.ccompareAt = NEVER
    for (const p of [this.mac, this.wifi, this.wdt, this.frc1, this.frc2, this.i2s]) p.reset()
    this.gpio.sleep("high")
  }
  requestRestart(reason: number) {
    this.epoch++
    this.restartWith = reason
    this.cpu.waiting = true
  }
  restart(reason: number) {
    this.restartWith = null
    this.setDouble(false)
    this.resets++
    this.start(reason)
  }
  private start(reason: number) {
    const fw = this.firmware!
    this.idle.reset()
    this.cpu.reset()
    this.cpu.cacheEnabled = true
    this.dram.fill(0)
    this.iram.fill(0)
    this.regs.clear()
    this.tasks.clear()
    this.frames.length = 0
    this.handlers.clear()
    this.analogRegisters.clear()
    this.putc = 0
    this.consoleUart = 0
    this.cpuFrequency = 80
    this.resetReason = reason
    this.idleCallback = null
    this.latched = 0
    this.nmiPending = false
    this.ccompareAt = NEVER
    this.idled = false
    this.resuming = false
    this.busyFor = 0
    this.rtc.reset(reason === RESET.POWER_ON)
    this.wdt.reset()
    this.mac.reset()
    this.wifi.reset()
    this.frc1.reset()
    this.frc2.reset()
    for (const p of this.uarts) p.reset()
    this.spi0.reset()
    this.spi1.reset()
    this.i2s.reset()
    this.gpio.reset()
    this.place(fw)
    this.installRom(fw)
    this.cpu.invalidate()
    this.cpu.a[1] = STACK_TOP
    this.cpu.skipTo = null
    this.cpu.dbg?.onReset()
    this.bootMode = null
    this.held = true
    this.bootAt = this.apb + STRAP_DELAY * APB_HZ
    this.reschedule()
  }
  private boot() {
    if (this.bootMode === null) {
      this.bootMode = (this.gpio.input(15) ? 4 : 0) | (this.gpio.input(0) ? 2 : 0) | (this.gpio.input(2) ? 1 : 0)
      this.uarts[0].write(0x14, Math.round(APB_HZ / BOOT_BAUD))
      const banner = `\r\n ets Jan  8 2013,rst cause:${this.resetReason}, boot mode:(${this.bootMode},6)\r\n\r\n${this.bootMode === BOOT_FLASH ? "" : this.bootMode === BOOT_UART ? "" : "waiting for host\r\n"}`
      for (const c of banner) this.uarts[0].send(c.charCodeAt(0))
      this.bootAt = this.bootMode === BOOT_FLASH ? this.apb + ((banner.length * 10) / BOOT_BAUD + this.startLag) * APB_HZ : NEVER
      return
    }
    const update = stagedUpdate(this.flash, this.rtcMemory.subarray(BOOT_COMMAND))
    if (update) {
      for (const c of update.log) this.uarts[0].send(c.charCodeAt(0))
      if (update.firmware) this.adopt(update.firmware)
      this.bootAt = this.apb + (update.seconds + (update.log.length * 10) / BOOT_BAUD) * APB_HZ
      return
    }
    this.bootAt = NEVER
    this.cpu.pc = this.firmware!.entry!
    this.held = false
    this.cpu.attention = true
  }
  private adopt(fw: Firmware) {
    this.firmware = fw
    this.cpu.dbg?.onLoad(fw)
    this.symbols.clear()
    this.dram.fill(0)
    this.iram.fill(0)
    this.place(fw)
    this.installRom(fw)
    this.cpu.invalidate()
  }
  private place(fw: Firmware) {
    for (const { addr, data } of fw.segments) if (addr < FLASH) this.memory(addr)!.bytes.set(data, addr - this.memory(addr)!.base)
  }
  setPadAt(pin: number, level: boolean, time: number) {
    const at = time * APB_HZ
    this.epoch++
    if (at <= this.apb) return this.gpio.setExternal(pin, level, undefined)
    let i = this.inputs.length
    while (i > 0 && this.inputs[i - 1].at > at) i--
    this.inputs.splice(i, 0, { pin, level, at })
    this.reschedule()
  }
  private installRom(fw: Firmware) {
    const { byName, byAddress } = createRom(this)
    this.hooks.fill(undefined)
    this.cpu.onEntry.clear()
    for (const [name, addr] of Object.entries(ROM_ADDRESSES)) this.hooks[addr - ROM_BASE] = byName[name]
    for (const s of fw.symbols) {
      if (s.name === "system_get_vdd33" && s.type === "func" && s.value) this.cpu.onEntry.set(s.value, () => this.unsupported("ADC_VCC supply measurement"))
      const call = byName[s.name]
      if (call && s.value >= ROM_BASE && s.value < ROM_BASE + ROM_SIZE) this.hooks[s.value - ROM_BASE] = call
    }
    for (const [addr, call] of byAddress) this.hooks[addr - ROM_BASE] = call
    this.hooks[TRAP - ROM_BASE] = () => this.resume()
    this.hooks[WAIT - ROM_BASE] = () => {}
    for (let n = 0; n < 64; n++) {
      this.write(ROM.excTable + n * 4, ROM.unhandled, 4)
      this.write(ROM.cTable + n * 4, ROM.pNone, 4)
    }
    this.write(ROM.excTable + CAUSE.LEVEL1 * 4, ROM.l1int, 4)
    this.write(ROM.excTable + CAUSE.LOAD_STORE * 4, ROM.cause3, 4)
    for (let i = 0; i < ROM.phyEntries; i++) this.write(ROM.phyTable + i * 4, ROM.phyStubs + i * 4, 4)
    for (const [at, text] of ROM_TEXTS) [...text].forEach((c, i) => this.write(at + i, c.charCodeAt(0), 1))
    AES_TABLE.forEach((v, i) => this.write(ROM.aesTable + i * 4, v, 4))
    AES_ROUNDS.forEach((v, i) => this.write(ROM.aesRounds + i, v, 1))
    this.write(ROM.flashchip, ROM.flashchipData, 4)
    ;[this.chipFlash.id, this.chipFlash.bytes, 0x10000, 0x1000, 0x100, 0xffff].forEach((v, i) => this.write(ROM.flashchipData + i * 4, v, 4))
  }

  private romState() {
    return `${this.frames.length} ${this.idled} ${this.resuming} ${this.latched} ${this.cpuFrequency} ${[...this.tasks].map(([prio, t]) => `${prio}:${t.head}:${t.count}`).join(" ")}`
  }
  reschedule() {
    this.epoch++
    const apb = Math.min(this.bootAt, this.i2s?.expiry ?? NEVER, this.gpio?.sigma.expiry ?? NEVER, this.mac?.expiry ?? NEVER, this.wifi?.expiry ?? NEVER, this.wdt?.expiry ?? NEVER, this.inputs?.[0]?.at ?? NEVER, this.rtc?.expiry ?? NEVER, this.frc1?.expiry ?? NEVER, this.frc2?.expiry ?? NEVER, this.uarts?.[0].expiry ?? NEVER, this.uarts?.[1].expiry ?? NEVER, this.spi1?.expiry ?? NEVER, this.spi0?.expiry ?? NEVER)
    this.nextEvent = Math.min(apb === NEVER ? NEVER : Math.ceil(this.cycleOf(apb)), this.ccompareAt)
    this.cpu.limit = 0
  }
  private runEvents() {
    const now = this.apb
    while (this.inputs.length && this.inputs[0].at <= now) {
      const e = this.inputs.shift()!
      this.gpio.setExternal(e.pin, e.level, undefined)
    }
    if (this.bootAt <= now) this.boot()
    for (const p of [this.gpio.sigma, this.rtc, this.mac, this.wifi, this.wdt, this.frc1, this.frc2, ...this.uarts, this.spi0, this.spi1, this.i2s]) while (p.expiry <= now) p.expire()
    if (this.cpu.cycles >= this.ccompareAt) {
      this.ccompareAt += 2 ** 32
      this.latch(INT.CCOMPARE)
    }
    this.reschedule()
  }

  runUntil(end: number) {
    const c = this.cpu
    this.stop = false
    while (!c.halted && !this.stop) {
      const stop = this.cycleReaching(end)
      this.until = stop
      if (c.cycles >= stop) break
      try {
        if (this.restartWith !== null) this.restart(this.restartWith)
        if (c.cycles >= this.nextEvent) this.runEvents()
        if (c.dbg && this.checked(c.dbg)) {
          if (c.dbg.stop) break
          continue
        }
        if (c.attention && !this.held) this.checkInterrupts()
        if (this.restartWith !== null) continue
        if (c.waiting || this.held) {
          const to = Math.max(c.cycles, Math.min(this.nextEvent, stop))
          if (this.rtc.sleeping) this.sleepCycles += to - c.cycles
          c.cycles = to
          continue
        }
        if (c.pc >>> 16 === ROM_BASE >>> 16) this.callRom()
        else if (this.target && (this.target.dbgActive || c.stops?.has(c.pc))) c.step()
        else if (this.idle.recording) this.idle.run(Math.min(this.nextEvent, stop), ROM_BASE >>> 16)
        else c.runTo(Math.min(this.nextEvent, stop), ROM_BASE >>> 16)
      } catch (e) {
        if (c.dbg && e instanceof CpuHalt && e.reason === "bkpt") {
          c.pc = e.pc
          c.dbg.onBkpt(e.detail)
          continue
        }
        c.halted = e instanceof CpuHalt ? e : emulatorError(e, c.pc)
      }
    }
    this.shown = Math.min(end, this.time)
    return !c.halted && !c.dbg?.stop
  }

  private checked(dbg: CoreDebugger): boolean {
    const c = this.cpu
    const target = this.target!
    c.stepping = target.dbgActive
    if (dbg.stop) return true
    if (this.held || c.waiting || c.pc >>> 16 === ROM_BASE >>> 16) return false
    if (c.skipTo) {
      if (c.pc !== c.skipTo.pc || c.a[1] !== c.skipTo.sp) return false
      c.skipTo = null
    }
    if (!target.dbgActive && !c.stops?.has(c.pc)) return false
    const act = dbg.check()
    if (act === DBG_STEP_QUIET) {
      c.stepping = true
      c.step()
      return true
    }
    return act === DBG_STOP
  }
  get debugger(): CoreDebugger {
    const c = this.cpu
    if (!c.dbg) {
      this.target = new LxDebugTarget(c, (addr) => this.insnAt(addr), () => this.interruptDue())
      c.dbg = new CoreDebugger(this.target)
      c.dbg.onLoad(this.firmware)
    }
    return c.dbg
  }
  debug(cmd: CoreDebugCommand) {
    this.epoch++
    const d = this.debugger
    if (cmd.op === "breakpoints") d.setBreakpoints(cmd.list)
    else if (cmd.op === "catch") d.catchFaults = cmd.faults
    else {
      this.cpu.skipTo = null
      if (cmd.op === "resume") d.resume()
      else d.step(cmd.step)
    }
  }
  get debugStop(): DebugStop | null {
    return this.cpu.dbg?.stop ?? null
  }
  private insnAt(addr: number): Insn | null {
    const m = this.memory(addr)
    return m && !m.byteAccess && addr + 3 <= m.base + m.bytes.length ? decode(this.fetch(addr), addr) : null
  }
  private interruptDue() {
    const c = this.cpu
    if (this.nmiPending) return (c.ps & PS_INTLEVEL) < 3
    return c.intLevel === 0 && (this.interrupts() & c.sr[SR.INTENABLE] & IRQ_LEVEL1) !== 0
  }
  inspect(req: InspectRequest): InspectReply {
    const c = this.cpu
    const writeErrors = req.write?.length ? req.write.map((w) => this.applyWrite(w)).filter((e): e is string => e !== null) : undefined
    const regs: XtensaRegisters | null = req.regs
      ? { arch: "xtensa", r: Array.from(c.a, (v) => v >>> 0), pc: c.pc, sp: c.a[1] >>> 0, ps: c.ps, sar: c.sar, epc1: c.sr[SR.EPC1] >>> 0, cause: c.sr[SR.EXCCAUSE], vector: ((c.sr[SR.VECBASE] >>> 0) + (c.ps & PS_UM ? VEC_USER : VEC_KERNEL)) >>> 0, s: null, cycles: c.cycles, instructions: c.instructions, sleeping: c.waiting }
      : null
    return { regs, memory: (req.ranges ?? []).map((q) => this.peekRange(q.addr >>> 0, Math.max(0, Math.min(q.size, 1 << 20)))), stop: this.debugStop, time: this.time, halted: c.halted?.message ?? null, writeErrors }
  }
  private peekRange(addr: number, size: number): MemoryChunk {
    const bytes = new Uint8Array(size)
    const invalid: [number, number][] = []
    for (let i = 0; i < size; i++) {
      const v = this.peek(addr + i)
      if (v !== null) bytes[i] = v
      else if (invalid.at(-1)?.[1] === addr + i) invalid.at(-1)![1]++
      else invalid.push([addr + i, addr + i + 1])
    }
    return invalid.length ? { addr, bytes, invalid } : { addr, bytes }
  }
  private applyWrite(w: DebugWrite): string | null {
    this.epoch++
    const c = this.cpu
    if (w.kind === "register") {
      const n = /^a(\d{1,2})$/.exec(w.reg)
      if (n && Number(n[1]) < 16) c.a[Number(n[1])] = w.value
      else if (w.reg === "sar") c.sar = w.value & 63
      else if (w.reg === "ps") c.setPs(w.value)
      else if (w.reg === "pc") {
        c.pc = w.value >>> 0
        if (c.dbg?.stop) c.dbg.stop = { ...c.dbg.stop, pc: c.pc }
      } else return `${w.reg} is not a register of this core`
      return null
    }
    const m = this.memory(w.addr)
    const at = `0x${w.addr.toString(16)}`
    if (!m || w.addr + w.bytes.length > m.base + m.bytes.length) return `nothing answers at ${at}`
    if (m.readonly) return `${at} is in flash, which only a new build changes`
    m.bytes.set(w.bytes, w.addr - m.base)
    if (!m.byteAccess) c.invalidate()
    return null
  }

  private checkInterrupts() {
    const c = this.cpu
    c.attention = false
    if (this.nmiPending && (c.ps & PS_INTLEVEL) < 3) {
      this.nmiPending = false
      c.attention = true
      return c.nmi()
    }
    if (!(this.interrupts() & c.sr[SR.INTENABLE] & IRQ_LEVEL1)) return
    if (c.intLevel === 0) c.raise(CAUSE.LEVEL1)
  }
  interrupts() {
    let v = this.latched
    if (this.mac.pending) v |= 1 << INT.MAC
    if (this.gpio.pending) v |= 1 << INT.GPIO
    if (this.uarts[0].pending || this.uarts[1].pending) v |= 1 << INT.UART
    if (this.spi0.pending || this.spi1.pending || this.i2s.pending) v |= 1 << INT.SPI
    if (this.i2s.slc.pending) v |= 1 << INT.SLC
    if (this.frc1.status && this.frc1.levelType && this.timerEnabled(1)) v |= 1 << INT.FRC1
    return v
  }
  nextInterrupt() {
    return 31 - Math.clz32(this.interrupts() & this.cpu.sr[SR.INTENABLE] & IRQ_LEVEL1)
  }
  clearInterrupts(mask: number) {
    this.latched &= ~(mask & EDGE_INTERRUPTS)
  }
  setInterrupts(mask: number) {
    if (mask & (1 << INT.SOFT)) this.latch(INT.SOFT)
  }
  ccompareWritten(value: number, clearPending = true) {
    if (clearPending) this.latched &= ~(1 << INT.CCOMPARE)
    const ahead = (value - this.cpu.readSr(SR.CCOUNT)) >>> 0 || 2 ** 32
    this.ccompareAt = this.cpu.cycles + ahead
    this.reschedule()
  }
  maskIsr(set: number, clear: number) {
    this.cpu.writeSr(SR.INTENABLE, (this.cpu.sr[SR.INTENABLE] | set) & ~clear)
  }
  private latch(n: number) {
    this.epoch++
    this.latched |= 1 << n
    this.cpu.attention = true
    this.cpu.waiting = false
  }
  levelChanged() {
    this.epoch++
    this.cpu.attention = true
    this.cpu.waiting = false
  }
  private timerEnabled(bit: number) {
    return (((this.regs.get(0x3ff00004) ?? 0) >> bit) & 1) === 1
  }
  frc1Fired(level: boolean) {
    if (!this.timerEnabled(1)) return
    if (this.regs.get(0x3ff00000)! & 0xf) {
      this.nmiPending = true
      this.levelChanged()
    } else if (level) this.levelChanged()
    else this.latch(INT.FRC1)
  }
  frc2Fired() {
    if (this.timerEnabled(2)) this.latch(INT.FRC2)
  }

  private callRom() {
    const c = this.cpu
    if (c.pc === WAIT) return this.wait()
    if (c.pc === ROM_ADDRESSES.ets_post_rom && !this.target?.dbgActive && !c.stops?.size && !c.skipTo) this.idle.visit(this.nextEvent, Math.max(this.until, this.undisturbed > this.time ? this.cycleReaching(this.undisturbed) : 0))
    if (this.idle.recording) this.idle.rom(c.pc)
    const hook = this.hooks[c.pc - ROM_BASE]
    if (!hook) throw new CpuHalt("unimplemented", `ROM function ${this.nameAt(c.pc)}`, c.pc)
    const at = c.pc
    const ret = c.a[0] >>> 0
    c.cycles += 4
    let v: number | void | RomRoutine
    try {
      v = hook(c.a)
    } catch (e) {
      if (!(e instanceof LxException)) throw e
      c.pc = at
      return c.raise(e.cause, e.vaddr)
    }
    if (at === TRAP || this.restartWith !== null) return
    if (typeof v === "object") {
      this.frames.push({ routine: v, ret })
      return this.advance(0)
    }
    if (v !== undefined) c.a[2] = v
    c.jump(ret)
    const n = this.busyFor
    if (!n) return
    this.busyFor = 0
    if (!c.attention && c.cycles + n < Math.min(this.nextEvent, this.until)) {
      c.cycles += n
      return
    }
    c.a[10] = n
    c.a[11] = c.cycles
    c.pc = WAIT
  }
  busy(cycles: number) {
    this.busyFor = Math.min(Math.round(cycles), 0xffffffff)
  }
  private wait() {
    const c = this.cpu
    const left = (c.a[10] >>> 0) - ((c.cycles - c.a[11]) >>> 0)
    if (left <= 0) c.pc = c.a[0] >>> 0
    else c.cycles = Math.min(c.cycles + left, Math.max(c.cycles, Math.min(this.nextEvent, this.until)))
  }
  private advance(value: number) {
    const c = this.cpu
    const frame = this.frames.at(-1)!
    const step = frame.routine.next(value)
    if (!step.done) {
      if (!step.value.fn) throw new CpuHalt("fault", `ROM call through a null pointer (${this.nameAt(this.cpu.pc)}, interrupt handlers ${[...this.handlers].map(([n, h]) => `${n}:${h.fn.toString(16)}`).join(" ")})`, c.pc)
      step.value.args.forEach((v, i) => (c.a[2 + i] = v))
      c.a[0] = TRAP
      return c.jump(step.value.fn)
    }
    this.frames.splice(this.frames.indexOf(frame), 1)
    if (this.resuming) {
      this.resuming = false
      return
    }
    if (step.value !== undefined) c.a[2] = step.value
    c.jump(frame.ret)
  }
  private resume() {
    this.advance(this.cpu.a[2])
  }
  resumed() {
    this.resuming = true
  }

  *run(): RomRoutine {
    const c = this.cpu
    const sp = c.a[1]
    for (;;) {
      c.a[1] = sp
      const task = this.nextTask()
      if (task) {
        this.idled = false
        const event = task.queue + task.head * 8
        task.head = (task.head + 1) % task.length
        task.count--
        yield { fn: task.fn, args: [event] }
      } else if (this.idleCallback && !this.idled) {
        this.idled = true
        yield { fn: this.idleCallback.fn, args: [this.idleCallback.arg] }
      } else {
        this.idled = false
        c.setPs(c.ps & ~(PS_INTLEVEL | PS_EXCM))
        c.waiting = true
        yield { fn: TRAP, args: [] }
      }
    }
  }
  private nextTask() {
    let best = -1
    for (const [prio, t] of this.tasks) if (t.count && prio > best) best = prio
    return this.tasks.get(best)
  }
  createTask(fn: number, prio: number, queue: number, length: number) {
    this.tasks.set(prio, { fn, queue, length, head: 0, count: 0 })
  }
  post(prio: number, sig: number, par: number): number {
    const t = this.tasks.get(prio)
    if (!t || t.count >= t.length) return 1
    const at = t.queue + ((t.head + t.count++) % t.length) * 8
    if (this.idle.recording) {
      this.idle.wrote(at)
      this.idle.wrote(at + 4)
    }
    this.write(at, sig, 4)
    this.write(at + 4, par, 4)
    return 0
  }
  console(byte: number) {
    this.uarts[this.consoleUart].send(byte)
  }
  consoleBusy() {
    return this.uarts[this.consoleUart].busyFor() / APB_HZ
  }

  nameAt(addr: number) {
    return this.firmware?.symbols.find((s) => s.value === addr)?.name ?? `0x${addr.toString(16)}`
  }
  symbol(name: string) {
    return this.symbols.get(name)
  }

  get swapped() {
    return (this.regs.get(0x3ff00028)! & 4) !== 0
  }
  txUart(pin: number, fn = this.gpio.func(pin)) {
    if (pin === 2 && fn === 2) return this.uarts[1]
    if (this.swapped) return pin === 15 && fn === 4 ? this.uarts[0] : null
    return (pin === 1 && fn === 0) || (pin === 2 && fn === 4) ? this.uarts[0] : null
  }
  private alternate(pin: number, fn: number): { drive: PadDrive } | null {
    const level = (v: boolean) => ({ drive: (v ? "high" : "low") as PadDrive })
    const uart = this.txUart(pin, fn)
    if (uart) return level(uart.txLevel)
    if (fn === 2) {
      if (pin === 13) return level(this.spi1.mosi)
      if (pin === 14) return level(this.spi1.clk)
      if (pin === 15) return level(this.spi1.cs)
    }
    return null
  }
  padsChanged(mask: number) {
    this.gpio.refresh(mask)
  }

  setCache(enabled: boolean) {
    if (enabled === this.cpu.cacheEnabled) return
    this.cpu.cacheEnabled = enabled
    this.cpu.invalidate()
    this.epoch++
  }
  private memory(addr: number, loading = false): Memory | null {
    if (!loading && !this.cpu.cacheEnabled && addr >= FLASH && addr < FLASH + FLASH_WINDOW) return null
    for (const m of this.memories) if (addr >= m.base && addr < m.base + m.bytes.length) return m
    return null
  }
  fetch(addr: number): number {
    const m = this.memory(addr)
    if (!m || m.byteAccess) throw new LxException(CAUSE.FETCH, addr)
    const o = addr - m.base
    if (o + instructionLength(m.bytes[o]) > m.bytes.length) throw new LxException(CAUSE.FETCH, addr)
    return m.bytes[o] | (m.bytes[o + 1] << 8) | (m.bytes[o + 2] << 16)
  }
  read(addr: number, size: 1 | 2 | 4): number {
    const m = this.memory(addr)
    this.check(addr, size, m)
    if (!m) return this.readReg(addr)
    const o = addr - m.base
    return size === 4 ? m.view.getInt32(o, true) : size === 2 ? m.view.getUint16(o, true) : m.bytes[o]
  }
  write(addr: number, value: number, size: 1 | 2 | 4) {
    const m = this.memory(addr)
    this.check(addr, size, m)
    if (!m) return this.writeReg(addr, value)
    if (m.readonly) throw new LxException(CAUSE.STORE_PROHIBITED, addr)
    const o = addr - m.base
    if (size === 4) m.view.setInt32(o, value, true)
    else if (size === 2) m.view.setUint16(o, value, true)
    else m.bytes[o] = value
    if (m.base === IRAM) this.cpu.invalidate(addr)
  }
  private check(addr: number, size: number, m: Memory | null) {
    if (addr % size !== 0) throw new LxException(CAUSE.UNALIGNED, addr)
    if (size !== 4 && m && !m.byteAccess) throw new LxException(CAUSE.LOAD_STORE, addr)
  }
  peek(addr: number): number | null {
    const m = this.memory(addr)
    if (m) return m.bytes[addr - m.base]
    return addr >= REGISTERS && addr < REGISTERS_END ? (this.peekReg(addr & ~3) >>> ((addr & 3) * 8)) & 0xff : null
  }
  private peekReg(addr: number): number {
    const offset = addr & 0xff
    switch (addr >>> 8) {
      case 0x600000: return this.uarts[0].read(offset, false)
      case 0x60000f: return this.uarts[1].read(offset, false)
      case 0x600001: return this.spi1.read(offset)
      case 0x600002: return this.spi0.read(offset)
      case 0x600003: return offset === 0x6c || offset === 0x70 ? 0 : this.gpio.read(offset)
      case 0x600006: return offset < 0x20 ? this.frc1.read(offset) : this.frc2.read(offset - 0x20)
      case 0x600007: return this.gpio.readRtc(offset) ?? this.rtc.read(offset)
      case 0x600008: return offset === 0 ? (this.regs.get(addr) ?? 0) : this.gpio.readMux(offset)
      case 0x600009: return this.wdt.read(offset)
      case 0x60000b: return this.i2s.slc.read(offset)
      case 0x60000e: return this.i2s.read(offset, false)
    }
    return this.regs.get(addr) ?? 0
  }
  readByte(addr: number) {
    const m = this.memory(addr)
    if (!m) throw new LxException(CAUSE.LOAD_PROHIBITED, addr)
    return m.bytes[addr - m.base]
  }
  writeAnalog(register: string, v: number) {
    this.analogRegisters.set(register, v)
    if (register === AUDIO_CLOCK) this.i2s.clocked = (v & AUDIO_CLOCK_ON) !== 0
  }
  readFlash(offset: number) {
    return new DataView(this.flash.buffer).getInt32(offset % this.flash.length, true)
  }
  flashChanged() {
    this.cpu.invalidate()
  }

  private readReg(addr: number): number {
    if (unmapped(addr)) throw new LxException(CAUSE.LOAD_PROHIBITED, addr)
    if (addr >>> 13 === WDEV >>> 13) {
      const v = this.mac.read(addr - WDEV) ?? this.wifi.read(addr - WDEV)
      if (v !== null) return v
    }
    const block = addr >>> 8
    const offset = addr & 0xff
    switch (block) {
      case 0x600000: return this.uarts[0].read(offset, true)
      case 0x60000f: return this.uarts[1].read(offset, true)
      case 0x600001: return this.spi1.read(offset)
      case 0x600002: return this.spi0.read(offset)
      case 0x60000b: return this.i2s.slc.read(offset)
      case 0x60000e: return this.i2s.read(offset)
      case 0x600003: return offset === 0x6c || offset === 0x70 ? this.rtc.readCalibration(offset === 0x70) : this.gpio.read(offset)
      case 0x60000d:
        if (offset >= 0x80 && offset < 0xa0) return sarWord(this.analogVolts)
        break
      case 0x600006: return offset < 0x20 ? this.frc1.read(offset) : this.frc2.read(offset - 0x20)
      case 0x600008: return offset === 0 ? (this.regs.get(addr) ?? 0) : this.gpio.readMux(offset)
      case 0x600009: return this.wdt.read(offset)
      case 0x600007: {
        const v = this.gpio.readRtc(offset)
        return v ?? this.rtc.read(offset)
      }
      case 0x3ff000: {
        if (offset in this.efuse) return this.efuse[offset]
        if (offset === 0x00 || offset === 0x04 || offset === 0x14 || offset === 0x28) return this.regs.get(addr) ?? 0
        if (offset === 0x20) return (this.spi0.pending ? 1 << 4 : 0) | (this.spi1.pending ? 1 << 7 : 0) | (this.i2s.pending ? 1 << 9 : 0)
        break
      }
      case 0x3ff200:
        if (offset === 0x20) return (this.uarts[0].pending ? 1 : 0) | (this.uarts[1].pending ? 4 : 0)
        break
      case 0x3ff20e:
        if (offset === 0x44) return this.random()
        break
      case 0x3ff20c:
        if (offset === 0) return Math.floor(this.time * 1e6) | 0
        break
    }
    this.note(addr).reads++
    return this.regs.get(addr) ?? 0
  }
  private writeReg(addr: number, v: number) {
    if (unmapped(addr)) throw new LxException(CAUSE.STORE_PROHIBITED, addr)
    if (addr >>> 13 === WDEV >>> 13 && (this.mac.write(addr - WDEV, v) || this.wifi.write(addr - WDEV, v))) return
    const block = addr >>> 8
    const offset = addr & 0xff
    switch (block) {
      case 0x600000: return this.uarts[0].write(offset, v)
      case 0x60000f: return this.uarts[1].write(offset, v)
      case 0x600001: return this.spi1.write(offset, v)
      case 0x600002: return this.spi0.write(offset, v)
      case 0x60000b: return this.i2s.slc.write(offset, v)
      case 0x60000e: return this.i2s.write(offset, v)
      case 0x600003: return offset === 0x6c ? this.rtc.writeCalibration(v) : this.gpio.write(offset, v)
      case 0x600006: return offset < 0x20 ? this.frc1.write(offset, v) : this.frc2.write(offset - 0x20, v)
      case 0x600008:
        this.regs.set(addr, v)
        return this.gpio.writeMux(offset, v)
      case 0x600009: return this.wdt.write(offset, v)
      case 0x600007:
        if (!this.gpio.writeRtc(offset, v)) this.rtc.write(offset, v)
        return
      case 0x3ff000:
        if (offset === 0x14) {
          if (this.regs.get(addr) === v) return
          this.setDouble((v & 1) !== 0)
        }
        if (offset === 0x00 || offset === 0x04 || offset === 0x14 || offset === 0x28) {
          this.regs.set(addr, v)
          if (offset === 0x28) this.gpio.refresh()
          this.levelChanged()
          return
        }
        break
    }
    this.note(addr).writes++
    this.regs.set(addr, addr === NOISE_FLOOR ? v & ~NOISE_FLOOR_BUSY : v)
  }
  private setDouble(on: boolean) {
    if (on === this.double) return
    this.baseApb = this.apb
    this.baseCycles = this.cpu.cycles
    this.double = on
    this.reschedule()
  }
  private random() {
    let x = this.seed ^ Math.imul(this.cpu.cycles | 0, 0x9e3779b1)
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    this.seed = x | 0 || RANDOM_SEED
    return this.seed
  }
  unsupported(block: string) {
    this.limitations.set(block, (this.limitations.get(block) ?? 0) + 1)
  }
  private note(addr: number) {
    let n = this.unmodelled.get(addr)
    if (!n) this.unmodelled.set(addr, (n = { reads: 0, writes: 0 }))
    return n
  }
}
