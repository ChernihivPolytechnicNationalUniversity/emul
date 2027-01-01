import { UsbHost, type UsbCommand } from "@/usb/host"
import type { Firmware } from "../elf"
import { CpuHalt } from "../faults"
import type { PadDrive } from "../periph/gpio"
import { CAUSE, RvCpu, RvTrap, type RvBus, type RvConfig, type RvSystem } from "../riscv/cpu"
import { type Bytes, RvChip, type Timed } from "../riscv/chip"
import type { RvMemory } from "../riscv/jit"
import { E907_TIMING } from "../riscv/timing"
import { Clic, Coret } from "./clic"
import { Clocks, flashClockOf } from "./clocks"
import { ClearFlash } from "./flash-cipher"
import { bootImage, flashOffset, layOut, parseImage } from "./image"
import { Nor } from "./nor"
import { Adc } from "./periph/adc"
import { Checksum } from "./periph/checksum"
import { Dma, type DmaBus } from "./periph/dma"
import { Efuse } from "./periph/efuse"
import { FlashControl } from "./periph/flash-control"
import { FUNC, Gpio, type PinOutput } from "./periph/gpio"
import { GpioFifo } from "./periph/gpio-fifo"
import { Hbn, RESET_EVENT } from "./periph/hbn"
import { I2c } from "./periph/i2c"
import { I2s } from "./periph/i2s"
import { Infrared } from "./periph/infrared"
import { Pds, WAKE } from "./periph/pds"
import { outputOf, Pwm } from "./periph/pwm"
import { Security } from "./periph/security"
import { Spi } from "./periph/spi"
import { Timers } from "./periph/timer"
import { Uart, UART_SIGNALS } from "./periph/uart"
import { Usb } from "./periph/usb"
import { PanMac } from "./periph/pan-radio"
import { BleCore } from "./periph/ble"
import { RadioMac } from "./periph/radio"
import { RadioFront } from "./periph/rf"
import { ACCESS, Pmp } from "./pmp"
import { ROM, ROM_SIZE, Rom, type RomHost } from "./rom"
import { SerialPins } from "./serial-pins"
import { FLASH, FOLD, HBN_RAM, HBN_RAM_SIZE, IRQ, NEVER, type Peripheral, PINS, RAM, RAM_SIZE, SLOW_HZ, type Soc, XTAL_HZ } from "./soc"

const MISA = 0x40801125 | 0
const CLINT = 0xe0000000
const CLIC = 0xe0800000
const MTIME = CLINT + 0xbff8
const BOOT_SECONDS = 5e-3
/** The boot ROM's way to a program that slept (Bouffalo SDK, bl616_lp.h, PDS_WAKEUP_DELAY_US). */
const RESUME_SECONDS = 1e-3
/** What HBN_RSV0 says of a sleep that has begun and of one that is over, and the marks before an entry in OCRAM (bl616_hbn.h, bl616_lp.c). */
const SLEPT = { ENTERED: 0x4e424845, OVER: 0x4e424857, MARK: 0x4e42484d } as const
const SLEPT_FLAG = 0x100
const SLEPT_ENTRY = 0x104
const XTAL_FLAG = 0x10c
const RAM_BLOCK = 0x4000
const RECORDER = 0x530
/** The ring oscillator that tells the process corner: its enables, its answer for a typical chip (Bouffalo SDK, bflb_efuse_get_device_info). */
const RING = 0x6f0
const RING_ON = 0x33
const RING_TYPICAL = (1 << 28) | (540 << 12)
/** What the boot ROM leaves in HBN_RSV3 about a 40 MHz crystal (Bouffalo SDK, bl616_hbn.c). */
const XTAL_KNOWN = 0xffffff84 | 0
const GLB = 0x20000000
const RF = 0x20001000
/** The carrier in MHz, as rf_pri_config_channel's caller leaves it for the front end. */
const CARRIER = 0x264
const MAC = 0x24b00000
const PHY = 0x24c00000
/** One of the two versions phy_init accepts (libbl616_phyrf.a, phy.o). */
const PHY_VERSION = 0x01020000
/** One stream over one antenna, 40 MHz, HE and LDPC (BL616 datasheet 2.5, chapter 1), in the fields phy_get_nss and its neighbours read. */
const PHY_FEATURES = 0x0d200111
const BLE = 0x28000000
const BLE_MEMORY = 0x28010000
const PAN = 0x2c000000
const PAN_MODEM = 0x20002000
const MODEM = [0x24900000, 0x24920000, 0x24940000, 0x24c0b000, 0x24c0c000]
const PDS = 0x2000e000
const HBN = 0x2000f000
const GPIP = 0x20002000
const AON = 0x900
const GPADC = 0x0c
const PWM_PINS = 0x1c0
const INFRARED_CLOCK = 0x140
const INFRARED_CLOCK_RESET = 0x8f0000
const INFRARED_PIN = 0x144
const FLASH_CLOCK = 0x170
/** Two words GLB keeps for software: the crystal and the flash, as the SDK has found them. */
const CRYSTAL_NOTE = 0x5c0
const FLASH_NOTE = 0x5c4
const FLASH_CLOCK_RESET = 0x2b00
const SPI_PINS = 0x510
const I2S_REFERENCE = 0x190
const AUDIO_PLL = 0x20008750
const DREQ = { I2C0: 6, GPIO: 9, SPI: 10, I2C1: 14, I2S: 16, ADC: 22 } as const
const CLOCK_PINS = 0x258
const USB_CONTROL = 0x500
const USB_PHY = 0x504
const PLL_SELECT = 0x114
/** Which blocks are clocked after reset, CGEN_CFG0 to 2 (bl616-sdk.svd). */
const GATES = 0x580
const GATES_RESET = [0x1f, 0x9b23cffd | 0, 0x0fff0c11]
const USB_GATE = 1 << 13
const CLOCK_PINS_RESET = 0x0f00
/** What each of the four clock outputs can give, in hertz (Bouffalo SDK, bl616_glb.h, GLB_CHIP_CLK_OUT_0 to 3); null for what is not modelled. */
const OUTPUTS: readonly (readonly (number | "i2s" | null)[])[] = [[null, "i2s", 0, null], [null, "i2s", 0, null], [null, "i2s", XTAL_HZ, 32e6], [null, "i2s", 0, 48e6]]
const TIME = 0xc01
const TIMEH = 0xc81
export const RESET = { POWER_ON: 0, PIN: 1, WATCHDOG: 2, SOFTWARE: 3, HIBERNATE: 4, BROWN_OUT: 5, SLEEP: 6 } as const
/** The marks of each reset in HBN_GLB and in the top reset recorder of GLB (Bouffalo SDK, HBN_Get_Reset_Event, GLB_Get_Reset_Reason). */
const MARKS: Record<number, readonly [event: number, recorder: number]> = {
  [RESET.POWER_ON]: [RESET_EVENT.POWER, 1],
  [RESET.PIN]: [RESET_EVENT.PIN, 2],
  [RESET.WATCHDOG]: [RESET_EVENT.WATCHDOG, 8],
  [RESET.SOFTWARE]: [RESET_EVENT.SOFTWARE, 16],
  [RESET.HIBERNATE]: [0, 1],
  [RESET.BROWN_OUT]: [RESET_EVENT.BROWN_OUT, 1],
  [RESET.SLEEP]: [0, 4],
}
/** Interrupts the SDK names and never serves, so that nothing tells when they come (bl616.h, liblmac154_bl616.a). */
const UNSERVED: Record<number, string> = { 63: "the interrupt for an enhanced 802.15.4 acknowledgement", 65: "the interrupt of the 802.15.4 cipher" }
export type PowerMode = "run" | "wait" | `pds${number}` | `hbn${number}`

