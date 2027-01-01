import type { Clocks } from "./clocks"
import type { Nor } from "./nor"
import { SLOW_HZ, XTAL_HZ } from "./soc"

const GLB = 0x20000000
const MISC = 0x20009014
const PDS = 0x2000e000
const HBN = 0x2000f000
const AON = HBN + 0x800
const EFUSE = 0x20056000
const SF = 0x2000b000
const SF_BUFFER = SF + 0x600
const SF_IMAGE = SF + 0xa0
const XIP = 0xa0000000
const XIP_SIZE = 0x4000000
/** What GLB_HW_RSV0 holds beside the crystal's kind once that is known (bl616_glb.h). */
const CRYSTAL_KNOWN = 0x5800
const COUNTER = 0xe000bff8
const PAD = GLB + 0x8c4
const WORD = 2 ** 32
const OK = 0
const ERROR = 1
const ENTERED = 0x4e424845
const LEFT_SHUT = 38
const FLASH_KNOWN = 0x80000000
const FUSE_CONTROL = EFUSE + 0x800
const FUSE_KEY = 0xbf << 8 | (1 << 18)
const FUSE_WORDS = 128
const LOAD = 20e-6
const PULSE = 12e-6
const FLASH_CONFIG_IN_IMAGE = 12
const FLASH_CONFIG_SIZE = 84
/** Where the settings of a flash keep its commands (Bouffalo SDK, bflb_sflash.h, spi_flash_cfg_type). */
const CONFIG = { READ_REGISTER: 52, WRITE_REGISTER: 56 } as const
/** GLB_SLAVE_GRP_0: the register, then the place and width of its enable, source and divider. */
const CLOCKS: readonly (readonly number[])[] = [
  [0x110, 8, 1, 7, 1, 0, 6], [0x140, 23, 1, 0, 0, 16, 6], [0x180, 24, 1, 25, 1, 16, 8], [0x1b0, 8, 1, 9, 1, 0, 5], [0x1f0, 8, 1, 9, 1, 0, 5], [0x340, 31, 1, 0, 0, 0, 0],
  [0x340, 15, 1, 0, 0, 8, 6], [0x344, 24, 1, 0, 0, 16, 8], [0x420, 27, 1, 28, 2, 30, 2], [0x430, 13, 1, 12, 1, 9, 3], [0x620, 27, 1, 28, 1, 30, 2],
]
type Trim = readonly [flag: number, enable: number, parity: number, base: number, at: number, width: number]
/** The factory trims the ROM reads, by their places in the fuses (Bouffalo SDK, bl616_ef_cfg.c). */
const TRIM: Record<string, Trim> = {
  DcdcDis: [0xf4, 19, 18, 0xf4, 17, 1], DcdcVoutSel: [0xf4, 16, 15, 0xf4, 10, 5], DcdcVoutTrim: [0x78, 31, 30, 0x78, 26, 4], Ldo11: [0x78, 7, 6, 0x78, 2, 4], Ldo18Bypass: [0xf4, 9, 8, 0xf4, 4, 1],
  Ldo18Sel: [0x78, 25, 24, 0x78, 20, 4], Ldo18Trim: [0x78, 19, 18, 0x78, 14, 4], Ldo33: [0x78, 13, 12, 0x78, 8, 4], Rc32k: [0xec, 19, 18, 0xec, 8, 10], Rc32m: [0x78, 1, 0, 0x7c, 4, 8], Usb: [0xf8, 15, 14, 0xf8, 8, 6],
  Gain: [0xf0, 27, 26, 0xf0, 14, 12], Sensor: [0xf0, 13, 12, 0xf0, 0, 12],
}
/** The first word of each key slot and the bits of its locks: the lock word, for writing and for reading (ef_data_reg.h). */
const KEY_SLOTS = [...[0, 1, 2, 3].map((n) => [0x1c + 16 * n, 0x7c, 17 + n, 27 + n]), ...[0, 1, 2, 3, 4, 5, 6].map((n) => [0x80 + 16 * n, 0xfc, 15 + n, 25 + n]), [0x6c, 0x7c, 25, 31]]

export interface RegisterHost {
  readonly nor: Nor
  readonly clocks: Clocks
  readonly efuse: { autoload(): void }
  readonly cpu: { readonly cycles: number }
  peek(addr: number): number
  poke(addr: number, value: number): void
  register(addr: number): number
  setRegister(addr: number, value: number): void
  busy(seconds: number): void
}
export type Call = (a: Int32Array) => number | readonly [low: number, high: number] | void
export type Routines = Record<string, readonly [slot: number, call: Call]>

