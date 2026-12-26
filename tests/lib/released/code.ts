import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInThisContext } from "node:vm"
import { brotliDecompressSync } from "node:zlib"

export type SchematicCode = typeof import("./api")

export const NEWEST_RELEASE = "v1.54.1"

export const RELEASED_DATA = join(import.meta.dirname, "..", "..", "data", "released")

const loaded = new Map<string, Promise<SchematicCode>>()

async function load(tag: string): Promise<SchematicCode> {
  const code = runInThisContext(`${brotliDecompressSync(readFileSync(join(RELEASED_DATA, `${tag}.js.br`))).toString("utf8")};released`, { filename: `${tag}.js` }) as SchematicCode
  await code.loadAllDefs()
  return code
}

export function releasedCode(tag = NEWEST_RELEASE): Promise<SchematicCode> {
  const code = loaded.get(tag) ?? load(tag)
  loaded.set(tag, code)
  return code
}

export async function currentCode(): Promise<SchematicCode> {
  const code = await import("./api")
  await code.loadAllDefs()
  return code
}