const SEC_DBG = 0x20003000
/** Access control between the two security groups, which nothing here divides: TZC_SEC and TZC_NSEC. */
const ZONES = [0x20005000, 0x20006000]

type Block = Pick<Peripheral, "read" | "write">

export class Bl616 extends RvChip implements RvBus, RvSystem, Soc, RomHost, DmaBus {
  readonly flash: Uint8Array
  readonly nor: Nor
  readonly ram = new Uint8Array(RAM_SIZE)
  readonly hbnRam = new Uint8Array(HBN_RAM_SIZE)
  readonly cpu: RvCpu
  readonly clic = new Clic()
  private readonly pmp = new Pmp()
  readonly coret: Coret
  readonly clocks = new Clocks()
  readonly gpio: Gpio
  readonly uarts: [Uart, Uart]
  readonly usb: Usb
  readonly usbHost: UsbHost
  readonly timers = new Timers(this)
  readonly pwm = new Pwm(this)
  readonly adc = new Adc(this, () => (this.hbn.adcSlow ? SLOW_HZ : this.clocks.adcHz))
  readonly spi = new Spi(this, () => this.clocks.spiHz)
  readonly i2cs = [new I2c(this, IRQ.I2C0, () => this.clocks.i2cHz), new I2c(this, IRQ.I2C1, () => this.clocks.i2cHz)] as const
  readonly i2s = new I2s(this, () => this.clocks.i2sHz)
  readonly dma = new Dma(this, this)
  readonly gpioFifo: GpioFifo
  readonly infrared = new Infrared(this, () => (this.dormant ? 0 : this.clocks.infraredHz(this.plain.get(GLB + INFRARED_CLOCK) ?? INFRARED_CLOCK_RESET)))
  readonly efuse = new Efuse(this)
  readonly checksum = new Checksum()
  readonly security = new Security(this, this)
  readonly flashControl: FlashControl
  readonly hbn: Hbn
  readonly pds: Pds
  private readonly serial: SerialPins
  readonly wifi = new RadioMac(this, this, IRQ.WIFI)
  readonly ble = new BleCore(this, this, IRQ.BLUETOOTH)
  readonly pan = new PanMac(this, IRQ.PAN, () => this.random(), { read: (at) => this.dmaRead(at, 1), write: (at, v) => this.dmaWrite(at, v, 1) })
  private readonly front = new RadioFront(this)
  private readonly rom: Rom
  private readonly memory: RvMemory
  private readonly code = new Uint8Array(RAM_SIZE / 2 + 1)
  private readonly blocks = new Map<number, Block>()
  private readonly plain = new Map<number, number>()
  private readonly everything: Timed[]
  /** What still runs in power-down sleep, by whether GLB has power, and in hibernation. */
  private readonly awake: { sleep: Timed[]; deep: Timed[]; hibernation: Timed[] }
  protected timed: Timed[]
  private routed = false
  private dormant = false
  private hibernating = false
  private heldPads: PadDrive[] | null = null
  private recorded = 0
  private blank: ArrayBuffer | null = null
  private clear: ClearFlash | null = null
  private bootAt = NEVER
  private held = true
  private readonly flashBytes: number
  resetReason: number = RESET.POWER_ON
  /** The chip waits in its serial loader. */
  bootloader = false
  boot = false

