import { EM_ARM, type Firmware } from "../elf"
import type { CoreDebugCommand, DebugStop, DebugWrite, InspectReply, InspectRequest, MemoryChunk } from "@/debug/protocol"
import { CoreDebugger, DBG_STEP_QUIET, DBG_STOP } from "../debugger"
import { CpuHalt, EXC, emulatorError } from "../faults"
import { armRegisters, writeArmRegister } from "../arm-registers"
import { registersOf, RvDebugTarget, writeRegister } from "../riscv/debug"
import { UsbHost, type UsbCommand } from "@/usb/host"
import type { PadDrive } from "../periph/gpio"
import { CAUSE, RvCpu, RvTrap, type RvBus, type RvConfig, type RvSystem } from "../riscv/cpu"
import { DebugModule } from "../riscv/debug-module"
import type { RvInsn } from "../riscv/decode"
import { DEBUG_CAUSE, HartDebug } from "../riscv/hart-debug"
import type { RvMemory } from "../riscv/jit"
import { HAZARD3_TIMING } from "../riscv/timing"
import { HALT } from "../v8m/debug"
import { BusFault as NoAnswer } from "../bus"
import { DebugBus } from "./debug/debug-bus"
import { BusFault, type Downstream } from "./debug/mem-ap"
import { SerialWire, SWDIO } from "./debug/serial-wire"
import { SwDp } from "./debug/sw-dp"
import { ArmCore, noAnswer, type ArmHost } from "./arm/core"
import { type Architecture, type BootImage, bootImage, parseImage } from "./image"
import { InterruptController } from "./interrupts"
import { Adc } from "./periph/adc"
import { Clocks } from "./periph/clocks"
import { Dma, type DmaBus } from "./periph/dma"
import { FUNC, Gpio, type PinOutput } from "./periph/gpio"
import type { RadioPins } from "./chip"
import { RadioLink } from "./radio"
import { Hstx } from "./periph/hstx"
import { I2c, i2cPin } from "./periph/i2c"
import { Pio } from "./periph/pio"
import { PowerManager, RESET_CAUSE } from "./periph/power"
import { Pwm, sliceOf } from "./periph/pwm"
import { Sha256, Trng } from "./periph/security"
import { Sio } from "./periph/sio"
import { Spi, spiPin } from "./periph/spi"
import { TICK, Ticks } from "./periph/ticks"
import { Timer } from "./periph/timer"
import { Uart } from "./periph/uart"
import { Usb } from "./periph/usb"
import { Watchdog } from "./periph/watchdog"
import { ARM_DEAD, ARM_ENTRY, ARM_FLASH_SETUP, LEFT_IN_BOOT_RAM, Rom, ROM_END, ROM_ENTRY, type RomHost } from "./rom"
import { FLASH, IRQ, NEVER, PINS, type Peripheral, SRAM, SRAM_SIZE, type Soc, XOSC_HZ } from "./soc"

const MISA = 0x40901105
const SPREAD = 192
/** Control registers with a value of their own that never moves (RP2350 datasheet, table 388). */
const IDENTITY: Record<number, number> = { 0xf11: 0x493, 0xf12: 0x1b, 0xf13: 0x86fc4e3f | 0, 0xf15: 0, 0x310: 0, 0x30a: 0, 0x31a: 0 }
const EXCLUSIVE_GRACE = 64
const RESET_BITS = 0x1fffffff
const ALL_RESET = RESET_BITS
/** PSM WDSEL.PROC_COLD: the watchdog also resets what the debugger has set in the Arm cores (RP2350 boot ROM, varm_apis.c). */
const PROC_COLD = 1
const PPB = 0xe00
const DORMANT = 0x636f6d61
/** XOSC CTRL.ENABLE keeps its value when written with anything else (RP2350 datasheet, table 631). */
const XOSC_ENABLE = 0xfab
const XOSC_DISABLE = 0xd1e
const VECTOR = 0xb007c0d3 | 0
/** Registers whose bits a one clears: the set and clear aliases reach them as the plain write does, which the SDK relies on. */
const CLEARED_BY_ONE: Record<string, readonly number[]> = {
  USB: [0x50, 0x58, 0x64, 0x70],
  TIMER0: [0x3c], TIMER1: [0x3c],
  PWM: [0xf4],
  DMA: [0x400, 0x40c, 0x41c, 0x42c, 0x43c],
  IO_BANK0: [0x230, 0x234, 0x238, 0x23c],
  PIO0: [0x08, 0x30], PIO1: [0x08, 0x30], PIO2: [0x08, 0x30],
}
const EVENTS_AT_ONCE = 0x8000
const EVENT_LEAD = 1e-12
const BOOT_SECONDS = 5e-3
const DREQ = { SPI: 24, UART: 28, PWM_WRAP: 32, I2C: 44, ADC: 48, HSTX: 52, SHA256: 54 } as const
export const RESET = { POWER_ON: 1, RUN: 2, WATCHDOG: 3, SOFTWARE: 4, POWER_DOWN: 5, DEBUGGER: 6, RESCUE: 7 } as const
const TRIGGERS = 4
const CORESIGHT = 0x4014
const ARCHSEL = 0x158
const ROM_CALL_CYCLES = 20
const APB = 4
/** What the APB bridge adds to an access of one cycle (RP2350 datasheet, 2.1.4). */
const APB_WAITS = { read: 2, write: 3 } as const
const RESETS = ["adc", "busctrl", "dma", "hstx", "i2c0", "i2c1", "io_bank0", "io_qspi", "jtag", "pads_bank0", "pads_qspi", "pio0", "pio1", "pio2", "pll_sys", "pll_usb", "pwm", "sha256", "spi0", "spi1", "syscfg", "sysinfo", "tbman", "timer0", "timer1", "trng", "uart0", "uart1", "usbctrl"]

type Block = { read: (offset: number) => number; write: (offset: number, value: number, raw: number) => void; name: string; peek?: (offset: number) => number }

export class Rp2350 implements RvBus, RvSystem, Soc, RomHost, DmaBus {
  readonly flash: Uint8Array
  readonly sram = new Uint8Array(SRAM_SIZE)
  private readonly ram: DataView
  private readonly rom: Rom
  readonly dm: DebugModule
  readonly debugBus: DebugBus
  readonly swDp: SwDp
  readonly serialWire: SerialWire
  private readonly code = new Uint8Array(SRAM_SIZE / 2 + 1)
  readonly cores: [RvCpu, RvCpu]
  private readonly arms: [ArmCore, ArmCore]
  /** The processor in each of the two sockets (RP2350 datasheet, 3.9). */
  readonly sockets: [RvCpu | ArmCore, RvCpu | ArmCore]
  /** ARCHSEL: a bit for each socket, set for RISC-V. */
  private archsel = 3
  private sampled = 3
  readonly controllers = [new InterruptController(), new InterruptController()] as const
  readonly clocks = new Clocks()
  readonly ticks: Ticks
  readonly gpio: Gpio
  readonly sio: Sio
  readonly timers: [Timer, Timer]
  readonly uarts: [Uart, Uart]
  readonly adc: Adc
  readonly pwm: Pwm
  readonly i2cs: [I2c, I2c]
  readonly spis: [Spi, Spi]
  readonly dma: Dma
  readonly pios: [Pio, Pio, Pio]
  readonly watchdog: Watchdog
  readonly trng: Trng
  readonly sha: Sha256
  readonly usb: Usb
  readonly usbHost: UsbHost
  readonly power: PowerManager
  readonly hstx: Hstx
  private readonly blocks = new Map<number, Block>()
  private readonly peripherals: Pick<Peripheral, "expiry" | "expire">[]
  private readonly plain = new Map<number, number>()
  readonly unmodelled = new Map<number, { reads: number; writes: number }>()
  readonly limitations = new Map<string, number>()
  firmware: Firmware | null = null
  problem: string | null = null
  halted: CpuHalt | null = null
  resetReason: number = RESET.POWER_ON
  resets = 0
  bootloader = false
  bootsel = false
  readonly bootRandom = [0x2545f491, 0x6c078965, 0x5d588b65, 0x9e3779b1]
  readonly chipId = [0x4d2c1a5e, 0x0b7f3d12] as [number, number]
  private inReset = ALL_RESET
  private baseTime = 0
  private baseCycles = 0
  private hz: number
  private now = 0
  private running = 0
  private nextEvent = 0
  private stopped = false
  private lead = 0
  private routed = false
  private dormant = false
  private crystalCount = 0
  private down = false
  private stale = true
  private bootAt = NEVER
  private restartAt = NEVER
  private restartReason: number = RESET.SOFTWARE
  private restartToLoader = false
  private readonly held = [true, true]
  private readonly busyUntil = [0, 0]
  private readonly unblocked = [false, false]
  private readonly blocked = [false, false]
  private launch: number[] = []
  private readonly inputs: { pin: number; level: boolean; at: number }[] = []

  readonly radio: RadioLink | null = null

