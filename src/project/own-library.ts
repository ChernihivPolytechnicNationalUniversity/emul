import type { Language } from "emul-shared/languages"
import { SOURCE_LIMITS, UPLOADED, sourcePath, type SourceFile } from "emul-shared/source"
import type { ProjectEntry } from "./cubemx"
import { byPath } from "./files"

const HEADER = /\.(h|hpp|hh|hxx)$/i
type Kind = { code: RegExp; mark: RegExp; missing: string }
const NATIVE: Kind = { code: /\.(c|cc|cpp|cxx|h|hpp|hh|hxx|tpp|ipp|inl|tcc|inc|s)$/i, mark: HEADER, missing: "No C or C++ library here: it needs source files with a .h header." }
const KINDS: Partial<Record<Language, Kind>> = {
  rust: { code: /(^Cargo\.toml|\.rs)$/, mark: /^Cargo\.toml$/, missing: "No Rust library here: it needs Cargo.toml and src/lib.rs." },
  assembly: { code: /\.(inc|asm)$/i, mark: /\.(inc|asm)$/i, missing: "No assembly library here: it needs .inc or .asm files." },
}
const NOT_CODE = /(^|\/)(examples?|extras|tests?|docs?|\.[^/]+|__MACOSX)\//i
const VERSION_TAIL = /[-_ ]v?\d+(\.\d+)+.*$|-(main|master)$/i

export type OwnLibrary = { name: string; files: SourceFile[] }

const folderName = (raw: string) => raw.trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[^A-Za-z0-9]+/, "").slice(0, 64)

function commonFolder(paths: string[]): string {
  const first = paths[0]?.split("/")[0]
  return first && paths.every((p) => p.startsWith(`${first}/`)) ? `${first}/` : ""
}

export async function readOwnLibrary(entries: readonly ProjectEntry[], fallback: string, language: Language | null = null): Promise<OwnLibrary> {
  const { code: CODE, mark, missing } = (language && KINDS[language]) ?? NATIVE
  const all = entries.map((e) => ({ ...e, path: e.path.replace(/\\/g, "/").replace(/^\/+/, "") })).filter((e) => !e.path.startsWith("__MACOSX/"))
  const root = commonFolder(all.map((e) => e.path))
  const inside = all.map((e) => ({ ...e, path: e.path.slice(root.length) }))
  const properties = inside.find((e) => e.path === "library.properties")
  const declared = properties && /^name=(.+)$/m.exec(new TextDecoder().decode(await properties.read()))?.[1]
  const name = folderName(declared || (root ? root.slice(0, -1) : fallback).replace(VERSION_TAIL, "")) || "library"
  const code = inside.filter((e) => CODE.test(e.path) && !NOT_CODE.test(e.path))
  const nested = code.some((e) => e.path.startsWith("src/") && HEADER.test(e.path)) && !code.some((e) => e.path.startsWith("include/"))
  const taken = nested ? code.filter((e) => e.path.startsWith("src/")).map((e) => ({ ...e, path: e.path.slice("src/".length) })) : code
  if (!taken.some((e) => mark.test(e.path))) throw new Error(missing)
  if (taken.length > SOURCE_LIMITS.files) throw new Error(`${name} has ${taken.length} source files; a project holds at most ${SOURCE_LIMITS.files}.`)
  const files = await Promise.all(
    taken.map(async (e) => {
      const path = sourcePath(`${UPLOADED}${name}/${e.path.replace(/\.cxx$/i, ".cpp")}`)
      if (!path) throw new Error(`${e.path}: only letters, digits, . _ - can be in a file name.`)
      if (e.size > SOURCE_LIMITS.fileBytes) throw new Error(`${e.path} is too large; a source file is at most ${SOURCE_LIMITS.fileBytes / 1024} KB.`)
      return { path, content: new TextDecoder().decode(await e.read()).replace(/\r\n?/g, "\n") }
    }),
  )
  return { name, files: files.sort(byPath) }
}

const folderOf = (name: string) => `${UPLOADED}${name}/`

export function ownLibraries(files: readonly SourceFile[]): string[] {
  const names = files.filter((f) => f.path.startsWith(UPLOADED)).map((f) => f.path.split("/")).filter((p) => p.length > 2)
  return [...new Set(names.map((p) => p[1]!))].sort((a, b) => a.localeCompare(b, "en"))
}

export const withoutOwnLibrary = (files: readonly SourceFile[], name: string) => files.filter((f) => !f.path.startsWith(folderOf(name)))

export function withOwnLibrary(files: readonly SourceFile[], library: OwnLibrary): SourceFile[] {
  const next = [...withoutOwnLibrary(files, library.name), ...library.files]
  if (next.length > SOURCE_LIMITS.files) throw new Error(`With ${library.name} the project has ${next.length} files; it holds at most ${SOURCE_LIMITS.files}.`)
  return next.sort(byPath)
}
