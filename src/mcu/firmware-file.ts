import { EM_ARM, EM_AVR, EM_RISCV, EM_XTENSA, parseFirmware, type Segment } from "./elf"

export type FirmwareFormat = "hex" | "bin" | "elf" | "uf2"

const AVR_DATA = 0x800000
const LONGEST_BIN = 4 * 1024 * 1024
const RECORD = 16

const isElf = (image: Uint8Array) => image[0] === 0x7f && image[1] === 0x45 && image[2] === 0x4c && image[3] === 0x46
const isUf2 = (image: Uint8Array) => image[0] === 0x55 && image[1] === 0x46 && image[2] === 0x32 && image[3] === 0x0a
const isHex = (image: Uint8Array) => image[0] === 0x3a

function record(type: number, addr: number, data: ArrayLike<number>): string {
  const bytes = [data.length, (addr >> 8) & 0xff, addr & 0xff, type, ...Array.from(data)]
  const sum = -bytes.reduce((a, b) => a + b, 0) & 0xff
  return `:${[...bytes, sum].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase()}`
}

export function toHex(segments: readonly Segment[]): string {
  const lines: string[] = []
  let upper = 0
  for (const { addr, data } of segments) {
    for (let i = 0; i < data.length; ) {
      const at = addr + i
      if (at >>> 16 !== upper) {
        upper = at >>> 16
        lines.push(record(4, 0, [upper >> 8, upper & 0xff]))
      }
      const n = Math.min(RECORD, data.length - i, 0x10000 - (at & 0xffff))
      lines.push(record(0, at & 0xffff, data.subarray(i, i + n)))
      i += n
    }
  }
  return `${[...lines, record(1, 0, [])].join("\n")}\n`
}

export function toBin(segments: readonly Segment[]): Uint8Array {
  const start = Math.min(...segments.map((s) => s.addr))
  const out = new Uint8Array(Math.max(...segments.map((s) => s.addr + s.data.length)) - start).fill(0xff)
  for (const s of segments) out.set(s.data, s.addr - start)
  return out
}

function flashOf(image: Uint8Array): { machine: number | undefined; segments: Segment[] } {
  const { machine, segments } = parseFirmware(image.slice().buffer, "", [EM_ARM, EM_AVR, EM_XTENSA, EM_RISCV])
  return { machine, segments: machine === EM_AVR ? segments.filter((s) => s.addr < AVR_DATA) : segments }
}

export function firmwareFormats(image: Uint8Array): FirmwareFormat[] {
  if (isHex(image)) return ["hex"]
  if (isUf2(image)) return ["uf2"]
  if (!isElf(image)) return ["bin"]
  const { machine, segments } = flashOf(image)
  if (machine === EM_XTENSA || !segments.length) return ["elf"]
  const span = Math.max(...segments.map((s) => s.addr + s.data.length)) - Math.min(...segments.map((s) => s.addr))
  return (machine === EM_ARM || machine === EM_RISCV) && span <= LONGEST_BIN ? ["hex", "bin", "elf"] : ["hex", "elf"]
}

export function firmwareAs(image: Uint8Array, format: FirmwareFormat): Uint8Array {
  if (format === "elf" || !isElf(image)) return image
  const { segments } = flashOf(image)
  return format === "hex" ? new TextEncoder().encode(toHex(segments)) : toBin(segments)
}
