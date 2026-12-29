import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parse, stringify, type TomlTable } from "smol-toml"
import { manifestOf } from "emul-shared/libraries"
import { isUploaded, type ArduinoBoard, type SourceFile, type Target } from "emul-shared/source"
import { LibraryError } from "./library-error.ts"
import { preparedDisk } from "./prepared.ts"

const CARGO = process.env.CARGO ?? "/opt/vm/cargo"
const CARGO_HOME = process.env.CARGO_HOME ?? path.join(tmpdir(), "emul-cargo")
const BOARDS = fileURLToPath(new URL("../rust", import.meta.url))
const FETCH_MS = 120_000
const MAX_DIRECT = 40
const MAX_CRATES = 400
const MAX_LOG = 256 * 1024

const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const VERSION = /^[0-9A-Za-z.*^~=<>,+ -]{1,64}$/
const FEATURE = /^[A-Za-z0-9_][A-Za-z0-9_+./?:-]{0,127}$/

type Dependency = { version?: string; features?: string[]; "default-features"?: boolean; optional?: boolean; package?: string; path?: string; git?: string; rev?: string }
type Dependencies = Record<string, Dependency>

export function requestedCrates(manifest: string): Dependencies {
  return dependenciesIn(read(manifest))
}

function read(manifest: string): TomlTable {
  try {
    return parse(manifest)
  } catch (e) {
    throw new LibraryError(`Cargo.toml: ${(e as Error).message.split("\n")[0]}`)
  }
}

const plainTable = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

function dependenciesIn(manifest: TomlTable): Dependencies {
  const table: unknown = manifest.dependencies ?? {}
  if (typeof table !== "object" || Array.isArray(table)) throw new LibraryError("Cargo.toml: [dependencies] is not a table")
  const entries = Object.entries(table as Record<string, unknown>)
  if (entries.length > MAX_DIRECT) throw new LibraryError(`Cargo.toml: at most ${MAX_DIRECT} libraries`)
  return Object.fromEntries(entries.map(([name, value]) => [name, dependency(name, value)]))
}

function dependency(name: string, value: unknown): Dependency {
  if (!NAME.test(name)) throw new LibraryError(`Cargo.toml: "${name}" is not a library name`)
  const given = (typeof value === "string" ? { version: value } : value) as Record<string, unknown>
  if (!given || typeof given !== "object") throw new LibraryError(`Cargo.toml: ${name} needs a version`)
  const extra = Object.keys(given).find((k) => !["version", "features", "default-features", "optional", "package"].includes(k))
  if (extra) throw new LibraryError(`Cargo.toml: ${name} has "${extra}"; libraries come from crates.io, by version`)
  const { version, features, optional, package: real } = given
  if (typeof version !== "string" || !VERSION.test(version)) throw new LibraryError(`Cargo.toml: ${name} needs a version`)
  if (real !== undefined && (typeof real !== "string" || !NAME.test(real))) throw new LibraryError(`Cargo.toml: ${name} has an unknown package name`)
  if (features !== undefined && (!Array.isArray(features) || !features.every((f) => typeof f === "string" && FEATURE.test(f)))) throw new LibraryError(`Cargo.toml: ${name} has unreadable features`)
  const defaults = given["default-features"]
  if (defaults !== undefined && typeof defaults !== "boolean") throw new LibraryError(`Cargo.toml: ${name} has unreadable default-features`)
  if (optional !== undefined && typeof optional !== "boolean") throw new LibraryError(`Cargo.toml: ${name} has an unreadable optional`)
  return {
    version,
    ...(features !== undefined && { features: features as string[] }),
    ...(defaults !== undefined && { "default-features": defaults }),
    ...(optional && { optional }),
    ...(real !== undefined && { package: real as string }),
  }
}

type BoardDependencies = Record<string, string | Dependency>
type OwnCrate = { name: string; folder: string; macros: boolean; manifest: string }

/** Crates a person uploaded, each with a manifest written anew: theirs could name any path on the server or run a build script. */
export function ownCrates(files: readonly SourceFile[], board: BoardDependencies): OwnCrate[] {
  const uploaded = files.filter(isUploaded)
  const folders = [...new Set(uploaded.map((f) => f.path.split("/")[1]!))].sort()
  const given = folders.map((folder) => {
    const own = uploaded.find((f) => f.path === `lib/${folder}/Cargo.toml`)
    if (!own) throw new LibraryError(`lib/${folder} has no Cargo.toml: a Rust library is a folder with Cargo.toml and src/lib.rs`)
    const manifest = read(own.content)
    const { name } = plainTable(manifest.package)
    if (typeof name !== "string" || !NAME.test(name)) throw new LibraryError(`lib/${folder}/Cargo.toml has no package name`)
    return { folder, name, manifest }
  })
  return given.map(({ folder, name, manifest }) => {
    const dependencies: Dependencies = {}
    for (const [key, value] of Object.entries(plainTable(manifest.dependencies))) {
      const { package: renamed, optional } = plainTable(value)
      const real = typeof renamed === "string" ? renamed : key
      const beside = given.find((g) => g.name === real && g.folder !== folder)
      const pinned = board[key]
      if (!beside && (typeof pinned !== "object" || !pinned.git)) {
        dependencies[key] = dependency(key, value)
        continue
      }
      const features = plainTable(value).features ?? []
      if (!NAME.test(key) || !Array.isArray(features) || !features.every((f) => typeof f === "string" && FEATURE.test(f))) throw new LibraryError(`Cargo.toml: ${key} is unreadable`)
      const source = beside ? { path: `../${beside.folder}`, ...(real !== key && { package: real }) } : { git: (pinned as Dependency).git!, rev: (pinned as Dependency).rev! }
      dependencies[key] = { ...source, ...(features.length && { features: features as string[] }), ...(optional === true && { optional }) }
    }
    const { edition } = plainTable(manifest.package)
    const lib = plainTable(manifest.lib)
    return {
      name,
      folder,
      macros: lib["proc-macro"] === true,
      manifest: stringify({
        package: { name, version: "0.0.0", edition: typeof edition === "string" ? edition : "2015", build: false, autobins: false, autoexamples: false, autotests: false, autobenches: false },
        lib: { path: "src/lib.rs", ...(typeof lib.name === "string" && { name: lib.name }), ...(lib["proc-macro"] === true && { "proc-macro": true }) },
        features: plainTable(manifest.features) as TomlTable,
        dependencies,
      }),
    }
  })
}

