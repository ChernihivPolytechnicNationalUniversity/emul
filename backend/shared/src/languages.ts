import { STM32_TARGETS, isPicTarget, isUploaded, type SourceFile, type Target } from "./source.ts"

const isStm32 = (t: Target) => (STM32_TARGETS as readonly Target[]).includes(t)
const isSketchOnly = (t: Target) => t === "esp8266ex" || t === "rp2350a"
const isAvr = (t: Target) => t === "atmega328p"

type Described = {
  name: string
  extensions: readonly string[]
  editor: string
  main: readonly RegExp[]
  runsOn: (target: Target) => boolean
}

/** A project is in the first of these it has a file of, whatever its uploaded libraries are written in. */
export const LANGUAGES = {
  rust: { name: "Rust", extensions: [".rs"], editor: "rust", main: [/^src\/main\.rs$/, /^main\.rs$/], runsOn: (t) => isStm32(t) || isAvr(t) },
  arduino: { name: "Arduino", extensions: [".ino", ".pde"], editor: "cpp", main: [/\.ino$/], runsOn: (t) => isAvr(t) || isSketchOnly(t) },
  assembly: { name: "Assembly", extensions: [".asm"], editor: "plaintext", main: [/(^|\/)main\.asm$/], runsOn: isPicTarget },
  cpp: { name: "C++", extensions: [".cpp", ".cc"], editor: "cpp", main: [/(^|\/)main\.(cpp|cc)$/], runsOn: (t) => isStm32(t) || isAvr(t) },
  c: { name: "C", extensions: [".c"], editor: "c", main: [/^Core\/Src\/main\.c$/, /(^|\/)main\.c$/], runsOn: (t) => !isSketchOnly(t) },
} as const satisfies Record<string, Described>

export type Language = keyof typeof LANGUAGES
export const LANGUAGE_IDS = Object.keys(LANGUAGES) as Language[]
const DESCRIBED: Record<Language, Described> = LANGUAGES

export const isIn = (language: Language, path: string) => DESCRIBED[language].extensions.some((e) => path.toLowerCase().endsWith(e))
const firstOf = (files: readonly SourceFile[]) => LANGUAGE_IDS.find((id) => files.some((f) => isIn(id, f.path))) ?? null
export const languageOf = (files: readonly SourceFile[]): Language | null => firstOf(files.filter((f) => !isUploaded(f))) ?? firstOf(files)
export const languageOfPath = (path: string) => languageOf([{ path, content: "" }])
export const languagesFor = (target: Target): Language[] => LANGUAGE_IDS.filter((id) => DESCRIBED[id].runsOn(target))

export function mainOf(files: readonly SourceFile[]): string | null {
  const language = languageOf(files)
  if (!language) return null
  const program = files.filter((f) => !isUploaded(f))
  const paths = (firstOf(program) ? program : files).map((f) => f.path)
  for (const id of [language, ...LANGUAGE_IDS]) {
    for (const main of DESCRIBED[id].main) {
      const found = paths.find((p) => isIn(id, p) && main.test(p))
      if (found) return found
    }
  }
  const own = paths.filter((p) => isIn(language, p))
  return own.length === 1 ? own[0]! : null
}
