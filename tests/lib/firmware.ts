import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parseElf } from "@/mcu/elf"

export const FIRMWARE = join(import.meta.dirname, "..", "..", "firmware")

function read(path: string, hint: string) {
  if (!existsSync(path)) throw new Error(`${path} is missing — ${hint}`)
  return readFileSync(path)
}

export const example = (name: string) => read(join(FIRMWARE, "examples", name), "it is committed, check the checkout")

export const exampleBase64 = (name: string) => example(name).toString("base64")

export const halPath = (name: string) => join(FIRMWARE, "hal", "build", name)

export const hal = (name: string) => read(halPath(name), "build it with `make -C firmware/hal`")

export const buffer = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer

const PT_LOAD = 1

export function patchWord(elf: Buffer, symbol: string, value: number): Buffer {
  const image = Buffer.from(elf)
  const address = parseElf(buffer(image)).symbols.find((s) => s.name === symbol)?.value
  if (address === undefined) throw new Error(`no ${symbol}`)
  const phoff = image.readUInt32LE(28)
  const phentsize = image.readUInt16LE(42)
  const phnum = image.readUInt16LE(44)
  for (let i = 0; i < phnum; i++) {
    const p = phoff + i * phentsize
    if (image.readUInt32LE(p) !== PT_LOAD) continue
    const offset = image.readUInt32LE(p + 4)
    const paddr = image.readUInt32LE(p + 12)
    const filesz = image.readUInt32LE(p + 16)
    if (address >= paddr && address + 4 <= paddr + filesz) {
      image.writeUInt32LE(value >>> 0, offset + address - paddr)
      return image
    }
  }
  throw new Error(`${symbol} is in no loaded segment`)
}
