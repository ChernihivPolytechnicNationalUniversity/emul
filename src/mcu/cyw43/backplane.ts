const RAM_SIZE = 0x80000
const WINDOW = 0x7fff
const PAGE = 0x10000
const F1 = { WATERMARK: 0x08, WINDOW_LOW: 0x0a, WINDOW_HIGH: 0x0c, FRAME_CONTROL: 0x0d, CLOCK: 0x0e, SLEEP: 0x1f } as const
const CLOCK = { FORCE_ALP: 1, FORCE_HT: 2, ALP_REQUEST: 8, HT_REQUEST: 0x10, ALP: 0x40, HT: 0x80 } as const
const SDIO_CORE = { STATUS: 0x18002020, MASK: 0x18002024 } as const
const ARM = 0x18103000
const SOCRAM = 0x18104000
const IOCTRL = 0x408
const RESETCTRL = 0x800
const CPU_HALT = 0x20
const FORCE_CLOCK = 2
const CLOCK_ENABLE = 1
export const BLUETOOTH = { START: 0x19000000, CONTROL: 0x18000c7c, HOST_CONTROL: 0x18000d6c, RAM_BASE: 0x18000d68 } as const

/** What answers for the Bluetooth half: its memory and the registers it shares (pico-sdk, cybt_shared_bus_driver.c). */
export interface BluetoothWindow {
  read(addr: number): number
  write(addr: number, value: number): void
}
const isBluetooth = (addr: number) => addr >= BLUETOOTH.START || addr === BLUETOOTH.CONTROL || addr === BLUETOOTH.HOST_CONTROL || addr === BLUETOOTH.RAM_BASE

/** Function 1 of the bus: its own registers and the window on the chip's memory (cyw43-driver, cyw43_ll.c, cyw43_ll_bus_init). */
export class Backplane {
  readonly ram = new Uint8Array(RAM_SIZE)
  private readonly own = new Uint8Array(0x20)
  private readonly words = new Map<number, number>()
  private window = 0
  private status = 0
  private mask = 0
  private started = false
  running = false
  bluetooth: BluetoothWindow | null = null
  /** The ARM core was let out of reset with a firmware in the memory. */
  onStart: () => void = () => {}
  onStop: () => void = () => {}
  onDropFrame: () => void = () => {}
  onInterrupt: () => void = () => {}
  onUnsupported: (what: string) => void = () => {}

  reset() {
    this.ram.fill(0)
    this.own.fill(0)
    this.words.clear()
    this.words.set(ARM + RESETCTRL, 1)
    this.words.set(SOCRAM + RESETCTRL, 1)
    this.window = this.status = this.mask = 0
    this.started = this.running = false
  }
  get interrupting() {
    return (this.status & this.mask) !== 0
  }
  /** Raises bits of the SDIO core's status register, for the Bluetooth half. */
  raise(bits: number) {
    this.status |= bits
    this.onInterrupt()
  }
  read(addr: number): number {
    if (addr >= PAGE) return this.readOwn(addr - PAGE)
    const at = this.window + (addr & WINDOW)
    return at < RAM_SIZE ? this.ram[at] : (this.register(at & ~3) >>> (8 * (at & 3))) & 255
  }
  write(addr: number, bytes: Uint8Array) {
    if (addr >= PAGE) return bytes.forEach((v, n) => this.writeOwn(addr - PAGE + n, v))
    const at = this.window + (addr & WINDOW)
    if (at < RAM_SIZE) return this.ram.set(bytes.subarray(0, RAM_SIZE - at), at)
    for (let n = 0; n < bytes.length; ) {
      const to = at + n
      const count = Math.min(4 - (to & 3), bytes.length - n)
      let v = count < 4 ? this.register(to & ~3) : 0
      for (let k = 0; k < count; k++) {
        const shift = 8 * ((to & 3) + k)
        v = (v & ~(255 << shift)) | (bytes[n + k] << shift)
      }
      this.writeRegister(to & ~3, v)
      n += count
    }
  }
  private readOwn(at: number) {
    if (at === F1.SLEEP) return (this.own[at] & 1) * 3
    if (at !== F1.CLOCK) return this.own[at] ?? 0
    const asked = this.own[at] & 0x3f
    const ht = this.running
    return asked | (ht || asked & (CLOCK.ALP_REQUEST | CLOCK.FORCE_ALP | CLOCK.HT_REQUEST | CLOCK.FORCE_HT) ? CLOCK.ALP : 0) | (ht ? CLOCK.HT : 0)
  }
  private writeOwn(at: number, v: number) {
    if (at === F1.FRAME_CONTROL) {
      if (v & 1) this.onDropFrame()
      return
    }
    this.own[at] = v
    if (at >= F1.WINDOW_LOW && at <= F1.WINDOW_HIGH) this.window = ((this.own[F1.WINDOW_HIGH] << 24) | (this.own[F1.WINDOW_HIGH - 1] << 16) | (this.own[F1.WINDOW_LOW] << 8)) & ~WINDOW
  }
  private register(at: number) {
    if (at === SDIO_CORE.STATUS) return this.status
    if (at === SDIO_CORE.MASK) return this.mask
    if (!isBluetooth(at)) return this.words.get(at) ?? 0
    if (!this.bluetooth) this.onUnsupported("Bluetooth of the CYW43439")
    return this.bluetooth?.read(at) ?? 0
  }
  private writeRegister(at: number, v: number) {
    if (at === SDIO_CORE.STATUS) this.status &= ~v
    else if (at === SDIO_CORE.MASK) this.mask = v
    else if (isBluetooth(at)) {
      if (!this.bluetooth) this.onUnsupported("Bluetooth of the CYW43439")
      this.bluetooth?.write(at, v)
    } else {
      this.words.set(at, v)
      if (at === ARM + IOCTRL || at === ARM + RESETCTRL) this.arm()
    }
    if (at === SDIO_CORE.STATUS || at === SDIO_CORE.MASK) this.onInterrupt()
  }
  private arm() {
    const control = this.words.get(ARM + IOCTRL) ?? 0
    const runs = !((this.words.get(ARM + RESETCTRL) ?? 1) & 1) && (control & (CPU_HALT | FORCE_CLOCK | CLOCK_ENABLE)) === CLOCK_ENABLE && this.loaded
    if (runs === this.started) return
    this.started = runs
    if (runs) this.onStart()
    else {
      this.running = false
      this.onStop()
    }
  }
  /** A program with a Thumb reset vector, and the settings whose length and its inversion end the memory. */
  private get loaded() {
    const v = new DataView(this.ram.buffer)
    const length = v.getUint32(RAM_SIZE - 4, true)
    return (v.getUint32(4, true) & 1) === 1 && (length & 0xffff) !== 0 && ((length ^ (length >>> 16)) & 0xffff) === 0xffff
  }
}