  constructor(flashBytes = 0x400000, radio?: RadioPins) {
    this.flash = new Uint8Array(flashBytes)
    this.fitted = flashBytes
    this.ram = new DataView(this.sram.buffer)
    this.hz = this.clocks.hz("sys")
    this.ticks = new Ticks(() => this.time, this.clocks.hz("ref"))
    this.gpio = new Gpio(this)
    this.sio = new Sio(this, this.gpio, this.ticks)
    this.timers = [new Timer(this, this.ticks, TICK.TIMER0, IRQ.TIMER0), new Timer(this, this.ticks, TICK.TIMER1, IRQ.TIMER1)]
    this.uarts = [new Uart(this, IRQ.UART), new Uart(this, IRQ.UART + 1)]
    this.adc = new Adc(this)
    this.pwm = new Pwm(this)
    this.i2cs = [new I2c(this, IRQ.I2C), new I2c(this, IRQ.I2C + 1)]
    this.spis = [new Spi(this, IRQ.SPI), new Spi(this, IRQ.SPI + 1)]
    this.dma = new Dma(this, this)
    this.pios = [new Pio(this, IRQ.PIO), new Pio(this, IRQ.PIO + 2), new Pio(this, IRQ.PIO + 4)]
    this.watchdog = new Watchdog(this, this.ticks)
    this.trng = new Trng(this, () => this.random())
    this.sha = new Sha256(this)
    this.usb = new Usb(this)
    this.usbHost = new UsbHost(this.usb)
    this.power = new PowerManager(this)
    this.hstx = new Hstx(this)
    this.rom = new Rom(this)
    const memory: RvMemory = {
      fold: -1, ram: SRAM, ramBytes: SRAM_SIZE, flash: FLASH, flashBytes,
      ram8: this.sram, ram16: new Uint16Array(this.sram.buffer), ram32: new Int32Array(this.sram.buffer),
      flash8: this.flash, flash16: new Uint16Array(this.flash.buffer), flash32: new Int32Array(this.flash.buffer),
      code: this.code, rewritten: () => this.rewritten(),
    }
    const core = (hart: number) => new RvCpu({ isa: { bitmanip: true, zcmp: true }, timing: HAZARD3_TIMING, misa: MISA, hart, misaligned: false, resetVector: ROM_ENTRY } satisfies RvConfig, this, this, memory)
    this.cores = [core(0), core(1)]
    this.sockets = [this.cores[0], this.cores[1]]
    const host = this.armHost()
    this.arms = [new ArmCore(0, host), new ArmCore(1, host)]
    this.arms.forEach((c, n) => {
      c.onResetRequest = () => this.resetArm(n)
      c.onHalt = (reason) => this.haltArm(n, reason)
      c.debug.host = {
        halt: (reason) => this.whenDone(n, () => this.haltArm(n, reason)),
        resume: () => this.resumeArm(n),
        reset: () => this.whenDone(n, () => this.resetArm(n)),
        get lockedUp() {
          return c.lockup !== null
        },
        unmodelled: (what) => this.unsupported(what),
      }
    })
    for (const [n, c] of this.cores.entries()) {
      c.debug = new HartDebug(c, TRIGGERS)
      c.debug.onChange = () => this.debugChanged(n)
    }
    this.dm = this.debugModule()
    this.debugBus = this.accessPorts()
    this.swDp = this.debugPort()
    this.serialWire = new SerialWire(this.swDp, (n) => this.gpio.debugPad(n))
    this.peripherals = [this.sio, ...this.timers, ...this.uarts, this.adc, this.pwm, ...this.i2cs, ...this.spis, ...this.pios, this.dma, this.watchdog, this.trng, this.sha, this.usb, this.power, this.hstx, this.cable()]
    if (radio) this.peripherals.push((this.radio = new RadioLink(this, radio)))
    this.wire()
    this.ticks.onWrite = () => this.armTicks()
    this.clocks.beforeChange = () => {
      this.enter()
      for (const u of this.uarts) u.freeze()
    }
    this.clocks.onChange = () => this.clocksChanged()
    this.sio.onTimer = (n, on) => this.lineOf(n, "timer", on)
    this.sio.onSoftware = (n, on) => this.lineOf(n, "software", on)
    this.sio.softwareOf = (n) => this.controllers[n].software
    this.sio.onFifo = (n) => this.onFifo(n)
    this.gpio.alternate = (pin, f) => this.outputOf(pin, f)
    this.gpio.onLevel = (pin) => this.inputTo(pin)
    this.gpio.onFunction = () => (this.routed = false)
    this.gpio.onDebugPad = () => this.serialWire.refresh(this.time)
    this.uarts.forEach((u, n) => (u.onOutput = () => this.refreshFunction((p, f) => [`${n}tx`, `${n}rts`].includes(this.uartPin(p, f) ?? ""))))
    this.i2cs.forEach((u, n) => (u.onOutput = () => this.refreshFunction((p, f) => f === FUNC.I2C && i2cPin(p).unit === n)))
    this.spis.forEach((u, n) => {
      u.onOutput = () => this.refreshFunction((p, f) => f === FUNC.SPI && spiPin(p).unit === n)
      u.input = () => this.anyInput((p, f) => f === FUNC.SPI && spiPin(p).unit === n && spiPin(p).role === "rx")
      u.onUnsupported = (what) => this.unsupported(what)
    })
    this.pwm.onOutput = (n) => this.refreshFunction((p, f) => f === FUNC.PWM && sliceOf(p) === n)
    this.pwm.onWrap = (n) => this.dma.pulse(DREQ.PWM_WRAP + n)
    this.dma.onPace = (slices) => this.pwm.pace(slices)
    this.pios.forEach((p, n) => {
      p.onEnable = () => (this.routed = false)
      p.neighbours = { previous: this.pios[(n + 2) % 3], next: this.pios[(n + 1) % 3] }
      p.onOutput = (pins, base) => this.refreshFunction((pin, f) => f === FUNC.PIO0 + n && pin >= base && ((pins >>> (pin - base)) & 1) !== 0)
      p.levels = (base) => (base ? this.gpio.inputs >>> base : this.gpio.inputs)
    })
    this.usb.wakeHost = () => this.usbHost.wake(this.time)
    this.usb.onHostMode = () => this.unsupported("USB host mode")
    this.usbHost.onSchedule = () => this.reschedule()
    this.hstx.onUsed = () => this.unsupported("the HSTX output pins")
    this.power.pin = (pin) => pin < PINS && this.gpio.input(pin)
    this.power.onState = () => this.powerState()
    this.power.onWake = () => this.undormant()
    this.watchdog.onExpire = () => this.bite()
  }

