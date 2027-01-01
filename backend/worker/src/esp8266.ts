import { existsSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import type { BuildOptions, Esp8266Board, SourceFile } from "emul-shared/source"
import type { BuildOutput } from "./build.ts"
import { ASM, C, buildSketch, each, exec, prepareCore, prepareLibraries, type Library, type PreparedCore, type Skipped } from "./prepared-core.ts"

const ROOT = process.env.ESP8266_ROOT ?? "/opt/esp8266"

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

function compiler(file: string, level: string[], board: Board): { driver: string; args: string[] } {
  const flags = [...PREPROCESSOR, ...boardFlags(board)]
  if (ASM.test(file)) return { driver: tool("gcc"), args: [...flags, "-x", "assembler-with-cpp", "-mlongcalls", `-I${path.join(ROOT, "toolchain", "include")}`] }
  if (C.test(file)) return { driver: tool("gcc"), args: [...flags, ...CODE, ...level, "-std=gnu17", "-Wpointer-arith", "-Wno-implicit-function-declaration", "-fno-inline-functions", "-nostdlib"] }
  return { driver: tool("g++"), args: [...flags, ...CODE, ...level, "-std=gnu++17", "-fno-rtti"] }
}

const coreFor = (board: Board): PreparedCore => ({
  title: `ESP8266EX (${board.name})`,
  release: "ESP8266 Arduino 3.1.2",
  notInstalled: "ESP8266 builds are not installed on this server; load a .elf or .bin built in the Arduino IDE",
  hz: 80000000,
  sources: path.join(core, "cores", "esp8266"),
  libraries: [path.join(core, "libraries"), path.join(ROOT, "libraries")],
  built,
  tool,
  objectLevel: ["-Os", "-w"],
  warnings: ["-Wall"],
  size: { args: [], tell: (output) => output },
  compiler: (file, level) => compiler(file, level, board),
  link: (objects, libraries) => ({
    driver: tool("gcc"),
    args: [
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
      ...libraries,
      path.join(built, "core.a"),
      ...LIBS,
      "-Wl,--end-group",
    ],
  }),
})

async function linkScripts() {
  for (const [from, to] of [
    ...LAYOUTS.map((l) => [`eagle.flash.${l}.ld`, linkScript(l)]),
    ["eagle.app.v6.common.ld.h", "local.eagle.app.v6.common.ld"],
  ]) {
    const out = await exec(tool("gcc"), ["-CC", "-E", "-P", "-x", "c", "-DVTABLES_IN_FLASH", ...MMU, path.join(sdk, "ld", from), "-o", to], built)
    if (out.error) throw new Error(out.output)
  }
}

async function sdkLibraries(parallel: number) {
  await mkdir(path.join(built, "sdk"))
  await each(LIBS, parallel, async (flag) => {
    const name = `lib${flag.slice(2)}.a`
    const folders = [path.join(sdk, "lib"), path.join(sdk, "lib", "NONOSDK22x_190703"), path.join(sdk, "libc", "xtensa-lx106-elf", "lib")]
    const from = folders.map((f) => path.join(f, name)).find((f) => existsSync(f)) ?? (await exec(tool("gcc"), [`-print-file-name=${name}`], built)).output.trim()
    const out = await exec(tool("objcopy"), ["--strip-debug", from, path.join(built, "sdk", name)], built)
    if (out.error) throw new Error(`${name}: ${out.output}`)
  })
}

export async function prepare(parallel: number): Promise<{ libraries: Library[]; skipped: Skipped[] }> {
  const core = coreFor(BOARDS.nodemcuv2)
  await prepareCore(core, parallel)
  await linkScripts()
  await sdkLibraries(parallel)
  return prepareLibraries(core, parallel)
}

export const buildEsp8266 = (files: SourceFile[], options: BuildOptions = {}): Promise<BuildOutput> => buildSketch(coreFor(BOARDS[options.esp8266 ?? "nodemcuv2"]), files, options)
