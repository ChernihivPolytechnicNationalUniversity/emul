import { FLASH } from "./soc"

export const ROM_END = 0x8000
const LOOKUP = 0x7d00
/** Where the cores start out of reset. */
export const ROM_ENTRY = 0x7dfc
const FUNCTIONS = 0x6000
/** The lookup for Arm callers, whose functions have the Thumb bit in their address. */
const ARM_LOOKUP = 0x7000
/** Where an Arm core starts out of reset. */
export const ARM_ENTRY = 0x7100
/** Where core 1 stands once its program has come back from the function it was launched at. */
export const ARM_DEAD = 0x7200
const ARM_LOOKUP_POINTER = 0x16
/** The table a debugger finds the routines by (RP2350 boot ROM, rom_table.S and arm8_bootrom_rt0.S). */
const TABLE_POINTER = 0x14
const TABLE = 0x7e00
const ARM_SECURE = 4
const DATA_ENTRY = 0x40
/** The stack the vector table gives before any is set up: one that answers nothing (boot ROM, arm8_bootrom_rt0.S). */
const NO_STACK = 0xf0000000
const POINTERS = 0x5f00
const SECTOR = 4096
const PAGE = 256
const SECTOR_ERASE = 30e-3
const PAGE_PROGRAM = 0.25e-3
const REBOOT_BOOTSEL = 2
const REBOOT_TYPES = 15
const NOT_FOUND = -2
const INVALID_ARGUMENT = -5
const BAD_ALIGNMENT = -11
const BOOT_RAM = 0x400e0000
/** What the boot ROM leaves in boot RAM: the function that makes flash readable again, which here has nothing to do and returns, and the flash's description, 16 MB at chip select 0 (RP2350 datasheet, 5.2.7 and 5.4.8.5). */
export const LEFT_IN_BOOT_RAM: Record<number, number> = { 0: 0x8067, 0x300: 0x0c00 }
/** The same function for an Arm core: BX LR. */
export const ARM_FLASH_SETUP = 0x4770
const DATA = { XF: BOOT_RAM, FD: BOOT_RAM + 0x300 }
const code = (c: string) => c.charCodeAt(0) | (c.charCodeAt(1) << 8)

export type RomCall = (a: Int32Array) => number | void

/** What the boot ROM's routines act on. */
export interface RomHost {
  readonly flash: Uint8Array
  readonly bootRandom: readonly number[]
  readonly chipId: readonly [number, number]
  peek(addr: number): number
  poke(addr: number, value: number, size: 1 | 4): void
  flashChanged(): void
  /** Holds the calling core for as long as the ROM works. */
  busy(seconds: number): void
  reboot(bootloader: boolean, delay: number): void
  otp(row: number): number
  unsupported(what: string): void
}