  private wire() {
    const block = (base: number, name: string, read: Block["read"], write: Block["write"], peek?: Block["peek"]) => this.blocks.set(base >>> 0, { read, write, name, peek })
    const peripheral = (base: number, name: string, p: Pick<Peripheral, "read" | "write" | "peek">) => block(base, name, (o) => p.read(o), (o, v) => p.write(o, v), p.peek && ((o) => p.peek!(o)))
    const store = (base: number, name: string, initial: Record<number, number> = {}, fixed: Record<number, () => number> = {}) =>
      block(base, name, (o) => fixed[o]?.() ?? this.plain.get(base + o) ?? initial[o] ?? 0, (o, v) => void this.plain.set(base + o, v))
    block(0x40000000, "SYSINFO", (o) => (o === 0 ? 0x30004927 : o === 4 ? 1 : 0), () => {})
    block(0x40008000, "SYSCFG", (o) => (o === 0 ? this.debugging : o === 12 ? this.serialWire.readForce() : (this.plain.get(0x40008000 + o) ?? 0)), (o, v) => (o === 12 ? this.serialWire.writeForce(v, this.time) : void this.plain.set(0x40008000 + o, v)))
    peripheral(0x40010000, "CLOCKS", this.clocks)
    peripheral(0x40080000, "SPI0", this.spis[0])
    peripheral(0x40088000, "SPI1", this.spis[1])
    peripheral(0x40090000, "I2C0", this.i2cs[0])
    peripheral(0x40098000, "I2C1", this.i2cs[1])
    peripheral(0x400a0000, "ADC", this.adc)
    peripheral(0x400a8000, "PWM", this.pwm)
    peripheral(0x400d8000, "WATCHDOG", this.watchdog)
    peripheral(0x400f0000, "TRNG", this.trng)
    peripheral(0x400f8000, "SHA256", this.sha)
    peripheral(0x400c0000, "HSTX_CTRL", this.hstx)
    block(0x50600000, "HSTX_FIFO", (o) => this.hstx.readFifo(o), (o, v) => this.hstx.writeFifo(o, v))
    peripheral(0x50110000, "USB", this.usb)
    block(0x50100000, "USB_DPRAM", (o) => this.usb.readMemory(o), (o, v) => this.usb.writeMemory(o, v, 4))
    block(0x40100000, "POWMAN", (o) => this.power.read(o), (o, v, raw) => this.power.write(o, v, raw))
    block(0x40120000, "OTP", (o) => (o === ARCHSEL ? this.archsel : o === ARCHSEL + 4 ? this.sampled : (this.plain.get(0x40120000 + o) ?? 0)), (o, v) => {
      if (o === ARCHSEL) this.archsel = v & 3
      else if (o !== ARCHSEL + 4) this.plain.set(0x40120000 + o, v)
    })
    block(0x40130000, "OTP_DATA", (o) => this.otp(o >> 1) | (this.otp((o >> 1) + 1) << 16), () => {})
    peripheral(0x50000000, "DMA", this.dma)
    this.pios.forEach((p, n) => peripheral(0x50200000 + n * 0x100000, `PIO${n}`, p))
    block(0x40018000, "PSM", (o) => (o === 0xc ? 0x1ffffff & ~(this.plain.get(0x40018004) ?? 0) : (this.plain.get(0x40018000 + o) ?? 0)), (o, v) => {
      this.plain.set(0x40018000 + o, v)
      if (o === 4) this.powerCore1((v & (1 << 24)) === 0)
    })
    block(0x40020000, "RESETS", (o) => (o === 0 ? this.inReset : o === 8 ? ~this.inReset & RESET_BITS : (this.plain.get(0x40020000 + o) ?? 0)), (o, v) => (o === 0 ? this.setResets(v & RESET_BITS) : void this.plain.set(0x40020000 + o, v)))
    peripheral(0x40028000, "IO_BANK0", this.gpio)
    store(0x40030000, "IO_QSPI")
    block(0x40038000, "PADS_BANK0", (o) => this.gpio.readPad(o), (o, v) => this.gpio.writePad(o, v))
    store(0x40040000, "PADS_QSPI")
    block(0x40048000, "XOSC", (o) => (o === 0x10 ? (this.time < this.crystalCount ? 1 : 0) : o === 4 ? this.crystalStatus() : (this.plain.get(0x40048000 + o) ?? 0)), (o, v) => {
      this.plain.set(0x40048000 + o, v)
      if (o === 8 && v === DORMANT) return this.sleepDormant()
      if (o === 0x10) this.crystalCount = this.time + (v & 0xffff) / (this.clocks.crystal || XOSC_HZ)
      if (o !== 0) return
      const enable = (v >> 12) & 0xfff
      if (enable !== XOSC_ENABLE && enable !== XOSC_DISABLE) return
      this.clocks.xoscOn = enable === XOSC_ENABLE
      this.clocksChanged()
    })
    block(0x40050000, "PLL_SYS", (o) => this.clocks.readPll("sys", o), (o, v) => this.clocks.writePll("sys", o, v))
    block(0x40058000, "PLL_USB", (o) => this.clocks.readPll("usb", o), (o, v) => this.clocks.writePll("usb", o, v))
    store(0x40060000, "ACCESSCTRL")
    store(0x40068000, "BUSCTRL")
    peripheral(0x40070000, "UART0", this.uarts[0])
    peripheral(0x40078000, "UART1", this.uarts[1])
    peripheral(0x400b0000, "TIMER0", this.timers[0])
    peripheral(0x400b8000, "TIMER1", this.timers[1])
    store(0x400c8000, "XIP_CTRL", { 0: 0x83 }, { 8: () => 2 })
    store(0x400d0000, "QMI", { 0: 1 << 11, 0xc: 0x40000204 }, { 0: () => (this.plain.get(0x400d0000) ?? 0) | 0x10800 })
    block(0x400e0000, "BOOTRAM", (o) => this.readBootRam(o), (o, v) => {
      if (o === 0x808) this.bootLocks = v & 255
      else if (o >= 0x80c && o < 0x82c) this.bootLocks |= 1 << ((o - 0x80c) >> 2)
      else this.plain.set(0x400e0000 + o, v)
    }, (o) => (o >= 0x80c && o < 0x82c ? this.bootLocks & (1 << ((o - 0x80c) >> 2)) : this.readBootRam(o)))
    block(0x400e8000, "ROSC", (o) => (o === 0x1c ? 0x80001000 | 0 : o === 0x20 ? this.random() & 1 : o === 0xc ? this.random() : (this.plain.get(0x400e8000 + o) ?? (o === 0 ? 0xaa0 : 0))), (o, v) => {
      this.plain.set(0x400e8000 + o, v)
      if (o === 0x10 && v === DORMANT) this.sleepDormant()
    }, (o) => (o === 0x1c ? 0x80001000 | 0 : o === 0x20 ? this.seed & 1 : o === 0xc ? this.seed : (this.plain.get(0x400e8000 + o) ?? (o === 0 ? 0xaa0 : 0))))
    peripheral(0x40108000, "TICKS", this.ticks)
  }
  private crystalStatus() {
    const { xoscOn, crystal } = this.clocks
    if (xoscOn && !crystal) this.crystalMissed = true
    return xoscOn ? (crystal ? 0x80001000 | 0 : 0x1000) : 0
  }
  /** The program has asked for the crystal oscillator, and there is no crystal. */
  crystalMissed = false
  setCrystal(hz: number) {
    if (hz === this.clocks.crystal) return
    this.enter()
    this.clocks.crystal = hz
    this.clocksChanged()
    if (hz) this.crystalMissed = false
  }
  /** Bytes of program memory the chip has now. */
  fitted: number
  private bootLocks = 255
  private readBootRam(o: number) {
    if (o === 0x808) return this.bootLocks
    if (o === 0 && this.arm(this.running)) return this.plain.get(0x400e0000) ?? ARM_FLASH_SETUP
    if (o < 0x80c || o >= 0x82c) return this.plain.get(0x400e0000 + o) ?? LEFT_IN_BOOT_RAM[o] ?? 0
    const bit = 1 << ((o - 0x80c) >> 2)
    const free = this.bootLocks & bit
    this.bootLocks &= ~bit
    return free
  }
  private seed = 0x2545f491
  random() {
    this.seed ^= this.seed << 13
    this.seed ^= this.seed >>> 17
    this.seed ^= this.seed << 5
    return this.seed
  }

  get time() {
    return this.baseTime + (this.now - this.baseCycles) / this.hz + this.lead
  }
  get systemHz() {
    return this.hz
  }
  get peripheralHz() {
    return this.clocks.hz("peri")
  }
  get edgeTime() {
    return this.time
  }
  get cycle() {
    return this.now
  }
  timeAt(cycle: number) {
    return this.baseTime + (cycle - this.baseCycles) / this.hz
  }
  clock(name: "adc" | "usb" | "hstx" | "ref") {
    return this.clocks.hz(name)
  }
  private cycleOf(time: number) {
    return this.baseCycles + (time - this.baseTime) * this.hz
  }
  private cycleReaching(time: number) {
    const cycle = Math.ceil(this.cycleOf(time) - 1e-6)
    return this.baseTime + (cycle - this.baseCycles) / this.hz < time ? cycle + 1 : cycle
  }
  private clocksChanged() {
    this.enter()
    this.ticks.reference(this.clocks.hz("ref"))
    this.armTicks()
    for (const u of this.uarts) u.thaw()
    const hz = this.clocks.hz("sys") || 1
    if (hz !== this.hz) {
      this.pwm.hold()
      const now = this.time
      this.baseTime = now
      this.baseCycles = this.now
      this.hz = hz
      this.armTicks()
    }
    this.reschedule()
  }
  /** Brings the chip's clock to the core that is running, whose cycles are ahead of it inside a slice. */
  private enter() {
    if (!this.waits(this.running)) this.now = Math.max(this.now, this.sockets[this.running].cycles)
  }

  attachImage(image: ArrayBuffer, name: string) {
    if (this.firmware?.format !== "elf") return
    this.firmware = parseImage(image, name)
    for (const c of [...this.cores, ...this.arms]) c.dbg?.onImage(this.firmware)
  }
  load(image: ArrayBuffer, name = "firmware.elf") {
    const fw = parseImage(image, name)
    if (!fw.segments.some((s) => s.data.length)) throw new Error("the file has no program in it")
    this.erased = false
    this.flash.fill(0xff)
    let inFlash = false
    let used = 0
    for (const { addr, data } of fw.segments) {
      const at = addr >= SRAM ? addr - SRAM : addr - FLASH
      const into = addr >= SRAM ? this.sram : this.flash
      if (addr < FLASH || at + data.length > into.length) throw new Error(addr >= FLASH && addr < SRAM ? `the program does not fit the ${this.flash.length >> 20} MB flash` : `the program is built for another chip: it has a part at 0x${addr.toString(16)}, where the RP2350 has no memory`)
      if (into === this.flash) {
        inFlash = true
        this.flash.set(data, at)
        used = Math.max(used, at + data.length)
      }
    }
    this.inFlash = inFlash
    this.used = used
    if (!inFlash && fw.entry === null) throw new Error("the image has no entry point")
    this.firmware = fw
    for (const c of [...this.cores, ...this.arms]) c.dbg?.onLoad(fw)
    this.reset()
  }
  /** Nothing has been written to the flash: the chip runs its boot ROM all the same. */
  erased = false
  /** Starts the chip with an empty flash. */
  erase() {
    this.flash.fill(0xff)
    this.inFlash = this.erased = true
    this.used = 0
    this.firmware = { format: "bin", segments: [], entry: null, symbols: [] }
    for (const c of [...this.cores, ...this.arms]) c.dbg?.onLoad(this.firmware)
    this.reset()
  }
  private inFlash = true
  get runsFromFlash() {
    return this.inFlash
  }
  private used = 0

