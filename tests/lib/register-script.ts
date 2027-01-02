const FLASH = 0x08000000
const STACK_TOP = 0x20001000
const RESET = 0x08
const TABLE = 0x18
const ELF_HEADER = 52
const PROGRAM_HEADER = 32

const program = {
  "ldr r0, =table": 0x4802,
  "next: ldmia r0!, {r1, r2}": 0xc806,
  "cbz r1, done": 0xb109,
  "str r2, [r1]": 0x600a,
  "b next": 0xe7fb,
  "done: b done": 0xe7fe,
}

export type RegisterWrite = readonly [address: number, value: number]

export function registerScript(writes: readonly RegisterWrite[]): Buffer {
  const code = Buffer.alloc(TABLE + (writes.length + 1) * 8)
  code.writeUInt32LE(STACK_TOP, 0)
  code.writeUInt32LE(FLASH + RESET + 1, 4)
  Object.values(program).forEach((opcode, i) => code.writeUInt16LE(opcode, RESET + i * 2))
  code.writeUInt32LE(FLASH + TABLE, TABLE - 4)
  writes.forEach(([address, value], i) => {
    code.writeUInt32LE(address, TABLE + i * 8)
    code.writeUInt32LE(value >>> 0, TABLE + i * 8 + 4)
  })
  const header = Buffer.alloc(ELF_HEADER + PROGRAM_HEADER)
  header.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1])
  const halves: [number, number][] = [[16, 2], [18, 40], [40, ELF_HEADER], [42, PROGRAM_HEADER], [44, 1]]
  const words: [number, number][] = [[20, 1], [24, FLASH + RESET + 1], [28, ELF_HEADER], [52, 1], [56, header.length], [60, FLASH], [64, FLASH], [68, code.length], [72, code.length], [76, 5], [80, 4]]
  for (const [at, value] of halves) header.writeUInt16LE(value, at)
  for (const [at, value] of words) header.writeUInt32LE(value, at)
  return Buffer.concat([header, code])
}

/** An AVR program that writes bytes to data-space addresses and stops in a loop, as Intel HEX. */
export function avrScript(writes: readonly RegisterWrite[]): Buffer {
  const ldiR16 = (value: number) => 0xe000 | ((value & 0xf0) << 4) | (value & 0x0f)
  const words = [...writes.flatMap(([address, value]) => [ldiR16(value), 0x9300, address]), 0xcfff]
  const bytes = words.flatMap((word) => [word & 0xff, word >>> 8])
  const record = (address: number, type: number, data: number[]) => {
    const line = [data.length, address >>> 8, address & 0xff, type, ...data]
    return `:${Buffer.from([...line, -line.reduce((sum, byte) => sum + byte, 0) & 0xff]).toString("hex").toUpperCase()}`
  }
  const rows = Array.from({ length: Math.ceil(bytes.length / 16) }, (_, i) => record(i * 16, 0, bytes.slice(i * 16, i * 16 + 16)))
  return Buffer.from([...rows, record(0, 1, []), ""].join("\n"))
}
