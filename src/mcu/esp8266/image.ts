import type { Firmware, Segment } from "../elf"

const MAGIC = 0xe9
const CHECKSUM_SEED = 0xef
const EBOOT_ENTRY = 0x4010f000
const APP_OFFSET = 0x1000
const FLASH_WINDOW = 0x40200000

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