  reset(reason: number = RESET.POWER_ON) {
    if (!this.firmware) return
    this.now = this.baseCycles = this.baseTime = 0
    for (const c of this.cores) {
      c.cycles = 0
      c.instructions = 0
    }
    for (const c of this.arms) c.reset(0, 0)
    this.resets = 0
    this.inputs.length = 0
    this.unmodelled.clear()
    this.limitations.clear()
    this.start(reason)
  }
  private start(reason: number) {
    const now = this.time
    this.resetReason = reason
    this.halted = null
    this.problem = null
    this.crystalMissed = false
    this.restartAt = NEVER
    const chosen = this.plain.get(0x40018008) ?? 0
    const cold = reason === RESET.WATCHDOG ? (chosen & PROC_COLD) !== 0 : reason !== RESET.SOFTWARE
    this.plain.clear()
    if (reason === RESET.WATCHDOG) this.plain.set(0x40018008, chosen)
    this.clocks.reset()
    this.hz = this.clocks.hz("sys")
    this.baseTime = now
    this.baseCycles = this.now
    this.ticks.reset(this.clocks.hz("ref"))
    this.inReset = ALL_RESET
    this.gpio.isolate()
    for (const name of RESETS) this.resetBlock(name)
    this.sio.reset()
    for (const n of [0, 1]) {
      const c = this.cores[n]
      c.cycles = this.now
      c.reset()
      c.invalidate()
      c.waiting = true
      c.dbg?.onReset()
      this.controllers[n].reset()
      this.controllers[n].timer = this.controllers[n].software = false
      this.held[n] = true
      this.busyUntil[n] = 0
      this.unblocked[n] = this.blocked[n] = false
      this.arms[n].reset(this.now)
      if (cold) this.arms[n].debug.cold()
    }
    this.pauseTimers()
    this.watchdog.reset()
    this.rescued = reason === RESET.RESCUE
    this.serialWire.resetForce(now)
    if (reason === RESET.POWER_ON || reason === RESET.RUN) {
      this.resetHeld = false
      this.swDp.reset()
      this.debugBus.powerOn()
      this.serialWire.refresh(now)
    } else if (reason !== RESET.WATCHDOG && reason !== RESET.SOFTWARE) this.debugBus.reset()
    if (reason !== RESET.WATCHDOG && reason !== RESET.SOFTWARE && reason !== RESET.POWER_DOWN) this.power.reset()
    if (reason !== RESET.WATCHDOG && reason !== RESET.SOFTWARE) this.watchdog.clear()
    if (reason === RESET.POWER_ON) this.sram.fill(0)
    this.power.restarted({ [RESET.POWER_ON]: RESET_CAUSE.POWER_ON, [RESET.RUN]: RESET_CAUSE.RUN, [RESET.POWER_DOWN]: RESET_CAUSE.CORE_POWER, [RESET.DEBUGGER]: RESET_CAUSE.DEBUGGER, [RESET.RESCUE]: RESET_CAUSE.RESCUE }[reason] ?? RESET_CAUSE.WATCHDOG)
    if (reason !== RESET.WATCHDOG && reason !== RESET.SOFTWARE) this.archsel = -1
    this.dormant = this.down = false
    if (!this.inFlash) for (const { addr, data } of this.firmware!.segments) if (addr >= SRAM) this.sram.set(data, addr - SRAM)
    this.launch = []
    this.launchable = true
    this.seat()
    this.bootLocks = 255
    this.bootloader = false
    this.bootAt = NEVER
    if (!this.resetHeld) this.leaveReset()
    this.reschedule()
  }
  /** The cores begin at the boot ROM, unless the debugger holds or halts them there. */
  private leaveReset() {
    for (const n of [0, 1]) if (!this.dm.holds(n)) this.beginRom(n)
  }
  private beginRom(n: number) {
    if (n === 0) {
      if (this.rescued) this.problem = "a rescue reset stopped the chip in its boot ROM, where it waits for a debugger"
      else this.bootAt = this.time + BOOT_SECONDS
    }
    if (this.arm(n)?.debug.catchesReset) this.haltArm(n, HALT.VECTOR)
    this.dm.released(n)
    this.reschedule()
  }
  private resetHeld = false
  private rescued = false
  /** A reset of the whole chip by the debugger, for as long as it asks for one. */
  private debugReset(on: boolean, reason: number) {
    if (this.resetHeld === on) return
    this.resetHeld = on
    if (on) this.restartWith(reason)
    else if (this.restartAt === NEVER) this.leaveReset()
  }
  private boot() {
    this.bootAt = NEVER
    this.launch = []
    this.arms.forEach((c, n) => c.rcp.seed(this.bootRandom[2 * n], this.bootRandom[2 * n + 1]))
    if (this.bootsel || this.restartToLoader) {
      this.restartToLoader = false
      this.bootloader = true
      return
    }
    const vector = this.vector()
    if (!vector && this.inFlash && this.used > this.fitted) {
      this.problem = this.fitted ? `the program takes ${(this.used / 0x100000).toFixed(1)} MB, and the flash on the QSPI pins has ${this.fitted / 0x100000}` : "there is no flash on the QSPI pins to run a program from"
      this.bootloader = true
      return
    }
    const boot = vector ?? this.image()
    if (typeof boot === "string") {
      this.problem = this.erased ? null : boot
      this.bootloader = true
      return
    }
    this.setResets(this.inReset & ~((1 << 6) | (1 << 7) | (1 << 9) | (1 << 10)))
    this.release(0, boot.pc, boot.sp ?? SRAM + SRAM_SIZE, boot.vectors)
  }
  /** The program the boot ROM finds, in flash or in the SRAM it was loaded to, or why there is none. */
  private image(): BootImage | string {
    if (this.inFlash) return bootImage(this.flash, FLASH)
    const fw = this.firmware!
    const found = bootImage(this.sram, SRAM)
    if (typeof found !== "string") return found
    return { pc: fw.entry!, sp: null, vectors: fw.machine === EM_ARM ? SRAM : 0, architecture: fw.machine === EM_ARM ? "arm" : "riscv" }
  }
  /** Puts the processors ARCHSEL asks for in the sockets, Arm by default; the boot ROM changes both to what the program is for (RP2350 datasheet, 3.9 and 3.9.1). */
  private seat() {
    const boot = this.image()
    const wanted: Architecture | null = typeof boot === "string" ? null : boot.architecture
    const riscv = wanted === "riscv"
    const kept = this.archsel >= 0 && (wanted === null || this.vector(true) !== null || (this.archsel & 1) === (riscv ? 1 : 0))
    if (!kept) this.archsel = riscv ? 3 : 0
    this.sampled = this.archsel
    for (const n of [0, 1]) this.sockets[n] = (this.archsel >> n) & 1 ? this.cores[n] : this.arms[n]
    this.armTicks()
  }
  /** The Arm core in a socket, null while Hazard3 is in it. */
  arm(n: number): ArmCore | null {
    return this.sockets[n] === this.arms[n] ? this.arms[n] : null
  }
  private armTicks() {
    if (!this.arms) return
    for (const n of [0, 1]) {
      const rate = this.ticks.rateOf(TICK.PROC0 + n)
      this.arms[n].cpu.scs.setReference(rate ? this.hz / rate : Infinity)
    }
  }
  private armHost(): ArmHost {
    const refused = <T>(addr: number, write: boolean, size: 1 | 2 | 4, access: () => T): T => {
      try {
        return access()
      } catch (e) {
        throw e instanceof RvTrap ? noAnswer(addr, write, size) : e
      }
    }
    return {
      rom: this.rom.image,
      flash: this.flash,
      sram: this.sram,
      code: this.code,
      rewritten: () => this.rewritten(),
      codeInRam: () => this.arms.forEach((c) => c.guardCode()),
      readOther: (n, addr, size) => {
        if (addr >>> 28 === APB) this.arms[n].cycles += APB_WAITS.read
        this.enter()
        return refused(addr, false, size, () => this.readLanes(addr, size))
      },
      writeOther: (n, addr, value, size) => {
        if (addr >>> 28 === APB) this.arms[n].cycles += APB_WAITS.write
        this.enter()
        refused(addr, true, size, () => this.writeLanes(addr, value | 0, size))
      },
      peekOther: (addr) => this.peekRegister(addr),
      line: (n, line) => this.controllers[n].lines[line] !== 0,
      callRom: (n, pc) => this.callArmRom(n, pc),
      sendEvent: () => this.armEvent(),
      slept: () => this.reschedule(),
      seed: (n, low, high) => this.arms[n].rcp.seed(low, high),
      integrityFault: (n, what) => this.integrityFault(n, what),
      unmodelled: (what) => this.unsupported(what),
    }
  }
  /** SEV reaches both cores (RP2350 datasheet, 3.3). */
  private armEvent() {
    for (const n of [0, 1]) {
      if (!this.arm(n)) continue
      this.arms[n].cpu.eventRegister = true
      this.attend(n)
    }
  }
  /** A failed check of the redundancy coprocessor: an NMI on both Arm cores that stays until they are reset (RP2350 datasheet, 3.6.3.4). */
  private integrityFault(n: number, what: string) {
    this.problem = `core ${n} failed an integrity check at 0x${this.arms[n].pc.toString(16)}: ${what}. The redundancy coprocessor stops both Arm cores until a reset`
    for (const k of [0, 1]) {
      if (!this.arm(k)) continue
      this.arms[k].rcp.faulted = true
      this.arms[k].cpu.scs.setPending(EXC.NMI, true)
      this.attend(k)
    }
  }
  /** SYSRESETREQ resets the core that asks for it and nothing else (RP2350 datasheet, 3.7.5). */
  private resetArm(n: number) {
    this.holdCore(n, true)
    this.beginRom(n)
  }
  private callArmRom(n: number, pc: number) {
    const { cpu } = this.arms[n]
    this.enter()
    if (this.rom.restartsArm(pc)) {
      this.held[n] = true
      cpu.nextPc = cpu.pc
      cpu.stop = true
      if (n === 1) this.launch = []
      else this.bootAt = this.time + BOOT_SECONDS
      this.reschedule()
      return
    }
    if (pc === ARM_DEAD) {
      this.launchable = false
      this.held[n] = true
      cpu.nextPc = cpu.pc
      cpu.stop = true
      return
    }
    const call = this.rom.atArm(pc)
    if (!call) throw new CpuHalt("fault", `the program jumped to 0x${pc.toString(16)} in the boot ROM`, pc)
    const args = Int32Array.from(cpu.r.subarray(0, 4))
    const v = call(args)
    if (v !== undefined) cpu.r[0] = v
    cpu.cycles += ROM_CALL_CYCLES
    cpu.branchTo(cpu.r[14])
    cpu.stop = true
  }
  /** Core 1 waits in the boot ROM for a program, but not after it has come back from one. */
  private launchable = true
  /** Where the program asked the boot ROM to go after a reset it caused (RP2350 datasheet §5.2.4). */
  private vector(peek = false) {
    const from = this.resetReason === RESET.POWER_DOWN ? [8, 9, 10, 11].map((n) => this.power.scratch(n)) : this.resetReason === RESET.WATCHDOG ? [...this.watchdog.scratch.subarray(4)] : null
    if (!from || (from[0] | 0) !== VECTOR || (from[3] ^ -VECTOR) !== (from[1] | 0)) return null
    if (this.resetReason === RESET.WATCHDOG && !peek) this.watchdog.scratch[4] = 0
    return { pc: (from[3] & ~1) >>> 0, sp: from[2] >>> 0, vectors: 0, architecture: this.archsel & 1 ? "riscv" : "arm" } satisfies BootImage
  }
  private sleepDormant() {
    if (this.gpio.wakes) return
    this.dormant = true
    this.ticks.reference(0)
    this.sockets[0].limit = this.sockets[1].limit = 0
  }
  private undormant() {
    if (!this.dormant) return
    this.enter()
    this.dormant = false
    this.ticks.reference(this.clocks.hz("ref"))
    for (const c of this.sockets) c.cycles = Math.max(c.cycles, this.now)
    this.reschedule()
  }
  /** The watchdog has run out: it resets what PSM and RESETS choose in their WDSEL (RP2350 datasheet §12.9.4). */
  private bite() {
    if ((this.plain.get(0x40018008) ?? 0) & 0x1ffffff) return this.restartWith(RESET.WATCHDOG)
    this.setResets(this.inReset | ((this.plain.get(0x40020004) ?? 0) & RESET_BITS))
  }
  private powerState() {
    if (this.power.off) {
      this.down = true
      this.held[0] = this.held[1] = true
      this.sockets[0].limit = this.sockets[1].limit = 0
      if (this.power.lost & 2) this.sram.fill(0, 0, 0x40000)
      if (this.power.lost & 1) this.sram.fill(0, 0x40000)
    } else if (this.down) this.restartWith(RESET.POWER_DOWN)
  }
  /** What the chip is doing with its power. */
  get powerMode(): "run" | "sleep" | "dormant" | "off" {
    return this.down ? "off" : this.dormant ? "dormant" : this.waits(0) && this.waits(1) && !this.debugging ? "sleep" : "run"
  }
  /** The PC at the other end of the USB cable, as one more thing with its own events. */
  private cable(): Pick<Peripheral, "expiry" | "expire"> {
    const { usbHost: host } = this
    const now = () => this.time
    return {
      get expiry() {
        return host.due()
      },
      expire: () => {
        host.run(now())
        this.reschedule()
      },
    }
  }
  setVbus(on: boolean) {
    this.usb.setVbus(on)
  }
  usbCommand(cmd: UsbCommand) {
    this.usbHost.command(cmd, this.time)
    this.reschedule()
  }
  private release(n: number, pc: number, sp: number, vectors: number) {
    const arm = this.arm(n)
    if (arm) {
      arm.cycles = Math.max(arm.cycles, this.now)
      arm.start(vectors, pc, sp, n ? ARM_DEAD | 1 : 0xffffffff)
      this.held[n] = false
      if (arm.debug.single) this.haltArm(n, HALT.REQUEST)
      return this.attend(n)
    }
    const c = this.cores[n]
    c.pc = pc >>> 0
    c.x[2] = sp
    this.held[n] = false
    this.wakeCore(n)
    if (c.single) c.debug!.enter(DEBUG_CAUSE.STEP)
  }
  private powerCore1(on: boolean) {
    const c = this.cores[1]
    this.held[1] = this.launchable = true
    this.launch = []
    c.reset()
    c.waiting = true
    this.arms[1].reset(this.now)
    this.arms[1].rcp.seed(this.bootRandom[2], this.bootRandom[3])
    this.controllers[1].reset()
    this.debugChanged(1)
    if (!on) return
    this.sio.push(0, 0)
    this.beginRom(1)
  }
  /** The boot ROM's side of starting core 1 (RP2350 datasheet §5.3). */
  private onFifo(n: number) {
    this.unblock(n)
    if (n !== 1 || !this.held[1] || !this.launchable || this.sockets[1].parked) return
    const v = this.sio.pop(1)
    if (v === undefined) return
    const at = this.launch.length
    const expected = at < 2 ? v === 0 : at > 2 || v === 1
    this.launch = expected ? [...this.launch, v] : v === 0 ? [0] : []
    this.sio.push(0, v)
    this.armEvent()
    if (this.launch.length < 6) return
    const [, , , vectors, sp, pc] = this.launch
    this.launch = []
    this.cores[1].mtvec = vectors & ~2
    this.release(1, pc, sp, vectors >>> 0)
  }