function routines(h: RomHost): Record<string, RomCall> {
  const inFlash = (from: number, count: number) => from >= 0 && from + count <= h.flash.length
  const erase = (from: number, count: number) => {
    if (!inFlash(from, count)) return
    h.flash.fill(0xff, from, from + count)
    h.flashChanged()
    h.busy(Math.ceil(count / SECTOR) * SECTOR_ERASE)
  }
  const program = (to: number, data: number, count: number) => {
    if (!inFlash(to, count)) return
    for (let n = 0; n < count; n++) h.flash[to + n] &= h.peek((data + n) >>> 0)
    h.flashChanged()
    h.busy(Math.ceil(count / PAGE) * PAGE_PROGRAM)
  }
  const nothing = () => {}
  const done = () => 0
  return {
    CX: nothing, EX: nothing, FC: nothing, IF: nothing, XM: nothing, RA: nothing, SR: nothing,
    RC: done, SP: done, SS: done, EB: done, LP: done,
    AB: () => NOT_FOUND, GB: () => NOT_FOUND, GU: () => NOT_FOUND, CI: () => NOT_FOUND,
    RE: (a) => erase(a[0], a[1]),
    RP: (a) => program(a[0], a[1], a[2]),
    FA: (a) => a[0],
    VB: (a) => a[0],
    FO(a) {
      const operation = (a[0] >>> 16) & 7
      const from = ((a[1] >>> 0) & 0x1ffffff) | 0
      if (!inFlash(from, a[2])) return INVALID_ARGUMENT
      if ((operation === 0 && (from | a[2]) & (SECTOR - 1)) || (operation === 1 && (from | a[2]) & (PAGE - 1))) return BAD_ALIGNMENT
      if (operation === 0) erase(from, a[2])
      else if (operation === 1) program(from, a[3], a[2])
      else for (let n = 0; n < a[2]; n++) h.poke((a[3] + n) >>> 0, h.flash[from + n], 1)
      return 0
    },
    GS(a) {
      const wanted = a[2]
      const words: number[] = []
      let given = 0
      const part = (flag: number, values: readonly number[]) => {
        if (!(wanted & flag)) return
        given |= flag
        words.push(...values)
      }
      part(1, [1, ...h.chipId])
      part(2, [0])
      part(4, [1])
      part(8, [0x0c00])
      part(16, h.bootRandom)
      part(64, [0, 0, 0, 0])
      if (words.length + 1 > a[1]) return INVALID_ARGUMENT
      ;[given, ...words].forEach((v, n) => h.poke((a[0] + 4 * n) >>> 0, v, 4))
      return words.length + 1
    },
    GP(a) {
      h.poke(a[0] >>> 0, 0, 4)
      return 1
    },
    OA(a) {
      const [buffer, count, command] = a
      const row = command & 0xffff
      if (command & 0x10000) {
        h.unsupported("writing the one-time programmable memory")
        return 0
      }
      const width = command & 0x20000 ? 2 : 4
      for (let n = 0; n * width < count; n++) for (let b = 0; b < width; b++) h.poke((buffer + n * width + b) >>> 0, (h.otp(row + n) >>> (8 * b)) & 255, 1)
      return 0
    },
    RB(a) {
      h.reboot((a[0] & REBOOT_TYPES) === REBOOT_BOOTSEL, a[1] / 1000)
      return 0
    },
    UB: () => h.reboot(true, 0),
  }
}

/** The RP2350 boot ROM's entry points, written anew after its documented interface (RP2350 datasheet §5.4). */
export class Rom {
  readonly image = new Uint8Array(ROM_END)
  private readonly calls = new Map<number, RomCall>()
  private readonly entries = new Map<number, number>()

  constructor(host: RomHost) {
    const v = new DataView(this.image.buffer)
    v.setUint8(0x10, 0x4d)
    v.setUint8(0x11, 0x75)
    v.setUint8(0x12, 2)
    v.setUint8(0x13, 2)
    v.setUint16(ROM_ENTRY - 2, LOOKUP, true)
    Object.entries(routines(host)).forEach(([name, call], n) => {
      this.entries.set(code(name), FUNCTIONS + 4 * n)
      this.calls.set(FUNCTIONS + 4 * n, call)
    })
    v.setUint16(ROM_ENTRY - 4, LOOKUP, true)
    Object.entries(DATA).forEach(([name, at], n) => {
      v.setUint32(POINTERS + 4 * n, at, true)
      this.entries.set(code(name), POINTERS + 4 * n)
    })
    this.calls.set(LOOKUP, (a) => this.entries.get(a[0] & 0xffff) ?? 0)
    v.setUint32(0, NO_STACK, true)
    v.setUint32(4, ARM_ENTRY | 1, true)
    v.setUint16(ARM_LOOKUP_POINTER, ARM_LOOKUP | 1, true)
    v.setUint16(TABLE_POINTER, TABLE, true)
    ;[...this.entries].forEach(([name, at], n) => [name, at < FUNCTIONS ? DATA_ENTRY : ARM_SECURE, at < FUNCTIONS ? at : at | 1].forEach((half, k) => v.setUint16(TABLE + 6 * n + 2 * k, half, true)))
  }
  at(pc: number) {
    return this.calls.get(pc)
  }
  atArm(pc: number): RomCall | undefined {
    if (pc !== ARM_LOOKUP) return pc >= FUNCTIONS && pc < ARM_LOOKUP ? this.calls.get(pc) : undefined
    return (a) => {
      const at = this.entries.get(a[0] & 0xffff) ?? 0
      return at >= FUNCTIONS ? at | 1 : at
    }
  }
  restartsArm(pc: number) {
    return pc === ARM_ENTRY
  }
  restarts(pc: number) {
    return pc === ROM_ENTRY
  }
}
export const flashOffset = (addr: number) => addr - FLASH