  constructor(flashBytes = 0x400000) {
    super()
    this.flashBytes = flashBytes
    const backing = new ArrayBuffer(flashBytes * 2)
    this.flash = new Uint8Array(backing, 0, flashBytes)
    new Uint8Array(backing).fill(0xff)
    this.nor = new Nor(this.flash, () => this.time)
    this.memory = {
      fold: FOLD, ram: RAM, ramBytes: RAM_SIZE, flash: FLASH, flashBytes,
      ram8: this.ram, ram16: new Uint16Array(this.ram.buffer), ram32: new Int32Array(this.ram.buffer),
      flash8: this.flash, flash16: new Uint16Array(backing), flash32: new Int32Array(backing),
      code: this.code, rewritten: () => this.rewritten(),
    }
    this.cpu = new RvCpu({ isa: { float: true, thead: true, packed: true }, timing: E907_TIMING, misa: MISA, hart: 0, misaligned: true, resetVector: FLASH, faultAddress: true, counting: true, clic: true } satisfies RvConfig, this, this, this.memory)
    this.pmp.onUnsupported = (what) => this.unsupported(what)
    this.coret = new Coret(this)
    this.gpio = new Gpio(this)
    this.gpioFifo = new GpioFifo(this, this.gpio)
    this.gpio.onFifo = () => this.gpioFifo.play()
    this.serial = new SerialPins(this.gpio, this.spi, this.i2cs, this.i2s)
    this.uarts = [new Uart(this, 0, () => this.clocks.uartHz), new Uart(this, 1, () => this.clocks.uartHz)]
    this.rom = new Rom(this)
    this.nor.onChange = (from, to) => {
      this.clear?.changed(from, to)
      this.mapFlash()
    }
    this.flashControl = new FlashControl(this, this.nor, () => this.clocks.flashHz(this.plain.get(GLB + FLASH_CLOCK) ?? FLASH_CLOCK_RESET), this.efuse.fuses)
    this.flashControl.onView = () => this.mapFlash()
    this.flashControl.onUnsupported = (what) => this.unsupported(what)
    const pads = { pad: (pin: number) => this.gpio.padLevel(pin), inputOn: (pin: number) => this.gpio.inputOn(pin), padsChanged: () => this.padsChanged(), unsupported: (what: string) => this.unsupported(what) }
    this.hbn = new Hbn(this, { ...pads, volts: (pin) => this.adc.volts(pin, this.time), hibernate: () => this.hibernate(), brownOut: () => this.restartFor(RESET.BROWN_OUT) })
    const { cpu } = this
    this.pds = new Pds(this, {
      ...pads,
      get waiting() {
        return cpu.waiting && !cpu.lockup
      },
      sources: () => this.wakeSources(),
      asleep: (off) => this.fallAsleep(off),
      woken: (off) => this.awaken(off),
    })
    this.gpio.onPad = (pin) => {
      if (pin >> 2 === 4) this.hbn.padsMoved()
      else this.pds.padsMoved()
    }
    this.coret.source = () => (this.dormant ? 0 : this.coret.control & (1 << 29) ? this.clocks.cpu : this.clocks.xclk)
    this.clic.onChange = () => this.attend()
    this.clic.onEnabled = (line) => UNSERVED[line] && this.unsupported(UNSERVED[line])
    this.pan.onUnsupported = (what) => this.unsupported(what)
    this.clic.read32 = (addr) => this.read(addr >>> 0, 4)
    this.clocks.beforeChange = () => {
      this.enter()
      this.coret.settle()
      this.timers.hold()
      this.pwm.hold()
      this.adc.hold()
      this.tickAt = 0
    }
    this.clocks.onChange = () => {
      this.setClock(this.clocks.cpu)
      this.spi.retry()
      this.i2s.retry()
      this.reschedule()
    }
    this.gpio.alternate = (pin, f) => this.outputOf(pin, f)
    this.gpio.onLevel = (pin) => this.inputTo(pin)
    this.gpio.onFunction = () => {
      this.routed = false
      this.serial.changed()
      this.attend()
    }
    this.uarts.forEach((u) => (u.onOutput = () => this.gpio.refresh((_, f) => f === FUNC.UART)))
    this.timers.onWatchdog = () => this.bite()
    this.pwm.onOutput = () => this.gpio.refresh((_, f) => f === FUNC.PWM)
    this.pwm.onTrigger = () => this.adc.trigger()
    this.pwm.onUnsupported = (what) => this.unsupported(what)
    this.usb = new Usb(this, (addr) => this.memoryAt(addr), () => !(this.gates(1) & USB_GATE))
    this.usbHost = new UsbHost(this.usb)
    this.usb.wakeHost = () => this.usbHost.wake(this.time)
    this.usb.onRemoteWakeup = () => this.usbHost.remoteWakeup(this.time)
    this.usb.onUnsupported = (what) => this.unsupported(what)
    this.usbHost.onSchedule = () => this.reschedule()
    const [cable, booting] = [this.cable(), this.booting()]
    this.everything = [this.coret, this.gpio, ...this.uarts, this.spi, ...this.i2cs, this.i2s, this.gpioFifo, this.dma, this.timers, this.pwm, this.adc, this.usb, this.infrared, this.flashControl, this.efuse, this.security, this.hbn, this.pds, this.wifi, this.ble, this.pan, this.front, cable, booting]
    const deep = [this.hbn, this.pds, cable, booting]
    this.awake = { sleep: [this.gpio, this.timers, this.infrared, ...deep], deep, hibernation: [this.hbn, cable, booting] }
    this.timed = this.everything
    this.wire()
  }
  private booting(): Timed {
    const due = () => this.bootAt
    return {
      get expiry() {
        return due()
      },
      expire: () => this.start(),
    }
  }
  /** The PC at the other end of the USB cable, as one more thing with its own events. */
  private cable(): Timed {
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
  setMac(mac: number[]) {
    this.efuse.mac = mac
    this.seed = mac.reduce((h, v) => Math.imul(h ^ v, 0x01000193), 0x811c9dc5)
  }
  setVbus(on: boolean) {
    this.usb.setVbus(on)
  }
  usbCommand(cmd: UsbCommand) {
    this.usbHost.command(cmd, this.time)
    this.reschedule()
  }
  private gates(n: number) {
    return this.plain.get(GLB + GATES + 4 * n) ?? GATES_RESET[n]
  }
  private wire() {
    const kept = (base: number) => ({ read: (o: number) => this.plain.get(base + o) ?? 0, write: (o: number, v: number) => void this.plain.set(base + o, v) })
    this.blocks.set(MAC >>> 12, { read: (o) => this.wifi.read(o), write: (o, v) => this.wifi.write(o, v) })
    this.blocks.set((MAC + 0x8000) >>> 12, { read: (o) => this.wifi.read(0x8000 + o), write: (o, v) => this.wifi.write(0x8000 + o, v) })
    this.blocks.set(0x24910, { read: (o) => this.wifi.readInterrupts(o), write: (o, v) => this.wifi.writeInterrupts(o, v) })
    this.blocks.set(0x24a00, { read: (o) => this.wifi.readCopier(o), write: (o, v) => this.wifi.writeCopier(o, v) })
    this.blocks.set(BLE >>> 12, this.ble)
    this.blocks.set(PAN >>> 12, this.pan)
    const modem = kept(PAN_MODEM)
    this.blocks.set(PAN_MODEM >>> 12, { read: (o) => this.pan.readModem(o, modem.read(o)) ?? modem.read(o), write: modem.write })
    for (const base of MODEM) this.blocks.set(base >>> 12, kept(base))
    this.blocks.set(PHY >>> 12, { read: (o) => (o === 0 ? PHY_FEATURES : o === 0x3c ? PHY_VERSION : kept(PHY).read(o)), write: kept(PHY).write })
    this.wifi.carrier = () => (this.plain.get(RF + CARRIER) ?? 0) & 0xfff
    const held = (o: number) => this.plain.get(RF + o) ?? 0
    this.blocks.set(RF >>> 12, {
      read: (o) => {
        this.note(RF + o, "reads")
        this.cpu.steady = true
        return this.front.read(o, held)
      },
      write: (o, v) => {
        this.front.write(o, v, held)
        this.writePlain(RF + o, v)
        if (o === CARRIER) this.wifi.onTune()
      },
    })
    this.blocks.set(0x2000a0, this.uarts[0])
    this.blocks.set(0x2000a1, this.uarts[1])
    this.blocks.set(0x2000a2, this.spi)
    this.blocks.set(0x2000a3, this.i2cs[0])
    this.blocks.set(0x2000a9, this.i2cs[1])
    this.blocks.set(0x2000ab, this.i2s)
    this.blocks.set(0x2000c, this.dma)
    const tunes = (o: number) => o >= (AUDIO_PLL & 255) && o < (AUDIO_PLL & 255) + 48
    const audio = AUDIO_PLL & ~255
    this.blocks.set(AUDIO_PLL >>> 8, {
      read: (o) => (tunes(o) ? this.clocks.audio[(audio + o - AUDIO_PLL) >> 2] : this.readPlain(audio + o)),
      write: (o, v) => (tunes(o) ? this.clocks.change({ audio: this.clocks.audio.with((audio + o - AUDIO_PLL) >> 2, v) }) : this.writePlain(audio + o, v)),
    })
    this.blocks.set(0x20072, this.usb)
    this.blocks.set(0x2000a4, this.pwm)
    this.blocks.set(0x2000a5, this.timers)
    this.blocks.set(0x200020, { read: (o) => (o < 8 ? this.adc.read(o) : this.readPlain(GPIP + o)), write: (o, v) => (o < 8 ? this.adc.write(o, v) : this.writePlain(GPIP + o, v)) })
    this.blocks.set(0x2000a6, this.infrared)
    this.blocks.set(0x2000a7, this.checksum)
    this.blocks.set(0x2000b, this.flashControl)
    this.blocks.set(0x20056, this.efuse)
    this.blocks.set(0x20004, this.security)
    this.blocks.set(PDS >>> 12, { read: (o) => this.readPds(o), write: (o, v) => this.writePds(o, v) })
    this.blocks.set(HBN >>> 12, { read: (o) => this.readHbn(o), write: (o, v) => this.writeHbn(o, v) })
    this.blocks.set(SEC_DBG >>> 8, { read: (o) => (o < 8 ? this.efuse.read(0x14 + o) & (o ? 0xffff : -1) : (this.plain.get(SEC_DBG + o) ?? 0)), write: (o, v) => void (o > 7 && this.plain.set(SEC_DBG + o, v)) })
    for (const zone of ZONES) this.blocks.set(zone >>> 12, { read: (o) => this.plain.get(zone + o) ?? 0, write: (o, v) => void this.plain.set(zone + o, v) })
  }
  private readPlain(addr: number) {
    this.note(addr, "reads")
    return this.plain.get(addr) ?? 0
  }
  private writePlain(addr: number, v: number) {
    this.note(addr, "writes")
    this.plain.set(addr, v)
  }
  private readPds(o: number) {
    if (o === USB_CONTROL) return this.usb.powerControl
    if (o === USB_PHY) return this.usb.phyControl
    return o === PLL_SELECT ? (this.pds.get(o) & ~0x30) | (this.clocks.pll << 4) : this.pds.read(o)
  }
  private writePds(o: number, v: number) {
    if (o === USB_CONTROL) return void (this.usb.powerControl = v)
    if (o === USB_PHY) return void (this.usb.phyControl = v)
    this.pds.write(o, v)
    if (o === PLL_SELECT) this.clocks.change({ pll: (v >> 4) & 3 })
  }
  private readHbn(o: number) {
    if (o >= AON + GPADC && o < AON + GPADC + 0x30) return this.adc.readAnalog(o - AON - GPADC)
    if (o !== 0x30) return this.hbn.read(o)
    const { root, uartSource } = this.clocks
    return (this.hbn.read(o) & ~0x8007) | root | ((uartSource & 1) << 2) | ((uartSource & 2) << 14)
  }
  private writeHbn(o: number, v: number) {
    if (o >= AON + GPADC && o < AON + GPADC + 0x30) return this.adc.writeAnalog(o - AON - GPADC, v)
    if (o === 0x20) this.adc.hold()
    this.hbn.write(o, v)
    if (o === 0x30) this.clocks.change({ root: v & 3, uartSource: ((v >> 2) & 1) | ((v >> 14) & 2) })
  }
  get busHz() {
    return this.dormant ? 0 : this.clocks.bus
  }
  get xclkHz() {
    return this.dormant ? 0 : this.clocks.xclk
  }

  get powerMode(): PowerMode {
    if (this.hibernating) return `hbn${this.hbn.depth}`
    if (this.pds.sleeping) return `pds${this.pds.level}`
    return this.cpu.waiting && !this.cpu.lockup ? "wait" : "run"
  }
  /** The supply: the converter's reference and what the brown-out detector watches. */
  setSupply(volts: number) {
    this.adc.supply = volts
    this.hbn.setSupply(volts)
  }
  /** An analog input has another voltage. */
  analogMoved() {
    if (this.hbn.comparing) this.hbn.compare()
  }
  private doze(on: boolean) {
    this.clocks.beforeChange()
    this.dormant = on
    this.reschedule()
  }
  private fallAsleep(off: { usb: boolean; misc: boolean }) {
    this.doze(true)
    this.held = true
    this.timed = off.misc ? this.awake.deep : this.awake.sleep
    if (off.usb) this.usb.reset()
    this.hbn.asleep = off.misc
    this.holdPads()
    this.hbn.pins.settle()
    this.attend()
  }
  private awaken(off: { core: boolean; misc: boolean }) {
    this.doze(false)
    this.timed = this.everything
    this.hbn.asleep = false
    if (off.core) return this.begin(RESET.SLEEP, !off.misc)
    this.held = false
    this.padsChanged()
    this.hbn.pins.settle()
    this.attend()
  }
  private hibernate() {
    this.doze(true)
    this.held = this.hibernating = true
    this.pds.abandon()
    this.usb.reset()
    this.timed = [this.awake.hibernation, this.waking()].flat()
    this.holdPads()
    this.hbn.pins.settle()
    this.attend()
  }
  /** The end of hibernation: the first thing that asks in the always-on part. */
  private waking(): Timed {
    const { hbn } = this
    const now = () => this.time
    return {
      get expiry() {
        return hbn.asks ? now() : NEVER
      },
      expire: () => this.restartFor(RESET.HIBERNATE),
    }
  }
  private wakeSources() {
    return (this.hbn.asks ? WAKE.ALWAYS_ON : 0) | (this.gpio.asks ? WAKE.GPIO : 0) | (this.infrared.asks ? WAKE.INFRARED : 0)
  }
  private holdPads() {
    if (this.pds.keepsPads || this.hbn.keepsPads) this.heldPads = [...this.gpio.drive]
    this.padsChanged()
  }
  private padsChanged() {
    if (!this.pds.keepsPads && !this.hbn.keepsPads) this.heldPads = null
    const own = this.heldPads !== null || this.hibernating || this.pds.ownsPads || this.hbn.controls(16) || this.hbn.controls(17)
    this.gpio.own = own ? (pin) => this.ownDrive(pin) : null
    this.gpio.refresh()
  }
  /** The drive of a pad GLB has no say in, undefined for the rest. */
  private ownDrive(pin: number): PadDrive | undefined {
    if (this.hbn.controls(pin)) return this.hbn.driveOf(pin)
    if (this.heldPads) return this.heldPads[pin]
    if (this.hibernating) return null
    return this.pds.ownsPads ? this.pds.driveOf(pin) : undefined
  }

  attachImage(image: ArrayBuffer, name: string) {
    if (this.firmware?.format !== "elf") return
    this.firmware = parseImage(image, name)
    this.cpu.dbg?.onImage(this.firmware)
  }
  private entry: number | null = null
  load(image: ArrayBuffer, name = "firmware.elf") {
    const fw: Firmware = parseImage(image, name)
    this.flash.fill(0xff)
    let inFlash = false
    let length = 0
    for (const { addr, data } of fw.segments) {
      const at = flashOffset(addr)
      if (at < 0 || addr >= FLASH + 0x4000000) {
        if (!this.memoryAt(addr)) throw new Error(`segment outside memory: 0x${addr.toString(16)}`)
        continue
      }
      if (at + data.length > this.flash.length) throw new Error(`the program does not fit the ${this.flash.length >> 20} MB flash`)
      this.flash.set(data, at)
      inFlash = true
      length = Math.max(length, at + data.length)
    }
    layOut(this.flash, length, this.efuse.fuses)
    this.clear = null
    if (!inFlash && fw.entry === null) throw new Error("the image has no entry point")
    this.entry = inFlash ? null : fw.entry
    this.firmware = fw
    this.cpu.dbg?.onLoad(fw)
    this.reset()
  }
  reset(reason: number = RESET.POWER_ON) {
    if (!this.firmware) return
    this.clearTime()
    this.begin(reason)
  }
  protected restart() {
    const { reason, partial } = this.next
    this.next = { reason: RESET.SOFTWARE, partial: false }
    this.begin(reason, partial)
  }
  /** What the restart that has been asked for is about; a partial one leaves the peripherals as they are. */
  private next: { reason: number; partial: boolean } = { reason: RESET.SOFTWARE, partial: false }
  private restartFor(reason: number, partial = false) {
    this.next = { reason, partial }
    this.restartAt = this.time
    this.reschedule()
  }
  private bite() {
    this.restartFor(RESET.WATCHDOG)
  }
  private begin(reason: number, partial = false) {
    this.resetReason = reason
    this.halted = null
    this.problem = null
    const [event, recorder] = MARKS[reason]
    this.recorded |= recorder
    this.losePower(reason)
    this.hbn.record(event)
    if (!partial) this.renew(reason)
    this.cpu.cycles = this.now
    this.cpu.reset()
    this.cpu.invalidate()
    this.cpu.dbg?.onReset()
    this.clic.reset()
    this.pmp.reset()
    this.coret.reset()
    this.tickAt = 0
    this.bootloader = false
    this.held = true
    this.padsChanged()
    this.bootAt = this.time + (this.resumesAt === null ? BOOT_SECONDS : RESUME_SECONDS)
    this.reschedule()
  }
  /** What a reset or a sleep takes from the memories and from the blocks that keep their registers through the others (reference manual, tables 2.1 and 24.1). */
  private losePower(reason: number) {
    this.dormant = false
    this.timed = this.everything
    if (reason === RESET.POWER_ON || reason === RESET.PIN || reason === RESET.BROWN_OUT) {
      this.recorded = MARKS[reason][1]
      this.hibernating = false
      this.pds.reset()
      this.hbn.reset()
      this.hbn.write(XTAL_FLAG, XTAL_KNOWN)
      this.nor.power()
    }
    if (reason === RESET.POWER_ON) {
      this.ram.fill(0)
      this.hbnRam.fill(0)
    } else if (this.hibernating) {
      this.ram.fill(0)
      if (this.hbn.depth) this.hbnRam.fill(0)
      this.pds.reset()
    } else if (reason === RESET.SLEEP && this.pds.level & 8) {
      for (let n = 0; n * RAM_BLOCK < RAM_SIZE; n++) if (!this.pds.retained(n)) this.ram.fill(0, n * RAM_BLOCK, (n + 1) * RAM_BLOCK)
    }
    this.pds.abandon()
    if (this.hibernating) this.hbn.woken()
    this.hibernating = this.hbn.asleep = false
  }
  /** Brings every block outside the always-on part and PDS back to its reset state. */
  private renew(reason: number) {
    this.plain.clear()
    this.clocks.reset()
    this.setClock(this.clocks.cpu)
    this.gpio.reset()
    this.serial.reset()
    this.dma.reset()
    this.gpioFifo.reset()
    for (const p of [...this.uarts, this.spi, ...this.i2cs, this.i2s]) p.reset()
    this.usb.reset()
    this.timers.reset()
    if (reason === RESET.WATCHDOG) this.timers.markWatchdog()
    this.pwm.reset()
    this.adc.reset()
    this.infrared.reset()
    this.front.reset()
    this.wifi.reset()
    this.ble.reset()
    this.pan.reset()
    this.checksum.reset()
    this.efuse.reset()
    this.security.reset()
    this.flashControl.reset()
    if (this.entry !== null) for (const { addr, data } of this.firmware!.segments) data.forEach((b, n) => this.poke(addr + n, b))
  }
  /** Where a program that slept asked the boot ROM to resume it (reference manual §1.3.1; bl616_lp.c), or where the core is set to start. */
  private get resumesAt(): number | null {
    const first = this.pds.startAddress
    if (first !== ROM) return first
    if (this.hbn.get(SLEPT_FLAG) !== SLEPT.ENTERED) return null
    const marked = this.read(RAM, 4) === SLEPT.MARK && this.read(RAM + 4, 4) === SLEPT.MARK
    const at = (marked ? this.read(RAM + 8, 4) : this.hbn.get(SLEPT_ENTRY)) >>> 0
    return at && this.memoryAt(at) ? at : null
  }
  private run(pc: number) {
    this.cpu.pc = pc
    this.cpu.cycles = this.now
    this.held = false
    this.cpu.attention = true
  }
  private start() {
    this.bootAt = NEVER
    this.reschedule()
    const { resumesAt } = this
    const slept = this.hbn.get(SLEPT_FLAG) === SLEPT.ENTERED
    if (slept) this.hbn.write(SLEPT_FLAG, SLEPT.OVER)
    this.nor.command(0xab, 0, [], 0)
    if (resumesAt !== null) {
      this.flashControl.booted(this.flashControl.offset || 0x1000)
      this.mapFlash()
      return this.run(resumesAt)
    }
    if (this.gpio.input(2) || this.boot) {
      this.bootloader = true
      return
    }
    const boot = this.entry === null ? bootImage(this.flash, this.efuse.fuses) : { pc: this.entry, offset: 0x1000 }
    if (typeof boot === "string") {
      this.problem = boot
      this.bootloader = true
      return
    }
    this.flashControl.booted(boot.offset)
    if (boot.encrypted) this.flashControl.decipher(boot.encrypted)
    if (boot.signed) this.unsupported("the check of a program's signature")
    const clock = this.entry === null ? flashClockOf(new DataView(this.flash.buffer, boot.offset - 0x1000, 0x1000)) : null
    if (clock !== null) this.plain.set(GLB + FLASH_CLOCK, clock)
    this.mapFlash()
    this.run(boot.pc)
  }
  protected get stands() {
    return this.held || this.cpu.waiting
  }
  protected setInput(pin: number, level: boolean) {
    this.gpio.setExternal(pin, level, undefined)
  }
  protected pending() {
    return this.clic.wakes
  }

  /** Puts the flash where the core reads it, from the offset SF_CTRL has and through its AES; a flash in deep power-down reads as ones. */
  private mapFlash() {
    const v = this.flashControl.offset
    if (v < 0 || v >= this.flashBytes || v & 3) return this.unsupported(`a flash image offset of 0x${(v >>> 0).toString(16)}`)
    if (this.nor.asleep) this.blank ??= new Uint8Array(this.flashBytes).fill(0xff).buffer
    const regions = this.nor.asleep ? [] : this.flashControl.regions
    if (regions.length) this.clear ??= new ClearFlash(this.flash)
    const buffer = this.nor.asleep ? this.blank! : regions.length ? this.clear!.through(regions) : this.flash.buffer
    const at = this.nor.asleep ? 0 : v
    if (this.memory.flash8.buffer !== buffer || this.memory.flash8.byteOffset !== at) {
      this.memory.flash8 = new Uint8Array(buffer, at, this.flashBytes)
      this.memory.flash16 = new Uint16Array(buffer, at, this.flashBytes >> 1)
      this.memory.flash32 = new Int32Array(buffer, at, this.flashBytes >> 2)
    }
    this.cpu.invalidate()
  }
  private rewritten() {
    this.code.fill(0)
    this.cpu.invalidate()
  }
  peek(addr: number) {
    const m = this.memoryAt(addr)
    return m ? m.bytes[m.at] : 0
  }
  poke(addr: number, v: number) {
    const m = this.memoryAt(addr)
    if (m?.writable) m.bytes[m.at] = v
  }
  register(addr: number) {
    return this.readRegister(addr)
  }
  setRegister(addr: number, v: number) {
    this.writeRegister(addr, v)
  }
  protected memoryAt(addr: number): Bytes | null {
    const a = (addr & FOLD) >>> 0
    if (a >= RAM && a < RAM + RAM_SIZE) return { bytes: this.ram, at: a - RAM, writable: true }
    if (addr >= FLASH && addr < FLASH + this.flashBytes) return { bytes: this.memory.flash8, at: addr - FLASH, writable: false }
    if (a >= HBN_RAM && a < HBN_RAM + HBN_RAM_SIZE) return { bytes: this.hbnRam, at: a - HBN_RAM, writable: true }
    if (a >>> 16 === BLE_MEMORY >>> 16) return { bytes: this.ble.memory, at: a - BLE_MEMORY, writable: true }
    if (addr >= ROM && addr < ROM + ROM_SIZE) return { bytes: this.rom.image, at: addr - ROM, writable: false }
    return null
  }
  fetch(addr: number) {
    if (this.pmp.on) this.pmp.check(addr, ACCESS.EXECUTE, this.cpu)
    const m = this.memoryAt(addr)
    if (!m) throw new RvTrap(CAUSE.FETCH, addr)
    return m.bytes[m.at] | (m.bytes[m.at + 1] << 8)
  }
  private tickAt = 0
  private timeLow = 0
  private timeHigh = 0
  private readTime() {
    if (!this.pmp.timed) this.pmp.check(MTIME, ACCESS.READ, this.cpu)
    this.enter()
    const { value, nextTick } = this.coret
    this.timeLow = value | 0
    this.timeHigh = Math.floor(value / 2 ** 32)
    this.tickAt = Math.min(this.cycleOf(nextTick) - 1, Number.MAX_SAFE_INTEGER)
  }
  read(addr: number, size: 1 | 2 | 4): number {
    if ((addr & ~4) >>> 0 === MTIME && size === 4) {
      if (this.cpu.cycles >= this.tickAt) this.readTime()
      return addr & 4 ? this.timeHigh : this.timeLow
    }
    if (this.pmp.on) this.pmp.check(addr, ACCESS.READ, this.cpu)
    return this.take(addr, size)
  }
  private take(addr: number, size: 1 | 2 | 4): number {
    const m = this.memoryAt(addr)
    if (m) {
      const { bytes, at } = m
      return size === 1 ? bytes[at] : size === 2 ? bytes[at] | (bytes[at + 1] << 8) : bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)
    }
    const v = this.readRegister((addr & ~3) >>> 0)
    return size === 4 ? v : (v >>> (8 * (addr & 3))) & (size === 1 ? 255 : 0xffff)
  }
  write(addr: number, value: number, size: 1 | 2 | 4) {
    if (this.pmp.on) this.pmp.check(addr, ACCESS.WRITE, this.cpu)
    this.give(addr, value, size)
  }
  private give(addr: number, value: number, size: 1 | 2 | 4) {
    const m = this.memoryAt(addr)
    if (m) {
      if (!m.writable) return
      for (let n = 0; n < size; n++) m.bytes[m.at + n] = value >>> (8 * n)
      return
    }
    const at = addr & 3
    this.writeRegister((addr - at) >>> 0, size === 4 ? value : (value & (size === 1 ? 255 : 0xffff)) << (8 * at))
  }
  private readRegister(addr: number): number {
    this.enter()
    if (addr >= CLIC && addr < CLIC + 0x5000) return this.clic.read(addr - CLIC)
    if (addr >= CLINT && addr < CLINT + 0x10000) return this.coret.read(addr - CLINT)
    if (addr >>> 28 !== 2) throw new RvTrap(CAUSE.LOAD, addr)
    const block = this.blocks.get(addr >>> 8) ?? this.blocks.get(addr >>> 12)
    if (block) return block.read(addr & (this.blocks.has(addr >>> 8) ? 255 : 4095)) | 0
    if (addr >>> 12 === GLB >>> 12) return this.readGlb(addr - GLB)
    if (addr === 0x20009014) return this.coret.control
    this.note(addr, "reads")
    return this.plain.get(addr) ?? 0
  }
  private writeRegister(addr: number, v: number) {
    this.enter()
    if (addr >= CLIC && addr < CLIC + 0x5000) return this.clic.write(addr - CLIC, v)
    if (addr >= CLINT && addr < CLINT + 0x10000) return this.coret.write(addr - CLINT, v)
    if (addr >>> 28 !== 2) throw new RvTrap(CAUSE.STORE, addr)
    const block = this.blocks.get(addr >>> 8) ?? this.blocks.get(addr >>> 12)
    if (block) return block.write(addr & (this.blocks.has(addr >>> 8) ? 255 : 4095), v)
    if (addr >>> 12 === GLB >>> 12) return this.writeGlb(addr - GLB, v)
    if (addr === 0x20009014) {
      this.tickAt = 0
      return this.coret.setControl(v)
    }
    this.plain.set(addr, v)
    this.note(addr, "writes")
  }
  private readGlb(o: number) {
    if (o >= 0xafc && o < 0xb08) return this.gpioFifo.read(o)
    if (this.gpio.owns(o)) return this.gpio.read(o)
    const { clocks: c } = this
    switch (o) {
      case 0x90: return (c.system & ~0xc0) | (c.root << 6)
      case 0x94: return ((this.plain.get(GLB + o) ?? 0x54) & ~1) | 4
      case 0x110: return c.adc
      case 0x150: return (c.uart & 0x17) | ((c.uartSource & 1) << 7) | ((c.uartSource & 2) << 21)
      case 0x154: return this.signals[0]
      case 0x158: return this.signals[1]
      case 0x180: return c.i2c
      case 0x1b0: return c.spi
      case I2S_REFERENCE: return c.i2s
      case SPI_PINS: return this.serial.config
      case INFRARED_CLOCK: return this.plain.get(GLB + o) ?? INFRARED_CLOCK_RESET
      case FLASH_CLOCK: return this.plain.get(GLB + o) ?? FLASH_CLOCK_RESET
      case INFRARED_PIN: return this.plain.get(GLB + o) ?? 0
      case RECORDER: return this.recorded
      case RING: {
        const v = this.plain.get(GLB + o) ?? 0x400
        return (v & RING_ON) === RING_ON ? v | RING_TYPICAL : v
      }
      case CLOCK_PINS: return this.plain.get(GLB + o) ?? CLOCK_PINS_RESET
      case GATES: case GATES + 4: case GATES + 8: return this.gates((o - GATES) >> 2)
      case PWM_PINS: case CRYSTAL_NOTE: case FLASH_NOTE: case 0x540: case 0x544: case 0x548: return this.plain.get(GLB + o) ?? 0
    }
    this.note(GLB + o, "reads")
    return this.plain.get(GLB + o) ?? 0
  }
  private signals = [0x98543210 | 0, 0xba76]
  private writeGlb(o: number, v: number) {
    if (o >= 0xafc && o < 0xb08) return this.gpioFifo.write(o, v)
    if (this.gpio.owns(o)) {
      if (this.gpio.func((o - 0x8c4) >> 2) === FUNC.PWM) this.gpio.onFunction(0)
      return this.gpio.write(o, v)
    }
    const { clocks: c } = this
    switch (o) {
      case 0x90: return c.change({ system: v })
      case 0x110: return c.change({ adc: v })
      case 0x150: return c.change({ uart: v })
      case 0x154: case 0x158:
        this.signals[(o - 0x154) >> 2] = v
        this.routed = false
        return this.gpio.refresh((_, f) => f === FUNC.UART)
      case PWM_PINS: case CLOCK_PINS:
        this.plain.set(GLB + o, v)
        this.gpio.onFunction(0)
        if (o === CLOCK_PINS) [0, 1, 2, 3].forEach((n) => (v >> (8 + n)) & 1 && OUTPUTS[n][(v >> (2 * n)) & 3] === null && this.unsupported("a camera or codec clock on a pin"))
        return this.gpio.refresh((_, f) => f === FUNC.PWM || f === FUNC.CLOCK_OUT)
      case 0x180: return c.change({ i2c: v })
      case 0x1b0:
        if (v & (15 << 16)) this.unsupported("the SPI signal swap by groups of twelve pins")
        return c.change({ spi: v })
      case I2S_REFERENCE:
        if (v & 0x140) this.unsupported("the I2S reference clock on a pin")
        return c.change({ i2s: v })
      case SPI_PINS: return this.serial.configure(v)
      case INFRARED_CLOCK: case FLASH_CLOCK: case RING: case CRYSTAL_NOTE: case FLASH_NOTE: return void this.plain.set(GLB + o, v)
      case INFRARED_PIN:
        this.plain.set(GLB + o, v)
        return this.infrared.setInput(this.infraredPin >= 0 && this.gpio.input(this.infraredPin))
      case RECORDER: if (v & 128) this.recorded = 0; return
      case GATES: case GATES + 4: case GATES + 8:
        this.plain.set(GLB + o, v)
        return this.usb.changed()
      case 0x540: case 0x544: case 0x548: {
        const entering = v & ~(this.plain.get(GLB + o) ?? 0)
        this.plain.set(GLB + o, v)
        if (entering) this.softwareReset(o, entering)
        return
      }
    }
    this.plain.set(GLB + o, v)
    if (o !== 0x94) this.note(GLB + o, "writes")
  }
  private softwareReset(o: number, bits: number) {
    if (o === 0x548 && bits & 7) return this.restartFor(RESET.SOFTWARE, (bits & 5) === 0)
    if (o === 0x540 && bits & (1 << 19)) this.usb.restart()
    if (o === 0x540 && bits & (1 << 4)) this.wifi.reset()
    if (o !== 0x544) return
    this.uarts.forEach((u, n) => {
      if (bits & (1 << (16 + n))) u.reset()
    })
    if (bits & (1 << 12)) this.dma.reset()
    if (bits & (1 << 18)) this.spi.reset()
    if (bits & (1 << 19)) this.i2cs[0].reset()
    if (bits & (1 << 25)) this.i2cs[1].reset()
    if (bits & (1 << 27)) this.i2s.reset()
    if (bits & (1 << 2)) this.adc.resetFifo()
    if (bits & (1 << 4)) this.security.reset()
    if (bits & (1 << 20)) this.pwm.reset()
    if (bits & (1 << 21)) this.timers.reset()
    if (bits & (1 << 22)) this.infrared.reset()
    if (bits & (1 << 23)) this.checksum.reset()
    if (bits & (1 << 14)) this.pds.reset()
  }