  private setResets(v: number) {
    const entering = v & ~this.inReset
    this.inReset = v
    RESETS.forEach((name, n) => {
      if (entering & (1 << n)) this.resetBlock(name)
    })
    this.reschedule()
  }
  private resetBlock(name: string) {
    switch (name) {
      case "io_bank0": return this.gpio.resetBank()
      case "pads_bank0": return this.gpio.resetPads()
      case "timer0": return this.timers[0].reset()
      case "timer1": return this.timers[1].reset()
      case "uart0": return this.uarts[0].reset()
      case "uart1": return this.uarts[1].reset()
      case "adc": return this.adc.reset()
      case "pwm": return this.pwm.reset()
      case "i2c0": return this.i2cs[0].reset()
      case "i2c1": return this.i2cs[1].reset()
      case "spi0": return this.spis[0].reset()
      case "spi1": return this.spis[1].reset()
      case "dma": return this.dma.reset()
      case "pio0": return this.pios[0].reset()
      case "pio1": return this.pios[1].reset()
      case "pio2": return this.pios[2].reset()
      case "pll_sys": return this.clocks.resetPll("sys")
      case "pll_usb": return this.clocks.resetPll("usb")
      case "trng": return this.trng.reset()
      case "sha256": return this.sha.reset()
      case "usbctrl": return this.usb.reset()
      case "hstx": return this.hstx.reset()
      case "syscfg": return this.serialWire.resetForce(this.time)
    }
  }

  private outputOf(pin: number, f: number): PinOutput | null {
    if (f === FUNC.UART || f === FUNC.UART_AUX) {
      const role = this.uartPin(pin, f)
      if (role?.endsWith("tx")) return { level: this.uarts[Number(role[0])].out, enabled: true }
      return role?.endsWith("rts") ? { level: this.uarts[Number(role[0])].rts, enabled: true } : null
    }
    if (f === FUNC.PWM) return this.pwm.output(sliceOf(pin), pin & 1)
    if (f === FUNC.I2C) {
      const { unit, role } = i2cPin(pin)
      return { level: false, enabled: !this.i2cs[unit][role] }
    }
    if (f === FUNC.SPI) {
      const { unit, role } = spiPin(pin)
      const port = this.spis[unit]
      if (role === "rx") return null
      return role === "tx" ? { level: port.mosi, enabled: true } : { level: role === "sck" ? port.sck : port.cs, enabled: port.master }
    }
    if (f >= FUNC.PIO0 && f <= FUNC.PIO2) return this.pios[f - FUNC.PIO0].output(pin)
    return null
  }
  uartPin(pin: number, f: number): string | null {
    const unit = ((pin + 4) >> 3) & 1
    const role = pin & 3
    if (f === FUNC.UART) return `${unit}${["tx", "rx", "cts", "rts"][role]}`
    return f === FUNC.UART_AUX && role > 1 ? `${unit}${role === 2 ? "tx" : "rx"}` : null
  }
  private refreshFunction(match: (pin: number, f: number) => boolean) {
    let mask = 0
    for (let p = 0; p < 30; p++) if (match(p, this.gpio.func(p))) mask |= 1 << p
    if (mask) this.gpio.refresh(mask)
  }
  private inputTo(pin: number) {
    if (((this.gpio.inner | this.gpio.shifted) >>> pin) & 1 && this.pios.some((p) => p.busy)) return
    this.enter()
    this.feed(pin, this.gpio.func(pin))
    this.power.pins()
    if (this.dormant && this.gpio.wakes) this.undormant()
    for (const p of this.pios) p.inputsChanged()
  }
  private feed(pin: number, f: number) {
    const role = f === FUNC.UART || f === FUNC.UART_AUX ? this.uartPin(pin, f) : null
    if (role?.endsWith("rx")) this.uarts[Number(role[0])].setInput(this.anyInput((p, g) => this.uartPin(p, g) === role))
    if (role?.endsWith("cts")) this.uarts[Number(role[0])].setClearToSend(!this.anyInput((p, g) => this.uartPin(p, g) === role))
    if (f === FUNC.I2C) {
      const { unit } = i2cPin(pin)
      const line = (role: string) => this.allInputs((p, g) => g === FUNC.I2C && i2cPin(p).unit === unit && i2cPin(p).role === role)
      this.i2cs[unit].setLines(line("scl"), line("sda"))
    } else if (f === FUNC.PWM && pin & 1) this.pwm.setInput(sliceOf(pin), this.anyInput((p, g) => g === FUNC.PWM && p & 1 && sliceOf(p) === sliceOf(pin)))
    else if (f === FUNC.SPI && !this.spis[spiPin(pin).unit].master) {
      const { unit } = spiPin(pin)
      const line = (role: string) => this.anyInput((p, g) => g === FUNC.SPI && spiPin(p).unit === unit && spiPin(p).role === role)
      this.spis[unit].setLines(line("cs"), line("sck"), line("rx"))
    }
  }
  private anyInput(match: (pin: number, f: number) => unknown) {
    for (let p = 0; p < PINS; p++) if (match(p, this.gpio.func(p)) && this.gpio.input(p)) return true
    return false
  }
  private allInputs(match: (pin: number, f: number) => boolean) {
    let found = false
    for (let p = 0; p < PINS; p++) {
      if (!match(p, this.gpio.func(p))) continue
      if (!this.gpio.input(p)) return false
      found = true
    }
    return found
  }
  /** Tells the blocks which pins they are on after a change of function. */
  private route() {
    this.routed = true
    const watched = new Uint8Array(8)
    const heard = new Uint8Array(8)
    const listened = this.pios.some((p) => p.running) ? -1 : this.edgesHeard | this.gpio.listened
    for (let p = 0; p < PINS; p++) {
      const f = this.gpio.func(p)
      if (f === FUNC.PWM) {
        watched[sliceOf(p)] |= 1 << (p & 1)
        if ((listened >>> p) & 1) heard[sliceOf(p)] |= 1 << (p & 1)
      }
      this.feed(p, f)
    }
    watched.forEach((channels, n) => this.pwm.watch(n, channels, heard[n]))
  }
  private edgesHeard = 0
  /** The pins whose every edge the circuit needs; the others' fast PWM is given as a duty. */
  hear(pins: number) {
    this.edgesHeard = pins
    this.route()
  }
  /** The share of the time a pin driven too fast to follow is high, null for any other pin. */
  averageOf(pin: number) {
    if (this.gpio.func(pin) !== FUNC.PWM) return null
    const drive = this.gpio.drive[pin]
    return (drive === "high" || drive === "low") && this.pwm.averages(sliceOf(pin), pin & 1) ? this.pwm.share(sliceOf(pin), pin & 1) : null
  }
  requested(line: number) {
    if (line < DREQ.SPI) return this.pios[line >> 3].requested(line & 7)
    if (line < DREQ.UART) return this.spis[(line - DREQ.SPI) >> 1].requests[line & 1 ? "rx" : "tx"]
    if (line < DREQ.PWM_WRAP) return this.uarts[(line - DREQ.UART) >> 1].requests[line & 1 ? "rx" : "tx"]
    if (line === DREQ.HSTX) return this.hstx.request
    if (line >= DREQ.I2C && line < DREQ.ADC) return this.i2cs[(line - DREQ.I2C) >> 1].requests[line & 1 ? "rx" : "tx"]
    return line === DREQ.ADC ? this.adc.request : line === DREQ.SHA256 ? this.sha.request : false
  }
  dmaRead(addr: number, size: 1 | 2 | 4) {
    if (addr >>> 28 === 0xd) throw new RvTrap(CAUSE.LOAD, addr)
    return this.read(addr, size)
  }
  dmaWrite(addr: number, value: number, size: 1 | 2 | 4) {
    if (addr >>> 28 === 0xd || addr < SRAM) throw new RvTrap(CAUSE.STORE, addr)
    this.write(addr, value, size)
  }
  requestChanged() {
    this.dma?.poll()
  }

