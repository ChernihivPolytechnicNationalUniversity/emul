import { Cyw43439 } from "../cyw43/chip"
import type { PadDrive } from "../periph/gpio"
import type { RadioPins } from "./chip"
import type { Gpio } from "./periph/gpio"
import { FUNC } from "./periph/gpio"
import type { Pio, SerialPort } from "./periph/pio"
import type { Soc } from "./soc"

/** The radio's own GPIO lines after the debug pads, by their number in the simulator. */
export const RADIO_LINE = 50

/** Raspberry Pi's address block, and the address of a board that has no place on a sheet. */
export const RASPBERRY_PI = [0x28, 0xcd, 0xc1] as const
const MAC = Uint8Array.of(...RASPBERRY_PI, 0, 0, 1)

type Host = Soc & { readonly gpio: Gpio; readonly pios: readonly Pio[] }

/** Whether a PIO block has the two pins to itself. */
export function unheard({ gpio, pios }: Pick<Host, "gpio" | "pios">, block: Pio, { clock, data }: { clock: number; data: number }) {
  const f = FUNC.PIO0 + pios.indexOf(block)
  return gpio.func(clock) === f && gpio.func(data) === f && !((gpio.listened >>> data) & 1) && !((gpio.listened >>> clock) & 1)
}

/** The four GPIOs of a Pico 2 W that end at its CYW43439. */
export class RadioLink implements SerialPort {
  readonly chip: Cyw43439
  readonly clock: number
  readonly data: number
  private readonly host: Host
  private readonly pins: RadioPins
  readonly refused = new Set<string>()
  onLines: () => void = () => {}

  constructor(host: Host, pins: RadioPins) {
    this.host = host
    this.pins = pins
    this.clock = pins.clock
    this.data = pins.data
    this.chip = new Cyw43439(() => host.time, MAC)
    const { gpio } = host
    gpio.inner = (1 << pins.power) | (1 << pins.data) | (1 << pins.select) | (1 << pins.clock)
    gpio.innerLevel = (p) => (p === pins.data ? this.chip.line : null)
    gpio.onInner = (moved) => this.moved(moved)
    this.chip.onLine = () => gpio.innerMoved(pins.data)
    this.chip.onSchedule = () => host.reschedule()
    this.chip.onOutputs = () => this.onLines()
    this.chip.onUnsupported = (what) => this.refused.add(what)
    for (const p of host.pios) p.attach(this)
  }
  private high(pin: number) {
    const d = this.host.gpio.drive[pin]
    return d === "high" || d === "pullup"
  }
  private moved(pins: number) {
    if ((pins >>> this.pins.power) & 1) {
      if (!this.high(this.pins.power)) this.refused.clear()
      this.chip.setPower(this.high(this.pins.power))
    }
    if ((pins >>> this.pins.select) & 1) this.chip.setSelected(!this.high(this.pins.select))
    if ((pins >>> this.clock) & 1) this.chip.setClock(this.high(this.clock), this.high(this.data))
  }
  get expiry() {
    return this.chip.due
  }
  expire() {
    this.chip.run()
  }

  send(value: number, count: number) {
    this.chip.take(value, count)
  }
  read(count: number) {
    return this.chip.give(count)
  }
  quiet(block: Pio) {
    return unheard(this.host, block, this)
  }

  /** What the radio puts on one of its lines WL_GPIO0 to WL_GPIO2. */
  lineDrive(n: number): PadDrive {
    const { driven, outputs } = this.chip.control
    return (driven >>> n) & 1 ? ((outputs >>> n) & 1 ? "high" : "low") : null
  }
  setLine(n: number, level: boolean) {
    const { control } = this.chip
    control.inputs = level ? control.inputs | (1 << n) : control.inputs & ~(1 << n)
  }
  /** VSYS / 3 is on the clock pin only while the chip select is high (Pico 2 W datasheet, 2.1). */
  get sensing() {
    return this.high(this.pins.select)
  }
}
