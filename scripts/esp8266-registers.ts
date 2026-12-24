import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { PeripheralMap, PeripheralRegister } from "@/debug/peripherals"

const include = process.argv[2]
if (!include) {
  console.error("usage: tsx scripts/esp8266-registers.ts <ESP8266_RTOS_SDK/components/esp8266/include/esp8266>")
  process.exit(1)
}
const out = join(import.meta.dirname, "..", "src", "debug", "esp8266-registers.gen.ts")
const read = (name: string) => readFileSync(join(include, name), "utf8")
const bare = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/\bvolatile\b/g, " ")

type Field = NonNullable<PeripheralRegister["fields"]>[number]

function closing(text: string, open: number) {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++
    else if (text[i] === "}" && --depth === 0) return i
  }
  throw new Error("unbalanced braces")
}

function bitFields(body: string): Field[] {
  const from = body.indexOf("struct")
  if (from < 0) return []
  const open = body.indexOf("{", from)
  const inside = body.slice(open + 1, closing(body, open))
  const fields: Field[] = []
  let pos = 0
  for (const m of inside.matchAll(/uint(?:32|8)_t\s+(\w+)\s*(?::\s*(\d+)|\[(\d+)\])?\s*;/g)) {
    const width = m[2] ? Number(m[2]) : 8 * Number(m[3] ?? 1)
    if (!m[1].startsWith("reserved")) fields.push({ name: m[1], pos, width })
    pos += width
  }
  if (pos > 32) throw new Error(`${pos} bits in one register`)
  return fields.reverse()
}

function registersOf(file: string): { size: number; registers: PeripheralRegister[] } {
  const text = bare(read(file))
  const start = [...text.matchAll(/typedef\s+struct\s*\{/g)].at(-1)!
  const open = start.index + start[0].length - 1
  const body = text.slice(open + 1, closing(text, open))
  const registers: PeripheralRegister[] = []
  let offset = 0
  let i = 0
  while (i < body.length) {
    const next = /^\s*(__RO__|__WO__|__RW__)?\s*(?:(union)\s*\{|uint32_t\s+(\w+)\s*(?:\[(\d+)\])?\s*;)/.exec(body.slice(i))
    if (!next) {
      if (body.slice(i).trim()) throw new Error(`${file}: cannot read ${JSON.stringify(body.slice(i, i + 80))}`)
      break
    }
    let name = next[3]
    let count = next[4]
    let fields: Field[] = []
    let access = next[1]
    if (next[2]) {
      const brace = i + next[0].length - 1
      const end = closing(body, brace)
      const inside = body.slice(brace + 1, end)
      fields = bitFields(inside)
      access ??= /(__RO__|__WO__)\s+uint32_t\s+val/.exec(inside)?.[1] as string
      const tail = /^\}\s*(\w+)\s*(?:\[(\d+)\])?\s*;/.exec(body.slice(end))!
      name = tail[1]
      count = tail[2]
      i = end + tail[0].length
    } else i += next[0].length
    const n = Number(count ?? 1)
    if (!name.startsWith("reserved"))
      for (let k = 0; k < n; k++) registers.push({ name: count ? `${name}[${k}]` : name, offset: offset + k * 4, size: 4, access: access === "__RO__" ? "r" : access === "__WO__" ? "w" : "rw", ...(fields.length && { fields }) })
    offset += n * 4
  }
  return { size: offset, registers }
}

const pads = [...read("pin_mux_register.h").matchAll(/^#define PERIPHS_IO_MUX_(\w+)_U\s+\(PERIPHS_IO_MUX \+ (0x[0-9a-fA-F]+)\)/gm)]
const MUX_FIELDS: Field[] = [
  { name: "func_high_bit", pos: 8, width: 1 },
  { name: "pullup", pos: 7, width: 1 },
  { name: "func_low_bit", pos: 4, width: 2 },
  { name: "sleep_pullup", pos: 3, width: 1 },
  { name: "sleep_sel", pos: 1, width: 1 },
  { name: "sleep_oe", pos: 0, width: 1 },
]
const frc = registersOf("timer_struct.h")
const alarms = [...read("timer_register.h").matchAll(/^#define FRC2_(LOAD|COUNT|CTRL|INT|ALARM)_ADDRESS\s+\(PERIPHS_TIMER_BASEDDR \+ (0x[0-9a-fA-F]+)\)/gm)]

const map: PeripheralMap = {
  chip: "esp8266",
  source: "ESP8266_RTOS_SDK headers (Espressif, Apache-2.0)",
  peripherals: [
    { name: "UART0", base: 0x60000000, type: "UART", group: "UART" },
    { name: "SPI1", base: 0x60000100, type: "SPI", group: "SPI" },
    { name: "SPI0", base: 0x60000200, type: "SPI", group: "SPI" },
    { name: "GPIO", base: 0x60000300, type: "GPIO", group: "GPIO" },
    { name: "FRC1", base: 0x60000600, type: "FRC1", group: "FRC" },
    { name: "FRC2", base: 0x60000620, type: "FRC2", group: "FRC" },
    { name: "IO_MUX", base: 0x60000800, type: "IO_MUX", group: "IO_MUX" },
    { name: "SLC", base: 0x60000b00, type: "SLC", group: "SLC" },
    { name: "I2S", base: 0x60000e00, type: "I2S", group: "I2S" },
    { name: "UART1", base: 0x60000f00, type: "UART", group: "UART" },
  ],
  types: {
    UART: registersOf("uart_struct.h"),
    SPI: registersOf("spi_struct.h"),
    GPIO: registersOf("gpio_struct.h"),
    FRC1: frc,
    FRC2: {
      size: 0x14,
      registers: alarms.map(([, name, at]) => ({ name: name.toLowerCase(), offset: Number(at) - 0x20, size: 4, access: "rw" as const, ...(name === "CTRL" && { fields: frc.registers.find((r) => r.name === "ctrl")!.fields }) })),
    },
    IO_MUX: { size: 0x44, registers: pads.map(([, name, at]) => ({ name: name.toLowerCase(), offset: Number(at), size: 4, access: "rw" as const, ...(name !== "CONF" && { fields: MUX_FIELDS }) })) },
    SLC: registersOf("slc_struct.h"),
    I2S: registersOf("i2s_struct.h"),
  },
}
writeFileSync(out, `import type { PeripheralMap } from "./peripherals"\n\nexport const ESP8266_REGISTERS: PeripheralMap = ${JSON.stringify(map)}\n`)
for (const [name, t] of Object.entries(map.types)) console.log(name, `0x${t.size.toString(16)}`, t.registers.length, t.registers.reduce((n, r) => n + (r.fields?.length ?? 0), 0))
