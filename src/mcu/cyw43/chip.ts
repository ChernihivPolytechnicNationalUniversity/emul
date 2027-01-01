import { Backplane } from "./backplane"
import { Bluetooth } from "./bluetooth"
import { Control } from "./control"
import { type Command, Sdpcm } from "./sdpcm"
import { Wlan } from "./wlan"
import { Gspi, type GspiTarget } from "./gspi"

const NEVER = Infinity
/** What the Bluetooth half raises in the SDIO core's status (cyw43-driver, cyw43_ll.c, I_HMB_FC_CHANGE). */
const BLUETOOTH_CALLS = 1 << 5
/** Assumed, no document at hand gives them: how long the chip takes to come up, its firmware to start and a command to be answered. */
const WAKES_AFTER = 3e-3
const STARTS_AFTER = 10e-3
const ANSWERS_AFTER = 200e-6
export const LINES = 3

/** The CYW43439 behind its gSPI bus. The firmware loaded into it is kept and not executed. */
export class Cyw43439 implements GspiTarget {
  readonly backplane = new Backplane()
  readonly control: Control
  readonly frames = new Sdpcm()
  readonly wlan: Wlan
  private readonly bluetooth: Bluetooth
  private readonly bus = new Gspi(this)
  private readonly now: () => number
  private readonly waiting: { at: number; run: () => void }[] = []
  powered = false
  private awake = false
  private selected = false
  private clock = false
  onSchedule: () => void = () => {}
  /** The data line may have moved. */
  onLine: () => void = () => {}
  /** One of the lines WL_GPIO0 to WL_GPIO2 is driven anew. */
  onOutputs: () => void = () => {}
  onUnsupported: (what: string) => void = () => {}

  constructor(now: () => number, mac: Uint8Array) {
    this.now = now
    this.control = new Control(mac)
    this.control.onOutputs = () => this.onOutputs()
    this.control.onUnsupported = this.backplane.onUnsupported = (what) => this.onUnsupported(what)
    this.backplane.onStart = () => this.after(STARTS_AFTER, () => (this.backplane.running = true))
    this.backplane.onStop = () => this.stopped()
    this.backplane.onDropFrame = () => this.bus.drop()
    this.backplane.onInterrupt = () => {
      this.bus.setBackplaneInterrupt(this.backplane.interrupting)
      this.onLine()
    }
    this.frames.onFrame = (frame) => {
      this.bus.enqueue(frame)
      this.onLine()
    }
    this.frames.onCommand = (command) => this.after(ANSWERS_AFTER, () => this.obey(command))
    this.wlan = new Wlan(now, this.control, this.frames)
    this.control.wlan = this.wlan
    this.wlan.radio.onSchedule = () => this.onSchedule()
    this.bluetooth = this.backplane.bluetooth = new Bluetooth(now, this.backplane.ram, () => this.backplane.raise(BLUETOOTH_CALLS))
    this.bluetooth.onSchedule = () => this.onSchedule()
    this.bluetooth.onUnsupported = (what) => this.onUnsupported(what)
  }

  get ready() {
    return this.backplane.running
  }
  readBackplane(addr: number) {
    return this.backplane.read(addr)
  }
  writeBackplane(addr: number, bytes: Uint8Array) {
    this.backplane.write(addr, bytes)
  }
  frame(bytes: Uint8Array) {
    this.frames.receive(bytes)
  }
  private obey(command: Command) {
    const { status, data } = this.control.command(command.kind, command.number, command.data, command.itf)
    command.answer(status, data)
  }

  get wifi() {
    return this.wlan.radio
  }
  get ble() {
    return this.bluetooth.radio
  }
  get due() {
    return Math.min(this.waiting[0]?.at ?? NEVER, this.wifi.due, this.ble.due)
  }
  run() {
    const { due } = this
    if (this.waiting[0]?.at === due) this.waiting.shift()?.run()
    else if (this.wifi.due === due) this.wifi.run()
    else this.ble.expire()
    this.onSchedule()
  }
  private after(seconds: number, run: () => void) {
    this.waiting.push({ at: this.now() + seconds, run })
    this.waiting.sort((a, b) => a.at - b.at)
    this.onSchedule()
  }
  private stopped() {
    this.waiting.length = 0
    this.frames.reset()
    this.control.reset()
    this.wlan.reset()
    this.bluetooth.reset(this.control.mac)
    this.onSchedule()
  }

  /** WL_REG_ON and BT_REG_ON. The bus belongs to the WLAN half, so without that one nothing answers. */
  setPower(on: boolean, bluetooth = on) {
    this.bluetooth.enabled = on && bluetooth
    if (on === this.powered) return
    this.powered = on
    this.awake = false
    this.stopped()
    this.backplane.reset()
    this.bus.reset()
    if (on)
      this.after(WAKES_AFTER, () => {
        this.awake = true
        this.onLine()
      })
    this.onLine()
  }
  setSelected(on: boolean) {
    if (on === this.selected) return
    this.selected = on
    if (!this.awake) return
    if (on) this.bus.select()
    else this.bus.deselect()
    this.onLine()
  }
  /** One edge of the clock: the chip takes the data line on the rising edge and moves on to its next bit on the falling one. */
  setClock(level: boolean, data: boolean) {
    if (level === this.clock) return
    this.clock = level
    if (!this.selected || !this.awake) return
    if (!this.bus.answering) {
      if (level) this.bus.input(data ? 1 : 0, 1)
      this.presented = false
    } else if (level) this.presented = true
    else if (this.presented) this.bus.output(1)
    this.onLine()
  }
  private presented = false
  /** Bits of a whole word at once, the clock left where it was. */
  take(value: number, count: number) {
    if (this.selected && this.awake && !this.bus.answering) this.bus.input(value, count)
  }
  give(count: number) {
    if (!this.selected || !this.awake) return 0
    const v = this.bus.output(count)
    this.onLine()
    return v
  }
  /** What the chip puts on the data line, null while it lets it go. */
  get line(): boolean | null {
    return this.selected ? this.output : this.interrupt
  }
  /** The DO pin, let go while it has nothing to say. */
  get output(): boolean | null {
    return this.awake && this.selected && this.bus.answering ? this.bus.level : null
  }
  /** The interrupt pin. */
  get interrupt(): boolean | null {
    return this.awake ? this.bus.interrupt : null
  }
  /** RM2 datasheet, RP-008943-DS-7, section 1.1: 43 mA while it listens, 1.19 mA on average while it saves power in a network. */
  get amps() {
    if (!this.powered) return 0
    const saves = !this.wifi.listening || (this.control.saving && this.wifi.joined && !this.wifi.hosts)
    return saves ? 1.19e-3 : 43e-3
  }
}
