import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import type { BuildOptions, Esp8266Board, SourceFile } from "emul-shared/source"
import { INO, sketchToCpp } from "./arduino.ts"
import type { BuildOutput } from "./build.ts"

const ROOT = process.env.ESP8266_ROOT ?? "/opt/esp8266"
const TIMEOUT_MS = 120_000
const MAX_LOG = 4 * 1024 * 1024
const PARALLEL = 4
const MAX_LIBRARIES = 64

const C = /\.c$/i
const CXX = /\.(cpp|cc)$/i
const ASM = /\.s$/i
const SOURCE = /\.(c|cpp|cc|s)$/i
const HEADER = /\.(h|hpp)$/i
const MISSING = /fatal error: ([^\s:]+): No such file or directory/

const core = path.join(ROOT, "core")
const sdk = path.join(core, "tools", "sdk")
const built = path.join(ROOT, "built")
const tool = (name: string) => path.join(ROOT, "toolchain", "bin", `xtensa-lx106-elf-${name}`)

const MMU = ["-DMMU_IRAM_SIZE=0x8000", "-DMMU_ICACHE_SIZE=0x8000"]
type Board = { name: string; define: string; id: string; variant: string; led: number; flashMode: "DIO" | "DOUT"; layout: string }
const D1 = { led: 2, flashMode: "DIO", layout: "4m2m" } as const
const GENERIC = { define: "ESP8266_GENERIC", id: "generic", variant: "generic", flashMode: "DOUT", layout: "1m64" } as const
const BOARDS: Record<Esp8266Board, Board> = {
  nodemcuv2: { ...D1, name: "NodeMCU 1.0", define: "ESP8266_NODEMCU_ESP12E", id: "nodemcuv2", variant: "nodemcu" },
  d1_mini: { ...D1, name: "LOLIN(WEMOS) D1 R2 & mini", define: "ESP8266_WEMOS_D1MINI", id: "d1_mini", variant: "d1_mini" },
  d1: { ...D1, name: "LOLIN(WeMos) D1 R1", define: "ESP8266_WEMOS_D1R1", id: "d1", variant: "d1" },
  esp01: { ...GENERIC, name: "ESP-01, 1 MB", led: 1 },
  esp01s: { ...GENERIC, name: "ESP-01S, 1 MB", led: 2 },
}
const LAYOUTS = [...new Set(Object.values(BOARDS).map((b) => b.layout))]
const linkScript = (layout: string) => `eagle.flash.${layout}.local.ld`

const boardFlags = (b: Board) => [
  `-DARDUINO_${b.define}`,
  `-DARDUINO_BOARD="${b.define}"`,
  `-DARDUINO_BOARD_ID="${b.id}"`,
  `-DLED_BUILTIN=${b.led}`,
  `-DFLASHMODE_${b.flashMode}`,
  `-I${path.join(core, "variants", b.variant)}`,
]
const PREPROCESSOR = [
  "-D__ets__",
  "-DICACHE_FLASH",
  "-U__STRICT_ANSI__",
  "-D_GNU_SOURCE",
  "-DESP8266",
  ...MMU,
  "-DNONOSDK22x_190703=1",
  "-DF_CPU=80000000L",
  "-DLWIP_OPEN_SRC",
  "-DTCP_MSS=536",
  "-DLWIP_FEATURES=1",
  "-DLWIP_IPV6=0",
  "-DARDUINO=10819",
  "-DARDUINO_ARCH_ESP8266",
  ...[path.join(sdk, "include"), path.join(sdk, "lwip2", "include"), path.join(sdk, "libc", "xtensa-lx106-elf", "include"), path.join(core, "cores", "esp8266")].map((i) => `-I${i}`),
]
const CODE = ["-free", "-fipa-pta", "-Werror=return-type", "-mlongcalls", "-mtext-section-literals", "-falign-functions=4", "-ffunction-sections", "-fdata-sections", "-fno-exceptions", "-fdiagnostics-color=never", "-fmax-errors=50"]
const LIBS = ["hal", "phy", "pp", "net80211", "lwip2-536-feat", "wpa", "crypto", "main", "wps", "bearssl", "espnow", "smartconfig", "airkiss", "wpa2", "stdc++", "m", "c", "gcc"].map((l) => `-l${l}`)

export type Library = { name: string; includes: string[]; headers: string[]; uses: string[]; objects: string[] }
type Found = Omit<Library, "uses" | "objects"> & { sources: string[]; archived: boolean }

const run = promisify(execFile)