  interrupt(line: number, on: boolean, core?: number) {
    for (const n of core === undefined ? [0, 1] : [core]) {
      const { lines } = this.controllers[n]
      if (lines[line] === (on ? 1 : 0)) continue
      lines[line] = on ? 1 : 0
      if (!on) continue
      this.arm(n)?.raise(line)
      this.attend(n)
    }
  }
  private lineOf(n: number, which: "timer" | "software", on: boolean) {
    if (this.controllers[n][which] === on) return
    this.controllers[n][which] = on
    if (on) this.attend(n)
  }
  private attend(n: number) {
    const c = this.sockets[n]
    c.attention = true
    c.limit = 0
    this.sockets[n ^ 1].limit = 0
  }
  private waits(n: number) {
    return this.held[n] || this.dormant || this.sockets[n].waiting || this.sockets[n].parked
  }
  private wakeCore(n: number) {
    const c = this.cores[n]
    if (c.lockup) return
    this.enter()
    if (c.waiting) {
      c.waiting = false
      c.cycles = Math.max(c.cycles, this.now)
    }
    this.blocked[n] = false
    c.attention = true
    this.cores[n ^ 1].limit = 0
  }
  private unblock(n: number) {
    if (this.held[n] || this.arm(n)) return
    if (this.blocked[n]) this.wakeCore(n)
    else this.unblocked[n] = true
  }
  /** h3.block and h3.unblock; an unblock reaches the core that gives it too (RP2350 datasheet, 3.4). */
  hint(cpu: RvCpu, i: RvInsn) {
    const n = cpu.config.hart
    if (i.op === "h3.unblock") {
      this.unblock(n ^ 1)
      return this.unblock(n)
    }
    if (this.unblocked[n]) {
      this.unblocked[n] = false
      return
    }
    this.blocked[n] = true
    cpu.waiting = true
  }
  readCsr(n: number, cpu: RvCpu, operand: number) {
    const fixed = IDENTITY[n]
    if (fixed !== undefined || (n >= 0xb03 && n < 0xb20) || (n >= 0xb83 && n < 0xba0) || (n >= 0x323 && n < 0x340)) return fixed ?? 0
    return this.controllers[cpu.config.hart].read(n, cpu, operand)
  }
  writeCsr(n: number, v: number, cpu: RvCpu, operand: number) {
    if (IDENTITY[n] !== undefined || (n >= 0xb03 && n < 0xb20) || (n >= 0xb83 && n < 0xba0) || (n >= 0x323 && n < 0x340)) return true
    return this.controllers[cpu.config.hart].write(n, v, cpu, operand)
  }
  trapped(cpu: RvCpu) {
    this.controllers[cpu.config.hart].trapped(cpu)
  }
  returned(cpu: RvCpu) {
    this.controllers[cpu.config.hart].returned()
  }

  setPadAt(pin: number, level: boolean, time: number) {
    if (time <= this.time) return this.setInput(pin, level, time)
    let i = this.inputs.length
    while (i > 0 && this.inputs[i - 1].at > time) i--
    this.inputs.splice(i, 0, { pin, level, at: time })
    this.reschedule()
  }
  private setInput(pin: number, level: boolean, time: number) {
    if (pin < PINS) this.gpio.setExternal(pin, level, undefined)
    else this.serialWire.setPad(pin === SWDIO ? 1 : 0, level, time)
  }
  requestStop() {
    this.stopped = true
    for (const c of this.sockets) c.limit = 0
  }
  reschedule() {
    if (this.stale) return
    this.stale = true
    this.sockets[0].limit = this.sockets[1].limit = 0
  }
  private plan() {
    this.stale = false
    let at = Math.min(this.bootAt, this.restartAt, this.inputs.length ? this.inputs[0].at : NEVER)
    for (const p of this.peripherals) {
      const due = p.expiry
      if (due < at) at = due
    }
    this.nextEvent = Math.min(at === NEVER ? NEVER : Math.ceil(this.cycleOf(at) - 1e-6), this.tickDue(0), this.tickDue(1))
  }
  private tickDue(n: number) {
    return this.held[n] ? NEVER : (this.arm(n)?.tickDue ?? NEVER)
  }
  private runEvents() {
    const now = this.time + EVENT_LEAD
    if (this.restartAt <= now) {
      this.resets++
      return this.start(this.restartReason)
    }
    while (this.inputs.length && this.inputs[0].at <= now) {
      const e = this.inputs.shift()!
      this.setInput(e.pin, e.level, e.at)
    }
    if (this.bootAt <= now) this.boot()
    for (const n of [0, 1])
      if (this.tickDue(n) <= this.now) {
        this.arms[n].rouse(this.now)
        this.attend(n)
      }
    this.lead = EVENT_LEAD
    for (const p of this.peripherals) for (let n = 0; n < EVENTS_AT_ONCE && p.expiry <= now; n++) p.expire()
    this.lead = 0
    this.reschedule()
  }

