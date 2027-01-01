import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import type { BuildOptions, SourceFile, Target } from "emul-shared/source"
import { INO, sketchToCpp } from "./arduino.ts"
import type { BuildOutput } from "./build.ts"

const TIMEOUT_MS = 120_000
const MAX_LOG = 4 * 1024 * 1024
const PARALLEL = 4
const MAX_LIBRARIES = 64

export const C = /\.c$/i
export const ASM = /\.s$/i
const CXX = /\.(cpp|cc)$/i
const SOURCE = /\.(c|cpp|cc|s)$/i
const HEADER = /\.(h|hpp)$/i
const MISSING = /fatal error: ([^\s:]+): No such file or directory/

/** An Arduino core compiled with its libraries when the image is made: a build compiles the sketch and links the rest. */
export type PreparedCore = {
  title: string
  release: string
  notInstalled: string
  hz: number
  /** Where the core and its libraries come from, and where their objects are. */
  sources: string
  libraries: string[]
  built: string
  tool: (name: string) => string
  compiler: (file: string, level: string[]) => { driver: string; args: string[] }
  size: { args: string[]; tell: (output: string) => string }
  link: (objects: string[], libraries: string[]) => { driver: string; args: string[] }
  /** How the objects are compiled, and which warnings a person's own sources get. */
  objectLevel: string[]
  warnings: string[]
  /** Headers of libraries that are left out, and why. */
  absent?: { headers: RegExp; why: string }
}
export const hasPreparedCore = (target: Target) => target === "esp8266ex" || target === "rp2350a"

export type Library = { name: string; includes: string[]; headers: string[]; uses: string[]; objects: string[] }
export type Skipped = { name: string; log: string }
type Found = Omit<Library, "uses" | "objects"> & { sources: string[]; archived: boolean }

const run = promisify(execFile)

export async function exec(file: string, args: string[], cwd: string): Promise<{ output: string; error?: string }> {
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: cwd, LANG: "C" }
  try {
    const { stdout, stderr } = await run(file, args, { cwd, env, timeout: TIMEOUT_MS, maxBuffer: MAX_LOG, killSignal: "SIGKILL" })
    return { output: stderr + stdout }
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stdout?: string; stderr?: string; code?: number | string; killed?: boolean; signal?: string }
    const output = (err.stderr ?? "") + (err.stdout ?? "")
    if (err.code === "ENOENT") return { output, error: `${path.basename(file)} is not installed` }
    if (err.killed || err.signal) return { output, error: `${path.basename(file)} took longer than ${TIMEOUT_MS / 1000} s and was stopped` }
    return { output, error: `${path.basename(file)} exited with ${String(err.code)}` }
  }
}

export async function each<T>(list: T[], limit: number, work: (item: T, i: number) => Promise<void | string>) {
  let next = 0
  let failed: string | undefined
  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, async () => {
      while (next < list.length && !failed) {
        const i = next++
        const error = await work(list[i], i)
        if (error) failed ??= error
      }
    }),
  )
  return failed
}

const compile = (core: PreparedCore, file: string, out: string, includes: string[], level: string[], cwd: string) => {
  const { driver, args } = core.compiler(file, level)
  return exec(driver, [...args, ...includes.map((i) => `-I${i}`), "-c", file, "-o", out], cwd)
}

async function usedBy(core: PreparedCore, file: string, own: string[], all: Pick<Library, "name" | "includes" | "headers">[], used: Set<string>, cwd: string, opt = "-Os") {
  const { driver, args } = core.compiler(file, [opt, "-w"])
  for (let i = 0; i <= MAX_LIBRARIES; i++) {
    const includes = [...own, ...all.filter((l) => used.has(l.name)).flatMap((l) => l.includes)]
    const out = await exec(driver, [...args, ...includes.map((p) => `-I${p}`), "-E", file, "-o", "/dev/null"], cwd)
    if (!out.error) return
    const header = MISSING.exec(out.output)?.[1]
    const library = header && all.find((l) => !used.has(l.name) && l.headers.includes(header))
    if (!library && header && core.absent?.headers.test(header)) return { output: out.output, error: `${header} ${core.absent.why}` }
    if (!library || i === MAX_LIBRARIES) return out
    used.add(library.name)
  }
}