/** The boot ROM's routines that only set or read registers, after the same functions in the Bouffalo SDK (bl616_aon.c, _glb.c, _glb_gpio.c, _hbn.c, _pds.c, _clock.c, bflb_ef_ctrl.c, bflb_sf_ctrl.c, bflb_sflash.c). */
export function registerRoutines(h: RegisterHost): Routines {
  const { nor, clocks } = h
  const read = (addr: number) => h.register(addr)
  const write = (addr: number, v: number) => h.setRegister(addr, v)
  const field = (addr: number, at: number, width: number, v: number) => {
    const mask = (2 ** width - 1) << at
    write(addr, (read(addr) & ~mask) | ((v << at) & mask))
    return OK
  }
  const get = (addr: number, at: number, width: number) => (read(addr) >>> at) & (2 ** width - 1)
  const set = (addr: number, at: number, width = 1, v = 1): Call => () => field(addr, at, width, v)
  const take = (addr: number, at: number, width = 1): Call => (a) => field(addr, at, width, a[0])
  const flag = (addr: number, at: number, inverted = false): Call => (a) => field(addr, at, 1, ((a[0] & 255) !== 0) !== inverted ? 1 : 0)
  const bitOf = (addr: number, at: number, on: boolean) => field(addr, at, 1, on ? 1 : 0)
  const wait = (us: number) => (h.busy(us * 1e-6), OK)
  const then = (call: Call, us: number): Call => (a) => (call(a), wait(us))
  const word = (addr: number) => [0, 1, 2, 3].reduce((v, n) => v | (h.peek((addr + n) >>> 0) << (8 * n)), 0)
  const store = (addr: number, bytes: ArrayLike<number>) => {
    for (let n = 0; n < bytes.length; n++) h.poke((addr + n) >>> 0, bytes[n])
    return OK
  }
  const put = (addr: number, v: number, bytes = 4) => store(addr, Array.from({ length: bytes }, (_, n) => (v >>> (8 * n)) & 255))
  const byte = (addr: number, n = 0) => h.peek((addr + n) >>> 0)
  const load = (addr: number, count: number) => Array.from({ length: count }, (_, n) => byte(addr, n))
  const clock = (n: number): Call => (a) => gate(n, a[0], a[1], a[2])
  const undivided = (n: number): Call => (a) => gate(n, a[0], 0, a[1])
  const gate = (n: number, enable: number, source: number, divider: number) => {
    const [o, enableAt, , sourceAt, sourceWidth, dividerAt, dividerWidth] = CLOCKS[n]
    if (sourceWidth) field(GLB + o, sourceAt, sourceWidth, source)
    if (dividerWidth) field(GLB + o, dividerAt, dividerWidth, divider)
    return field(GLB + o, enableAt, 1, enable)
  }

  const bonded = (pin: number) => pin < 4 || (pin > 9 && pin < 18) || (pin > 19 && pin < 23) || (pin > 26 && pin < 31)
  const pad = (does: (addr: number, a: Int32Array) => number | void, anywhere = false): Call => (a) => {
    const pin = a[0] & 255
    return anywhere || bonded(pin) ? (does(PAD + 4 * pin, a) ?? OK) : ERROR
  }
  const pads = (low: number, a: Int32Array) => (write(GLB + low + ((a[0] & 32) >> 3), 1 << (a[0] & 31)), OK)
  const shape = (pin: number, fn: number, mode: number, pull: number, drive: number, schmitt: number, output: number) => {
    if (!bonded(pin)) return ERROR
    const at = PAD + 4 * pin
    const analog = mode === 3
    field(at, 6, 1, 0)
    const v = (analog ? 0 : (mode === 1 ? 0x40 : 1) | (pull === 0 ? 0x10 : pull === 1 ? 0x20 : 0)) | (schmitt << 1) | (drive << 2) | (fn << 8) | (output << 30)
    write(at, (read(at) & ~0xc0001f7f) | v)
    return OK
  }

  const kept = (at: number, sts: number, key: number, stsAt: number, stsWidth: number, width: number, reg = HBN + 0x10c) => ({
    set: ((a) => (field(reg, stsAt, stsWidth, key), field(reg, at, width, a[0]))) as Call,
    get: ((a) => {
      if (!a[0] || get(reg, stsAt, stsWidth) !== key) return ERROR
      return put(a[0], get(reg, at, width), sts)
    }) as Call,
  })
  const [flashDelay, padsKept, sleepPadsKept] = [kept(8, 1, 6, 16, 4, 8), kept(24, 1, 2, 30, 2, 4), kept(20, 1, 2, 28, 2, 4)]
  const padControl = (n: number, c: readonly number[]) => {
    if (n > 1) return ERROR
    const [control, input, output, up, down] = c
    bitOf(HBN + 0x38, 20 + n, control !== 0)
    bitOf(HBN + 0x38, n, input !== 0)
    bitOf(HBN + 0x3c, 20 + n, up !== 0)
    bitOf(HBN + 0x3c, 10 + n, down !== 0)
    return bitOf(HBN + 0x3c, n, output !== 0)
  }
  const counter = () => {
    bitOf(HBN + 0x10, 31, true)
    bitOf(HBN + 0x10, 31, false)
    return [read(HBN + 0x0c), read(HBN + 0x10) & 255] as const
  }
  const alarm = (delay: number, low: number, high: number, how: number) => {
    write(HBN + 4, low)
    write(HBN + 8, high & 255)
    field(HBN, 4, 1, delay)
    write(HBN, read(HBN) | (how << 1))
    return OK
  }
  const brownOut = (on: number, threshold: number, mode: number) => (field(HBN + 0x2c, 4, 1, on ? 1 : 0), field(HBN + 0x2c, 1, 3, threshold), field(HBN + 0x2c, 0, 1, mode ? 1 : 0))
  const hibernate = (ldo: number, level: number, dcdc: number) => {
    field(HBN + 0x34, 6, 2, 1)
    field(HBN + 0x14, 16, 1, 0)
    field(HBN, 19, 4, ldo)
    field(HBN, 15, 4, ldo)
    bitOf(HBN, 24, dcdc !== 0)
    field(HBN + 0x30, 0, 2, 0)
    write(HBN + 0x100, ENTERED)
    if (level < 2) field(HBN, 9, 1, level)
    field(HBN, 25, 1, 0)
    return field(HBN, 7, 1, 1)
  }

  const sleepNow = (control: number, domains: number, count: number) => {
    if (count && count <= LEFT_SHUT) return ERROR
    if (count) write(PDS + 4, count - LEFT_SHUT)
    write(PDS + 0x18, domains)
    if (control & 1) {
      field(PDS + 0x0c, 8, 1, 1)
      field(PDS + 0x0c, 8, 1, 0)
      write(PDS, control & ~1)
    }
    write(PDS, control)
    return OK
  }
  const force = (a: number, b: number, c: number) => (write(PDS + 0x10, a), write(PDS + 0x14, b), write(PDS + 0x24, c), OK)
  const pulse = (addr: number, at: number) => (field(addr, at, 1, 0), field(addr, at, 1, 1), field(addr, at, 1, 0))
  const sleepPad = (pin: number) => (pin <= 15 ? pin : pin >= 20 && pin <= 34 ? pin - 4 : -1)
  const pullGroup = (group: number, up: number, down: number, input: number) => {
    bitOf(PDS + 0x30, 6 + group, up !== 0 && !get(EFUSE + 0xe0, 28, 3))
    bitOf(PDS + 0x30, 3 + group, down !== 0)
    return bitOf(PDS + 0x30, group, input !== 0)
  }

  const fuses = () => {
    h.efuse.autoload()
    h.busy(LOAD)
  }
  const burn = () => {
    let ones = 1
    for (let n = 0; n < FUSE_WORDS; n++) for (let v = read(EFUSE + 4 * n); v; v &= v - 1) ones++
    write(FUSE_CONTROL, FUSE_KEY)
    write(FUSE_CONTROL, FUSE_KEY | (1 << 16) | 8)
    write(FUSE_CONTROL, FUSE_KEY | (1 << 16) | 24)
    h.busy(ones * PULSE + LOAD)
  }
  const blank = () => {
    for (let n = 0; n < FUSE_WORDS; n++) write(EFUSE + 4 * n, 0)
  }
  /** Puts values into the words that go to the fuses, and burns them when the program says so. */
  const fuse = (values: readonly (readonly [o: number, v: number])[], program: number) => {
    if (program & 255) blank()
    for (const [o, v] of values) write(EFUSE + o, read(EFUSE + o) | v)
    if (program & 255) burn()
  }
  const parity = (v: number, width: number) => {
    let odd = 0
    for (let n = 0; n < width; n++) odd ^= (v >>> n) & 1
    return odd
  }
  const trim = (name: keyof typeof TRIM) => {
    fuses()
    const [flagIn, enable, parityAt, base, at, width] = TRIM[name]
    return { on: get(EFUSE + flagIn, enable, 1), parity: get(EFUSE + flagIn, parityAt, 1), value: get(EFUSE + base, at, width), width }
  }
  const readTrim = (name: keyof typeof TRIM): Call => (a) => {
    const t = trim(name)
    put(a[0], t.on | (t.parity << 1) | (t.value << 2))
  }
  const readCoded = (name: keyof typeof TRIM): Call => (a) => {
    const t = trim(name)
    put(a[0], t.value | (t.parity << 12) | (t.on << 13))
  }
  const applyTrim = (name: keyof typeof TRIM, addr: number, at: number): Call => () => {
    const t = trim(name)
    return t.on && t.parity === parity(t.value, t.width) ? field(addr, at, t.width, t.value) : ERROR
  }
  const address = (to: number, raw: boolean) => {
    fuses()
    const bytes = [0, 1, 2, 3, 4, 5].map((n) => get(EFUSE + 0x14 + (n & 4), 8 * (n & 3), 8))
    const zeros = bytes.reduce((n, b) => n + 8 - b.toString(2).replaceAll("0", "").length, 0)
    if (raw) return store(to, [...bytes, get(EFUSE + 0x18, 16, 6)])
    if (zeros !== get(EFUSE + 0x18, 16, 6)) return ERROR
    return store(to, bytes.reverse())
  }
  const slotOf = (n: number) => KEY_SLOTS[n & 255] ?? KEY_SLOTS[0]

  const command = (code: number, at: number, data: readonly number[], count: number) => {
    const answer = nor.command(code & 255, at, data, count)
    h.busy((data.length + count + 4) * 2e-7)
    return answer
  }
  const settled = (code: number, at: number, data: readonly number[] = []) => {
    nor.enable()
    nor.command(code & 255, at, data, 0)
    const { remaining } = nor
    nor.settle()
    h.busy(remaining)
    return OK
  }
  const send: Call = (a) => {
    const at = a[0]
    const count = word(at + 8)
    const first = word(at + 12)
    const from = byte(at, 3) ? first & 0xffffff : 0
    const buffer = Array.from({ length: Math.ceil(count / 4) }, (_, n) => read(SF_BUFFER + 4 * n))
    const bytes = buffer.flatMap((v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24]).slice(0, count)
    const answer = command(first >>> 24, from, byte(at) ? bytes : [], byte(at) ? 0 : count)
    for (let n = 0; n < answer.length; n += 4) write(SF_BUFFER + n, [0, 1, 2, 3].reduce((v, k) => v | ((answer[n + k] ?? 0) << (8 * k)), 0))
  }
  const configure = (to: number) => store(to, nor.data.subarray(FLASH_CONFIG_IN_IMAGE, FLASH_CONFIG_IN_IMAGE + FLASH_CONFIG_SIZE))
  const flash = (from: number, to: number, count: number) => {
    store(to, nor.command(0x03, from, [], count))
    h.busy(count / 40e6)
    return OK
  }
  /** Reads the flash the way the core sees it, from its very start whatever the offset of the program. */
  const flashView = (from: number, to: number, count: number) => {
    const offset = read(SF_IMAGE)
    write(SF_IMAGE, 0)
    store(to, load(XIP + ((from >>> 0) % XIP_SIZE), count))
    write(SF_IMAGE, offset)
    h.busy(count / 40e6)
    return OK
  }
  const region = (n: number) => SF + 0x200 + 0x80 * (n & 3)
  const swapped = (v: number) => ((v & 255) << 24) | ((v & 0xff00) << 8) | ((v >> 8) & 0xff00) | (v >>> 24)
  const keyWords = [4, 8, 6, 8]
  const cipherKey = (big: boolean, both = false): Call => (a) => {
    field(SF + 0x28, 1, 2, a[2])
    if (a[1]) for (let n = 0; n < (both ? 8 : keyWords[a[2] & 3]); n++) write(region(a[0]) + 4 * (big ? n : 7 - n), big ? word(a[1] + 4 * n) : swapped(word(a[1] + 4 * n)))
  }
  const cipherVector = (big: boolean): Call => (a) => {
    if (!a[1]) return
    for (let n = 0; n < 3; n++) write(region(a[0]) + 0x20 + 4 * (big ? n : 3 - n), big ? word(a[1] + 4 * n) : swapped(word(a[1] + 4 * n)))
    write(region(a[0]) + (big ? 0x2c : 0x20), big ? swapped(a[2]) : a[2])
  }
  const unitVector = (big: boolean): Call => (a) => {
    if (!a[1]) return
    for (let n = 0; n < 3; n++) write(region(a[0]) + 0x20 + 4 * (big ? n : n + 1), word(a[1] + 4 + 4 * n))
    write(region(a[0]) + (big ? 0x2c : 0x20), big ? swapped(a[2]) : a[2])
  }
  const delay = (n: number) => (n > 0 ? 8 | (n - 1) : 0)
  const owner = (n: number) => {
    field(SF + 4, 28, 1, n ? 1 : 0)
    field(SF + 4, 30, 1, n === 1 ? 1 : 0)
  }
  const none: Call = () => OK
  const secondPort = (lag: number, inverted: number) => {
    field(SF + 0xc0, 8, 4, delay(lag))
    bitOf(SF + 0xc0, 2, inverted !== 0)
  }

  const counts = () => {
    const low = read(COUNTER) >>> 0
    return (read(COUNTER + 4) >>> 0) * WORD + low
  }
  const timerHz = (divided = true) => (get(MISC, 29, 1) ? clocks.cpu : clocks.xclk) / (divided ? get(MISC, 0, 10) + 1 : 1)
  const long = (v: number) => [Math.floor(v) % WORD | 0, Math.floor(v / WORD) | 0] as const
  const system = (n: number) => Math.round([clocks.root & 2 ? clocks.cpu * (get(GLB + 0x90, 8, 8) + 1) : clocks.xclk, clocks.cpu, 0, clocks.bus, SLOW_HZ, clocks.xclk, XTAL_HZ][n] ?? 0)
  const peripheral = (n: number) =>
    Math.round([clocks.uartHz, clocks.uartHz, clocks.uartHz, clocks.spiHz, 0, 160e6 / (get(GLB + 0x1f0, 0, 5) + 1), 0, clocks.i2cHz, clocks.i2cHz, 0, clocks.flashHz(read(GLB + 0x170)), clocks.i2sHz, clocks.infraredHz(read(GLB + 0x140)), 0, clocks.adcHz][n] ?? 0)

  return {
    AON_Power_Off_BG: [4, then(set(AON + 0x10, 0, 1, 0), 55)],
    AON_Power_Off_LDO15_RF: [5, set(AON + 0x80, 1, 1, 0)],
    AON_Power_Off_MBG: [6, set(AON + 0x80, 0, 1, 0)],
    AON_Power_Off_SFReg: [7, set(AON + 0x80, 2, 1, 0)],
    AON_Power_Off_XTAL: [8, set(AON + 0x80, 4, 2, 0)],
    AON_Power_On_BG: [9, then(set(AON + 0x10, 0), 55)],
    AON_Power_On_LDO15_RF: [10, then(set(AON + 0x80, 1), 90)],
    AON_Power_On_MBG: [11, then(set(AON + 0x80, 0), 55)],
    AON_Power_On_SFReg: [12, then(set(AON + 0x80, 2), 10)],
    AON_Power_On_XTAL: [13, then(set(AON + 0x80, 4, 2, 3), 1000)],
    AON_Trim_DcdcDis: [15, applyTrim("DcdcDis", AON + 0x14, 30)],
    AON_Trim_DcdcVoutSel: [16, applyTrim("DcdcVoutSel", AON + 0x14, 0)],
    AON_Trim_DcdcVoutTrim: [17, applyTrim("DcdcVoutTrim", AON + 0x24, 0)],
    AON_Trim_Ldo11socVoutTrim: [18, applyTrim("Ldo11", AON + 0x1c, 0)],
    AON_Trim_Usb20RcalCode: [19, applyTrim("Usb", AON + 0x2c, 24)],

    CPU_MTimer_Delay_MS: [21, (a) => wait(1000 * (a[0] >>> 0))],
    CPU_MTimer_Delay_US: [22, (a) => wait(a[0] >>> 0)],
    CPU_Reset_MTimer: [23, () => (field(MISC, 30, 1, 1), field(MISC, 30, 1, 0))],
    CPU_Set_MTimer_CLK: [24, (a) => (field(MISC, 29, 1, a[1]), field(MISC, 31, 1, 0), field(MISC, 0, 10, a[2]), bitOf(MISC, 31, (a[0] & 255) !== 0))],
    CPU_Set_MTimer_RST: [25, flag(MISC, 30)],
    CPU_Get_MTimer_Clock: [26, () => Math.round(timerHz())],
    CPU_Get_MTimer_Source_Clock: [27, () => Math.round(timerHz(false))],
    CPU_Get_CPU_Cycle: [34, () => long(h.cpu.cycles)],
    CPU_Get_MTimer_Counter: [35, () => long(counts())],
    CPU_Get_MTimer_MS: [36, () => long((counts() / timerHz()) * 1e3)],
    CPU_Get_MTimer_US: [37, () => long((counts() / timerHz()) * 1e6)],
    Clock_Peripheral_Clock_Get: [31, (a) => peripheral(a[0] & 255)],
    Clock_System_Clock_Get: [32, (a) => system(a[0] & 255)],
    SystemCoreClockGet: [33, () => system(1)],

    EF_Ctrl_Read_Chip_ID: [40, (a) => (store(a[0] + 6, [0, 0]), address(a[0], false))],
    EF_Ctrl_Read_MAC_Address: [41, (a) => address(a[0], false)],
    EF_Ctrl_Read_MAC_Address_Raw: [42, (a) => address(a[0], true)],
    EF_Ctrl_AutoLoad_Done: [43, () => get(FUSE_CONTROL, 1, 1)],
    EF_Ctrl_Busy: [44, () => get(FUSE_CONTROL, 2, 1)],
    EF_Ctrl_Get_Trim_Parity: [46, (a) => parity(a[0], a[1] & 255)],
    EF_Ctrl_Is_All_Bits_Zero: [47, (a) => ((a[0] >>> (a[1] & 31)) & (2 ** Math.min(32, a[2] & 255) - 1) ? 0 : 1)],
    EF_Ctrl_Read_FlashDlyCoe: [48, () => (fuses(), get(EFUSE + 0x7c, 13, 1))],
    EF_Ctrl_Clear: [49, (a) => { for (let n = 0; n < a[1]; n++) write(EFUSE + 4 * (a[0] + n), 0) }],
    EF_Ctrl_Load_Efuse_R0: [52, () => fuses()],
    EF_Ctrl_Program_Direct_R0: [53, (a) => {
      blank()
      for (let n = 0; n < a[2]; n++) write(EFUSE + 4 * (a[0] + n), word(a[1] + 4 * n))
      burn()
    }],
    EF_Ctrl_Program_Efuse_0: [54, () => burn()],
    EF_Ctrl_Read_ADC_Gain_Trim: [55, readCoded("Gain")],
    EF_Ctrl_Read_AES_Key: [56, (a) => {
      fuses()
      for (let n = 0; n < a[2]; n++) put(a[1] + 4 * n, read(EFUSE + slotOf(a[0])[0] + 4 * n))
    }],
    EF_Ctrl_Read_Dbg_Pwd: [57, (a) => {
      fuses()
      put(a[1], read(EFUSE + (a[0] & 1 ? 0x0c : 0x04)))
      put(a[2], read(EFUSE + (a[0] & 1 ? 0x10 : 0x08)))
    }],
    EF_Ctrl_Read_DcdcDis_Trim: [58, readTrim("DcdcDis")],
    EF_Ctrl_Read_DcdcVoutSel_Trim: [59, readTrim("DcdcVoutSel")],
    EF_Ctrl_Read_DcdcVoutTrim_Trim: [60, readTrim("DcdcVoutTrim")],
    EF_Ctrl_Read_Device_Info: [61, (a) => (fuses(), void put(a[0], read(EFUSE + 0x18)))],
    EF_Ctrl_Read_Direct_R0: [62, (a) => {
      fuses()
      for (let n = 0; n < a[2]; n++) put(a[1] + 4 * n, read(EFUSE + 4 * (a[0] + n)))
    }],
    EF_Ctrl_Read_Ldo11socVoutTrim_Trim: [63, readTrim("Ldo11")],
    EF_Ctrl_Read_Ldo18ioBypass_Trim: [64, readTrim("Ldo18Bypass")],
    EF_Ctrl_Read_Ldo18ioVoutSel_Trim: [65, readTrim("Ldo18Sel")],
    EF_Ctrl_Read_Ldo18ioVoutTrim_Trim: [66, readTrim("Ldo18Trim")],
    EF_Ctrl_Read_Ldo33VoutTrim_Trim: [67, readTrim("Ldo33")],
    EF_Ctrl_Read_RC32K_Trim: [68, readTrim("Rc32k")],
    EF_Ctrl_Read_RC32M_Trim: [69, readTrim("Rc32m")],
    EF_Ctrl_Read_Secure_Boot: [70, (a) => (fuses(), void store(a[0], [get(EFUSE, 0, 2), get(EFUSE, 0, 2)]))],
    EF_Ctrl_Read_Secure_Cfg: [71, (a) => (fuses(), void store(a[0], [get(EFUSE, 28, 4), get(EFUSE, 26, 2), get(EFUSE, 24, 2), get(EFUSE, 4, 2)]))],
    EF_Ctrl_Read_Sw_Usage: [72, (a) => (fuses(), void put(a[1], read(EFUSE + 0x5c + 4 * (a[0] & 3))))],
    EF_Ctrl_Read_TSEN_Trim: [73, readCoded("Sensor")],
    EF_Ctrl_Read_Usb20RcalCode_Trim: [74, readTrim("Usb")],
    EF_Ctrl_Readlock_AES_Key: [75, (a) => fuse([[slotOf(a[0])[1], 1 << slotOf(a[0])[3]]], a[1])],
    EF_Ctrl_Readlock_Dbg_Pwd: [76, (a) => fuse([[0x7c, 1 << 26]], a[0])],
    EF_Ctrl_Set_sf_key_re_sel: [77, (a) => fuse([[0, (a[0] & 3) << 12]], 1)],
    EF_Ctrl_Sw_AHB_Clk_0: [78, () => (write(FUSE_CONTROL, FUSE_KEY), void h.busy(4e-6))],
    EF_Ctrl_Write_AES_Key: [79, (a) => fuse(Array.from({ length: a[2] }, (_, n) => [slotOf(a[0])[0] + 4 * n, word(a[1] + 4 * n)] as const), a[3])],
    EF_Ctrl_Write_Dbg_Pwd: [80, (a) => fuse([[a[0] & 1 ? 0x0c : 0x04, a[1]], [a[0] & 1 ? 0x10 : 0x08, a[2]]], a[3])],
    EF_Ctrl_Write_MAC_Address: [81, (a) => {
      const b = load(a[0], 6).reverse()
      const zeros = b.reduce((n, v) => n + 8 - v.toString(2).replaceAll("0", "").length, 0)
      fuse([[0x14, b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)], [0x18, b[4] | (b[5] << 8) | ((zeros & 63) << 16)]], a[1])
    }],
    EF_Ctrl_Write_Secure_Boot: [82, (a) => fuse([[0x5c, (byte(a[0]) & 1) << 7], [0, byte(a[1]) & 3]], a[2])],
    EF_Ctrl_Write_Secure_Cfg: [83, (a) => {
      const [mode, first, second, boot] = load(a[0], 4)
      fuse([[0, (mode << 28) | ((first & 3) << 26) | ((second & 3) << 24) | ((boot & 3) << 4)]], a[1])
    }],
    EF_Ctrl_Write_Sw_Usage: [84, (a) => fuse([[0x5c + 4 * (a[0] & 3), a[1]]], a[2])],
    EF_Ctrl_Writelock_AES_Key: [85, (a) => fuse([[slotOf(a[0])[1], 1 << slotOf(a[0])[2]]], a[1])],
    EF_Ctrl_Writelock_Dbg_Pwd: [86, (a) => fuse([[0x7c, 1 << 15]], a[0])],
    EF_Ctrl_Writelock_MAC_Address: [87, (a) => fuse([[0x7c, 1 << 16]], a[0])],
    EF_Ctrl_Writelock_Sw_Usage: [88, (a) => fuse([[0x7c, 1 << (21 + (a[0] & 3))]], a[1])],

    GLB_BMX_TO_Init: [91, (a) => (field(GLB + 0x320, 0, 4, byte(a[0])), field(GLB + 0x320, 5, 1, byte(a[0], 1)))],
    GLB_Clr_BMX_TO_Status: [92, () => pulse(GLB + 0x320, 6)],
    GLB_Clr_EMI_Reset_Gate: [93, () => (field(GLB + 0x540, 16, 1, 0), field(GLB + 0x588, 16, 1, 1))],
    GLB_Clr_Reset_Reason: [94, () => pulse(GLB + 0x530, 7)],
    GLB_Config_SDIO_Host_Interrupt_CPU: [95, flag(GLB + 0x440, 0, true)],
    GLB_Config_SDIO_Host_Reset_SDU: [96, (a) => field(GLB + 0x440, 1, 2, a[0] & 255 ? 0 : 3)],
    GLB_Config_SDIO_Host_Reset_System: [97, flag(GLB + 0x440, 3)],
    GLB_Get_MCU_System_CLK_Div: [99, (a) => (put(a[0], get(GLB + 0x90, 8, 8), 1), put(a[1], get(GLB + 0x90, 16, 8), 1))],
    GLB_Get_Auto_Calc_Xtal_Type: [98, (a) => {
      const v = read(GLB + 0x5c0)
      const known = (v & 0xff00) === CRYSTAL_KNOWN
      put(a[0], known ? v & 255 : 0, 1)
      return known ? OK : ERROR
    }],
    GLB_Set_Auto_Calc_Xtal_Type: [125, (a) => field(GLB + 0x5c0, 0, 16, CRYSTAL_KNOWN | (a[0] & 255))],
    GLB_Set_SSC_CLK_From_WIFIPLL: [159, (a) => {
      bitOf(GLB + 0x840, 29, (a[0] & 255) !== 0)
      wait(3)
      for (const on of [1, 0, 1]) {
        field(GLB + 0x840, 28, 1, on)
        if (on === 0) wait(4)
      }
      return OK
    }],
    GLB_Get_Reset_Reason: [100, (a) => put(a[0], read(GLB + 0x530) & 127)],
    GLB_IR_RX_GPIO_Sel: [101, (a) => {
      const pin = a[0] & 255
      if (pin > 8 && pin < 24) field(GLB + 0x144, 8, 4, pin - 8)
      return pin ? ERROR : field(GLB + 0x144, 8, 4, 0)
    }],
    GLB_Invert_ETH_REF_O_CLK: [102, flag(GLB + 0x390, 6)],
    GLB_Invert_ETH_RX_CLK: [103, flag(GLB + 0x390, 10)],
    GLB_Invert_ETH_TX_CLK: [104, flag(GLB + 0x390, 7)],
    GLB_MCU_SW_System_Reset: [105, (a) => pulse(GLB + 0x548, a[0] & 31)],
    GLB_Platform_Wakeup_PDS_Enable: [110, flag(GLB + 0x250, 31)],
    GLB_Power_Off_WIFIPLL: [112, () => (field(GLB + 0x810, 11, 1, 0), field(GLB + 0x810, 10, 1, 0))],
    GLB_Sel_MCU_TMR_GPIO_Clock: [120, (a) => (field(GLB + 0x258, 8 + (a[0] & 3), 1, 0), field(GLB + 0x258, 12, 2, a[0] & 3))],
    GLB_Set_ADC_CLK: [121, clock(0)],
    GLB_Set_Audio_ADC_CLK: [122, undivided(6)],
    GLB_Set_Audio_AUTO_CLK: [123, flag(GLB + 0x340, 31)],
    GLB_Set_Audio_SOLO_CLK: [124, undivided(7)],
    GLB_Set_CAM_CLK: [126, clock(8)],
    GLB_Set_CPU_Reset_Address: [127, (a) => (a[0] & 255 ? ERROR : (write(PDS + 0x148, a[1]), OK))],
    GLB_Set_DBI_CLK: [129, clock(4)],
    GLB_Set_DIG_32K_CLK: [130, (a) => (bitOf(GLB + 0x250, 13, (a[1] & 255) !== 0), field(GLB + 0x250, 0, 11, a[2]), bitOf(GLB + 0x250, 12, (a[0] & 255) !== 0))],
    GLB_Set_DMA_CLK: [133, (a) => bitOf(GLB + 0x130, 24 + (a[1] & 7), (a[0] & 255) !== 0)],
    GLB_Set_ETH_REF_O_CLK_Sel: [135, take(GLB + 0x390, 5)],
    GLB_Set_IR_CLK: [139, clock(1)],
    GLB_Set_ISP_Muxpll_80M_Sel: [140, take(GLB + 0x254, 0, 2)],
    GLB_Set_MCU_Muxpll_160M_Sel: [141, take(GLB + 0x254, 10, 2)],
    GLB_Set_MCU_Muxpll_80M_Sel: [142, take(GLB + 0x254, 8, 2)],
    GLB_Set_PDM_IO_Sel: [146, take(GLB + 0x1e0, 0)],
    GLB_Set_PSRAMB_CLK_Sel: [148, clock(10)],
    GLB_Set_Peripheral_DMA_CN: [150, (a) => (a[1] & 255 ? OK : field(GLB + 0x138, a[0] & 31, 1, 0))],
    GLB_Set_SDH_CLK: [151, clock(9)],
    GLB_Set_SFlash2_IO_PARM: [153, flag(GLB + 0x510, 11)],
    GLB_Set_SFlash_IO_PARM: [154, (a) => {
      const own = (a[0] & 255) !== 0
      bitOf(GLB + 0x510, 9, own)
      bitOf(GLB + 0x510, 8, !own || (a[1] & 255) !== 0)
      return bitOf(GLB + 0x510, 10, !own || (a[2] & 255) !== 0)
    }],
    GLB_Set_SRAM_PARM: [156, (a) => write(GLB + 0x608, a[0])],
    GLB_Set_SRAM_RET: [157, (a) => write(GLB + 0x600, a[0])],
    GLB_Set_SRAM_SLP: [158, (a) => write(GLB + 0x604, a[0])],
    GLB_Set_Slave_Grp_0_CLK: [160, (a) => (CLOCKS[a[0] & 255] ? gate(a[0] & 255, a[1], a[2], a[3]) : ERROR)],
    GLB_Trim_Ldo18ioBypass: [164, applyTrim("Ldo18Bypass", GLB + 0x884, 1)],
    GLB_Trim_Ldo18ioVoutSel: [165, applyTrim("Ldo18Sel", GLB + 0x884, 24)],
    GLB_Trim_Ldo18ioVoutTrim: [166, applyTrim("Ldo18Trim", GLB + 0x884, 28)],
    GLB_UART_Fun_Sel: [167, (a) => field(GLB + (a[0] & 8 ? 0x158 : 0x154), 4 * (a[0] & 7), 4, a[1])],
    GLB_UART_Sig_Swap_Set: [168, (a) => bitOf(GLB + 0x510, 2 + (a[0] & 3), (a[1] & 255) !== 0)],
    GLB_WIFIPLL_Ref_Clk_Sel: [169, (a) => field(GLB + 0x814, 16, 2, a[0] || 1)],
    GLB_Get_Core_Type: [170, none],
    GLB_Get_MCU_Muxpll_160M_Sel: [171, () => get(GLB + 0x254, 10, 2)],
    GLB_Get_MCU_Muxpll_80M_Sel: [172, () => get(GLB + 0x254, 8, 2)],
    GLB_Get_SRAM_PARM: [173, () => read(GLB + 0x608)],
    GLB_Get_SRAM_RET: [174, () => read(GLB + 0x600)],
    GLB_Get_SRAM_SLP: [175, () => read(GLB + 0x604)],
    GLB_Get_BMX_TO_Status: [176, () => get(GLB + 0x320, 11, 4)],
    GLB_Clr_GPIO_IntStatus: [177, pad((at) => (field(at, 20, 1, 1), field(at, 20, 1, 0)), true)],
    GLB_Embedded_Flash_Pad_Enable: [178, none],
    GLB_GPIO_Clr: [179, (a) => pads(0xaf4, a)],
    GLB_GPIO_Fifo_Push: [184, (a) => {
      for (let n = 0; n < a[1]; n++) write(GLB + 0xb04, word(a[0] + 4 * n))
      return OK
    }],
    GLB_GPIO_Func_Init: [185, (a) => {
      for (const pin of load(a[1], a[2] & 255)) shape(pin, a[0] & 31, (a[0] & 31) === 10 ? 3 : 2, 0, 1, 1, 0)
      return OK
    }],
    GLB_GPIO_Init: [186, (a) => {
      const [pin, fn, mode, pull, drive, schmitt, output] = load(a[0], 7)
      return shape(pin, fn & 31, mode, pull, drive & 3, schmitt & 1, output & 3)
    }],
    GLB_GPIO_Input_Disable: [187, pad((at) => field(at, 0, 1, 0), true)],
    GLB_GPIO_Input_Enable: [188, pad((at) => field(at, 0, 1, 1), true)],
    GLB_GPIO_IntMask: [189, pad((at, a) => field(at, 22, 1, a[1]), true)],
    GLB_GPIO_Int_Init: [190, (a) => {
      const [pin, trigger, mask] = load(a[0], 3)
      if (!bonded(pin)) return ERROR
      field(PAD + 4 * pin, 16, 4, trigger)
      return field(PAD + 4 * pin, 22, 1, mask)
    }],
    GLB_GPIO_Output_Disable: [191, pad((at) => field(at, 6, 1, 0), true)],
    GLB_GPIO_Output_Enable: [192, pad((at) => field(at, 6, 1, 1))],
    GLB_GPIO_Set: [193, (a) => (bonded(a[0] & 255) ? pads(0xaec, a) : ERROR)],
    GLB_GPIO_Set_HZ: [194, (a) => shape(a[0] & 255, 11, 0, 0, 0, 0, read(PAD + 4 * (a[0] & 255)) >>> 30) || field(PAD + 4 * (a[0] & 255), 0, 1, 0)],
    GLB_GPIO_Write: [195, pad((at, a) => bitOf(at, 24, (a[1] & 255) !== 0))],
    GLB_Get_GPIO_IntStatus: [199, (a) => get(PAD + 4 * (a[0] & 255), 21, 1)],
    GLB_GPIO_Read: [201, (a) => get(PAD + 4 * (a[0] & 255), 28, 1)],
    GLB_GPIO_Get_Fun: [202, (a) => get(PAD + 4 * (a[0] & 255), 8, 5)],

    HBN_32K_Sel: [203, take(HBN + 0x30, 3, 2)],
    HBN_Aon_Pad_Cfg: [204, (a) => (a[2] ? padControl(a[1] & 255, load(a[2], 5)) : ERROR)],
    HBN_Aon_Pad_Cfg_Set: [205, (a) => bitOf(HBN + 0x38, 20 + (a[1] & 3), (a[0] & 255) !== 0)],
    HBN_Aon_Pad_Ctrl: [206, (a) => (write(HBN + 0x38, a[0]), write(HBN + 0x3c, a[1]), OK)],
    HBN_Aon_Pad_WakeUpCfg: [207, (a) => (field(HBN + 0x14, 27, 1, a[3]), field(HBN + 0x14, 24, 3, a[4]), field(HBN + 0x14, 16, 1, a[0]), field(HBN + 0x14, 4, 4, a[2]), field(HBN + 0x14, 0, 4, a[1]))],
    HBN_Clear_Gpio_Keep: [208, (a) => (field(HBN + 0x38, 28, 3, a[0]), field(HBN + 0x38, 31, 1, a[0] >> 3))],
    HBN_Clear_IRQ: [209, (a) => (write(HBN + 0x1c, 1 << (a[0] & 31)), write(HBN + 0x1c, 0), OK)],
    HBN_Clear_PDS_Gpio_Keep: [210, (a) => {
      field(PDS + 0x24, 16, 3, a[0])
      write(PDS, (read(PDS) & 0x7ffffffe) | (((a[0] >> 3) & 1) << 31))
      return OK
    }],
    HBN_Clear_RTC_INT: [212, () => (write(HBN, read(HBN) & ~14), OK)],
    HBN_Disable_AComp0_IRQ: [213, set(HBN + 0x14, 20, 2, 0)],
    HBN_Disable_AComp1_IRQ: [214, set(HBN + 0x14, 22, 2, 0)],
    HBN_Disable_BOD_IRQ: [215, set(HBN + 0x14, 18, 1, 0)],
    HBN_Enable_AComp0_IRQ: [216, set(HBN + 0x14, 20, 2, 1)],
    HBN_Enable_AComp1_IRQ: [217, set(HBN + 0x14, 22, 2, 1)],
    HBN_Enable_BOD_IRQ: [218, set(HBN + 0x14, 18)],
    HBN_GPIO_INT_Disable: [220, set(HBN + 0x14, 4, 4, 0)],
    HBN_GPIO_INT_Enable: [221, take(HBN + 0x14, 0, 4)],
    HBN_Get_Flash_Power_Delay: [222, flashDelay.get],
    HBN_Get_Gpio_Keep: [223, padsKept.get],
    HBN_Get_Ldo18io_Power_Delay_Config: [224, (a) => {
      if (!a[0] || !a[1] || get(HBN + 0x108, 16, 8) !== 0x52) return ERROR
      put(a[0], get(HBN + 0x108, 11, 5), 2)
      return put(a[1], get(HBN + 0x108, 0, 11), 2)
    }],
    HBN_Get_PDS_Gpio_Keep: [225, sleepPadsKept.get],
    HBN_Get_RTC_Timer_Val: [226, (a) => counter().reduce((_, v, n) => put(a[n], v), OK)],
    HBN_Hw_Pu_Pd_Cfg: [228, flag(HBN + 0x14, 16)],
    HBN_Keep_On_RC32K: [229, set(HBN + 0x30, 5)],
    HBN_Pin_WakeUp_Mask: [235, take(HBN + 0x14, 4, 4)],
    HBN_Power_Off_RC32K: [236, set(HBN + 0x30, 5, 1, 0)],
    HBN_Reset: [239, () => pulse(HBN, 12)],
    HBN_Set_BOD_Cfg: [240, (a) => {
      const [on, interrupts, threshold, resets] = load(a[0], 4)
      bitOf(HBN + 0x14, 18, interrupts !== 0)
      return brownOut(on, threshold, resets)
    }],
    HBN_Set_BOD_Config: [241, (a) => brownOut(a[0] & 255, a[1] & 255, a[2] & 255)],
    HBN_Set_Core_Reboot_Config: [242, (a) => (field(HBN + 0x108, 28, 4, 4), bitOf(HBN + 0x108, 25, (a[1] & 255) !== 0))],
    HBN_Set_Flash_Power_Delay: [243, flashDelay.set],
    HBN_Set_GPADC_CLK_Sel: [244, take(HBN + 0x20, 8)],
    HBN_Set_Gpio_Keep: [245, padsKept.set],
    HBN_Set_HRAM_Ret: [246, set(HBN + 0x34, 6, 2, 1)],
    HBN_Set_HRAM_slp: [247, set(HBN + 0x34, 6, 2, 2)],
    HBN_Set_Ldo11_All_Vout: [248, (a) => (field(HBN + 0x30, 28, 4, a[0]), field(HBN + 0x30, 24, 4, a[0]), field(HBN + 0x30, 16, 4, a[0]))],
    HBN_Set_Ldo11_Aon_Vout: [249, take(HBN + 0x30, 28, 4)],
    HBN_Set_Ldo11_Rt_Vout: [250, take(HBN + 0x30, 24, 4)],
    HBN_Set_Ldo11_Soc_Vout: [251, take(HBN + 0x30, 16, 4)],
    HBN_Set_Ldo18io_Power_Delay_Config: [252, (a) => (field(HBN + 0x108, 16, 8, 0x52), field(HBN + 0x108, 11, 5, a[0]), field(HBN + 0x108, 0, 11, a[1]))],
    HBN_Set_PDS_Gpio_Keep: [255, sleepPadsKept.set],
    HBN_Set_RTC_Timer: [258, (a) => alarm(a[0], a[1], a[2], a[3] & 7)],
    HBN_Set_Status_Flag: [259, (a) => (write(HBN + 0x100, a[0]), OK)],
    HBN_Set_UART_CLK_Sel: [260, (a) => (field(HBN + 0x30, 15, 1, (a[0] & 255) > 1 ? 1 : 0), field(HBN + 0x30, 2, 1, (a[0] & 255) === 1 ? 1 : 0))],
    HBN_Set_Wakeup_Addr: [262, (a) => (write(HBN + 0x104, a[0]), OK)],
    HBN_Trim_Ldo33VoutTrim: [264, applyTrim("Ldo33", HBN + 0x40, 20)],
    HBN_Trim_RC32K: [265, (a) => applyTrim("Rc32k", HBN + 0x200, 22)(a) || field(HBN + 0x200, 19, 1, 1)],
    HBN_Get_BOD_OUT_State: [266, () => get(HBN + 0x2c, 5, 1)],
    HBN_Get_INT_State: [267, (a) => get(HBN + 0x18, a[0] & 31, 1)],
    HBN_Get_Status_Flag: [272, () => read(HBN + 0x100)],
    HBN_Get_Wakeup_Addr: [273, () => read(HBN + 0x104)],
    HBN_Get_Core_Unhalt_Config: [274, () => (get(HBN + 0x108, 28, 4) === 4 ? get(HBN + 0x108, 25, 1) : 0)],
    HBN_Get_Pin_Wakeup_Mode: [275, () => get(HBN + 0x14, 0, 4)],
    HBN_Enable: [277, (a) => hibernate(a[1], a[2] & 255, a[3] & 255)],
    HBN_Mode_Enter: [278, (a) => {
      const c = a[0]
      const [sources, trigger, level, ldo, dcdc] = [byte(c, 8), byte(c, 9), byte(c, 16), byte(c, 17), byte(c, 18)]
      const sleep = word(c + 4)
      field(HBN + 0x30, 3, 2, byte(c) ? 1 : 0)
      field(HBN + 0x14, 16, 1, 0)
      field(HBN + 0x14, 4, 4, ~sources)
      if (sources) field(HBN + 0x14, 0, 4, trigger)
      field(HBN, 0, 1, 0)
      if (sleep) {
        alarm(1, sleep, 0, 1)
        field(HBN, 0, 1, 1)
      }
      nor.command(0xb9, 0, [], 0)
      return hibernate(ldo, level, dcdc)
    }],
    HBN_Power_Down_Flash: [279, () => void nor.command(0xb9, 0, [], 0)],

    ...Object.fromEntries([
      "DCache_Clean_All", "DCache_Clean_By_Addr", "DCache_Clean_Invalid_All", "DCache_Clean_Invalid_By_Addr", "DCache_Disable", "DCache_Enable", "DCache_Invalid_All", "DCache_Invalid_By_Addr",
      "ICache_Disable", "ICache_Enable", "ICache_Invalid_All", "ICache_Invalid_By_Addr", "Set_Cache_Setting_By_ID", "Set_Wrap", "DCache_Write_Set",
    ].map((name, n) => [`L1C_${name}`, [280 + n, none] as const])),

    PDS_Default_Level_Config: [295, (a) => {
      const [control, second, third, domains, fifth] = [0, 4, 8, 12, 16].map((o) => word(a[0] + o))
      force(second, third, fifth)
      sleepNow(control, domains, a[1] >>> 0)
      return OK
    }],
    PDS_Disable_GPIO_Keep: [296, () => (write(PDS, read(PDS) & 0x7ffffffe), field(PDS + 0x24, 16, 3, 0))],
    PDS_Enable: [297, (a) => sleepNow(word(a[0]), word(a[1]), a[2] >>> 0)],
    PDS_Force_Config: [298, (a) => force(word(a[0]), word(a[1]), word(a[2]))],
    PDS_IntClear: [299, () => pulse(PDS + 0x0c, 8)],
    PDS_IntMask: [300, (a) => bitOf(PDS + 0x0c, 4 + (a[0] & 3), (a[1] & 255) !== 0)],
    PDS_RAM_Config: [301, (a) => {
      if ([0, 1, 2, 3].some((n) => !a[n])) return ERROR
      ;[0x20, 0x28, 0x48, 0x4c].forEach((o, n) => write(PDS + o, word(a[n])))
      return OK
    }],
    PDS_Set_Flash_Pad_Pull_None: [302, () => pullGroup(0, 0, 0, 0)],
    PDS_Set_Flash_Pad_Pull_None_Fast: [303, () => (write(PDS + 0x30, read(PDS + 0x30) & ~0x49), OK)],
    PDS_Set_GPIO_Pad_IntClr: [304, (a) => pulse(PDS + 0x40, 2 + 8 * (a[0] & 3))],
    PDS_Set_GPIO_Pad_IntMask: [305, (a) => (sleepPad(a[0] & 255) < 0 ? ERROR : bitOf(PDS + 0x34, sleepPad(a[0] & 255), (a[1] & 255) !== 0))],
    PDS_Set_GPIO_Pad_IntMode: [306, (a) => field(PDS + 0x40, 4 + 8 * (a[0] & 3), 4, a[1])],
    PDS_Set_GPIO_Pad_Pn_Pu_Pd_Ie: [307, (a) => pullGroup(a[0] & 1, a[1] & 255, a[2] & 255, a[3] & 255)],
    PDS_Set_MCU0_Clock_Disable: [308, set(PDS + 0x114, 8, 1, 0)],
    PDS_Set_MCU0_Clock_Enable: [309, set(PDS + 0x114, 8)],
    PDS_Set_MCU0_Reset_Address: [310, (a) => (write(PDS + 0x148, a[0]), OK)],
    PDS_Set_USB_Resume: [311, set(PDS + 0x500, 1)],
    PDS_Set_USB_Suspend: [312, set(PDS + 0x500, 1, 1, 0)],
    PDS_Trim_RC32M: [313, (a) => (field(PDS + 0x300, 19, 1, 1), applyTrim("Rc32m", PDS + 0x308, 22)(a) || field(PDS + 0x308, 31, 1, 1))],
    PDS_Turn_Off_USB: [314, () => (write(PDS + 0x504, read(PDS + 0x504) & ~0x4d), field(PDS + 0x500, 0, 2, 0))],
    PDS_Turn_On_USB: [315, (a) => {
      write(PDS + 0x504, (read(PDS + 0x504) & ~12) | 0x40)
      field(PDS + 0x504, 0, 1, 1)
      field(PDS + 0x500, 0, 1, 0)
      field(PDS + 0x500, 1, 1, 1)
      field(PDS + 0x500, 0, 1, 1)
      return wait(a[0] & 255 ? 5000 : 3000)
    }],
    PDS_Get_GPIO_Pad_IntStatus: [316, (a) => (sleepPad(a[0] & 255) < 0 ? 0 : get(PDS + 0x44, sleepPad(a[0] & 255), 1))],
    PDS_Get_IntStatus: [317, (a) => get(PDS + 0x0c, a[0] & 3, 1)],

    SF_Cfg_Deinit_Ext_Flash_Gpio: [318, none],
    SF_Cfg_Flash_Init: [319, none],
    SF_Cfg_Init_Ext_Flash_Gpio: [321, none],
    SF_Cfg_Init_Flash2_Gpio: [322, none],
    SF_Cfg_Init_Flash_Gpio: [323, none],
    SF_Cfg_Sbus2_Flash_Init: [324, none],
    SF_Cfg_Flash_Identify: [325, (a) => {
      configure(a[3])
      return nor.jedec.reduce((v, b, n) => v | (b << (8 * n)), FLASH_KNOWN)
    }],
    SF_Ctrl_GetBusyState: [326, () => read(SF + 8) & 1],
    SF_Ctrl_Is_AES_Enable: [327, () => read(SF + 0x28) & 1],
    SF_Ctrl_Get_Clock_Delay: [330, () => (get(SF, 11, 1) ? get(SF, 8, 3) + 1 : 0)],
    SF_Ctrl_Get_Wrap_Queue_Value: [331, () => get(SF + 0x74, 12, 1)],
    SF_Ctrl_32bits_Addr_En: [332, (a) => void bitOf(SF, 19, (a[0] & 255) !== 0)],
    SF_Ctrl_AES_Disable: [333, () => void field(SF + 0x28, 0, 1, 0)],
    SF_Ctrl_AES_Enable: [334, () => void field(SF + 0x28, 0, 1, 1)],
    SF_Ctrl_AES_Enable_BE: [335, () => void field(SF, 20, 4, 15)],
    SF_Ctrl_AES_Enable_LE: [336, () => void field(SF, 20, 4, 0)],
    SF_Ctrl_AES_Set_IV: [337, cipherVector(false)],
    SF_Ctrl_AES_Set_IV_BE: [338, cipherVector(true)],
    SF_Ctrl_AES_Set_Key: [339, cipherKey(false)],
    SF_Ctrl_AES_Set_Key_BE: [340, cipherKey(true)],
    SF_Ctrl_AES_Set_Mode: [341, (a) => void bitOf(SF + 0x28, 3, (a[0] & 255) !== 0)],
    SF_Ctrl_AES_Set_Region: [342, (a) => {
      write(region(a[0]) + 0x34, a[4] >>> 10)
      write(region(a[0]) + 0x30, (a[3] >>> 10) | (a[2] & 255 ? 1 << 29 : 0) | (a[1] & 255 ? 1 << 30 : 0) | (a[5] & 255 ? 1 << 31 : 0))
    }],
    SF_Ctrl_AES_XTS_Set_IV: [343, unitVector(false)],
    SF_Ctrl_AES_XTS_Set_IV_BE: [344, unitVector(true)],
    SF_Ctrl_AES_XTS_Set_Key: [345, cipherKey(false, true)],
    SF_Ctrl_AES_XTS_Set_Key_BE: [346, cipherKey(true, true)],
    SF_Ctrl_Bank2_Enable: [347, (a) => {
      if (!a[0]) return
      const [, invertsOwn, inverted, lagsOwn, lag] = load(a[0], 5)
      bitOf(SF + 0x9c, 3, invertsOwn !== 0)
      if (invertsOwn) bitOf(SF + 0x9c, 2, inverted !== 0)
      bitOf(SF + 0x9c, 12, lagsOwn !== 0)
      if (lagsOwn) field(SF + 0x9c, 8, 4, delay(lag))
      secondPort(lag, inverted)
      field(SF + 0x70, 29, 2, 3)
      field(SF + 0x70, 0, 2, 0)
    }],
    SF_Ctrl_Cmds_Set: [348, (a) => {
      const [latency, core, on, mode, length] = load(a[0], 5)
      const second = (a[1] & 255) !== 0
      field(SF + 0x74, 29, 3, latency)
      bitOf(SF + 0x74, 20, core !== 0)
      bitOf(SF + 0x74, second ? 4 : 17, on !== 0)
      field(SF + 0x74, second ? 10 : 18, 2, mode)
      field(SF + 0x74, second ? 0 : 13, 4, length)
    }],
    SF_Ctrl_Disable: [349, () => void field(SF + 4, 29, 1, 0)],
    SF_Ctrl_Disable_Wrap_Access: [350, (a) => void bitOf(SF + 4, 23, !(a[0] & 255))],
    SF_Ctrl_Enable: [351, (a) => {
      if (!a[0]) return
      const [who, lag, inverted, receives] = load(a[0], 4)
      field(SF, 8, 4, delay(lag))
      bitOf(SF, 4, inverted !== 0)
      bitOf(SF, 2, receives !== 0)
      field(SF + 4, 29, 1, 1)
      field(SF + 4, 31, 1, 1)
      owner(who)
    }],
    SF_Ctrl_Flash2_Read_Icache_Set: [352, none],
    SF_Ctrl_Flash_Read_Icache_Set: [353, none],
    SF_Ctrl_Lock_Flash_Image_Offset: [354, (a) => void bitOf(SF + 0x70, 7, (a[0] & 255) !== 0)],
    SF_Ctrl_Remap_Set: [355, (a) => void field(SF + 0x70, 26, 2, a[0])],
    SF_Ctrl_Sbus2_Hold_Sram: [356, () => void field(SF + 0xc4, 28, 1, 1)],
    SF_Ctrl_Sbus2_Release_Sram: [357, () => void field(SF + 0xc4, 28, 1, 0)],
    SF_Ctrl_Sbus2_Set_Delay: [360, (a) => secondPort(a[0] & 255, a[1] & 255)],
    SF_Ctrl_Sbus_Select_Bank: [361, (a) => void bitOf(SF + 0x70, 31, (a[0] & 255) !== 0)],
    SF_Ctrl_SendCmd: [363, send],
    SF_Ctrl_Set_Clock_Delay: [364, (a) => void field(SF, 8, 4, delay(a[0] & 255))],
    SF_Ctrl_Set_Owner: [367, (a) => owner(a[0] & 255)],

    SFlash_Erase_Security_Register: [372, (a) => settled(byte(a[1]), byte(a[1], 5) << 12)],
    SFlash_IDbus_Read_Enable: [373, none],
    SFlash_Program_Security_Register: [375, (a) => settled(byte(a[1], 1), (byte(a[1], 5) << 12) + word(a[1] + 12), load(word(a[1] + 8), word(a[1] + 16)))],
    SFlash_RCV_Enable: [378, none],
    SFlash_Read_Reg: [380, (a) => store(a[2], command(byte(a[0], CONFIG.READ_REGISTER + (a[1] & 3)), 0, [], a[3] & 255))],
    SFlash_Read_Reg_With_Cmd: [381, (a) => store(a[2], command(a[1], 0, [], a[3] & 255))],
    SFlash_Read_Security_Register: [382, (a) => store(word(a[0] + 8), command(byte(a[0], 2), (byte(a[0], 5) << 12) + word(a[0] + 12), [], word(a[0] + 16)))],
    SFlash_Restore_From_Powerdown: [383, () => (nor.command(0xab, 0, [], 0), nor.settle(), wait(120))],
    SFlash_Set_IDbus_Cfg: [387, none],
    SFlash_Software_Reset: [388, () => (nor.command(0x66, 0, [], 0), nor.command(0x99, 0, [], 0), nor.settle(), wait(50))],
    SFlash_Write_Enable: [389, () => (nor.enable(), OK)],
    SFlash_Write_Reg: [390, (a) => settledRegister(byte(a[0], CONFIG.WRITE_REGISTER + (a[1] & 3)), load(a[2], a[3] & 255))],
    SFlash_Write_Reg_With_Cmd: [391, (a) => settledRegister(a[1], load(a[2], a[3] & 255))],
    SFlash_Busy: [392, () => (nor.busy ? 1 : 0)],
    SFlash_GetDeviceId: [394, (a) => void store(a[0], command(0x94, 1, [], 2))],
    SFlash_GetUniqueId: [396, (a) => void store(a[0], command(0x4b, 0, [], a[1] & 255))],
    SFlash_IDbus_Read_Disable: [397, none],
    SFlash_Powerdown: [399, () => void nor.command(0xb9, 0, [], 0)],
    SFlash_Release_Powerdown: [400, () => (nor.command(0xab, 0, [], 0), nor.settle())],
    SFlash_Volatile_Reg_Write_Enable: [403, () => void nor.command(0x50, 0, [], 0)],
    XIP_SFlash_GetDeviceId_Need_Lock: [441, (a) => store(a[2], command(0x94, 1, [], 2))],
    XIP_SFlash_GetUniqueId_Need_Lock: [443, (a) => store(a[1], command(0x4b, 0, [], a[2] & 255))],
    XIP_SFlash_Read_Need_Lock: [444, (a) => flash(a[1], a[2], a[3])],
    XIP_SFlash_Read_Via_Cache_Need_Lock: [445, (a) => flashView(a[0], a[1], a[2])],
  }
  function settledRegister(code: number, bytes: readonly number[]) {
    nor.command(code & 255, 0, bytes, 0)
    const { remaining } = nor
    nor.settle()
    h.busy(remaining)
    return OK
  }
}
