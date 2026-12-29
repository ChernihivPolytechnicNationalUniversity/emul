import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { mainOf } from "emul-shared/languages"
import { needsCargo } from "emul-shared/libraries"
import type { BuildOptions, OptLevel, SourceFile, Target } from "emul-shared/source"
import type { BuildOutput } from "./build.ts"
import { expectSteps } from "./steps.ts"

const ROOT = process.env.RUST_ROOT ?? "/opt/rust"
const TIMEOUT_MS = 120_000
const MAX_LOG = 4 * 1024 * 1024

const LEVELS: Record<OptLevel, string> = { "-O0": "0", "-Og": "1", "-O1": "1", "-O2": "2", "-O3": "3", "-Os": "s" }
const NATIVE = /\.(c|cc|cpp|ino|pde|s|asm)$/i
const AVR_CLOCK = 16_000_000

export const CRATE = "/work/crate"
const CRATES_TIMEOUT_MS = 230_000
const TRIPLE = { avr: "avr-none", arm: "thumbv7em-none-eabihf" }

type Message = { message: string; code: { code: string } | null; level: string; spans: { file_name: string; line_start: number; column_start: number; is_primary: boolean }[]; rendered: string }

const run = promisify(execFile)

export function rustLog(stderr: string): string {
  const out: string[] = []
  for (const line of stderr.split("\n")) {
    let m: Message | null = null
    try {
      const parsed = JSON.parse(line) as Message | { reason: string; message?: Message }
      if ("reason" in parsed && !parsed.message) continue
      m = "reason" in parsed ? parsed.message! : parsed
    } catch {
      if (line.trim()) out.push(line)
    }
    if (!m?.rendered) continue
    const at = m.spans.find((s) => s.is_primary)
    const level = m.level.startsWith("error") ? "error" : m.level
    if (!at || !["error", "warning", "note"].includes(level)) {
      out.push(m.rendered.trimEnd(), "")
      continue
    }
    const body = m.rendered.trimEnd().split("\n")
    const arrow = body.findIndex((l) => /^\s*--> /.test(l))
    out.push(`${at.file_name}:${at.line_start}:${at.column_start}: ${level}: ${m.message.replaceAll("\n", " ")}${m.code ? ` [${m.code.code}]` : ""}`, ...body.slice(arrow + 1), "")
  }
  return out.join("\n")
}