export async function walk(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(p)))
    else out.push(p)
  }
  return out.sort()
}

const flat = async (dir: string) => (await readdir(dir)).sort().map((f) => path.join(dir, f))

async function installed(core: PreparedCore): Promise<Found[]> {
  const out: Found[] = []
  for (const base of core.libraries) {
    for (const name of (await readdir(base)).sort()) {
      const dir = path.join(base, name)
      const src = path.join(dir, "src")
      const utility = path.join(dir, "utility")
      const nested = existsSync(src)
      const includes = nested ? [src] : existsSync(utility) ? [dir, utility] : [dir]
      const files = nested ? await walk(src) : (await Promise.all(includes.map(flat))).flat()
      const headers = nested ? files.filter((f) => HEADER.test(f)).map((f) => path.relative(src, f)) : (await readdir(dir)).filter((f) => HEADER.test(f))
      const properties = await readFile(path.join(dir, "library.properties"), "utf8").catch(() => "")
      out.push({ name, includes, headers, sources: files.filter((f) => SOURCE.test(f)), archived: /^dot_a_linkage=true\s*$/m.test(properties) })
    }
  }
  return out
}

export async function prepareCore(core: PreparedCore, parallel: number, headers: Record<string, string> = {}): Promise<void> {
  const { built } = core
  await rm(built, { recursive: true, force: true })
  await mkdir(path.join(built, "core"), { recursive: true })
  await Promise.all(Object.entries(headers).map(([name, text]) => writeFile(path.join(built, name), text)))
  const cores = (await walk(core.sources)).filter((f) => SOURCE.test(f))
  const objects = cores.map((f, i) => path.join(built, "core", `${i}-${path.basename(f)}.o`))
  await each(cores, parallel, async (file, i) => {
    const out = await compile(core, file, objects[i], [], core.objectLevel, built)
    if (out.error) throw new Error(`${file}: ${out.error}\n${out.output}`)
  })
  const archive = await exec(core.tool("ar"), ["crs", "core.a", ...objects], built)
  if (archive.error) throw new Error(archive.output)
  await rm(path.join(built, "core"), { recursive: true })
}

export async function prepareLibraries(core: PreparedCore, parallel: number): Promise<{ libraries: Library[]; skipped: Skipped[] }> {
  const { built } = core
  const all = await installed(core)
  const libraries: Library[] = []
  const skipped: Skipped[] = []
  await each(all, parallel, async (lib) => {
    const dir = path.join(built, "libraries", lib.name)
    await mkdir(dir, { recursive: true })
    const used = new Set([lib.name])
    for (const file of lib.sources) {
      const failure = await usedBy(core, file, [], all, used, built)
      if (failure) {
        skipped.push({ name: lib.name, log: failure.output })
        return
      }
    }
    const includes = [...lib.includes, ...all.filter((l) => l !== lib && used.has(l.name)).flatMap((l) => l.includes)]
    const out: string[] = []
    for (const [i, file] of lib.sources.entries()) {
      const object = path.join(dir, `${i}-${path.basename(file)}.o`)
      const done = await compile(core, file, object, includes, core.objectLevel, built)
      if (done.error) {
        skipped.push({ name: lib.name, log: done.output })
        return
      }
      out.push(object)
    }
    if (lib.archived && out.length) {
      const file = path.join(dir, "library.a")
      const done = await exec(core.tool("ar"), ["crs", file, ...out], built)
      if (done.error) throw new Error(done.output)
      await Promise.all(out.map((object) => rm(object)))
      out.splice(0, out.length, file)
    }
    libraries.push({ name: lib.name, includes: lib.includes, headers: lib.headers, uses: [...used].filter((n) => n !== lib.name), objects: out })
  })
  libraries.sort((a, b) => a.name.localeCompare(b.name))
  await writeFile(path.join(built, "libraries.json"), JSON.stringify(libraries))
  return { libraries, skipped }
}

