import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { runInThisContext } from "node:vm"
import * as lucide from "lucide-react"
import { build, type Plugin } from "vite"

const ROOT = path.resolve(import.meta.dirname, "..", "..")
const ICONS = "\0icons"
const NOTHING = "\0nothing"
const UNUSED = /^(yjs|@hpcc-js\/wasm-zstd|fflate)$|\?(raw|worker|url)|\.(svg|png|css|pdf)$/
const icons = Object.keys(lucide).filter((name) => /^[A-Z]\w*$/.test(name)).map((name) => `export const ${name} = () => null`).join("\n")

export type ReleasedTree = { tag: string; dir: string; has: (file: string) => boolean }

export function releasedTree(tag: string): ReleasedTree {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`${tag} is not a release tag`)
  const dir = path.join(ROOT, "node_modules", ".cache", "released", `${tag}-${process.pid}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const kept = ["src", "backend/shared"].filter((name) => execFileSync("git", ["ls-tree", "-d", "--name-only", tag, name], { cwd: ROOT }).length)
  execFileSync("tar", ["-x", "-C", dir], { input: execFileSync("git", ["archive", tag, ...kept], { cwd: ROOT, maxBuffer: 2 ** 30 }) })
  return { tag, dir, has: (file) => existsSync(path.join(dir, file)) }
}

export async function bundled({ dir }: ReleasedTree, entry: string): Promise<string> {
  const file = path.join(dir, "released-entry.ts")
  writeFileSync(file, entry)
  const withoutDrawings: Plugin = {
    name: "without-drawings",
    enforce: "pre",
    resolveId: (id) => (id === "lucide-react" ? ICONS : UNUSED.test(id) ? NOTHING : id.startsWith("emul-shared/") ? path.join(dir, "backend/shared/src", `${id.slice("emul-shared/".length)}.ts`) : null),
    load: (id) => (id === ICONS ? icons : id === NOTHING ? "export default {}" : null),
    transform: (code) => (code.includes("import.meta.glob") ? code.replace(/import\.meta\.glob(<[^>]*>)?\([^)]*\)/g, "new Proxy({}, { get: () => () => Promise.resolve(\"\") })") : null),
  }
  const built = await build({
    root: dir,
    configFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    resolve: { alias: { "@": path.join(dir, "src") } },
    plugins: [withoutDrawings],
    build: { write: false, minify: true, target: "es2023", lib: { entry: file, formats: ["iife"], name: "released" }, rollupOptions: { shimMissingExports: true } },
  })
  const [bundle] = Array.isArray(built) ? built : [built]
  if (!("output" in bundle)) throw new Error("the bundler wrote nothing")
  return bundle.output[0].code
}

export const run = <T>(code: string, filename: string): T => runInThisContext(`${code};released`, { filename }) as T
