import { spawn } from "node:child_process"
import { constants, existsSync, statSync } from "node:fs"
import { access, cp, mkdir, mkdtemp, open, rename, rm, truncate, writeFile } from "node:fs/promises"
import { cpus, tmpdir } from "node:os"
import path from "node:path"
import { catalogueOf, librariesOf, needsCargo } from "emul-shared/libraries"
import type { HdlNetlist, SynthOptions } from "emul-shared/hdl"
import type { BuildStage } from "emul-shared/jobs"
import { isUploaded, type BuildOptions, type SourceFile, type Target } from "emul-shared/source"
import type { BuildOutput } from "./build.ts"
import { arduinoLibraries, type Archive } from "./arduino-libraries.ts"
import { crateDisk } from "./crates.ts"
import { knownResult } from "./known-results.ts"
import { LibraryError } from "./library-error.ts"
import { preparedDisk } from "./prepared.ts"
import type { SynthOutput } from "./synth.ts"

const ROOT = process.env.VM_ROOT ?? "/opt/vm"
const MEMORY_MIB = Number(process.env.VM_MEMORY_MIB ?? 1536)
const VCPUS = Number(process.env.VM_VCPUS ?? Math.min(2, cpus().length))
const TIMEOUT_MS = 240_000
const PREPARE_TIMEOUT_MS = 600_000
const DISK = "3G"
export const MAX_RESULT = 128 * 1024 * 1024
const PROGRESS_BLOCK = 4096
const LOOK_MS = 500
const MAX_HEADER = 64 * 1024 * 1024

export type VmRequest =
  | { kind: "build"; target: Target; files: SourceFile[]; options?: BuildOptions; libraries?: string[] }
  | { kind: "prepare"; target: Target }
  | { kind: "synth"; files: SourceFile[]; options?: SynthOptions }
export type VmOutput = BuildOutput & Pick<SynthOutput, "netlist">
export type OnProgress = (stage: BuildStage, percent: number | null) => void
type Disks = { crate?: string; keep?: string; prepared?: string; archives?: Archive[]; onPercent?: (percent: number) => void }
type Header = { ok: boolean; log: string; error?: string; netlist?: HdlNetlist; elf: number | null; map: number | null }

export const hasVm = existsSync(path.join(ROOT, "root.sqfs"))

export async function checkVm(): Promise<void> {
  if (hasVm) await access("/dev/kvm", constants.R_OK | constants.W_OK)
}

export function packResult(out: VmOutput): Buffer {
  const header: Header = { ok: out.ok, log: out.log, error: out.error, netlist: out.netlist, elf: out.elf?.length ?? null, map: out.map?.length ?? null }
  const json = Buffer.from(JSON.stringify(header))
  const size = Buffer.alloc(4)
  size.writeUInt32LE(json.length)
  return Buffer.concat([size, json, out.elf ?? Buffer.alloc(0), out.map ?? Buffer.alloc(0)])
}

const isLength = (v: unknown): v is number | null => v === null || (Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= MAX_RESULT)

export function unpackResult(bytes: Buffer): VmOutput {
  const size = bytes.length < 4 ? 0 : bytes.readUInt32LE(0)
  if (size === 0) return { ok: false, log: "", error: "the build ran out of memory or time and was stopped" }
  if (size > MAX_HEADER || 4 + size > bytes.length) throw new Error("the build machine left an unreadable result")
  const header = JSON.parse(bytes.subarray(4, 4 + size).toString("utf8")) as Header
  if (typeof header.ok !== "boolean" || typeof header.log !== "string" || !isLength(header.elf) || !isLength(header.map)) throw new Error("the build machine left an unreadable result")
  const elfEnd = 4 + size + (header.elf ?? 0)
  const end = elfEnd + (header.map ?? 0)
  if (end > bytes.length) throw new Error("the build machine left an unreadable result")
  return {
    ok: header.ok,
    log: header.log,
    ...(typeof header.error === "string" && { error: header.error }),
    ...(header.netlist && { netlist: header.netlist }),
    ...(header.elf !== null && { elf: Buffer.from(bytes.subarray(4 + size, elfEnd)) }),
    ...(header.map !== null && { map: Buffer.from(bytes.subarray(elfEnd, end)) }),
  }
}

async function run(file: string, args: string[], cwd: string, timeout: number): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, stdio: "ignore", timeout, killSignal: "SIGKILL" })
    child.on("error", reject)
    child.on("exit", resolve)
  })
}

async function watchPercent(result: string, onPercent: (percent: number) => void): Promise<() => Promise<void>> {
  const file = await open(result)
  const byte = Buffer.alloc(1)
  let last = 0
  const timer = setInterval(() => {
    void file.read(byte, 0, 1, MAX_RESULT).then(
      () => {
        if (byte[0] === last || byte[0]! > 100) return
        last = byte[0]!
        onPercent(last - 1)
      },
      () => {},
    )
  }, LOOK_MS)
  return () => {
    clearInterval(timer)
    return file.close()
  }
}

