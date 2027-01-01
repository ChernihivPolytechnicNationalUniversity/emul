import { parse as parseToml } from "smol-toml"
import { parseDocument, YAMLMap, YAMLSeq } from "yaml"
import { languageOf } from "./languages.ts"
import { isUploaded, type BuildOptions, type Rp2350Arch, type SourceFile, type Target } from "./source.ts"

export type LibraryPick = { name: string; version: string; features?: string[]; defaultFeatures?: boolean }
export type LibraryHit = LibraryPick & { about: string; page?: string }
export type Catalogue = "arduino" | "rust"

export const CRATE_MANIFEST = "Cargo.toml"
export const SKETCH_MANIFEST = "sketch.yaml"
export const WOKWI_LIST = "libraries.txt"
export const CATALOGUES: Record<Catalogue, { file: string; site: string }> = {
  arduino: { file: SKETCH_MANIFEST, site: "Arduino Library Manager" },
  rust: { file: CRATE_MANIFEST, site: "crates.io" },
}
export const CATALOGUE_IDS = Object.keys(CATALOGUES) as Catalogue[]
export const isManifest = (path: string) => path === CRATE_MANIFEST || path === SKETCH_MANIFEST

export function catalogueOf(files: readonly SourceFile[]): Catalogue | null {
  const language = languageOf(files)
  return language === "rust" || language === "arduino" ? language : null
}

export const manifestOf = (files: readonly SourceFile[], catalogue: Catalogue) => files.find((f) => f.path === CATALOGUES[catalogue].file)

/** A Rust project with libraries of any kind is built by cargo, the others by rustc alone. */
export const needsCargo = (files: readonly SourceFile[]) => !!manifestOf(files, "rust") || files.some(isUploaded)

const NAMED = /^\s*(.+?)\s*\(([^()]+)\)\s*$/
const picked = (text: string): LibraryPick => {
  const m = NAMED.exec(text)
  return m ? { name: m[1]!, version: m[2]!.trim() } : { name: text.trim(), version: "" }
}

function profileOf(text: string) {
  const doc = parseDocument(text)
  if (doc.errors.length) throw new Error(`${SKETCH_MANIFEST}: ${doc.errors[0]!.message.split("\n")[0]}`)
  const profiles = doc.get("profiles")
  const names = profiles instanceof YAMLMap ? profiles.items.map((i) => String(i.key)) : []
  const chosen = doc.get("default_profile")
  const name = typeof chosen === "string" && names.includes(chosen) ? chosen : names[0]
  const path = name === undefined ? null : ["profiles", name, "libraries"]
  const list = path && doc.getIn(path)
  return { doc, name, path, list: list instanceof YAMLSeq ? list : null }
}

function sketchLibraries(text: string): LibraryPick[] {
  const items = (profileOf(text).list?.toJSON() ?? []) as unknown[]
  return items.flatMap((item) => {
    const named = typeof item === "string" ? item : (item as { dependency?: unknown } | null)?.dependency
    return typeof named === "string" ? [picked(named)] : []
  })
}

const wokwiLibraries = (text: string): LibraryPick[] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.includes("@wokwi:"))
    .map((l) => {
      const at = l.lastIndexOf("@")
      return at > 0 ? { name: l.slice(0, at), version: l.slice(at + 1) } : { name: l, version: "" }
    })

function crateLibraries(text: string): LibraryPick[] {
  const table = parseToml(text).dependencies ?? {}
  return Object.entries(table as Record<string, string | { version?: string }>).map(([name, v]) => ({ name, version: (typeof v === "string" ? v : v.version) ?? "" }))
}

export function librariesOf(files: readonly SourceFile[]): LibraryPick[] {
  const catalogue = catalogueOf(files)
  if (!catalogue) return []
  const own = manifestOf(files, catalogue)
  if (catalogue === "rust") return own ? crateLibraries(own.content) : []
  if (own) return sketchLibraries(own.content)
  const wokwi = files.find((f) => f.path === WOKWI_LIST)
  return wokwi ? wokwiLibraries(wokwi.content) : []
}

const ESP8266_INDEX = "https://arduino.esp8266.com/stable/package_esp8266com_index.json"

const RISCV = ":arch=riscv"
const RP2350_INDEX = "https://github.com/earlephilhower/arduino-pico/releases/download/global/package_rp2040_index.json"

function platformOf(target: Target, options: BuildOptions): { platform: string; version: string; index?: string; board: string } {
  if (target === "esp8266ex") return { platform: "esp8266:esp8266", version: "3.1.2", index: ESP8266_INDEX, board: ESP8266_FQBN[options.esp8266 ?? "nodemcuv2"] }
  if (target === "rp2350a") return { platform: "rp2040:rp2040", version: "6.5.0", index: RP2350_INDEX, board: (options.rp2350 ?? "rpipico2") + (options.arch === "riscv" ? RISCV : "") }
  return { platform: "arduino:avr", version: "1.8.6", board: options.arduino ?? "nano" }
}

function newSketchManifest(target: Target, options: BuildOptions): string {
  const { platform, version, index, board } = platformOf(target, options)
  const from = index ? `        platform_index_url: ${index}\n` : ""
  return `profiles:\n  main:\n    fqbn: ${platform}:${board}\n    platforms:\n      - platform: ${platform} (${version})\n${from}    libraries: []\ndefault_profile: main\n`
}
const ESP8266_FQBN = { nodemcuv2: "nodemcuv2", d1_mini: "d1_mini", d1: "d1", esp01: "generic", esp01s: "generic" } as const