export async function buildRust(target: Target, files: SourceFile[], options: BuildOptions = {}): Promise<BuildOutput> {
  const avr = target === "atmega328p"
  const board = avr ? (options.arduino ?? "nano") : target
  const native = files.find((f) => NATIVE.test(f.path))
  if (native) return { ok: false, log: "", error: `a Rust project cannot include ${native.path}: remove it, or remove the .rs files to build C` }
  const root = mainOf(files)
  if (!root) return { ok: false, log: "", error: "several .rs files and none is src/main.rs: name the one with the entry point src/main.rs" }
  if (needsCargo(files)) return existsSync(path.join(CRATE, "Cargo.toml")) ? buildWithCrates(avr, root, files, options) : { ok: false, log: "", error: "libraries are not available on this server: remove Cargo.toml and lib/ to build with the built-in ones" }
  const crates = path.join(ROOT, "crates", board)
  if (!existsSync(crates)) return { ok: false, log: "", error: `no Rust crates for ${board} at ${ROOT}` }

  const dir = await mkdtemp(path.join(tmpdir(), "emul-build-"))
  const src = path.join(dir, "src")
  try {
    for (const f of files) {
      const p = path.join(src, f.path)
      await mkdir(path.dirname(p), { recursive: true })
      await writeFile(p, f.content)
    }
    const deps = path.join(ROOT, "crates", avr ? "avr" : "arm")
    const externs = (await readFile(path.join(crates, "externs"), "utf8")).trim().split("\n").map((line) => line.split(" ") as [string, string])
    const opt = options.opt ?? (avr ? "-Os" : "-O2")
    const debugging = opt === "-O0" || opt === "-Og"
    const args = [
      root,
      "--crate-name=firmware",
      "--crate-type=bin",
      "--edition=2021",
      `--target=${avr ? "avr-none" : "thumbv7em-none-eabihf"}`,
      "--error-format=json",
      `-Copt-level=${LEVELS[opt]}`,
      "-Cdebuginfo=2",
      "-Ccodegen-units=1",
      `-Cdebug-assertions=${debugging ? "on" : "off"}`,
      `-Zallow-features=${avr ? "abi_avr_interrupt,asm_experimental_arch" : ""}`,
      `-Ldependency=${deps}`,
      ...externs.flatMap(([name, file]) => ["rmeta", "rlib"].map((ext) => `--extern=${name}=${path.join(deps, `${file}.${ext}`)}`)),
      ...(avr
        ? ["-Ctarget-cpu=atmega328p", "-Cpanic=abort", `-Clinker=${process.env.AVR_GCC ?? "avr-"}gcc`, "-Clink-arg=-Wl,-Map=firmware.map"]
        : [`-Lnative=${path.join(crates, "link")}`, "-Clink-arg=-Tlink.x", "-Clink-arg=-Map=firmware.map"]),
      "-o",
      "firmware.elf",
    ]
    const lines = [`# Rust, ${opt}`, `# rustc ${root}`, `# crates: ${externs.map(([name]) => name).join(", ")}`, ""]
    if (avr && options.fcpu && options.fcpu !== AVR_CLOCK) lines.splice(3, 0, `# arduino-hal counts delays and baud rates for 16 MHz; this board runs at ${options.fcpu / 1e6} MHz`)
    const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir, LANG: "C", RUSTC_LOG: "error" }
    const compile = await exec(path.join(ROOT, "toolchain", "bin", "rustc"), args, src, env)
    lines.push(rustLog(compile.output))
    if (compile.error) return { ok: false, log: lines.join("\n"), error: compile.error }
    const size = await exec(`${avr ? (process.env.AVR_GCC ?? "avr-") : (process.env.ARM_GCC ?? "arm-none-eabi-")}size`, ["firmware.elf"], src, env)
    if (!size.error) lines.push(size.output)
    return { ok: true, log: lines.join("\n"), elf: await readFile(path.join(src, "firmware.elf")), map: await readFile(path.join(src, "firmware.map")) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const profile = (opt: OptLevel) => {
  const checks = opt === "-O0" || opt === "-Og"
  const level = LEVELS[opt]
  return `
[profile.release]
opt-level = ${level === "s" ? '"s"' : level}
codegen-units = 1
debug = 2
panic = "abort"
debug-assertions = ${checks}
overflow-checks = ${checks}

[profile.release.package."*"]
opt-level = "s"
codegen-units = 4
debug-assertions = false
overflow-checks = false
`
}

const cargo = (avr: boolean, args: string[]) =>
  exec(path.join(ROOT, "toolchain", "bin", "cargo"), args, CRATE, {
    PATH: `${path.join(ROOT, "toolchain", "bin")}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    LANG: "C",
    CARGO_HOME: path.join(tmpdir(), "cargo"),
    CARGO_TERM_COLOR: "never",
    RUSTC_LOG: "error",
    RUSTC_WRAPPER: "/usr/local/bin/step",
    ...(avr && { RUSTFLAGS: "-Ctarget-cpu=atmega328p" }),
  }, CRATES_TIMEOUT_MS)

async function countUnits(avr: boolean, args: string[]): Promise<void> {
  const { output } = await cargo(avr, [...args, "--unit-graph", "-Zunstable-options"])
  const graph = output.split("\n").find((line) => line.startsWith('{"version"'))
  if (graph) expectSteps((JSON.parse(graph) as { units: { mode: string }[] }).units.filter((u) => u.mode === "build").length)
}

export async function prepareCrates(target: Target): Promise<BuildOutput> {
  const avr = target === "atmega328p"
  const manifest = path.join(CRATE, "Cargo.toml")
  const own = await readFile(manifest, "utf8")
  await writeFile(path.join(CRATE, "src", "libraries.rs"), "#![no_std]\n")
  await writeFile(manifest, `${own}\n[lib]\nname = "libraries"\npath = "src/libraries.rs"\n${profile("-O2")}`)
  const args = ["build", "--lib", "--release", "--offline", "--locked", `--target=${avr ? TRIPLE.avr : TRIPLE.arm}`, "--target-dir=../target"]
  await countUnits(avr, args)
  const out = await cargo(avr, args)
  await writeFile(manifest, own)
  return { ok: !out.error, log: out.output.replace(/^\s*Compiling .*\n/gm, ""), error: out.error && "a library did not compile for this chip" }
}

async function buildWithCrates(avr: boolean, root: string, files: SourceFile[], options: BuildOptions): Promise<BuildOutput> {
  const opt = options.opt ?? (avr ? "-Os" : "-O2")
  const triple = avr ? TRIPLE.avr : TRIPLE.arm
  const manifest = path.join(CRATE, "Cargo.toml")
  const own = (await readFile(manifest, "utf8")).replace('path = "src/main.rs"', `path = ${JSON.stringify(root)}`)
  await writeFile(manifest, own + profile(opt))
  for (const f of files) {
    if (path.basename(f.path) === "Cargo.toml") continue
    const p = path.join(CRATE, f.path)
    await mkdir(path.dirname(p), { recursive: true })
    await writeFile(p, f.content)
  }
  const link = avr ? [`-Clinker=${process.env.AVR_GCC ?? "avr-"}gcc`, "-Clink-arg=-Wl,-Map=/work/firmware.map"] : [`-Lnative=${CRATE}`, "-Clink-arg=-Tlink.x", "-Clink-arg=-Map=/work/firmware.map"]
  const args = ["rustc", "--bin=firmware", "--release", "--offline", "--locked", "--message-format=json", `--target=${triple}`, "--target-dir=../target", "--", `-Zallow-features=${avr ? "abi_avr_interrupt,asm_experimental_arch" : ""}`, ...link]
  const lines = [`# Rust, ${opt}`, `# cargo build ${root}, libraries from Cargo.toml`, ""]
  const compile = await cargo(avr, args)
  lines.push(rustLog(compile.output))
  if (compile.error) return { ok: false, log: lines.join("\n"), error: compile.error }
  const built = path.join("/work/target", triple, "release", avr ? "firmware.elf" : "firmware")
  const size = await exec(`${avr ? (process.env.AVR_GCC ?? "avr-") : (process.env.ARM_GCC ?? "arm-none-eabi-")}size`, [built], CRATE, { PATH: process.env.PATH })
  if (!size.error) lines.push(size.output)
  return { ok: true, log: lines.join("\n"), elf: await readFile(built), map: await readFile("/work/firmware.map") }
}

async function exec(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeout = TIMEOUT_MS): Promise<{ output: string; error?: string }> {
  try {
    const { stdout, stderr } = await run(file, args, { cwd, env, timeout, maxBuffer: MAX_LOG, killSignal: "SIGKILL" })
    return { output: stderr + stdout }
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stdout?: string; stderr?: string; killed?: boolean; signal?: string }
    const output = (err.stderr ?? "") + (err.stdout ?? "")
    if (err.code === "ENOENT") return { output, error: `${path.basename(file)} is not installed` }
    if (err.killed || err.signal) return { output, error: `${path.basename(file)} took longer than ${timeout / 1000} s and was stopped` }
    return { output, error: `${path.basename(file)} exited with ${String(err.code)}` }
  }
}
