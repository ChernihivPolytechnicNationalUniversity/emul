import { EM_ARM, EM_RISCV, type Firmware, parseElf, parseIhex, type Segment } from "../elf"
import { FLASH } from "./soc"

const UF2_START = 0x0a324655
const UF2_SECOND = 0x9e5d5157
const UF2_END = 0x0ab16f30
const NOT_MAIN_FLASH = 1
const FAMILY_PRESENT = 0x2000
const FAMILY_RISCV = 0xe48bff5a
const FAMILY_ARM = 0xe48bff59
const FAMILY_ABSOLUTE = 0xe48bff57
const BLOCK_START = 0xffffded3
const BLOCK_END = 0xab123579
const ITEM_IMAGE_TYPE = 0x42
const ITEM_ENTRY_POINT = 0x44
const ITEM_VECTOR_TABLE = 0x03
const SEARCHED = 0x1000
const ARM_ONLY = "this program is built for the RP2350's Arm cores; build it for RISC-V (PICO_PLATFORM=rp2350-riscv)"
const RP2040_ONLY = "this program is built for the RP2040; build it for the RP2350's RISC-V cores (PICO_PLATFORM=rp2350-riscv)"
const OTHER_ARM = "this program is built for another Arm chip, such as an STM32; this board needs one for the RP2350's RISC-V cores"

const isUf2 = (v: DataView) => v.byteLength >= 512 && v.getUint32(0, true) === UF2_START && v.getUint32(4, true) === UF2_SECOND

function parseUf2(v: DataView): Firmware {
  const segments: Segment[] = []
  for (let at = 0; at + 512 <= v.byteLength; at += 512) {
    if (v.getUint32(at, true) !== UF2_START || v.getUint32(at + 508, true) !== UF2_END) throw new Error(`the UF2 file is damaged at block ${at / 512}`)
    const flags = v.getUint32(at + 8, true)
    const family = v.getUint32(at + 28, true)
    if (flags & NOT_MAIN_FLASH || (flags & FAMILY_PRESENT && family === FAMILY_ABSOLUTE)) continue
    if (flags & FAMILY_PRESENT && family === FAMILY_ARM) throw new Error(ARM_ONLY)
    if (flags & FAMILY_PRESENT && family !== FAMILY_RISCV) throw new Error(`this UF2 file is for another chip (family 0x${family.toString(16)})`)
    const addr = v.getUint32(at + 12, true)
    const data = new Uint8Array(v.buffer, v.byteOffset + at + 32, Math.min(476, v.getUint32(at + 16, true))).slice()
    const last = segments.at(-1)
    if (last && last.addr + last.data.length === addr) {
      const joined = new Uint8Array(last.data.length + data.length)
      joined.set(last.data)
      joined.set(data, last.data.length)
      last.data = joined
    } else segments.push({ addr, data })
  }
  if (!segments.length) throw new Error("the UF2 file has no program for the RP2350")
  return { format: "bin", segments, entry: null, symbols: [] }
}

/** Which Arm program this is: the RP2350's own has an IMAGE_DEF, an RP2040's is at the same address without one. */
function armMismatch({ segments }: Firmware): string {
  const flash = segments.find((s) => s.addr === FLASH)
  if (!flash) return OTHER_ARM
  const v = new DataView(flash.data.buffer, flash.data.byteOffset, flash.data.byteLength)
  for (let at = 0; at + 4 <= Math.min(SEARCHED, flash.data.length); at += 4) if (v.getUint32(at, true) === BLOCK_START) return ARM_ONLY
  return RP2040_ONLY
}

export function parseImage(image: ArrayBuffer, name: string): Firmware {
  const v = new DataView(image)
  if (v.byteLength >= 20 && v.getUint32(0) === 0x7f454c46) {
    if (v.getUint16(18, true) === EM_ARM) throw new Error(armMismatch(parseElf(image)))
    return parseElf(image, [EM_RISCV])
  }
  if (isUf2(v)) return parseUf2(v)
  if (v.byteLength && (v.getUint8(0) === 0x3a || /\.(hex|ihex)$/i.test(name))) return parseIhex(new TextDecoder().decode(image))
  return { format: "bin", segments: [{ addr: FLASH, data: new Uint8Array(image) }], entry: null, symbols: [] }
}

export type BootImage = { pc: number; sp: number | null }

/** What the boot ROM makes of the block loop at the start of a flash image (RP2350 datasheet §5.9). */
export function bootImage(memory: Uint8Array, base: number): BootImage | string {
  const v = new DataView(memory.buffer, memory.byteOffset, memory.byteLength)
  const word = (at: number) => v.getUint32(at, true)
  let first = -1
  for (let at = 0; at + 20 <= Math.min(SEARCHED, memory.length) && first < 0; at += 4) if (word(at) === BLOCK_START) first = at
  if (first < 0) return "there is no program in flash: the boot ROM found no IMAGE_DEF block in the first 4 KB"
  let boot: BootImage | null = null
  let arm = false
  const seen = new Set<number>()
  let closed = false
  for (let block = first; !seen.has(block); ) {
    seen.add(block)
    if (block < 0 || block + 20 > memory.length || word(block) !== BLOCK_START) break
    let at = block + 4
    let executable = false
    let entry: BootImage | null = null
    while (at + 8 <= memory.length && (word(at) & 0xff) !== 0xff) {
      const head = word(at)
      const kind = head & 0xff
      const size = kind & 0x80 ? (head >>> 8) & 0xffff : (head >>> 8) & 0xff
      if (kind === ITEM_IMAGE_TYPE) {
        const flags = head >>> 16
        executable = (flags & 15) === 1 && ((flags >> 8) & 7) === 1
        arm ||= (flags & 15) === 1 && ((flags >> 8) & 7) === 0
      } else if (kind === ITEM_ENTRY_POINT) entry = { pc: word(at + 4), sp: word(at + 8) }
      else if (kind === ITEM_VECTOR_TABLE) arm ||= !executable
      if (!size) break
      at += size * 4
    }
    if (executable) boot = entry ?? { pc: base, sp: null }
    if (at + 12 > memory.length || word(at + 8) !== BLOCK_END) break
    block += word(at + 4) | 0
    closed = block === first
  }
  if (boot && !closed) return "the program in flash is damaged: its block loop does not close, as after a partial overwrite"
  return boot ?? (arm ? ARM_ONLY : "the program in flash has no executable IMAGE_DEF for the RISC-V cores")
}
