import { EM_RISCV, type Firmware, parseElf, parseIhex } from "../elf"
import type { Encrypted } from "./periph/flash-control"
import { FLASH } from "./soc"

const HEADER = 0x504e4642
const TABLE = 0x54504642
const TABLES = [0xe000, 0xf000]
const APPLICATION = 0x10000
const HEADER_SIZE = 0x1000
const TABLE_HEAD = 16
const TABLE_ENTRY = 36
const FIRMWARE = 0
const BASIC = 0x78
const IMAGE_OFFSET = 0x7c
const IMAGE_LENGTH = 0x84
const ENTRY = 0xb0
/** What follows the header: the public key and the signature of a signed program, each with its checksum, then the vector of an encrypted one (Bouffalo SDK, bflb_sp_media_boot.c). */
const AFTER_HEADER = 0x100
const SIGNATURE_BYTES = 68 + 72
const ECC_256 = 1
const FUSED = { BOOT: 0x00, SWITCHES: 0x5c, PROGRAM: 0xdc } as const
/** The kind of encryption in a header by what the fuses name for the loader: none, AES-128, AES-192, AES-256. */
const BOOT_KINDS = [0, 1, 3, 2]
const KIND_BYTES = [0, 16, 32, 24]
/** And by what they name for a program of its own: AES-128, AES-256, AES-128 in XTS (bflb_port_boot2.h). */
const PROGRAM_KINDS: Record<number, number> = { 2: 1, 4: 2, 10: 2 }
const AS_LOADER = 1
/** Where the first byte of flash is when a program is linked to run after its 4 KB header. */
const LINKED = FLASH - 0x1000

export type BootImage = { pc: number; offset: number; encrypted?: Encrypted; signed?: boolean }

export function parseImage(image: ArrayBuffer, name: string): Firmware {
  const v = new DataView(image)
  if (v.byteLength >= 20 && v.getUint32(0) === 0x7f454c46) return parseElf(image, [EM_RISCV])
  if (v.byteLength && (v.getUint8(0) === 0x3a || /\.(hex|ihex)$/i.test(name))) return parseIhex(new TextDecoder().decode(image))
  const headed = v.byteLength > 0x1000 && v.getUint32(0, true) === HEADER
  return { format: "bin", segments: [{ addr: headed ? LINKED : FLASH, data: new Uint8Array(image) }], entry: null, symbols: [] }
}
export const flashOffset = (addr: number) => addr - LINKED

