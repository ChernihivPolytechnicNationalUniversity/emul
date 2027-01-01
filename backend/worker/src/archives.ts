import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, symlink } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import { languageOf } from "emul-shared/languages"
import { includeFolders, isUploaded, type SourceFile, type Target } from "emul-shared/source"
import { hasPreparedCore } from "./prepared-core.ts"

const ARCHIVES = "/job/archives"
const UNPACKED = "/job/unpacked"
const BUILT_IN = "/builtin"
const LIBRARIES = "/opt/arduino/libraries"
const NOT_CODE = ["examples", "example", "extras", "test", "tests", "docs"]
const SOURCE = /\.(c|cpp|cc|S|h|hpp|hh|hxx|tpp|ipp|inl|tcc|inc)$/
const HEADER = /\.(h|hpp)$/i

const run = promisify(execFile)
export const folderOf = (name: string) => name.replace(/[^A-Za-z0-9.-]+/g, "_").replace(/^[^A-Za-z0-9]+/, "")

async function unpack(name: string, i: number): Promise<string> {
  const into = path.join(UNPACKED, String(i))
  await mkdir(into, { recursive: true })
  await run("unzip", ["-q", "-o", path.join(ARCHIVES, `${i}.zip`), "-d", into])
  const [top] = (await readdir(into, { withFileTypes: true })).filter((e) => e.isDirectory())
  const dir = path.join(UNPACKED, folderOf(name))
  await rename(top ? path.join(into, top.name) : into, dir)
  await Promise.all(NOT_CODE.map((n) => rm(path.join(dir, n), { recursive: true, force: true })))
  return dir
}

async function sourcesIn(dir: string, prefix: string, deep: boolean): Promise<SourceFile[]> {
  const out: SourceFile[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory() && (deep || entry.name === "utility")) out.push(...(await sourcesIn(file, `${prefix}/${entry.name}`, deep)))
    else if (entry.isFile() && SOURCE.test(entry.name)) out.push({ path: `${prefix}/${entry.name}`, content: await readFile(file, "utf8") })
  }
  return out
}

/** A library a person uploaded stands in for the one of that name from the image or the catalogue. */
export function uploadedAmong(uploaded: SourceFile[]): (library: string) => boolean {
  const names = new Set(uploaded.flatMap((f) => [f.path.split("/")[1]!, ...(HEADER.test(f.path) ? [path.parse(f.path).name] : [])]).map((n) => n.toLowerCase()))
  return (library) => names.has(library.toLowerCase())
}

/** Sketches are compiled with the folders that hold a header; one that only holds folders of them (`include/`) gets an empty one. */
function foldersFound(files: SourceFile[], uploaded: SourceFile[]): SourceFile[] {
  const holding = new Set(files.filter((f) => HEADER.test(f.path)).map((f) => path.dirname(f.path)))
  const missing = includeFolders(files).filter((folder) => !holding.has(folder) && uploaded.some((f) => f.path.startsWith(`${folder}/`)))
  return missing.map((folder) => ({ path: `${folder}/include-folder.h`, content: "" }))
}

export async function withArchives(target: Target, files: SourceFile[], names: string[]): Promise<SourceFile[]> {
  const uploaded = files.filter(isUploaded)
  if (languageOf(files) !== "arduino" || (!names.length && !uploaded.length)) return files
  const isOwn = uploadedAmong(uploaded)
  const dirs = (await Promise.all(names.map(unpack))).filter((dir) => !isOwn(path.basename(dir)))
  if (hasPreparedCore(target)) {
    const own = await Promise.all(
      dirs.map((dir) => {
        const src = path.join(dir, "src")
        return existsSync(src) ? sourcesIn(src, `libraries/${path.basename(dir)}`, true) : sourcesIn(dir, `libraries/${path.basename(dir)}`, false)
      }),
    )
    return [...files, ...foldersFound(files, uploaded), ...own.flat()]
  }
  const replaced = new Set(dirs.map((d) => path.basename(d)))
  const builtIn = (await readdir(BUILT_IN)).filter((n) => !replaced.has(n) && !isOwn(n))
  await Promise.all([...dirs, ...builtIn.map((n) => path.join(BUILT_IN, n))].map((dir) => symlink(dir, path.join(LIBRARIES, path.basename(dir)))))
  return [...files, ...foldersFound(files, uploaded)]
}