  runUntil(end: number) {
    this.stopped = false
    while (!this.halted && !this.stopped && !this.debugStop) {
      const stop = this.cycleReaching(end)
      if (this.now >= stop) break
      if (this.stale) this.plan()
      if (this.now >= this.nextEvent) {
        this.runEvents()
        continue
      }
      this.slice(stop)
    }
    return !this.halted && !this.debugStop
  }
  private slice(stop: number) {
    const [a, b] = this.sockets
    for (const n of [0, 1]) if (this.sockets[n].attention && !this.held[n] && !this.sockets[n].parked) this.check(n)
    const first = this.waits(0)
    const second = this.waits(1)
    if (first && second) {
      if (this.power.waiting !== null && !this.dormant && !this.debugging && !this.debugBus.awake) this.power.settleState()
      if (this.stale) return
      this.now = Math.min(this.nextEvent, stop)
      return
    }
    const n = first ? 1 : second ? 0 : a.cycles <= b.cycles ? 0 : 1
    const c = this.sockets[n]
    if (this.now < c.cycles && (first || second)) this.now = c.cycles
    if (this.now >= Math.min(this.nextEvent, stop)) return
    if (this.busyUntil[n] > c.cycles) {
      c.cycles = Math.min(this.busyUntil[n], this.nextEvent, stop)
      this.settle()
      return
    }
    this.running = n
    this.executing = true
    let limit = Math.min(this.nextEvent, stop)
    if (!first && !second) limit = Math.min(limit, this.sockets[n ^ 1].cycles + SPREAD)
    try {
      if (c instanceof ArmCore) {
        c.runTo(limit)
        if (c.reserving && !c.waiting && !this.stale && this.now < this.nextEvent) c.runTo(c.cycles + EXCLUSIVE_GRACE)
        this.sockets[n ^ 1].contended = true
      } else if (c.pc < ROM_END) this.callRom(n)
      else if (c.dbg && this.checked(c, c.dbg, this.targets[n]!)) {}
      else if (this.targets[n]?.dbgActive || (this.targets[n] && c.stops?.has(c.pc))) c.step()
      else {
        c.runTo(limit, ROM_END)
        if (c.reserving && !c.waiting && !c.attention && this.now < this.nextEvent) c.runTo(c.cycles + EXCLUSIVE_GRACE, ROM_END)
        this.sockets[n ^ 1].contended = true
      }
    } catch (e) {
      if (c instanceof RvCpu && c.dbg && e instanceof CpuHalt && e.reason === "bkpt") {
        c.pc = e.pc
        c.dbg.onBkpt(e.detail)
      } else this.halted = e instanceof CpuHalt ? e : emulatorError(e, c.pc)
    }
    this.executing = false
    this.settle()
    while (this.askedOfItself.length) this.askedOfItself.shift()!()
  }
  private readonly targets: RvDebugTarget[] = []
  private checked(c: RvCpu, dbg: CoreDebugger, target: RvDebugTarget): boolean {
    if (dbg.stop) return true
    if (!target.dbgActive && !c.stops?.has(c.pc)) return false
    const act = dbg.check()
    if (act === DBG_STEP_QUIET) {
      c.step()
      return true
    }
    return act === DBG_STOP
  }
  /** A debug unit for each core; a stop of either holds both. */
  private debuggers(): CoreDebugger[] {
    return this.sockets.map((c, n) => {
      if (c instanceof ArmCore) {
        if (!c.cpu.dbg) {
          c.cpu.dbg = new CoreDebugger(c.cpu)
          c.cpu.dbg.onLoad(this.firmware)
        }
        return c.cpu.dbg
      }
      if (!c.dbg) {
        this.targets[n] = new RvDebugTarget(c, () => c.interruptsOn && (this.controllers[n].pending() & c.mie) !== 0)
        c.dbg = new CoreDebugger(this.targets[n])
        c.dbg.onLoad(this.firmware)
      }
      return c.dbg
    })
  }
  debug(cmd: CoreDebugCommand) {
    const all = this.debuggers()
    if (cmd.op === "breakpoints") for (const d of all) d.setBreakpoints(cmd.list)
    else if (cmd.op === "catch") for (const d of all) d.catchFaults = cmd.faults
    else {
      const chosen = this.stoppedCore
      all[chosen ^ 1].cancelStep()
      if (cmd.op === "resume") all[chosen].resume()
      else {
        const { lockup } = this.sockets[chosen]
        if (!lockup) all[chosen].step(cmd.step)
        else all[chosen].onStuck("breakpoint" in lockup && lockup.breakpoint ? "bkpt" : "exception", "cause" in lockup ? { exception: lockup.cause } : { detail: lockup.detail })
      }
    }
  }
  /** The core the debugger shows: the one that stopped, else core 0. */
  private get stoppedCore(): number {
    return this.sockets[1].dbg?.stop ? 1 : 0
  }
  get debugStop(): DebugStop | null {
    const core = this.stoppedCore
    const stop = this.sockets[core].dbg?.stop
    return stop ? { ...stop, core } : null
  }
  inspect(req: InspectRequest): InspectReply {
    const writeErrors = req.write?.length ? req.write.map((w) => this.applyWrite(w)).filter((e): e is string => e !== null) : undefined
    const memory = (req.ranges ?? []).map((q) => this.peekRange(q.addr >>> 0, Math.max(0, Math.min(q.size, 1 << 20))))
    return { regs: req.regs ? this.registers(this.sockets[this.stoppedCore]) : null, memory, stop: this.debugStop, time: this.time, halted: this.halted?.message ?? null, writeErrors }
  }
  private registers(c: RvCpu | ArmCore) {
    return c instanceof ArmCore ? armRegisters(c.cpu) : registersOf(c)
  }
  private peekRange(addr: number, size: number): MemoryChunk {
    const bytes = new Uint8Array(size)
    const invalid: [number, number][] = []
    let word: number | null = null
    for (let i = 0; i < size; i++) {
      const at = addr + i
      const m = this.memoryAt(at)
      if (!m && (!i || !(at & 3))) word = this.peekRegister((at & ~3) >>> 0)
      if (m) bytes[i] = m.bytes[m.at]
      else if (word !== null) bytes[i] = word >>> (8 * (at & 3))
      else if (invalid.at(-1)?.[1] === at) invalid.at(-1)![1]++
      else invalid.push([at, at + 1])
    }
    return invalid.length ? { addr, bytes, invalid } : { addr, bytes }
  }
  private peekRegister(addr: number): number | null {
    if (addr >>> 28 === 0xd) return this.sio.peek(addr & 0xfff, this.stoppedCore)
    if (addr >>> 20 === 0xe00) return this.arm(this.stoppedCore)?.cpu.bus.peek(addr, 4) ?? null
    const block = addr >>> 28 === 4 || addr >>> 28 === 5 ? this.blocks.get((addr & ~0x7fff) >>> 0) : undefined
    return block ? (block.peek ?? block.read)(addr & 0xfff) : null
  }
  private applyWrite(w: DebugWrite): string | null {
    const c = this.sockets[this.stoppedCore]
    if (w.kind === "register") return (c instanceof ArmCore ? writeArmRegister(c.cpu, w.reg, w.value >>> 0) : writeRegister(c, w.reg, w.value)) ? null : `${w.reg} is not a register of this core`
    const at = `0x${w.addr.toString(16)}`
    const m = this.memoryAt(w.addr)
    if (!m || m.at + w.bytes.length > m.bytes.length) return `nothing answers at ${at}`
    if (m.bytes !== this.sram) return `${at} is in flash, which only a new build changes`
    m.bytes.set(w.bytes, m.at)
    for (const c of this.sockets) c.invalidate()
    return null
  }
  private settle() {
    const active = [0, 1].filter((n) => !this.waits(n)).map((n) => this.sockets[n].cycles)
    if (active.length) this.now = Math.max(this.now, Math.min(...active))
    else this.now = Math.max(this.now, this.sockets[this.running].cycles)
  }
  private check(n: number) {
    const arm = this.arm(n)
    if (arm) {
      arm.attention = false
      if (!arm.waiting) arm.rouse(this.now)
      return
    }
    const c = this.cores[n]
    const controller = this.controllers[n]
    c.attention = false
    if (c.lockup) return
    if (c.waiting && controller.pending() & c.mie) this.wakeCore(n)
    if (!c.waiting && !c.single) controller.take(c)
    c.attention = false
  }
  private callRom(n: number) {
    const c = this.cores[n]
    if (this.rom.restarts(c.pc)) {
      this.held[n] = true
      if (n === 1) this.launch = []
      else this.problem = "the program returned to the boot ROM"
      return
    }
    const call = this.rom.at(c.pc)
    if (!call) throw new CpuHalt("fault", `the program jumped to 0x${c.pc.toString(16)} in the boot ROM`, c.pc)
    const v = call(c.x.subarray(10, 18))
    if (v !== undefined) c.x[10] = v
    c.pc = c.x[1] >>> 0
    c.cycles += ROM_CALL_CYCLES
    if (c.single) c.debug!.enter(DEBUG_CAUSE.STEP)
  }

  private executing = false
  /** What a core asked of itself through the debug hardware, for when its instruction is over. */
  private readonly askedOfItself: (() => void)[] = []
  private whenDone(n: number, what: () => void) {
    if (!this.executing || n !== this.running) return what()
    this.askedOfItself.push(what)
    this.sockets[n].limit = 0
  }
  /** The cores that stand in Debug Mode, a bit for each. */
  private get debugging() {
    return (this.sockets[0].parked ? 1 : 0) | (this.sockets[1].parked ? 2 : 0)
  }
  private debugChanged(n: number) {
    if (this.waits(n ^ 1)) this.now = Math.max(this.now, this.sockets[n].cycles)
    this.pauseTimers()
    this.sockets[n ^ 1].limit = 0
    this.reschedule()
  }
  private pauseTimers() {
    for (const p of [this.sio, ...this.timers, this.watchdog]) p.debugging(this.debugging)
  }
  private haltArm(n: number, reason: number) {
    if (!this.arm(n)) return
    if (n === 0 && this.held[0]) this.bootAt = NEVER
    this.arms[n].enter(reason, this.now)
    this.debugChanged(n)
  }
  private resumeArm(n: number) {
    const arm = this.arms[n]
    arm.leave(this.now)
    this.debugChanged(n)
    if (!this.held[n] || arm.pc !== ARM_ENTRY) this.leaveRom(n)
    else this.stayInRom(n)
    this.attend(n)
  }
  /** The debugger has a core of the boot ROM run code of its own. */
  private leaveRom(n: number) {
    if (!this.held[n]) return
    this.held[n] = this.rescued = false
    this.problem = null
    if (n === 0) this.bootloader = false
  }
  /** A core let go at the boot ROM's entry goes on there. */
  private stayInRom(n: number) {
    if (n === 1) this.onFifo(1)
    else if (!this.rescued) this.bootAt = this.time + BOOT_SECONDS
  }
  /** What an Arm core's access port sees: what the core's loads and stores do, its private peripherals among it (RP2350 datasheet, 3.5.2). */
  private armSpace(n: number): Downstream {
    const reach = <T>(access: () => T): T => {
      try {
        return this.asCore(n, access)
      } catch (e) {
        throw e instanceof RvTrap || e instanceof NoAnswer ? new BusFault() : e
      }
    }
    const isPrivate = (addr: number) => addr >>> 20 === PPB
    return {
      read: (addr, size) => reach(() => (isPrivate(addr) ? this.arms[n].look(addr, size) : this.busRead(addr, size))),
      write: (addr, v, size) => reach(() => (isPrivate(addr) ? this.arms[n].poke(addr, v, size) : this.busWrite(addr, v, size))),
    }
  }
  private debugModule() {
    const now = () => this.now
    return new DebugModule({
      harts: this.cores,
      get cycle() {
        return now()
      },
      absent: (n) => this.arm(n) !== null,
      halt: (n) => this.whenDone(n, () => this.halt(n)),
      resume: (n) => this.resume(n),
      hold: (n, on) => this.whenDone(n, () => this.holdCore(n, on)),
      inject: (n, code) => this.asCore(n, () => this.cores[n].inject(code)),
      busRead: (addr) => this.asCore(1, () => this.busRead(addr, 4)),
      busWrite: (addr, v, size) => this.asCore(1, () => this.busWrite(addr, v, size)),
    }, true)
  }
  private accessPorts() {
    const down = () => this.power.domains
    const clocked = () => !this.dormant && !this.resetHeld
    return new DebugBus(this.dm, { arm: (n) => this.arm(n) !== null, space: (n) => this.armSpace(n) }, {
      get down() {
        return down()
      },
      get clocked() {
        return clocked()
      },
      rescue: (on) => this.debugReset(on, RESET.RESCUE),
      holdReset: (on) => this.debugReset(on, RESET.DEBUGGER),
    })
  }
  private debugPort() {
    const period = () => 1 / this.hz
    const instance = () => this.power.instance
    const powered = () => !this.down
    const resetDone = () => this.resetHeld && this.restartAt === NEVER
    return new SwDp(this.debugBus, {
      get period() {
        return period()
      },
      get instance() {
        return instance()
      },
      get powered() {
        return powered()
      },
      get resetDone() {
        return resetDone()
      },
      powerRequest: (on) => this.power.debugPower(on),
      resetRequest: (on) => this.debugReset(on, RESET.DEBUGGER),
    })
  }
  private asCore<T>(n: number, what: () => T): T {
    const { running } = this
    this.running = n
    try {
      return what()
    } finally {
      this.running = running
    }
  }
  private halt(n: number) {
    if (n === 0 && this.held[0]) this.bootAt = NEVER
    this.cores[n].debug!.enter(DEBUG_CAUSE.HALT)
  }
  private resume(n: number) {
    const c = this.cores[n]
    c.debug!.leave(Math.max(c.cycles, this.now))
    if (!this.held[n]) return this.wakeCore(n)
    c.waiting = true
    if (c.pc !== ROM_ENTRY) {
      this.leaveRom(n)
      this.wakeCore(n)
    } else this.stayInRom(n)
    this.reschedule()
  }
  /** Holds one core in reset, or lets it start at the boot ROM; nothing else of the chip is reset. */
  private holdCore(n: number, on: boolean) {
    if (!on) return this.beginRom(n)
    const c = this.cores[n]
    c.reset()
    c.invalidate()
    c.waiting = this.held[n] = true
    c.dbg?.onReset()
    this.arms[n].reset(Math.max(this.now, this.arms[n].cycles))
    this.arms[n].rcp.seed(this.bootRandom[2 * n], this.bootRandom[2 * n + 1])
    this.launchable = true
    this.controllers[n].reset()
    this.busyUntil[n] = 0
    this.unblocked[n] = this.blocked[n] = false
    this.watchdog.reason = 0
    if (n === 0) this.bootAt = NEVER
    else this.launch = []
    this.debugChanged(n)
  }

