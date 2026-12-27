import { ESP8266EX, type EspFlash } from "./chip"
import { EM_XTENSA, parseFirmware, type Firmware, type Segment } from "../elf"

export { EM_XTENSA }

const MAGIC = 0xe9
const CHECKSUM_SEED = 0xef
const EBOOT_ENTRY = 0x4010f000
const APP_OFFSET = 0x1000
const FLASH_WINDOW = 0x40200000
const ELF_MAGIC = 0x7f454c46
const DEFAULT_HEADER = ESP8266EX.flash.header

export function appImageOf({ entry, segments }: Pick<Firmware, "entry" | "segments">, header: EspFlash["header"] = DEFAULT_HEADER): Uint8Array {
  const code = segments.filter((s) => s.addr >= FLASH_WINDOW).sort((a, b) => a.addr - b.addr)
  const base = FLASH_WINDOW + APP_OFFSET + 16
  const last = code.at(-1)
  const joined = new Uint8Array(last ? last.addr + last.data.length - base : 0)
  if (code.some((s) => s.addr < base)) throw new Error("the image does not leave room for its header")
  for (const s of code) joined.set(s.data, s.addr - base)
  const all = [{ addr: base, data: joined }, ...segments.filter((s) => s.addr < FLASH_WINDOW)].map(({ addr, data }) => ({ addr, data, size: (data.length + 3) & ~3 }))
  const end = all.reduce((n, s) => n + 8 + s.size, 8) | 15
  const out = new Uint8Array(end + 1)
  const view = new DataView(out.buffer)
  out.set([MAGIC, all.length, header[2], header[3]])
  view.setUint32(4, entry!, true)
  let at = 8
  let sum = CHECKSUM_SEED
  for (const { addr, data, size } of all) {
    view.setUint32(at, addr, true)
    view.setUint32(at + 4, size, true)
    out.set(data, at + 8)
    for (const b of data) sum ^= b
    at += 8 + size
  }
  out[end] = sum
  return out
}
export function flashImageOf(file: Uint8Array, header: EspFlash["header"] = DEFAULT_HEADER): Uint8Array {
  const own = file.slice()
  if (own.length < 4 || new DataView(own.buffer).getUint32(0) !== ELF_MAGIC) {
    parseFlashImage(own.buffer)
    return own
  }
  const app = appImageOf(parseFirmware(own.buffer, "firmware.elf", [EM_XTENSA]), header)
  const out = new Uint8Array(APP_OFFSET + app.length).fill(0xff)
  const view = new DataView(out.buffer)
  out.set(header)
  view.setUint32(4, EBOOT_ENTRY, true)
  view.setUint32(8, EBOOT_ENTRY, true)
  view.setUint32(12, 4, true)
  view.setUint32(16, 0, true)
  out.fill(0, 20, 32)
  out[31] = CHECKSUM_SEED
  out.set(app, APP_OFFSET)
  return out
}

function parseAt(bytes: Uint8Array, offset: number, checked: boolean): { entry: number; segments: Segment[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes[offset] !== MAGIC) throw new Error("not an ESP8266 flash image: it must start with 0xE9")
  const segments: Segment[] = []
  let at = offset + 8
  let sum = CHECKSUM_SEED
  for (let i = 0; i < bytes[offset + 1]; i++) {
    if (at + 8 > bytes.length) throw new Error("the flash image is cut short")
    const addr = view.getUint32(at, true)
    const size = view.getUint32(at + 4, true)
    at += 8
    if (at + size > bytes.length) throw new Error("the flash image is cut short")
    const data = bytes.subarray(at, at + size)
    for (const b of data) sum ^= b
    if (addr < FLASH_WINDOW) segments.push({ addr, data })
    at += size
  }
  const end = at | 15
  if (checked && (end >= bytes.length || bytes[end] !== sum)) throw new Error("the flash image's checksum is wrong")
  return { entry: view.getUint32(offset + 4, true), segments }
}

export function parseFlashImage(buf: ArrayBuffer): Firmware & { flash: Uint8Array } {
  const flash = new Uint8Array(buf)
  let image = parseAt(flash, 0, true)
  if (image.entry >= EBOOT_ENTRY && image.entry < FLASH_WINDOW) image = parseAt(flash, APP_OFFSET, false)
  return { format: "bin", ...image, symbols: [], flash }
}

export const parseAppImage = (flash: Uint8Array): Firmware & { entry: number } => ({ format: "bin", ...parseAt(flash, APP_OFFSET, false), symbols: [] })