  uartSignal(pin: number) {
    const slot = pin % 12
    return UART_SIGNALS[(this.signals[slot >> 3] >>> (4 * (slot & 7))) & 15] ?? null
  }
  private pwmOutput(pin: number) {
    return outputOf(pin, ((this.plain.get(GLB + PWM_PINS) ?? 0) & 1) !== 0)
  }
  /** Whether a pin is the outside clock of the timers. */
  private clocksTimers(pin: number) {
    const pins = this.plain.get(GLB + CLOCK_PINS) ?? CLOCK_PINS_RESET
    const from = (pins >> 12) & 3
    return this.gpio.func(pin) === FUNC.CLOCK_OUT && (pin & 3) === from && !((pins >> (8 + from)) & 1)
  }
  /** The clock a pin gives out, 0 when it gives none. */
  clockOf(pin: number) {
    const v = this.plain.get(GLB + CLOCK_PINS) ?? CLOCK_PINS_RESET
    const n = pin & 3
    if (this.gpio.func(pin) !== FUNC.CLOCK_OUT || !((v >> (8 + n)) & 1)) return 0
    const source = OUTPUTS[n][(v >> (2 * n)) & 3]
    return source === "i2s" ? this.clocks.i2sHz : (source ?? 0)
  }
  private outputOf(pin: number, f: number): PinOutput | null {
    if (f === FUNC.CLOCK_OUT) return this.clockOf(pin) ? { level: false, enabled: true } : null
    if (f === FUNC.PWM) return { level: this.pwm.output(this.pwmOutput(pin)), enabled: true }
    if (f !== FUNC.UART) return this.serial.outputOf(pin, f)
    const signal = this.uartSignal(pin)
    if (signal?.endsWith("tx")) return { level: this.uarts[Number(signal[0])].out, enabled: true }
    return signal?.endsWith("rts") ? { level: this.uarts[Number(signal[0])].rts, enabled: true } : null
  }
  private inputTo(pin: number) {
    this.enter()
    this.feed(pin)
  }
  private get infraredPin() {
    const v = ((this.plain.get(GLB + INFRARED_PIN) ?? 0) >> 8) & 15
    return v ? v + 8 : -1
  }
  private feed(pin: number) {
    if (pin === this.infraredPin) this.infrared.setInput(this.gpio.input(pin))
    if (this.clocksTimers(pin)) this.timers.setInput(this.gpio.input(pin))
    const f = this.gpio.func(pin)
    if (f !== FUNC.UART) return this.serial.feed(f)
    const signal = this.uartSignal(pin)
    if (signal?.endsWith("rx")) this.uarts[Number(signal[0])].setInput(this.gpio.input(pin))
    else if (signal?.endsWith("cts")) this.uarts[Number(signal[0])].setClearToSend(!this.gpio.input(pin))
  }
  protected idle() {
    if (!this.routed) this.route()
  }
  private route() {
    this.routed = true
    this.serial.feedAll()
    const listened = this.gpio.listened.reduce((v, p) => v | (1 << p), this.edgesHeard)
    let watched = 0
    let heard = 0
    for (let p = 0; p < PINS; p++) {
      this.feed(p)
      if (this.gpio.func(p) !== FUNC.PWM) continue
      const output = 1 << this.pwmOutput(p)
      watched |= output
      if ((listened >>> p) & 1) heard |= output
    }
    this.pwm.watch(watched, heard)
  }
  private edgesHeard = 0
  /** The pins whose every edge the circuit needs; the others' fast PWM is given as a duty. */
  hear(pins: number) {
    this.edgesHeard = pins
    this.route()
  }
  /** The share of the time a pin driven too fast to follow is high, null for any other pin. */
  averageOf(pin: number) {
    if (this.clockOf(pin)) return 0.5
    if (this.gpio.func(pin) !== FUNC.PWM) return null
    const output = this.pwmOutput(pin)
    return this.pwm.averages(output) ? this.pwm.share(output) : null
  }

