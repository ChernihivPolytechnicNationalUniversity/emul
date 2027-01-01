import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { PeripheralMap, PeripheralRegister } from "@/debug/peripherals"

const svd = process.argv[2]
if (!svd) {
  console.error("usage: tsx scripts/rp2350-registers.ts <pico-sdk/src/rp2350/hardware_regs/RP2350.svd>")
  process.exit(1)
}
const text = readFileSync(svd, "utf8")
/** Blocks of the Arm cores and second views of a block already listed. */
const LEFT_OUT = new Set(["PPB", "PPB_NS", "EPPB", "SIO_NS", "OTP_DATA_RAW", "VIRTUAL"])

const all = (from: string, tag: string) => [...from.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1])
const one = (from: string, tag: string) => all(from, tag)[0]?.trim() ?? ""
const accessOf = (kind: string) => (kind === "read-only" ? "r" : kind === "write-only" ? "w" : "rw")

function registerOf(from: string): PeripheralRegister {
  const fields = all(from, "field").map((f) => {
    const [high, low] = /\[(\d+):(\d+)\]/.exec(one(f, "bitRange"))!.slice(1).map(Number)
    return { name: one(f, "name"), pos: low, width: high - low + 1, kind: one(f, "access") }
  })
  const kinds = new Set(fields.map((f) => f.kind))
  const access = kinds.size === 1 ? accessOf([...kinds][0]) : "rw"
  return { name: one(from, "name"), offset: Number(one(from, "addressOffset")), size: 4, access, ...(fields.length && { fields: fields.map(({ name, pos, width }) => ({ name, pos, width })).sort((a, b) => b.pos - a.pos) }) }
}

const map: PeripheralMap = { chip: "rp2350", source: "pico-sdk RP2350.svd (Raspberry Pi, BSD-3-Clause)", peripherals: [], types: {} }
for (const m of text.matchAll(/<peripheral(?: derivedFrom="(\w+)")?>([\s\S]*?)<\/peripheral>/g)) {
  const name = one(m[2], "name")
  if (LEFT_OUT.has(name)) continue
  const type = m[1] ?? name
  map.peripherals.push({ name, base: Number(one(m[2], "baseAddress")), type, group: type.replace(/\d+$/, "") })
  if (!m[1]) map.types[type] = { size: Number(one(one(m[2], "addressBlock"), "size")), registers: all(m[2], "register").map(registerOf) }
}
map.peripherals.sort((a, b) => a.base - b.base)
const out = join(import.meta.dirname, "..", "src", "debug", "rp2350-registers.gen.ts")
writeFileSync(out, `import type { PeripheralMap } from "./peripherals"\n\nexport const RP2350_REGISTERS: PeripheralMap = ${JSON.stringify(map)}\n`)
console.log(`${map.peripherals.length} blocks, ${Object.values(map.types).reduce((n, t) => n + t.registers.length, 0)} registers`)
