import { writeFileSync } from "node:fs"
import path from "node:path"
import { brotliCompressSync } from "node:zlib"
import { bundled, releasedTree } from "./lib/released-bundle"
import { RELEASED_ENTRY, WITH_THE_SIMULATOR } from "./lib/released-entry"

const [tag, out = `tests/data/released/${tag}.js.br`, what] = process.argv.slice(2)
if (!tag) throw new Error("usage: pnpm released <tag> [output] [simulator]")
const code = await bundled(releasedTree(tag), what === "simulator" ? WITH_THE_SIMULATOR : RELEASED_ENTRY)
const packed = brotliCompressSync(code)
writeFileSync(path.resolve(import.meta.dirname, "..", out), packed)
console.log(`${tag}: ${Math.round(code.length / 1024)} KB, ${Math.round(packed.length / 1024)} KB compressed`)