async function exec(file: string, args: string[], cwd: string): Promise<{ output: string; error?: string }> {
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

async function each<T>(list: T[], limit: number, work: (item: T, i: number) => Promise<void | string>) {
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

function compiler(file: string, level: string[], board: Board): { driver: string; args: string[] } {
  const flags = [...PREPROCESSOR, ...boardFlags(board)]
  if (ASM.test(file)) return { driver: tool("gcc"), args: [...flags, "-x", "assembler-with-cpp", "-mlongcalls", `-I${path.join(ROOT, "toolchain", "include")}`] }
  if (C.test(file)) return { driver: tool("gcc"), args: [...flags, ...CODE, ...level, "-std=gnu17", "-Wpointer-arith", "-Wno-implicit-function-declaration", "-fno-inline-functions", "-nostdlib"] }
  return { driver: tool("g++"), args: [...flags, ...CODE, ...level, "-std=gnu++17", "-fno-rtti"] }
}

const compile = (file: string, out: string, includes: string[], level: string[], cwd: string, board: Board = BOARDS.nodemcuv2) => {
  const { driver, args } = compiler(file, level, board)
  return exec(driver, [...args, ...includes.map((i) => `-I${i}`), "-c", file, "-o", out], cwd)
}

async function usedBy(file: string, own: string[], all: Pick<Library, "name" | "includes" | "headers">[], used: Set<string>, cwd: string, board: Board = BOARDS.nodemcuv2, opt = "-Os") {
  const { driver, args } = compiler(file, [opt, "-w"], board)
  for (let i = 0; i <= MAX_LIBRARIES; i++) {
    const includes = [...own, ...all.filter((l) => used.has(l.name)).flatMap((l) => l.includes)]
    const out = await exec(driver, [...args, ...includes.map((p) => `-I${p}`), "-E", file, "-o", "/dev/null"], cwd)
    if (!out.error) return
    const header = MISSING.exec(out.output)?.[1]
    const library = header && all.find((l) => !used.has(l.name) && l.headers.includes(header))
    if (!library || i === MAX_LIBRARIES) return out
    used.add(library.name)
  }
}

async function walk(dir: string): Promise<string[]> {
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

async function installed(): Promise<Found[]> {
  const out: Found[] = []
  for (const base of [path.join(core, "libraries"), path.join(ROOT, "libraries")]) {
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

export async function linkScripts() {
  for (const [from, to] of [
    ...LAYOUTS.map((l) => [`eagle.flash.${l}.ld`, linkScript(l)]),
    ["eagle.app.v6.common.ld.h", "local.eagle.app.v6.common.ld"],
  ]) {
    const out = await exec(tool("gcc"), ["-CC", "-E", "-P", "-x", "c", "-DVTABLES_IN_FLASH", ...MMU, path.join(sdk, "ld", from), "-o", to], built)
    if (out.error) throw new Error(out.output)
  }
}

export async function prepare(parallel: number): Promise<{ libraries: Library[]; skipped: { name: string; log: string }[] }> {
  await rm(built, { recursive: true, force: true })
  await mkdir(path.join(built, "core"), { recursive: true })
  const cores = (await walk(path.join(core, "cores", "esp8266"))).filter((f) => SOURCE.test(f))
  const objects = cores.map((f, i) => path.join(built, "core", `${i}-${path.basename(f)}.o`))
  await each(cores, parallel, async (file, i) => {
    const out = await compile(file, objects[i], [], ["-Os", "-w"], built)
    if (out.error) throw new Error(`${file}: ${out.error}\n${out.output}`)
  })
  const archive = await exec(tool("ar"), ["crs", "core.a", ...objects], built)
  if (archive.error) throw new Error(archive.output)
  await rm(path.join(built, "core"), { recursive: true })

  await linkScripts()

  await mkdir(path.join(built, "sdk"))
  await each(LIBS, parallel, async (flag) => {
    const name = `lib${flag.slice(2)}.a`
    const folders = [path.join(sdk, "lib"), path.join(sdk, "lib", "NONOSDK22x_190703"), path.join(sdk, "libc", "xtensa-lx106-elf", "lib")]
    const from = folders.map((f) => path.join(f, name)).find((f) => existsSync(f)) ?? (await exec(tool("gcc"), [`-print-file-name=${name}`], built)).output.trim()
    const out = await exec(tool("objcopy"), ["--strip-debug", from, path.join(built, "sdk", name)], built)
    if (out.error) throw new Error(`${name}: ${out.output}`)
  })

  const all = await installed()
  const libraries: Library[] = []
  const skipped: { name: string; log: string }[] = []
  await each(all, parallel, async (lib) => {
    const dir = path.join(built, "libraries", lib.name)
    await mkdir(dir, { recursive: true })
    const used = new Set([lib.name])
    for (const file of lib.sources) {
      const failure = await usedBy(file, [], all, used, built)
      if (failure) {
        skipped.push({ name: lib.name, log: failure.output })
        return
      }
    }
    const includes = [...lib.includes, ...all.filter((l) => l !== lib && used.has(l.name)).flatMap((l) => l.includes)]
    const out: string[] = []
    for (const [i, file] of lib.sources.entries()) {
      const object = path.join(dir, `${i}-${path.basename(file)}.o`)
      const done = await compile(file, object, includes, ["-Os", "-w"], built)
      if (done.error) {
        skipped.push({ name: lib.name, log: done.output })
        return
      }
      out.push(object)
    }
    if (lib.archived && out.length) {
      const file = path.join(dir, "library.a")
      const done = await exec(tool("ar"), ["crs", file, ...out], built)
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

export async function buildEsp8266(files: SourceFile[], options: BuildOptions = {}): Promise<BuildOutput> {
  if (!existsSync(path.join(built, "libraries.json"))) return { ok: false, log: "", error: "ESP8266 builds are not installed on this server; load a .elf or .bin built in the Arduino IDE" }
  if (!files.some((f) => INO.test(f.path))) return { ok: false, log: "", error: "no sketch to compile: add a .ino file" }
  const all = JSON.parse(await readFile(path.join(built, "libraries.json"), "utf8")) as Library[]
  const opt = options.opt ?? "-Os"
  const board = BOARDS[options.esp8266 ?? "nodemcuv2"]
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
    append(`# ESP8266EX (${board.name}), ${opt}, F_CPU 80000000 Hz`)
    append(`# sketch: ${files.filter((f) => INO.test(f.path)).map((f) => f.path).join(" ")}${own.length ? ` + ${own.join(" ")}` : ""}`)
    const used = new Set<string>()
    const sources = [sketch, ...own]
    for (const file of sources) {
      const failure = await usedBy(file, folders, all, used, src, board, opt)
      if (failure) {
        append(failure.output)
        return { ok: false, log: lines.join(""), error: failure.error }
      }
    }
    for (const name of used) for (const next of all.find((l) => l.name === name)?.uses ?? []) used.add(next)
    const libraries = all.filter((l) => used.has(l.name))

    append(`# libraries: ${libraries.map((l) => l.name).join(", ") || "none"}; core: ESP8266 Arduino 3.1.2\n`)
    const includes = [...folders, ...libraries.flatMap((l) => l.includes)]
    const objects = sources.map((f, i) => path.join("..", "obj", `${i}-${path.basename(f)}.o`))
    const failed = await each(sources, PARALLEL, async (file, i) => {
      const out = await compile(file, objects[i], includes, [opt, "-Wall", "-g"], src, board)
      append(out.output)
      return out.error
    })
    if (failed) return { ok: false, log: lines.join(""), error: failed }

    const link = await exec(
      tool("gcc"),
      [
        "-fno-exceptions",
        "-Wl,-Map=firmware.map",
        "-g",
        "-w",
        "-Os",
        "-nostdlib",
        "-Wl,--no-check-sections",
        "-u",
        "app_entry",
        "-u",
        "_printf_float",
        "-u",
        "_scanf_float",
        "-Wl,-static",
        ...[path.join(built, "sdk"), path.join(sdk, "lib"), path.join(sdk, "lib", "NONOSDK22x_190703"), built, path.join(sdk, "libc", "xtensa-lx106-elf", "lib")].map((l) => `-L${l}`),
        `-T${linkScript(board.layout)}`,
        "-Wl,--gc-sections",
        "-Wl,-wrap,system_restart_local",
        "-Wl,-wrap,spi_flash_read",
        "-o",
        "firmware.elf",
        "-Wl,--start-group",
        ...objects,
        ...libraries.flatMap((l) => l.objects),
        path.join(built, "core.a"),
        ...LIBS,
        "-Wl,--end-group",
      ],
      src,
    )
    append(link.output)
    if (link.error) return { ok: false, log: lines.join(""), error: link.error }
    const size = await exec(tool("size"), ["firmware.elf"], src)
    append(size.output)
    return { ok: true, log: lines.join(""), elf: await readFile(path.join(src, "firmware.elf")), map: await readFile(path.join(src, "firmware.map")) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