type BoardManifest = { dependencies: BoardDependencies; features: Record<string, string[]> }

async function boardOwn(board: Target | ArduinoBoard): Promise<BoardManifest> {
  const avr = board === "nano" || board === "uno"
  return parse(await readFile(path.join(BOARDS, avr ? "avr" : "arm", "Cargo.toml"), "utf8")) as unknown as BoardManifest
}

export async function boardManifest(board: Target | ArduinoBoard, requested: Dependencies, uploaded: readonly Pick<OwnCrate, "name" | "folder">[] = []): Promise<string> {
  const base = await boardOwn(board)
  const chip = base.features[board]!.map((f) => f.split("/") as [string, string])
  const dependencies: Dependencies = {}
  for (const [name, value] of Object.entries(base.dependencies)) {
    const { optional, ...own } = typeof value === "string" ? { version: value, optional: false } : { optional: false, ...value }
    const features = chip.filter(([dep]) => dep === name).map(([, feature]) => feature)
    if (optional && !features.length) continue
    const asked = own.git ? undefined : requested[name]
    const all = [...new Set([...(own.features ?? []), ...features, ...(asked?.features ?? [])])]
    dependencies[name] = { ...own, ...asked, ...(all.length && { features: all }) }
  }
  for (const [name, asked] of Object.entries(requested)) dependencies[name] ??= asked
  for (const { name, folder } of uploaded) dependencies[name] = { path: `lib/${folder}` }
  return stringify({
    package: { name: "firmware", version: "0.0.0", edition: "2021", build: false, autobins: false, autoexamples: false, autotests: false, autobenches: false, resolver: "2" },
    bin: [{ name: "firmware", path: "src/main.rs" }],
    dependencies,
  })
}

async function vendor(dir: string): Promise<void> {
  await mkdir(CARGO_HOME, { recursive: true })
  const { code, stdout, stderr } = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(CARGO, ["vendor", "--versioned-dirs", "vendor"], { cwd: dir, env: { HOME: CARGO_HOME, CARGO_HOME, PATH: "/usr/bin:/bin", CARGO_TERM_COLOR: "never" }, timeout: FETCH_MS, killSignal: "SIGKILL" })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()))
    child.stderr.on("data", (d: Buffer) => (stderr = (stderr + d.toString()).slice(-MAX_LOG)))
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stdout, stderr }))
  })
  if (code !== 0) {
    const log = stderr.split("\n").filter((l) => !/^\s*(Vendoring|Downloading|Downloaded|Updating|Locking|Adding)\b/.test(l)).join("\n").trim()
    throw new LibraryError(code === null ? "crates.io took too long to answer" : "the libraries in Cargo.toml could not be fetched", log)
  }
  const crates = (await readdir(path.join(dir, "vendor"))).length
  if (crates > MAX_CRATES) throw new LibraryError(`the libraries in Cargo.toml bring ${crates} more; at most ${MAX_CRATES} fit`)
  await mkdir(path.join(dir, ".cargo"))
  await writeFile(path.join(dir, ".cargo", "config.toml"), stdout)
}

export type Prepare = (crate: string, disk: string) => Promise<void>

/** What the crates a person uploaded need is compiled here, around empty ones: their code comes with the program. */
export async function crateDisk(board: Target | ArduinoBoard, files: readonly SourceFile[], prepare: Prepare): Promise<string> {
  const uploaded = ownCrates(files, (await boardOwn(board)).dependencies)
  const merged = await boardManifest(board, requestedCrates(manifestOf(files, "rust")?.content ?? ""), uploaded)
  return preparedDisk({ board, merged, ...(uploaded.length && { uploaded }) }, async (dir, disk) => {
    const crate = path.join(dir, "crate")
    await mkdir(path.join(crate, "src"), { recursive: true })
    await writeFile(path.join(crate, "Cargo.toml"), merged)
    await writeFile(path.join(crate, "src", "main.rs"), "")
    const memory = path.join(BOARDS, "arm", "memory", `${board}.x`)
    if (existsSync(memory)) await copyFile(memory, path.join(crate, "memory.x"))
    for (const own of uploaded) {
      const folder = path.join(crate, "lib", own.folder)
      await mkdir(path.join(folder, "src"), { recursive: true })
      await writeFile(path.join(folder, "Cargo.toml"), own.manifest)
      await writeFile(path.join(folder, "src", "lib.rs"), own.macros ? "" : "#![no_std]\n")
    }
    await vendor(crate)
    await prepare(crate, disk)
  })
}
