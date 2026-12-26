import { CpuHalt } from "../faults"
import { CAUSE, LxException, PS_EXCM, PS_INTLEVEL, PS_UM, SR } from "./cpu"
import type { Esp8266 } from "./mcu"
import { ROM_ADDRESSES } from "./rom-addresses"
import { aesSbox, hmacMd5, md5Block, MD5_START, rc4 } from "@/net/ciphers"
import { aesDecrypt, aesDecryptSchedule, hmacSha1, joined, pbkdf2Sha1, sha1Prf } from "@/net/crypto"

export type GuestCall = { fn: number; args: number[] }
export type RomRoutine = Generator<GuestCall, number | void, number>
export type RomCall = (a: Int32Array) => number | void | RomRoutine

const twice = (v: number) => ((v << 1) ^ (v & 0x80 ? 0x11b : 0)) & 255
export const AES_TABLE = Int32Array.from(aesSbox(), (v) => (twice(v) << 24) | (v << 16) | (v << 8) | (twice(v) ^ v))
export const ROM_TEXTS = [[0x3fffd848, "0123456789abcdef"], [0x3fffd85c, "0123456789ABCDEF"], [0x3fffd870, "<NULL>"]] as const
export const AES_ROUNDS = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]
export const ROM = {
  xtosSetExceptionHandler: 0x40000454,
  resetVector: 0x40000080,
  l1int: 0x4000048c,
  cause3: 0x40000590,
  cWrapper: 0x40000598,
  unhandled: 0x4000dc44,
  pNone: 0x4000dbf8,
  excTable: 0x3fffc000,
  cTable: 0x3fffc100,
  phyTable: 0x3fffc730,
  phyStubs: 0x4000e800,
  phyEntries: 96,
  flashchip: 0x3fffc714,
  aesTable: 0x3fffccf0,
  aesRounds: 0x3fffd0f0,
  flashchipData: 0x3fffc718,
} as const

const FRAME = 0x100
const SHA1_CYCLES = 2500
const DESCRIPTOR = 12
const RFPLL_STATUS = "98.1.7"
const RFPLL_LOCKED = 0x80
const RFPLL_STEP_MHZ = 19.5
const RFPLL_OFFSET = 32
const CHANNEL_0_MHZ = 2407
const CHANNEL_STEP_MHZ = 5
const CHANNEL_14_MHZ = 2484
const REGISTER_SLOTS: [number, number][] = [[2, 20], [3, 24], [4, 28], [5, 32], [6, 36], [7, 40], [8, 44], [9, 48], [10, 52], [11, 56], [12, 60], [13, 64], [14, 68], [15, 72]]

