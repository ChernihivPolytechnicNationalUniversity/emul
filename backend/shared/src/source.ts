/**
 * The part of the job contract the browser shares with the API: what a project is made of.
 * No Node imports here — the site bundles this file to validate a project before sending it.
 */

/** Chips the emulator has a profile for (`src/mcu/chip.ts`, `src/mcu/avr/chip.ts`, `src/mcu/pic/chip.ts`, `src/mcu/rp2350/chip.ts`); a job targets one of them. */
export const STM32_TARGETS = ["stm32f429zi", "stm32f446re", "stm32f746ig", "stm32f767zi", "stm32f407vg", "stm32f407zg", "stm32f405rg", "stm32f411ce", "stm32f401cc", "stm32f401ce", "stm32l476rg"] as const
/** PIC16F62x parts, by their profile ids lower-cased: C builds with SDCC, assembly with gpasm. */
export const PIC_TARGETS = [
  "pic16f627",
  "pic16f627-04",
  "pic16f628",
  "pic16f628-04",
  "pic16lf627",
  "pic16lf628",
  "pic16f627a",
  "pic16f628a",
  "pic16f648a",
  "pic16lf627a",
  "pic16lf628a",
  "pic16lf648a",
] as const
export const TARGETS = [...STM32_TARGETS, "atmega328p", "esp8266ex", "rp2350a", ...PIC_TARGETS] as const
export type PicTarget = (typeof PIC_TARGETS)[number]
export const isPicTarget = (t: string | undefined): t is PicTarget => !!t && (PIC_TARGETS as readonly string[]).includes(t)
export type Target = (typeof TARGETS)[number]
/** The targets an STM32CubeMX/CubeIDE project can be for. */
export type Stm32Target = (typeof STM32_TARGETS)[number]

/** A source file as the client sends it: a relative path inside the project and its text. */
export type SourceFile = { path: string; content: string }

/**
 * GCC optimization levels a build can ask for. -O0 is a Debug build as STM32CubeIDE makes
 * it (every line steps, every variable is there); -O2 what the service built before the
 * choice existed, and still its default.
 */
export const OPT_LEVELS = ["-O0", "-Og", "-O1", "-O2", "-O3", "-Os"] as const
export type OptLevel = (typeof OPT_LEVELS)[number]
export const DEFAULT_OPT: OptLevel = "-O2"
export const isOptLevel = (v: unknown): v is OptLevel => typeof v === "string" && (OPT_LEVELS as readonly string[]).includes(v)

/**
 * How a build job compiles; anything left out is the service's default. `fcpu` is the clock
 * an AVR program is built for (F_CPU, which avr-libc's delays and baud macros count in): the
 * board's, as its crystal and fuses make it. `arduino` is the board a sketch is built for.
 * `arch` is the kind of an RP2350's cores it is built for, Arm when a job names none.
 */
export type BuildOptions = { opt?: OptLevel; fcpu?: number; arduino?: ArduinoBoard; esp8266?: Esp8266Board; rp2350?: Rp2350Board; arch?: Rp2350Arch }
/** The Arduino boards a sketch can be built for: its ARDUINO_AVR_* define and pin variant (the Nano when a job names none). */
export const ARDUINO_BOARDS = ["nano", "uno"] as const
export type ArduinoBoard = (typeof ARDUINO_BOARDS)[number]
/** The ESP8266 boards a sketch can be built for (NodeMCU 1.0 when a job names none): their define, pin variant, LED_BUILTIN and flash layout. */
export const ESP8266_BOARDS = ["nodemcuv2", "d1_mini", "d1", "esp01", "esp01s"] as const
export type Esp8266Board = (typeof ESP8266_BOARDS)[number]
/** The RP2350 boards a sketch can be built for (Pico 2 when a job names none), by their ids in arduino-pico's boards.txt. */
export const RP2350_BOARDS = ["rpipico2", "rpipico2w"] as const
export type Rp2350Board = (typeof RP2350_BOARDS)[number]
/** The `arch` menu of those boards, which is the Arduino IDE's Tools, CPU Architecture. */
export const RP2350_ARCHS = ["arm", "riscv"] as const
export type Rp2350Arch = (typeof RP2350_ARCHS)[number]
export const isRp2350Arch = (v: unknown): v is Rp2350Arch => typeof v === "string" && (RP2350_ARCHS as readonly string[]).includes(v)
export const FCPU_RANGE = { min: 1_000, max: 32_000_000 } as const

const SOURCE_EXTENSIONS = new Set([".ino", ".pde", ".c", ".h", ".cpp", ".hpp", ".cc", ".hh", ".hxx", ".tpp", ".ipp", ".inl", ".tcc", ".rs", ".s", ".S", ".asm", ".inc", ".ld", ".ioc", ".txt", ".md", ".vhd", ".vhdl", ".v", ".sv"])
export const SOURCE_LIMITS = { files: 200, fileBytes: 1024 * 1024 }

/**
 * A client path made safe for an S3 key and a build directory: relative, no `..`, plain
 * characters, a source extension. Returns null when it is anything else.
 */
export function sourcePath(path: string): string | null {
  const parts = path.replace(/\\/g, "/").split("/").filter((p) => p !== "" && p !== ".")
  if (parts.length === 0 || parts.length > 8) return null
  if (parts.some((p) => p === ".." || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(p))) return null
  const name = parts[parts.length - 1]!
  if (parts.length === 1 && (name === "Cargo.toml" || name === "sketch.yaml")) return name
  if (parts.length === 3 && parts[0] === "lib" && name === "Cargo.toml") return parts.join("/")
  const ext = name.slice(name.lastIndexOf("."))
  if (!SOURCE_EXTENSIONS.has(ext)) return null
  return parts.join("/")
}

/** Libraries a person uploaded: `lib/<name>/`. */
export const UPLOADED = "lib/"
export const isUploaded = (f: SourceFile) => f.path.startsWith(UPLOADED)

const HEADER = /\.(h|hpp|hh|hxx)$/i
const INCLUDE_WITH_FOLDER = /^\s*#\s*include\s*[<"]([^<>"]+\/[^<>"]+)[>"]/gm

export function includeFolders(files: readonly SourceFile[]): string[] {
  const headers = files.filter((f) => HEADER.test(f.path)).map((f) => `/${f.path}`)
  const withFolder = new Set(files.flatMap((f) => [...f.content.matchAll(INCLUDE_WITH_FOLDER)].map((m) => `/${m[1]}`)))
  const holding = headers.map((h) => h.slice(0, h.lastIndexOf("/")))
  const above = [...withFolder].flatMap((name) => headers.filter((h) => h.endsWith(name)).map((h) => h.slice(0, -name.length)))
  return [...new Set([...holding, ...above])].map((folder) => folder.slice(1))
}
