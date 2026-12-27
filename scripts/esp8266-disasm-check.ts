import { readFileSync } from "node:fs"
import { decode, format } from "@/mcu/esp8266/decode"

const [, , path] = process.argv
let total = 0
let same = 0
const diff = new Map<string, { n: number; ex: string }>()
for (const line of readFileSync(path, "utf8").split("\n")) {
  const m = /^([0-9a-f]{8}):\t([0-9a-f]{4}|[0-9a-f]{6}) *\t(\S+)\s*(.*)$/.exec(line)
  if (!m) continue
  const args = m[4].replace(/ [<(].*$/, "").replace(/0x([0-9a-f]+)/g, (_, h) => String(parseInt(h, 16))).trim()
  const want = `${m[3]} ${args}`.trim()
  const got = format(decode(parseInt(m[2], 16), parseInt(m[1], 16)))
  total++
  if (got === want) same++
  else {
    const d = diff.get(m[3]) ?? { n: 0, ex: `${m[1]} ${m[2]} want "${want}" got "${got}"` }
    d.n++
    diff.set(m[3], d)
  }
}
console.log({ total, same })
for (const [, d] of [...diff].sort((a, b) => b[1].n - a[1].n)) console.log(d.n, d.ex)
