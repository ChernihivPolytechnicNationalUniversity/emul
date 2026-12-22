import type { Firmware } from "../elf"
import { parseAppImage } from "./image"

const SECTOR = 4096
const MAGIC = 0xeb001000
const MAGIC_MASK = 0xfffff000
const WORDS = 32
const COPY = 1
const ERASE_S = 0.045
const WRITE_SECTOR_S = 16 * 0.0007
const GZIP = 0x1f

function crcOf(bytes: Uint8Array): number {
  let crc = -1
  for (const c of bytes)
    for (let i = 0x80; i; i >>= 1) {
      const bit = crc < 0 !== ((c & i) !== 0)
      crc = (crc << 1) ^ (bit ? 0x04c11db7 : 0)
    }
  return crc >>> 0
}

export type Update = { log: string; seconds: number; firmware: (Firmware & { entry: number }) | null }

export function stagedUpdate(flash: Uint8Array, command: Uint8Array): Update | null {
  const view = new DataView(command.buffer, command.byteOffset, WORDS * 4)
  if ((view.getUint32(0, true) & MAGIC_MASK) >>> 0 !== MAGIC || view.getUint32((WORDS - 1) * 4, true) !== crcOf(command.subarray(0, (WORDS - 1) * 4)) || view.getUint32(4, true) !== COPY) return null
  const [from, to, size] = [8, 12, 16].map((at) => view.getUint32(at, true))
  view.setUint32(0, 0, true)
  view.setUint32((WORDS - 1) * 4, 0, true)
  const whole = Math.ceil(size / SECTOR) * SECTOR
  if (from % SECTOR || to % SECTOR) return { log: "@cp:1\n", seconds: 0, firmware: null }
  if (flash[from] === GZIP) return { log: "@cp:5\n", seconds: 0, firmware: null }
  if (from + whole > flash.length || to + whole > flash.length) return { log: "@cp:3\n", seconds: 0, firmware: null }
  flash.copyWithin(to, from, from + whole)
  const seconds = (whole / SECTOR) * (ERASE_S + WRITE_SECTOR_S)
  try {
    return { log: "@cp:0\nld\n", seconds, firmware: to === 0 ? parseAppImage(flash) : null }
  } catch {
    return { log: "@cp:0\nld\n", seconds, firmware: null }
  }
}