  interrupt(line: number, on: boolean) {
    this.clic.set(line, on)
    if (on && this.pds?.sleeping) this.pds.look()
  }
  requestChanged() {
    this.dma?.poll()
  }
  requested(line: number) {
    const side = line & 1 ? "tx" : "rx"
    if (line < 4) return this.uarts[line >> 1].requests[side]
    switch (line & ~1) {
      case DREQ.I2C0: return this.i2cs[0].requests[side]
      case DREQ.I2C1: return this.i2cs[1].requests[side]
      case DREQ.SPI: return this.spi.requests[side]
      case DREQ.I2S: return this.i2s.requests[side]
    }
    if (line === DREQ.GPIO) return this.gpioFifo.request
    return line === DREQ.ADC && this.adc.request
  }
  dmaRead(addr: number, size: 1 | 2 | 4) {
    if (addr >>> 28 === CLINT >>> 28) throw new RvTrap(CAUSE.LOAD, addr)
    return this.take(addr, size)
  }
  dmaWrite(addr: number, value: number, size: 1 | 2 | 4) {
    if (addr >>> 28 === CLINT >>> 28) throw new RvTrap(CAUSE.STORE, addr)
    this.give(addr, value, size)
    const m = this.memoryAt(addr)
    if (m?.bytes === this.ram && (this.code[m.at >> 1] || this.code[(m.at + size - 1) >> 1])) this.rewritten()
  }
  /** A repeatable source for the random number generator, one 32-bit word at a time. */
  random() {
    this.seed = (this.seed + 0x9e3779b9) | 0
    let v = Math.imul(this.seed ^ (this.seed >>> 16), 0x21f0aaad)
    v = Math.imul(v ^ (v >>> 15), 0x735a2d97)
    return v ^ (v >>> 15)
  }
  private seed = 0x616
  protected check() {
    if (!this.routed) this.route()
    this.cpu.attention = false
    if (this.held) return
    if (this.cpu.waiting && this.clic.wakes) this.wake()
    if (!this.cpu.waiting) this.clic.take(this.cpu)
    else this.pds.poll()
    this.cpu.attention = false
  }
  lacksRoutine(name: string): never {
    throw new CpuHalt("unimplemented", `boot ROM function ${name}`, this.cpu.pc)
  }
  protected callRom() {
    const { cpu } = this
    if (cpu.pc < ROM || cpu.pc >= ROM + ROM_SIZE) return false
    const call = this.rom.at(cpu.pc)
    if (!call) throw new RvTrap(CAUSE.FETCH, cpu.pc)
    cpu.pc = (cpu.x[1] & ~1) >>> 0
    const v = call(cpu.x.slice(10, 18))
    if (typeof v === "number") cpu.x[10] = v
    else if (v) [cpu.x[10], cpu.x[11]] = v
    return true
  }
  protected runCore(limit: number) {
    this.cpu.runTo(limit, ROM + ROM_SIZE, ROM)
  }
  readCsr(n: number, cpu: RvCpu) {
    if (n === TIME || n === TIMEH) {
      this.enter()
      return this.coret.read(n === TIME ? 0xbff8 : 0xbffc)
    }
    return this.pmp.owns(n) ? this.pmp.read(n) : this.clic.readCsr(n, cpu)
  }
  writeCsr(n: number, v: number, cpu: RvCpu) {
    if (!this.pmp.owns(n)) return this.clic.writeCsr(n, v, cpu)
    this.pmp.write(n, v)
    this.tickAt = 0
    return true
  }
  trapped(cpu: RvCpu) {
    this.clic.trapped(cpu)
  }
  returned(cpu: RvCpu) {
    this.clic.returned(cpu)
  }
  driveOf(pin: number): PadDrive {
    return this.gpio.drive[pin]
  }
}