type Entry = readonly [type: number, name: string, at: number, size: number, second?: number, secondSize?: number]
/** The SDK's standard partitions of a 4 MB flash (Bouffalo SDK, bl616dk/config/partition_cfg_4M.toml). */
const STANDARD: readonly Entry[] = [
  [16, "Boot2", 0, 0xe000], [FIRMWARE, "FW", APPLICATION, 0x200000, 0x210000, 0x168000], [10, "mfg", 0x210000, 0x168000], [2, "media", 0x378000, 0x71000],
  [3, "PSM", 0x3e9000, 0x8000], [4, "KEY", 0x3f1000, 0x2000], [5, "DATA", 0x3f3000, 0x5000], [6, "factory", 0x3f8000, 0x8000],
]
function crc32(bytes: Uint8Array) {
  let c = -1
  for (const b of bytes) {
    c ^= b
    for (let n = 0; n < 8; n++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
  }
  return ~c >>> 0
}
const word = (bytes: Uint8Array, at: number) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(at, true)
const ownKind = (fuses: Uint8Array) => word(fuses, FUSED.PROGRAM) >>> 28
/** Lays a lone program out as the maker's flashing tool does: a header at the start, two partition tables, the program at 0x10000. An encrypted one the fuses give no kind of its own is for the boot ROM itself and stays. */
export function layOut(flash: Uint8Array, length: number, fuses: Uint8Array) {
  const v = new DataView(flash.buffer, flash.byteOffset, flash.byteLength)
  if (v.getUint32(BASIC, true) & (3 << 2) && !ownKind(fuses)) return
  if (v.getUint32(0, true) !== HEADER || TABLES.some((t) => v.getUint32(t, true) === TABLE) || length > STANDARD[1][3]) return
  flash.copyWithin(APPLICATION, 0, length)
  flash.fill(0xff, HEADER_SIZE, APPLICATION)
  if (length < APPLICATION) flash.fill(0xff, APPLICATION + length, 2 * APPLICATION)
  for (const t of TABLES) {
    v.setUint32(t, TABLE, true)
    v.setUint32(t + 4, STANDARD.length << 16, true)
    v.setUint32(t + 8, 0, true)
    v.setUint32(t + 12, crc32(flash.subarray(t, t + 12)), true)
    STANDARD.forEach(([type, name, at, size, second = 0, secondSize = 0], n) => {
      const e = t + TABLE_HEAD + n * TABLE_ENTRY
      flash.fill(0, e, e + TABLE_ENTRY)
      flash[e] = type
      flash.set(new TextEncoder().encode(name), e + 3)
      ;[at, second, size, secondSize].forEach((x, k) => v.setUint32(e + 12 + 4 * k, x, true))
    })
    const end = t + TABLE_HEAD + STANDARD.length * TABLE_ENTRY
    v.setUint32(end, crc32(flash.subarray(t + TABLE_HEAD, end)), true)
  }
}

/** The program's place by the newer of the two partition tables the second loader reads (Bouffalo SDK, partition.h). */
function partition(v: DataView): number | null {
  let best: { age: number; at: number } | null = null
  for (const t of TABLES) {
    if (v.getUint32(t, true) !== TABLE) continue
    const count = v.getUint16(t + 6, true)
    const age = v.getUint32(t + 8, true)
    for (let n = 0; n < count && n < 16; n++) {
      const e = t + TABLE_HEAD + n * TABLE_ENTRY
      if (v.getUint8(e) !== FIRMWARE) continue
      const at = v.getUint32(e + 12 + 4 * (v.getUint8(e + 2) & 1), true)
      if (!best || age > best.age) best = { age, at }
    }
  }
  return best?.at ?? null
}

/** How a program is protected, as its header and the fuses agree; why it does not start when they do not (Bouffalo SDK, hal_boot_parse_bootheader). */
function protection(flash: Uint8Array, at: number, from: number, fuses: Uint8Array, loader: boolean): Pick<BootImage, "encrypted" | "signed"> | string {
  const how = word(flash, at + BASIC)
  const [sign, kind, xts] = [how & 3, (how >> 2) & 3, (how & (1 << 6)) !== 0]
  const own = loader ? AS_LOADER : ownKind(fuses)
  const wanted = own === AS_LOADER ? BOOT_KINDS[word(fuses, FUSED.BOOT) & 3] : (PROGRAM_KINDS[own] ?? 0)
  if (kind && !wanted) return "the program in flash is encrypted, but the eFuses of the chip name no key for it"
  if (wanted && !kind) return "the program in flash is not encrypted, but the eFuses of the chip ask for it"
  if (wanted !== kind && !xts) return "the program in flash is encrypted with a key of another length than the eFuses of the chip name"
  const signing = loader ? AS_LOADER : (word(fuses, FUSED.PROGRAM) >>> 26) & 3
  const signed = signing === AS_LOADER ? (word(fuses, FUSED.SWITCHES) >>> 7) & 1 : signing >> 1
  if (sign !== (signed ? ECC_256 : 0)) return signed ? "the program in flash is not signed, but the eFuses of the chip ask for it" : "the program in flash is signed, but the eFuses of the chip hold no key to check it by"
  if (!kind) return { signed: sign !== 0 }
  const place = at + AFTER_HEADER + (sign ? SIGNATURE_BYTES : 0)
  const vector = flash.slice(place, place + 16)
  if (crc32(vector) !== word(flash, place + 16)) return "the program in flash is damaged: the vector of its encryption has a wrong checksum"
  return { signed: sign !== 0, encrypted: { region: own === AS_LOADER ? 0 : 1, bytes: KIND_BYTES[kind], xts, locks: (how & (1 << 7)) !== 0, vector: xts ? vector.slice(4) : vector.slice(0, 12), from, length: word(flash, at + IMAGE_LENGTH) } }
}

/** What the boot ROM and the loader after it make of the flash (BL616 reference manual 0.98 §1.3). */
export function bootImage(flash: Uint8Array, fuses: Uint8Array): BootImage | string {
  const v = new DataView(flash.buffer, flash.byteOffset, flash.byteLength)
  const headed = (at: number) => at + 0x1000 < flash.length && v.getUint32(at, true) === HEADER
  if (!headed(0)) return v.getUint32(0x1000, true) === 0xffffffff ? "there is no program in flash: the boot ROM found no BFNP header at its start" : { pc: FLASH, offset: 0x1000 }
  const started = (at: number, loader: boolean) => {
    const offset = at + (v.getUint32(at + IMAGE_OFFSET, true) || 0x1000)
    const kept = protection(flash, at, offset, fuses, loader)
    return typeof kept === "string" ? kept : { pc: v.getUint32(at + ENTRY, true) || FLASH, offset, ...kept }
  }
  const at = partition(v)
  if (at === null) return started(0, true)
  if (!headed(at)) return `the partition table points at 0x${at.toString(16)}, where there is no program`
  if (v.getUint32(at + IMAGE_LENGTH, true) === 0xffffffff) return "the program in flash is damaged: its header has no length"
  return started(at, false)
}