export async function buildSketch(core: PreparedCore, files: SourceFile[], options: BuildOptions = {}): Promise<BuildOutput> {
  const { built } = core
  if (!existsSync(path.join(built, "libraries.json"))) return { ok: false, log: "", error: core.notInstalled }
  if (!files.some((f) => INO.test(f.path))) return { ok: false, log: "", error: "no sketch to compile: add a .ino file" }
  const all = JSON.parse(await readFile(path.join(built, "libraries.json"), "utf8")) as Library[]
  const opt = options.opt ?? "-Os"
  const dir = await mkdtemp(path.join(tmpdir(), "emul-build-"))
  try {
    for (const f of files) {
      const p = path.join(dir, "src", f.path)
      await mkdir(path.dirname(p), { recursive: true })
      await writeFile(p, f.content)
    }
    const src = path.join(dir, "src")
    const sketch = path.join("..", "sketch.ino.cpp")
    await writeFile(path.join(src, sketch), sketchToCpp(files))
    await mkdir(path.join(dir, "obj"))

    const own = files.filter((f) => C.test(f.path) || CXX.test(f.path) || ASM.test(f.path)).map((f) => f.path)
    const folders = [...new Set([".", ...files.filter((f) => HEADER.test(f.path)).map((f) => path.dirname(f.path))])]
    const lines: string[] = []
    let remaining = MAX_LOG
    const append = (text: string) => {
      if (!remaining || !text.trim()) return
      const line = lines.length ? "\n" + text : text
      const bytes = Buffer.byteLength(line)
      if (bytes <= remaining) {
        lines.push(line)
        remaining -= bytes
      } else {
        const prefix = Buffer.allocUnsafe(remaining)
        lines.push(prefix.toString("utf8", 0, prefix.write(line)))
        remaining = 0
      }
    }
    append(`# ${core.title}, ${opt}, F_CPU ${core.hz} Hz`)
    append(`# sketch: ${files.filter((f) => INO.test(f.path)).map((f) => f.path).join(" ")}${own.length ? ` + ${own.join(" ")}` : ""}`)
    const used = new Set<string>()
    const sources = [sketch, ...own]
    for (const file of sources) {
      const failure = await usedBy(core, file, folders, all, used, src, opt)
      if (failure) {
        append(failure.output)
        return { ok: false, log: lines.join(""), error: failure.error }
      }
    }
    for (const name of used) for (const next of all.find((l) => l.name === name)?.uses ?? []) used.add(next)
    const libraries = all.filter((l) => used.has(l.name))

    append(`# libraries: ${libraries.map((l) => l.name).join(", ") || "none"}; core: ${core.release}\n`)
    const includes = [...folders, ...libraries.flatMap((l) => l.includes)]
    const objects = sources.map((f, i) => path.join("..", "obj", `${i}-${path.basename(f)}.o`))
    const failed = await each(sources, PARALLEL, async (file, i) => {
      const out = await compile(core, file, objects[i], includes, [opt, ...core.warnings, "-g"], src)
      append(out.output)
      return out.error
    })
    if (failed) return { ok: false, log: lines.join(""), error: failed }

    const { driver, args } = core.link(objects, libraries.flatMap((l) => l.objects))
    const link = await exec(driver, args, src)
    append(link.output)
    if (link.error) return { ok: false, log: lines.join(""), error: link.error }
    const size = await exec(core.tool("size"), [...core.size.args, "firmware.elf"], src)
    append(core.size.tell(size.output))
    return { ok: true, log: lines.join(""), elf: await readFile(path.join(src, "firmware.elf")), map: await readFile(path.join(src, "firmware.map")) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
