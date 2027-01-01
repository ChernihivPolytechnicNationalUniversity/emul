import { Controller, HCI } from "@/net/ble/controller"
import { BLUETOOTH, type BluetoothWindow } from "./backplane"

/** Table 33 of the CYW43439 datasheet, 002-30348 Rev. *D: 8.5 dBm, -97 dBm for a loss of 30.8 %, a decibel more for one in ten; the pace of 2 Mbit/s is assumed 3 dB worse. */
const POWER = { dbm: 8.5, needs: -96, needsFast: -93 } as const
const INFINEON = 0x0009
/** Bluetooth Assigned Numbers, 2.1: Core 5.2. */
const VERSION_5_2 = 11
/** Ring buffers and flags of the shared bus (pico-sdk, cybt_shared_bus_driver.c). */
const RING = 0x1000
const AT = { TO_CHIP: 0, TO_HOST: RING, INDICES: 0x2000 } as const
const INDEX = { TO_CHIP_IN: 0, TO_CHIP_OUT: 1, TO_HOST_IN: 2, TO_HOST_OUT: 3 } as const
const AWAKE = 1 << 8
const READY = 1 << 24
const DATA_VALID = 1 << 1
const HEADER = 4
const SET_ADDRESS = 0xfc01
/** Any place in the WLAN memory serves, for the firmware there is not executed. */
const RAM_BASE = 0x68000
/** Assumed: how long after the last byte of its firmware the Bluetooth half answers. */
const STARTS_AFTER = 50e-3
const NEVER = Infinity

/** The Bluetooth half of the CYW43439: two rings in the shared memory with an LE controller behind. */
export class Bluetooth implements BluetoothWindow {
  readonly radio: Controller
  private readonly now: () => number
  private readonly ram: Uint8Array
  private readonly indices: DataView
  private readonly raise: () => void
  private readonly address = new Uint8Array(6)
  private readonly waiting: Uint8Array[] = []
  private hostControl = 0
  private loadedAt = NEVER
  enabled = false
  onSchedule: () => void = () => {}
  onUnsupported: (what: string) => void = () => {}

  constructor(now: () => number, ram: Uint8Array, raise: () => void) {
    this.now = now
    this.ram = ram
    this.raise = raise
    this.indices = new DataView(ram.buffer, ram.byteOffset + RAM_BASE + AT.INDICES, 16)
    this.radio = new Controller(
      {
        now,
        schedule: () => this.onSchedule(),
        give: (kind, packet) => this.give(kind, packet),
        vendor: (opcode, data) => {
          if (opcode !== SET_ADDRESS) return null
          this.address.set(data.subarray(0, 6))
          return new Uint8Array(0)
        },
        unsupported: (what) => this.onUnsupported(`${what} of the CYW43439`),
      },
      this.address,
      { manufacturer: INFINEON, name: "", version: VERSION_5_2, power: POWER },
    )
  }
  /** The address after the one of the Wi-Fi half (pico-sdk, btstack_hci_transport_cyw43.c). */
  reset(mac: Uint8Array) {
    this.address.set([...mac].reverse())
    this.address[0]++
    this.hostControl = 0
    this.loadedAt = NEVER
    this.waiting.length = 0
    this.radio.reset()
  }
  private get ready() {
    return this.enabled && this.now() >= this.loadedAt + STARTS_AFTER
  }
  read(addr: number) {
    if (addr === BLUETOOTH.RAM_BASE) return RAM_BASE
    if (addr === BLUETOOTH.HOST_CONTROL) return this.hostControl
    return addr === BLUETOOTH.CONTROL && this.ready ? READY | AWAKE : 0
  }
  write(addr: number, value: number) {
    if (addr >= BLUETOOTH.START) this.loadedAt = this.now()
    if (addr !== BLUETOOTH.HOST_CONTROL) return
    const rang = ((this.hostControl ^ value) & DATA_VALID) !== 0
    this.hostControl = value
    if (!rang || !this.ready) return
    this.take()
    this.pass()
  }
  private index(which: number) {
    return this.indices.getUint32(4 * which, true) & (RING - 1)
  }
  private take() {
    const end = this.index(INDEX.TO_CHIP_IN)
    let at = this.index(INDEX.TO_CHIP_OUT)
    const byte = (n: number) => this.ram[RAM_BASE + AT.TO_CHIP + ((at + n) & (RING - 1))]
    while (at !== end) {
      const length = byte(0) | (byte(1) << 8) | (byte(2) << 16)
      const kind = byte(3)
      if (length > RING) break
      const packet = Uint8Array.from({ length }, (_, n) => byte(HEADER + n))
      at = (at + HEADER + ((length + 3) & ~3)) & (RING - 1)
      if (kind === HCI.COMMAND || kind === HCI.ACL) this.radio.take(kind, packet)
      else this.onUnsupported("Bluetooth audio of the CYW43439")
    }
    this.indices.setUint32(4 * INDEX.TO_CHIP_OUT, end, true)
  }
  private give(kind: number, packet: Uint8Array) {
    const framed = new Uint8Array(HEADER + ((packet.length + 3) & ~3))
    framed.set([packet.length & 255, packet.length >> 8, 0, kind])
    framed.set(packet, HEADER)
    this.waiting.push(framed)
    this.pass()
  }
  private pass() {
    let passed = false
    for (let next; (next = this.waiting[0]); passed = true) {
      const from = this.index(INDEX.TO_HOST_IN)
      if (((this.index(INDEX.TO_HOST_OUT) - from - 4) & (RING - 1)) < next.length) break
      next.forEach((v, n) => (this.ram[RAM_BASE + AT.TO_HOST + ((from + n) & (RING - 1))] = v))
      this.indices.setUint32(4 * INDEX.TO_HOST_IN, (from + next.length) & (RING - 1), true)
      this.waiting.shift()
    }
    if (passed) this.raise()
  }
}
