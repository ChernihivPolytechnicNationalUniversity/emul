import { LANGUAGES, languageOf, type Language } from "emul-shared/languages"
import type { BuildOptions, SourceFile, Target } from "emul-shared/source"
import { build, type BuildOutput } from "./build.ts"
import { buildEsp8266 } from "./esp8266.ts"
import { buildRp2350 } from "./rp2350.ts"
import { buildRust } from "./rust.ts"

type Builder = { takes: (target: Target, language: Language | null) => boolean; build: (target: Target, files: SourceFile[], options?: BuildOptions) => Promise<BuildOutput> }

const BUILDERS: Builder[] = [
  { takes: (target, language) => language === "rust" && LANGUAGES.rust.runsOn(target), build: buildRust },
  { takes: (target, language) => target === "esp8266ex" && language !== "rust", build: (_, files, options) => buildEsp8266(files, options) },
  { takes: (target, language) => target === "rp2350a" && language !== "rust", build: (_, files, options) => buildRp2350(files, options) },
  { takes: (_, language) => language !== "rust", build },
]

export async function buildProject(target: Target, files: SourceFile[], options?: BuildOptions): Promise<BuildOutput> {
  const language = languageOf(files)
  const builder = BUILDERS.find((b) => b.takes(target, language))
  return builder ? builder.build(target, files, options) : { ok: false, log: "", error: `${LANGUAGES[language!].name} is not available for this chip` }
}