export async function runInVm(request: VmRequest, disks: Disks = {}): Promise<VmOutput> {
  const dir = await mkdtemp(path.join(tmpdir(), "emul-vm-"))
  try {
    const input = path.join(dir, "input")
    await mkdir(input)
    await writeFile(path.join(input, "request.json"), JSON.stringify(request))
    if (disks.crate) await cp(disks.crate, path.join(input, "crate"), { recursive: true })
    if (disks.keep && !disks.crate) await mkdir(path.join(input, "objects"))
    const { archives = [] } = disks
    if (archives.length || (request.kind === "build" && request.files.some(isUploaded))) {
      await mkdir(path.join(input, "archives"))
      await Promise.all(archives.map((a, i) => cp(a.file, path.join(input, "archives", `${i}.zip`))))
    }
    const formatted = await run("mke2fs", ["-q", "-F", "-t", "ext4", "-O", "^has_journal", "-d", "input", "job.ext4", DISK], dir, 60_000)
    if (formatted !== 0) throw new Error("could not make the build machine's disk")
    const result = path.join(dir, "result")
    await writeFile(result, "")
    await truncate(result, MAX_RESULT + PROGRESS_BLOCK)
    const drive = (id: string, file: string, readOnly: boolean) => ({ drive_id: id, path_on_host: file, is_root_device: id === "root", is_read_only: readOnly })
    await writeFile(
      path.join(dir, "vm.json"),
      JSON.stringify({
        "boot-source": { kernel_image_path: path.join(ROOT, "vmlinux"), boot_args: "quiet reboot=k panic=1 pci=off random.trust_cpu=on init=/sbin/emul-init" },
        drives: [drive("root", path.join(ROOT, "root.sqfs"), true), drive("job", "job.ext4", false), drive("result", "result", false), ...(disks.prepared ? [drive("prepared", disks.prepared, true)] : [])],
        "machine-config": { vcpu_count: VCPUS, mem_size_mib: MEMORY_MIB },
      }),
    )
    const stopWatching = disks.onPercent ? await watchPercent(result, disks.onPercent) : null
    const code = await run(path.join(ROOT, "firecracker"), ["--no-api", "--config-file", "vm.json"], dir, disks.keep ? PREPARE_TIMEOUT_MS : TIMEOUT_MS).finally(() => stopWatching?.())
    if (code !== null && code !== 0) throw new Error(`the build machine did not start (firecracker exited with ${code})`)
    const file = await open(result)
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(MAX_RESULT), 0, MAX_RESULT, 0)
      const out = unpackResult(buffer.subarray(0, bytesRead))
      if (out.ok && disks.keep) await rename(path.join(dir, "job.ext4"), disks.keep)
      return out
    } finally {
      await file.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const QUIET: OnProgress = () => {}
const machine = hasVm ? statSync(path.join(ROOT, "root.sqfs")).mtimeMs : 0

export function synthInVm(files: SourceFile[], options?: SynthOptions): Promise<VmOutput> {
  const request: VmRequest = { kind: "synth", files, options }
  return knownResult({ machine, request }, packResult, unpackResult, () => runInVm(request))
}

export async function buildInVm(target: Target, files: SourceFile[], options?: BuildOptions, onProgress: OnProgress = QUIET): Promise<BuildOutput> {
  try {
    const catalogue = catalogueOf(files)
    const crate = catalogue === "rust" && needsCargo(files)
    const picked = catalogue === "arduino" ? picks(files) : []
    if (crate || picked.length) onProgress("libraries", null)
    const archives = picked.length ? await arduinoLibraries(picked) : []
    const request: VmRequest = { kind: "build", target, files, options, ...(archives.length && { libraries: archives.map((a) => a.name) }) }
    return await knownResult({ machine, request, archives: archives.map((a) => a.file) }, packResult, unpackResult, async () => {
      const onLibraries = (percent: number) => onProgress("libraries", percent)
      const prepared = crate ? await crates(target, files, options, onLibraries) : catalogue === "arduino" ? await compiledLibraries(request, archives, onLibraries) : undefined
      onProgress("program", null)
      return runInVm(request, { archives, prepared, onPercent: (percent) => onProgress("program", percent) })
    })
  } catch (e) {
    if (e instanceof LibraryError) return { ok: false, log: e.log, error: e.message }
    throw e
  }
}

function picks(files: SourceFile[]) {
  try {
    return librariesOf(files)
  } catch (e) {
    throw new LibraryError((e as Error).message)
  }
}

function crates(target: Target, files: SourceFile[], options: BuildOptions | undefined, onPercent: (percent: number) => void): Promise<string> {
  const board = target === "atmega328p" ? (options?.arduino ?? "nano") : target
  return crateDisk(board, files, async (crate, keep) => {
    const out = await runInVm({ kind: "prepare", target }, { crate, keep, onPercent })
    if (!out.ok) throw new LibraryError(out.error ?? "the libraries did not compile", out.log)
  })
}

const INCLUDE = /^\s*#\s*include\s*<[^<>"\n]+>/gm

/** Their objects, compiled around an empty sketch: what a person wrote never reaches the disk others build from. */
async function compiledLibraries({ target, files, options }: Extract<VmRequest, { kind: "build" }>, archives: Archive[], onPercent: (percent: number) => void): Promise<string | undefined> {
  const includes = [...new Set(files.flatMap((f) => f.content.match(INCLUDE) ?? []))].map((line) => line.trim())
  const uploaded = files.filter(isUploaded)
  if (!archives.length && !uploaded.length && target !== "atmega328p") return undefined
  const sketch = `${includes.join("\n")}\nvoid setup() {}\nvoid loop() {}\n`
  try {
    return await preparedDisk({ machine, target, options, uploaded, archives: archives.map((a) => a.file) }, async (_, keep) => {
      const out = await runInVm({ kind: "build", target, files: [{ path: "libraries.ino", content: sketch }, ...uploaded], options, libraries: archives.map((a) => a.name) }, { archives, keep, onPercent })
      if (!out.ok) throw new LibraryError(out.error ?? "the libraries did not compile")
    })
  } catch (e) {
    if (e instanceof LibraryError) return undefined
    throw e
  }
}