  peek(addr: number): number {
    if (addr >= SRAM && addr < SRAM + SRAM_SIZE) return this.sram[addr - SRAM]
    if (addr >= FLASH && addr < FLASH + this.flash.length) return this.flash[addr - FLASH]
    return addr < ROM_END ? this.rom.image[addr] : 0
  }
  poke(addr: number, v: number, size: 1 | 4) {
    if (addr < SRAM || addr + size > SRAM + SRAM_SIZE) return
    if (size === 4) this.ram.setInt32(addr - SRAM, v, true)
    else this.sram[addr - SRAM] = v
    this.sramWritten(addr - SRAM, size)
  }
  /** Code in SRAM was written over: what was decoded of it is stale, whichever core wrote. */
  private rewritten() {
    this.code.fill(0)
    for (const c of this.sockets) c.invalidate()
  }
  private readonly sramWritten = (at: number, size: number) => {
    if (this.code[at >> 1] || (size === 4 && this.code[(at >> 1) + 1])) this.rewritten()
  }
  exclusive(addr: number) {
    return addr >= SRAM && addr < SRAM + SRAM_SIZE
  }
  flashChanged() {
    for (const c of this.sockets) c.invalidate()
  }
  busy(seconds: number) {
    this.busyUntil[this.running] = this.sockets[this.running].cycles + Math.ceil(seconds * this.hz)
  }
  reboot(bootloader: boolean, delay: number) {
    this.restartWith(RESET.SOFTWARE, this.time + delay)
    this.restartToLoader = bootloader
  }
  restartWith(reason: number, at = this.time) {
    this.restartReason = reason
    this.restartAt = at
    this.reschedule()
  }
  otp(row: number) {
    return row < 4 ? (this.chipId[row >> 1] >>> (16 * (row & 1))) & 0xffff : 0
  }
  unsupported(what: string) {
    this.limitations.set(what, (this.limitations.get(what) ?? 0) + 1)
  }

  fetch(addr: number): number {
    if (addr >= FLASH && addr + 2 <= FLASH + this.flash.length) return this.flash[addr - FLASH] | (this.flash[addr - FLASH + 1] << 8)
    if (addr >= SRAM && addr + 2 <= SRAM + SRAM_SIZE) return this.ram.getUint16(addr - SRAM, true)
    throw new RvTrap(CAUSE.FETCH, addr)
  }
  private note(addr: number, kind: "reads" | "writes") {
    const at = addr & ~0x3003
    const hit = this.unmodelled.get(at) ?? { reads: 0, writes: 0 }
    hit[kind]++
    this.unmodelled.set(at, hit)
  }
  private memoryAt(addr: number): { bytes: Uint8Array; at: number } | null {
    if (addr >= SRAM && addr < SRAM + SRAM_SIZE) return { bytes: this.sram, at: addr - SRAM }
    if (addr < ROM_END) return { bytes: this.rom.image, at: addr }
    if (addr >= FLASH && addr < SRAM && (addr & 0x3ffffff) < this.flash.length && addr >>> 26 !== 6) return { bytes: this.flash, at: addr & 0x3ffffff }
    return null
  }
  read(addr: number, size: 1 | 2 | 4): number {
    const m = this.memoryAt(addr)
    if (m) {
      let v = 0
      for (let n = 0; n < size; n++) v |= m.bytes[m.at + n] << (8 * n)
      return v
    }
    this.enter()
    return this.readLanes(addr, size)
  }
  private busRead(addr: number, size: 1 | 2 | 4): number {
    return this.memoryAt(addr) ? this.read(addr, size) : this.readLanes(addr, size)
  }
  private readLanes(addr: number, size: 1 | 2 | 4): number {
    const word = this.readWord(addr & ~3) >>> (8 * (addr & 3))
    return size === 4 ? word | 0 : size === 2 ? word & 0xffff : word & 255
  }
  private readWord(addr: number): number {
    addr >>>= 0
    if (addr >>> 28 === 0xd) return this.sio.read(addr & 0xfff, this.running)
    if (addr >= FLASH && addr < SRAM) return -1
    if (addr >>> 16 === CORESIGHT) return this.selfHosted(CAUSE.LOAD, addr, () => this.debugBus.read(addr & 0xffff))
    const block = this.blocks.get((addr & ~0x7fff) >>> 0)
    if (block) return block.read(addr & 0xfff)
    if (addr >>> 28 !== 4 && addr >>> 28 !== 5) throw new RvTrap(CAUSE.LOAD, addr)
    this.note(addr, "reads")
    return this.plain.get(addr & ~0x3000) ?? 0
  }
  write(addr: number, value: number, size: 1 | 2 | 4) {
    if (addr >= SRAM && addr < SRAM + SRAM_SIZE) {
      if (size === 4) this.ram.setInt32(addr - SRAM, value, true)
      else if (size === 2) this.ram.setInt16(addr - SRAM, value, true)
      else this.sram[addr - SRAM] = value
      this.sramWritten(addr - SRAM, size)
      return
    }
    this.enter()
    this.writeLanes(addr, value, size)
  }
  private busWrite(addr: number, value: number, size: 1 | 2 | 4) {
    if (addr >= SRAM && addr < SRAM + SRAM_SIZE) this.write(addr, value, size)
    else this.writeLanes(addr, value, size)
  }
  /** Software's window on the debug address space (RP2350 datasheet, 3.5.6). */
  private selfHosted<T>(cause: number, addr: number, access: () => T): T {
    try {
      if (this.executing && this.arm(this.running) && this.debugBus.ahbAt(addr & 0xffff) === this.running) throw new BusFault()
      return access()
    } catch (e) {
      throw e instanceof BusFault ? new RvTrap(cause, addr) : e
    }
  }
  private writeLanes(addr: number, value: number, size: 1 | 2 | 4) {
    if (addr >>> 16 === 0x5010 && size !== 4) return this.usb.writeMemory(addr & 0xfff, value, size)
    if ((addr & 0xfff8fff) === 0x00f8004 && addr >>> 28 === 4) return this.sha.write(4, value, size)
    const word = size === 4 ? value : size === 2 ? (value & 0xffff) * 0x10001 : (value & 255) * 0x1010101
    this.writeWord((addr & ~3) >>> 0, word | 0)
  }
  private writeWord(addr: number, v: number) {
    if (addr >>> 28 === 0xd) return this.sio.write(addr & 0xfff, v, this.running)
    if (addr < SRAM) return
    if (addr >>> 16 === CORESIGHT) return this.selfHosted(CAUSE.STORE, addr, () => this.debugBus.write(addr & 0xffff, v))
    const block = this.blocks.get((addr & ~0x7fff) >>> 0)
    const alias = (addr >> 12) & 3
    if (!block && addr >>> 28 !== 4 && addr >>> 28 !== 5) throw new RvTrap(CAUSE.STORE, addr)
    const offset = addr & 0xfff
    const old = alias === 0 ? 0 : block ? block.read(offset) : (this.plain.get(addr & ~0x3000) ?? 0)
    const to = alias === 0 || (alias > 1 && CLEARED_BY_ONE[block?.name ?? ""]?.includes(offset)) ? v : alias === 1 ? old ^ v : alias === 2 ? old | v : old & ~v
    if (block) {
      block.write(offset, to, v)
      if (!this.routed) this.route()
      return
    }
    this.note(addr, "writes")
    this.plain.set(addr & ~0x3000, to)
  }
  pinDrive(pin: number): PadDrive {
    return this.gpio.drive[pin]
  }
}