function setSketchLibraries(text: string, change: (list: LibraryPick[]) => LibraryPick[]): string {
  const { doc, path, list } = profileOf(text)
  if (!path) throw new Error(`${SKETCH_MANIFEST} has no profile`)
  const before = sketchLibraries(text)
  const after = change(before)
  const seq = list && list.items.length ? list : new YAMLSeq()
  const nameOf = (item: unknown) => {
    const plain = doc.createNode(item).toJSON() as unknown
    const named = typeof plain === "string" ? plain : (plain as { dependency?: unknown } | null)?.dependency
    return typeof named === "string" ? picked(named).name : null
  }
  seq.items = seq.items.filter((item) => {
    const name = nameOf(item)
    return name === null || after.some((l) => l.name === name && before.some((b) => b.name === name && b.version === l.version))
  })
  for (const l of after) if (!before.some((b) => b.name === l.name && b.version === l.version)) seq.add(doc.createNode(l.version ? `${l.name} (${l.version})` : l.name))
  doc.setIn(path, seq)
  return doc.toString()
}

/** The project for another kind of the RP2350's cores: its sketch.yaml names them too, so the Arduino CLI builds what Compile does. */
export function withArch(files: readonly SourceFile[], arch: Rp2350Arch): readonly SourceFile[] {
  const own = manifestOf(files, "arduino")
  if (!own) return files
  try {
    const { doc, name } = profileOf(own.content)
    const path = ["profiles", name, "fqbn"]
    const [vendor, platform, board, options = ""] = String(name && doc.getIn(path)).split(":")
    if (vendor !== "rp2040" || !board) return files
    const others = options.split(",").filter((o) => o && !o.startsWith("arch="))
    const menu = [...others, ...(arch === "riscv" ? ["arch=riscv"] : [])].join()
    doc.setIn(path, [vendor, platform, board, ...(menu ? [menu] : [])].join(":"))
    return withManifest(files, SKETCH_MANIFEST, doc.toString())
  } catch {
    return files
  }
}

const quotedKey = (line: string) => /^\s*(?:"([^"]+)"|([A-Za-z0-9_-]+))\s*(?:=|\.)/.exec(line)
const HEADING = /^\s*\[+\s*([^\]]+?)\s*\]+/

function crateLine({ name, version, features, defaultFeatures }: LibraryPick): string {
  const text = JSON.stringify
  if (!features?.length && defaultFeatures !== false) return `${name} = ${text(version)}`
  return `${name} = { version = ${text(version)}${defaultFeatures === false ? ", default-features = false" : ""}${features?.length ? `, features = [${features.map((f) => text(f)).join(", ")}]` : ""} }`
}

function setCrate(text: string, name: string, line: string | null): string {
  const lines = text.split("\n")
  const out: string[] = []
  let section = ""
  let at = -1
  let skipping = false
  for (const was of lines) {
    const heading = HEADING.exec(was)
    if (heading) {
      section = heading[1]!.replaceAll('"', "").replace(/\s*\.\s*/g, ".")
      skipping = section === `dependencies.${name}` || section.startsWith(`dependencies.${name}.`)
    }
    if (skipping) continue
    const key = section === "dependencies" && !heading ? quotedKey(was) : null
    if (key && (key[1] ?? key[2]) === name) continue
    out.push(was)
    if (section === "dependencies" && (heading || was.trim())) at = out.length
  }
  if (line === null) return out.join("\n")
  if (at < 0) {
    while (out.length && !out[out.length - 1]!.trim()) out.pop()
    out.push(...(out.length ? [""] : []), "[dependencies]", line, "")
  } else out.splice(at, 0, line)
  return out.join("\n")
}

function withManifest(files: readonly SourceFile[], path: string, content: string): SourceFile[] {
  const known = files.some((f) => f.path === path)
  return known ? files.map((f) => (f.path === path ? { path, content } : f)) : [...files, { path, content }]
}

export type LibraryBoard = { target: Target; options: BuildOptions }

export function withLibrary(files: readonly SourceFile[], library: LibraryPick, board: LibraryBoard): SourceFile[] {
  const { name, version } = library
  const catalogue = catalogueOf(files)
  if (!catalogue) return [...files]
  const own = manifestOf(files, catalogue)
  if (catalogue === "rust") return withManifest(files, CRATE_MANIFEST, setCrate(own?.content ?? "", name, crateLine(library)))
  const kept = own ? [] : librariesOf(files)
  return withManifest(
    files,
    SKETCH_MANIFEST,
    setSketchLibraries(own?.content || newSketchManifest(board.target, board.options), (list) => [...[...kept, ...list].filter((l) => l.name !== name), { name, version }]),
  )
}

export function withoutLibrary(files: readonly SourceFile[], name: string, board: LibraryBoard): SourceFile[] {
  const catalogue = catalogueOf(files)
  if (!catalogue) return [...files]
  const own = manifestOf(files, catalogue)
  if (catalogue === "rust") return own ? withManifest(files, CRATE_MANIFEST, setCrate(own.content, name, null)) : [...files]
  const kept = own ? [] : librariesOf(files)
  return withManifest(files, SKETCH_MANIFEST, setSketchLibraries(own?.content || newSketchManifest(board.target, board.options), (list) => [...kept, ...list].filter((l) => l.name !== name)))
}

const MISSING = [/fatal error: ([^\s:]+\.(?:h|hpp|hh|hxx)): No such file/, /unresolved import `([A-Za-z0-9_]+)/, /(?:unlinked crate|undeclared (?:crate or )?module|unlinked crate or module)[^`]*`([A-Za-z0-9_]+)`/]
export function missingLibrary(log: string): string | null {
  for (const pattern of MISSING) {
    const found = pattern.exec(log)?.[1]
    if (found && found !== "crate" && found !== "self") return found.replace(/^.*\//, "").replace(/\.(h|hpp|hh|hxx)$/, "")
  }
  return null
}