export function createRom(m: Esp8266): { byName: Record<string, RomCall>; byAddress: Map<number, RomCall> } {
  const u = (v: number) => v >>> 0
  const word = (p: number) => m.readByte(p) | (m.readByte(p + 1) << 8) | (m.readByte(p + 2) << 16) | (m.readByte(p + 3) << 24)
  const bytes = (p: number, n: number) => Uint8Array.from({ length: n }, (_, i) => m.readByte(p + i))
  const store = (p: number, data: Uint8Array) => data.forEach((v, i) => m.write(p + i, v, 1))
  const md5Update = (context: number, data: Uint8Array) => {
    const low = m.read(context + 16, 4) >>> 0
    const used = (low >>> 3) & 63
    const total = low + data.length * 8
    m.write(context + 16, total | 0, 4)
    m.write(context + 20, (m.read(context + 20, 4) + Math.floor(total / 2 ** 32)) | 0, 4)
    const all = joined(bytes(context + 24, used), data)
    const state = Int32Array.from({ length: 4 }, (_, i) => m.read(context + i * 4, 4))
    let at = 0
    for (; at + 64 <= all.length; at += 64) md5Block(state, all, at)
    state.forEach((v, i) => m.write(context + i * 4, v, 4))
    store(context + 24, all.subarray(at))
  }
  const stacked = (n: number) => m.read(u(m.cpu.a[1]) + n * 4, 4)
  const hashed = (blocks: number) => m.busy(blocks * SHA1_CYCLES)
  const copy: RomCall = (a) => {
    const to = u(a[2])
    const from = u(a[3])
    const n = u(a[4])
    if (to > from && to < from + n) for (let i = n - 1; i >= 0; i--) m.write(to + i, m.readByte(from + i), 1)
    else {
      let i = 0
      if (to % 4 === 0) for (; i + 4 <= n; i += 4) m.write(to + i, from % 4 === 0 ? m.read(from + i, 4) : word(from + i), 4)
      for (; i < n; i++) m.write(to + i, m.readByte(from + i), 1)
    }
    m.busy(n)
  }
  const fill: RomCall = (a) => {
    for (let i = 0; i < u(a[4]); i++) m.write(u(a[2]) + i, a[3] & 255, 1)
    m.busy(u(a[4]))
  }
  const strlen = (p: number) => {
    let n = 0
    while (m.readByte(p + n)) n++
    return n
  }
  const text = (p: number) => {
    let s = ""
    for (let c = m.readByte(p); c; c = m.readByte(++p)) s += String.fromCharCode(c)
    return s
  }
  const words = new DataView(new ArrayBuffer(8))
  const f32 = (v: number) => (words.setInt32(0, v), words.getFloat32(0))
  const fromF32 = (v: number) => (words.setFloat32(0, v), words.getInt32(0))
  const f64 = (lo: number, hi: number) => (words.setInt32(0, hi), words.setInt32(4, lo), words.getFloat64(0))
  const wide = (a: Int32Array) => {
    a[3] = words.getInt32(0)
    return words.getInt32(4)
  }
  const fromF64 = (a: Int32Array, v: number) => (words.setFloat64(0, v), wide(a))
  const fromI64 = (a: Int32Array, v: bigint) => (words.setBigInt64(0, BigInt.asIntN(64, v)), wide(a))
  const u64 = (lo: number, hi: number) => (BigInt(u(hi)) << 32n) | BigInt(u(lo))
  const i64 = (lo: number, hi: number) => BigInt.asIntN(64, u64(lo, hi))
  const single = (fn: (x: number, y: number) => number): RomCall => (a) => fromF32(fn(f32(a[2]), f32(a[3])))
  const double = (fn: (x: number, y: number) => number): RomCall => (a) => fromF64(a, fn(f64(a[2], a[3]), f64(a[4], a[5])))
  const clampInt = (v: number, lo: number, hi: number) => (Number.isNaN(v) ? 0 : Math.min(Math.max(Math.trunc(v), lo), hi))
  const divisor = (v: number) => {
    if (v === 0) throw new LxException(CAUSE.DIVIDE)
    return v
  }
  const compare = (p: number, q: number, n: number, string: boolean) => {
    for (let i = 0; i < n; i++) {
      const x = m.readByte(p + i)
      const y = m.readByte(q + i)
      if (x !== y) return x - y
      if (string && x === 0) return 0
    }
    return 0
  }
  const strcmp: RomCall = (a) => compare(u(a[2]), u(a[3]), Infinity, true)
  const strncmp: RomCall = (a) => compare(u(a[2]), u(a[3]), u(a[4]), true)
  const memcmp: RomCall = (a) => compare(u(a[2]), u(a[3]), u(a[4]), false)
  const strcpy = (a: Int32Array, limit: number, pad: boolean) => {
    let ended = false
    for (let i = 0; i < limit; i++) {
      const c = ended ? 0 : m.readByte(u(a[3]) + i)
      m.write(u(a[2]) + i, c, 1)
      if (c === 0) {
        ended = true
        if (!pad) break
      }
    }
  }

  function format(fmt: string, next: () => number) {
    return fmt.replace(/%([-0]*)(\d*)(?:\.\d+)?l*([duxXpcs%])/g, (_, flags: string, width: string, kind: string) => {
      if (kind === "%") return "%"
      const v = next()
      const s =
        kind === "d" ? String(v | 0)
        : kind === "u" ? String(u(v))
        : kind === "c" ? String.fromCharCode(v & 255)
        : kind === "s" ? text(u(v))
        : kind === "X" ? u(v).toString(16).toUpperCase()
        : u(v).toString(16)
      const w = Number(width)
      return flags.includes("-") ? s.padEnd(w) : s.padStart(w, flags.includes("0") ? "0" : " ")
    })
  }
  function* put(byte: number): RomRoutine {
    for (let t = m.consoleBusy(); t > 0; t = m.consoleBusy()) yield { fn: ROM_ADDRESSES.ets_delay_us, args: [Math.ceil(t * 1e6)] }
    m.console(byte)
  }
  function* emit(s: string, putc: number): RomRoutine {
    for (const ch of s) {
      const c = ch.charCodeAt(0)
      if (putc) yield { fn: putc, args: [c] }
      else yield* put(c)
    }
    return s.length
  }
  function* printf(a: Int32Array): RomRoutine {
    const args = [a[3], a[4], a[5], a[6], a[7]]
    const sp = u(a[1])
    let i = 0
    const s = format(text(u(a[2])), () => (i < 5 ? args[i++] : m.read(sp + (i++ - 5) * 4, 4)))
    return yield* emit(s, m.putc)
  }
  function* vprintf(a: Int32Array): RomRoutine {
    const putc = u(a[2])
    const stack = u(a[4])
    const regs = u(a[5])
    let index = a[6]
    const next = () => {
      index += 4
      if (index <= 24) return m.read(regs + index - 4, 4)
      if (index - 4 === 24) index = 36
      return m.read(stack + index - 4, 4)
    }
    return yield* emit(format(text(u(a[3])), next), putc)
  }

  function* inFrame(body: (frame: number) => RomRoutine): RomRoutine {
    const c = m.cpu
    const frame = u(c.a[1])
    m.write(frame, c.sr[SR.EPC1], 4)
    m.write(frame + 4, c.ps, 4)
    m.write(frame + 8, c.sar, 4)
    m.write(frame + 16, c.sr[SR.EXCSAVE1], 4)
    for (const [r, at] of REGISTER_SLOTS) if (r > 4) m.write(frame + at, c.a[r], 4)
    m.write(frame + 76, c.sr[SR.EXCCAUSE], 4)
    c.setPs((c.ps & ~(PS_EXCM | PS_INTLEVEL)) | PS_UM | 1)
    yield* body(frame)
    c.sr[SR.EPC1] = m.read(frame, 4)
    c.sar = m.read(frame + 8, 4)
    for (const [r, at] of REGISTER_SLOTS) c.a[r] = m.read(frame + at, 4)
    c.a[0] = m.read(frame + 16, 4)
    c.a[1] = frame + FRAME
    c.setPs(m.read(frame + 4, 4))
    c.returnFrom(1)
    return m.resumed()
  }
  const l1int: RomCall = () =>
    inFrame(function* () {
      for (let n = m.nextInterrupt(); n >= 0; n = m.nextInterrupt()) {
        m.clearInterrupts(1 << n)
        const h = m.handlers.get(n)
        if (h) yield { fn: h.fn, args: [h.arg] }
        else m.maskIsr(0, 1 << n)
      }
    })
  const cWrapper: RomCall = () =>
    inFrame(function* (frame) {
      const cause = m.cpu.sr[SR.EXCCAUSE]
      yield { fn: u(m.read(ROM.cTable + cause * 4, 4)), args: [frame, cause] }
    })
  const unhandled: RomCall = () => {
    const c = m.cpu
    throw new CpuHalt("fault", `unhandled exception ${c.sr[SR.EXCCAUSE]} at 0x${u(c.sr[SR.EPC1]).toString(16)}, address 0x${u(c.sr[SR.EXCVADDR]).toString(16)}`, u(c.sr[SR.EPC1]))
  }

  const bits = (msb: number, lsb: number) => ((1 << (msb - lsb + 1)) - 1) << lsb
  const analogRegister = (a: Int32Array) => `${a[2]}.${a[3]}.${a[4]}`
  const readAnalog = (key: string) => (key === RFPLL_STATUS ? RFPLL_LOCKED : (m.analogRegisters.get(key) ?? 0))
  const phy: Record<number, RomCall> = {
    17: (a) => (a[2] === CHANNEL_14_MHZ ? 14 : Math.trunc((a[2] - CHANNEL_0_MHZ) / CHANNEL_STEP_MHZ)),
    56: (a) => {
      const at = u(a[2])
      const mhz = (m.read(at, 1) + m.read(at + 1, 1) / 2 ** 8 + m.read(at + 2, 1) / 2 ** 16 + RFPLL_OFFSET) * RFPLL_STEP_MHZ
      m.wifi.channel = mhz > CHANNEL_14_MHZ - 2 ? 14 : Math.round((mhz - CHANNEL_0_MHZ) / CHANNEL_STEP_MHZ)
    },
    36: (a) => readAnalog(analogRegister(a)),
    37: (a) => (readAnalog(analogRegister(a)) & bits(a[5], a[6])) >> a[6],
    38: (a) => m.writeAnalog(analogRegister(a), a[5] & 0xff),
    39: (a) => {
      const key = analogRegister(a)
      const mask = bits(a[5], a[6])
      m.writeAnalog(key, (readAnalog(key) & ~mask) | ((a[7] << a[6]) & mask))
    },
  }

  const buildChain: RomCall = (a) => {
    const sp = u(a[1])
    const count = Math.min(Math.floor(u(a[3]) / DESCRIPTOR), Math.floor(u(a[5]) / u(a[6])))
    for (let i = 0; i < count; i++) {
      const d = u(a[2]) + i * DESCRIPTOR
      m.write(d, (u(a[6]) & 0xfff) | ((a[7] & 1) << 31), 4)
      m.write(d + 4, u(a[4]) + i * u(a[6]), 4)
      m.write(d + 8, i + 1 < count ? d + DESCRIPTOR : 0, 4)
    }
    m.write(m.read(sp, 4) >>> 0, a[2], 4)
    m.write(m.read(sp + 4, 4) >>> 0, u(a[2]) + (count - 1) * DESCRIPTOR, 4)
    return count
  }
  const skipDescriptors: RomCall = (a) => {
    let d = u(a[2])
    for (let i = 1; i < a[3] && d; i++) d = u(m.read(d + 8, 4))
    return d
  }

  const eraseSector = (sector: number) => {
    m.flash.fill(0xff, sector * 4096, (sector + 1) * 4096)
    m.flashChanged()
    m.busy(0.045 * m.hz)
    return 0
  }

  const unsupported = (block: string) => () => {
    m.unsupported(block)
    return 0
  }
  const byName: Record<string, RomCall> = {
    rom_i2c_readReg: phy[36],
    rom_i2c_readReg_Mask: phy[37],
    rom_i2c_writeReg: phy[38],
    rom_i2c_writeReg_Mask: phy[39],
    ets_run: () => m.run(),
    ets_task: (a) => m.createTask(u(a[2]), a[3], u(a[4]), a[5]),
    ets_post_rom: (a) => m.post(a[2], a[3], a[4]),
    ets_set_idle_cb: (a) => void (m.idleCallback = a[2] ? { fn: u(a[2]), arg: a[3] } : null),
    ets_isr_attach: (a) => void m.handlers.set(a[2], { fn: u(a[3]), arg: a[4] }),
    ets_isr_unmask: (a) => m.maskIsr(a[2], 0),
    ets_isr_mask: (a) => m.maskIsr(0, a[2]),
    ets_intr_lock: () => m.cpu.setPs((m.cpu.ps & ~PS_INTLEVEL) | 3),
    ets_intr_unlock: () => m.cpu.setPs(m.cpu.ps & ~PS_INTLEVEL),
    _xtos_set_exception_handler: (a) => {
      const n = a[2]
      const old = u(m.read(ROM.cTable + n * 4, 4))
      const fn = u(a[3]) || ROM.pNone
      m.write(ROM.cTable + n * 4, fn, 4)
      m.write(ROM.excTable + n * 4, fn === ROM.pNone ? ROM.unhandled : ROM.cWrapper, 4)
      return old === ROM.pNone ? 0 : old
    },
    ets_delay_us: (a) => m.busy((u(a[2]) * m.hz) / 1e6),
    ets_update_cpu_frequency: (a) => void (m.cpuFrequency = a[2]),
    ets_get_cpu_frequency: () => m.cpuFrequency,
    software_reset: () => m.requestRestart(2),
    rtc_get_reset_reason: () => m.resetReason,
    ets_memcpy: copy,
    memcpy: copy,
    ets_memmove: copy,
    memmove: copy,
    ets_memset: fill,
    memset: fill,
    ets_bzero: (a) => {
      for (let i = 0; i < u(a[3]); i++) m.write(u(a[2]) + i, 0, 1)
    },
    ets_memcmp: memcmp,
    memcmp,
    strcmp,
    strncmp,
    ets_strncmp: strncmp,
    ets_strcmp: strcmp,
    ets_strcpy: (a) => strcpy(a, Infinity, false),
    strcpy: (a) => strcpy(a, Infinity, false),
    ets_strncpy: (a) => strcpy(a, u(a[4]), true),
    strncpy: (a) => strcpy(a, u(a[4]), true),
    ets_strlen: (a) => strlen(u(a[2])),
    strlen: (a) => strlen(u(a[2])),
    strstr: (a) => {
      const at = text(u(a[2])).indexOf(text(u(a[3])))
      return at < 0 ? 0 : u(a[2]) + at
    },
    roundup2: (a) => (a[2] + a[3] - 1) & -a[3],
    ets_install_putc1: (a) => void (m.putc = u(a[2])),
    ets_install_uart_printf: () => void (m.putc = 0),
    ets_uart_putc1: (a) => put(a[2]),
    ets_write_char: (a) => (m.putc ? emit(String.fromCharCode(a[2] & 255), m.putc) : put(a[2])),
    ets_putc: (a) => (m.putc ? emit(String.fromCharCode(a[2] & 255), m.putc) : put(a[2])),
    ets_printf: printf,
    ets_vprintf: vprintf,
    uart_buff_switch: (a) => void (m.consoleUart = a[2] & 1),
    rom_uart_div_modify: (a) => m.uarts[a[2] & 1].write(0x14, a[3]),
    uart_baudrate_detect: unsupported("UART baud detection"),
    Uart_Init: () => m.unsupported("UART ROM initialisation"),
    uartAttach: () => m.unsupported("UART ROM initialisation"),
    Cache_Read_Disable: () => m.setCache(false),
    Cache_Read_Enable: () => m.setCache(true),
    Wait_SPI_Idle: unsupported("flash busy polling"),
    SPI_read_status: (a) => {
      m.unsupported("flash status")
      m.write(u(a[3]), 0, 4)
      return 0
    },
    SPI_write_status: unsupported("flash status"),
    SPI_write_enable: unsupported("flash write enable"),
    Enable_QMode: unsupported("quad flash mode"),
    SPIEraseSector: (a) => eraseSector(u(a[2])),
    SPIRead: (a) => {
      for (let i = 0; i < u(a[4]); i += 4) m.write(u(a[3]) + i, m.readFlash(u(a[2]) + i), 4)
      m.busy(u(a[4]) * 4)
      return 0
    },
    SPIWrite: (a) => {
      const at = u(a[2])
      const n = u(a[4])
      for (let i = 0; i < n; i++) m.flash[(at + i) % m.flash.length] &= m.readByte(u(a[3]) + i)
      m.flashChanged()
      m.busy(Math.ceil(n / 256) * 0.0007 * m.hz)
      return 0
    },
    gpio_output_set: (a) => {
      m.write(0x60000304, a[2], 4)
      m.write(0x60000308, a[3], 4)
      m.write(0x60000310, a[4], 4)
      m.write(0x60000314, a[5], 4)
    },
    gpio_input_get: () => m.read(0x60000318, 4),
    gpio_pin_wakeup_enable: () => m.unsupported("GPIO wakeup"),
    gpio_pin_wakeup_disable: () => m.unsupported("GPIO wakeup"),
    lldesc_build_chain: buildChain,
    lldesc_num2link: skipDescriptors,
    phy_get_romfuncs: () => ROM.phyTable,
    rom_chip_v5_disable_cca: () => m.unsupported("radio clear channel assessment"),
    rom_chip_v5_enable_cca: () => m.unsupported("radio clear channel assessment"),
    rijndaelKeySetupDec: (a) => {
      const keys = aesDecryptSchedule(bytes(u(a[3]), 16))
      for (let i = 0; i < keys.length; i += 4) m.write(u(a[2]) + i, (keys[i] << 24) | (keys[i + 1] << 16) | (keys[i + 2] << 8) | keys[i + 3], 4)
    },
    aes_decrypt: (a) => {
      const last = u(a[2]) + 160
      const key = Uint8Array.from({ length: 16 }, (_, i) => m.readByte(last + (i ^ 3)))
      store(u(a[4]), aesDecrypt(key, bytes(u(a[3]), 16)))
    },
    hmac_md5: (a) => {
      store(u(a[6]), hmacMd5(bytes(u(a[2]), u(a[3])), bytes(u(a[4]), u(a[5]))))
      return 0
    },
    MD5Init: (a) => {
      MD5_START.forEach((v, i) => m.write(u(a[2]) + i * 4, v, 4))
      m.write(u(a[2]) + 16, 0, 4)
      m.write(u(a[2]) + 20, 0, 4)
    },
    MD5Update: (a) => md5Update(u(a[2]), bytes(u(a[3]), u(a[4]))),
    MD5Final: (a) => {
      const context = u(a[3])
      const low = m.read(context + 16, 4)
      const high = m.read(context + 20, 4)
      const used = (low >>> 3) & 63
      const end = new Uint8Array(used < 56 ? 64 - used : 128 - used)
      end[0] = 0x80
      new DataView(end.buffer).setInt32(end.length - 8, low, true)
      new DataView(end.buffer).setInt32(end.length - 4, high, true)
      md5Update(context, end)
      store(u(a[2]), bytes(context, 16))
    },
    rc4_skip: (a) => {
      store(u(a[5]), rc4(bytes(u(a[2]), u(a[3])), bytes(u(a[5]), u(a[6])), u(a[4])))
      return 0
    },
    hmac_sha1: (a) => {
      store(u(a[6]), hmacSha1(bytes(u(a[2]), u(a[3])), bytes(u(a[4]), u(a[5]))))
      hashed(4 + (u(a[5]) >> 6))
      return 0
    },
    hmac_sha1_vector: (a) => {
      const parts = Array.from({ length: u(a[4]) }, (_, i) => bytes(u(m.read(u(a[5]) + i * 4, 4)), u(m.read(u(a[6]) + i * 4, 4))))
      const data = joined(...parts)
      store(u(a[7]), hmacSha1(bytes(u(a[2]), u(a[3])), data))
      hashed(4 + (data.length >> 6))
      return 0
    },
    pbkdf2_sha1: (a) => {
      const password = bytes(u(a[2]), strlen(u(a[2])))
      const ssid = bytes(u(a[3]), u(a[4]))
      store(u(a[6]), pbkdf2Sha1(password, ssid, u(a[5]), u(a[7])))
      hashed(Math.ceil(u(a[7]) / 20) * u(a[5]) * 2)
      return 0
    },
    sha1_prf: (a) => {
      const length = u(stacked(0))
      store(u(a[7]), sha1Prf(bytes(u(a[2]), u(a[3])), bytes(u(a[4]), strlen(u(a[4]))), bytes(u(a[5]), u(a[6])), length))
      hashed(Math.ceil(length / 20) * 5)
      return 0
    },
    __udivsi3: (a) => u(a[2]) / divisor(u(a[3])),
    __umodsi3: (a) => u(a[2]) % divisor(u(a[3])),
    __divsi3: (a) => a[2] / divisor(a[3]),
    __modsi3: (a) => a[2] % divisor(a[3]),
    __umulsidi3: (a) => fromI64(a, BigInt(u(a[2])) * BigInt(u(a[3]))),
    __muldi3: (a) => fromI64(a, u64(a[2], a[3]) * u64(a[4], a[5])),
    __divdi3: (a) => (divisor(a[4] | a[5]), fromI64(a, i64(a[2], a[3]) / i64(a[4], a[5]))),
    __udivdi3: (a) => (divisor(a[4] | a[5]), fromI64(a, u64(a[2], a[3]) / u64(a[4], a[5]))),
    __umoddi3: (a) => (divisor(a[4] | a[5]), fromI64(a, u64(a[2], a[3]) % u64(a[4], a[5]))),
    __addsf3: single((x, y) => x + y),
    __subsf3: single((x, y) => x - y),
    __mulsf3: single((x, y) => x * y),
    __adddf3: double((x, y) => x + y),
    __subdf3: double((x, y) => x - y),
    __muldf3: double((x, y) => x * y),
    __divdf3: double((x, y) => x / y),
    __fixunssfsi: (a) => clampInt(f32(a[2]), 0, 0xffffffff),
    __fixdfsi: (a) => clampInt(f64(a[2], a[3]), -0x80000000, 0x7fffffff),
    __fixunsdfsi: (a) => clampInt(f64(a[2], a[3]), 0, 0xffffffff),
    __truncdfsf2: (a) => fromF32(f64(a[2], a[3])),
    __extendsfdf2: (a) => fromF64(a, f32(a[2])),
    __floatunsisf: (a) => fromF32(u(a[2])),
    __floatsisf: (a) => fromF32(a[2]),
    __floatunsidf: (a) => fromF64(a, u(a[2])),
    __floatsidf: (a) => fromF64(a, a[2]),
  }
  const byAddress = new Map<number, RomCall>([
    [ROM.l1int, l1int],
    [ROM.cause3, unhandled],
    [ROM.cWrapper, cWrapper],
    [ROM.unhandled, unhandled],
    [ROM.resetVector, () => m.requestRestart(2)],
  ])
  const missingPhy = unsupported("PHY ROM")
  for (let i = 0; i < ROM.phyEntries; i++) byAddress.set(ROM.phyStubs + i * 4, phy[i] ?? missingPhy)
  return { byName, byAddress }
}
