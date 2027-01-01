import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { BuildOptions, Rp2350Arch, Rp2350Board, SourceFile } from "emul-shared/source"
import type { BuildOutput } from "./build.ts"
import { ASM, C, buildSketch, each, exec, prepareCore, prepareLibraries, walk, type Library, type PreparedCore, type Skipped } from "./prepared-core.ts"

const ROOT = process.env.RP2350_ROOT ?? "/opt/rp2350"

const core = path.join(ROOT, "core")
const lib = path.join(core, "lib")

type Arch = { cpu: string; chip: string; toolchain: string; triple: string; flags: string[]; built: string; mended: string[] }
/** arduino-pico 6.5.0, boards.txt: the Arduino IDE's Tools, CPU Architecture. */
const ARCHS: Record<Rp2350Arch, Arch> = {
  arm: { cpu: "Cortex-M33", chip: "rp2350", toolchain: "toolchain", triple: "arm-none-eabi", flags: ["-mcpu=cortex-m33", "-mthumb", "-march=armv8-m.main+fp+dsp", "-mfloat-abi=softfp", "-mcmse"], built: "", mended: [] },
  riscv: { cpu: "Hazard3 (RISC-V)", chip: "rp2350-riscv", toolchain: "toolchain-riscv", triple: "riscv32-unknown-elf", flags: ["-march=rv32imac_zicsr_zifencei_zba_zbb_zbs_zbkb", "-mabi=ilp32"], built: "-riscv", mended: ["memccpy", "memcmp", "stpcpy", "stpncpy", "strcat", "strcmp", "strcpy", "strncmp", "strncpy"] },
}
/** The functions of the compiler's C library that fail on the core, and what stands in for them. */
const MENDED = { source: fileURLToPath(new URL("../toolchain/hazard3-strings.c", import.meta.url)), object: "strings.o" }
const toolOf = ({ toolchain, triple }: Arch) => (name: string) => path.join(ROOT, toolchain, "bin", `${triple}-${name}`)
const prebuilt = ({ chip }: Arch) => ["ota.o", "libpico.a", "liblwip.a", "libbearssl.a"].map((f) => path.join(lib, chip, f))
const builtFor = (board: Rp2350Board, arch: Arch) => path.join(ROOT, "built", `${board}${arch.built}`)

/** arduino-pico 6.5.0, boards.txt: what the Arduino IDE builds with until its Tools menu is changed (no file system, 150 MHz, IPv4 only). */
const FLASH = { total: 4194304, length: 4186112, eeprom: 272621568, fileSystem: 272621568 }
const RAM = 524288
type Board = { name: string; define: string; usb: { pid: string; product: string }; extra: string[] }
const BOARDS: Record<Rp2350Board, Board> = {
  rpipico2: { name: "Raspberry Pi Pico 2", define: "RASPBERRY_PI_PICO_2", usb: { pid: "0x000f", product: "Pico 2" }, extra: [] },
  rpipico2w: { name: "Raspberry Pi Pico 2 W", define: "RASPBERRY_PI_PICO_2W", usb: { pid: "0xf00f", product: "Pico 2W" }, extra: ["-DPICO_CYW43_SUPPORTED=1", "-DCYW43_PIN_WL_DYNAMIC=1"] },
}

const CODE = ["-ffunction-sections", "-fdata-sections", "-fno-exceptions", "-fdiagnostics-color=never", "-fmax-errors=50"]
const WARNINGS = ["-Werror=return-type", "-Wno-psabi"]
const includesOf = ({ chip }: Arch) => [`-iprefix${core}/`, `@${path.join(lib, chip, "platform_inc.txt")}`, `@${path.join(lib, "core_inc.txt")}`, `-I${path.join(core, "include")}`]

const defines = (board: Rp2350Board, { define, usb, extra }: Board, { chip }: Arch) => [
  `-DPICO_FLASH_SIZE_BYTES=${FLASH.total}`,
  `-DFS_START=${FLASH.fileSystem}`,
  `-DFS_END=${FLASH.fileSystem}`,
  "-DLWIP_IPV6=0",
  "-DLWIP_IPV4=1",
  "-DLWIP_IGMP=1",
  "-DLWIP_CHECKSUM_CTRL_PER_NETIF=1",
  "-DFILE_COPY_CONSTRUCTOR_SELECT=FILE_COPY_CONSTRUCTOR_PUBLIC",
  "-DUSE_UTF8_LONG_NAMES=1",
  "-DDISABLE_FS_H_WARNING=1",
  `-DUSBD_PID=${usb.pid}`,
  "-DUSBD_VID=0x2e8a",
  "-DUSBD_MAX_POWER_MA=250",
  '-DUSB_MANUFACTURER="Raspberry Pi"',
  `-DUSB_PRODUCT="${usb.product}"`,
  `-DARDUINO_VARIANT="${board}"`,
  `@${path.join(lib, "platform_def.txt")}`,
  `@${path.join(lib, chip, "platform_def.txt")}`,
  "-DF_CPU=150000000L",
  "-DARDUINO=10819",
  `-DARDUINO_${define}`,
  `-DBOARD_NAME="${define}"`,
  "-DARDUINO_ARCH_RP2040",
  ...extra,
  "-DWIFICC=CYW43_COUNTRY_WORLDWIDE",
]

function compiler(board: Rp2350Board, arch: Arch, file: string, level: string[]): { driver: string; args: string[] } {
  const tool = toolOf(arch)
  const flags = [...WARNINGS, ...defines(board, BOARDS[board], arch), ...arch.flags]
  const includes = [`-I${builtFor(board, arch)}`, ...includesOf(arch), `-I${path.join(core, "cores", "rp2040")}`, `-I${path.join(core, "variants", board)}`]
  if (ASM.test(file)) return { driver: tool("gcc"), args: [...flags, "-x", "assembler-with-cpp", ...includes] }
  if (C.test(file)) return { driver: tool("gcc"), args: [...flags, ...CODE, ...level, "-std=gnu23", ...includes] }
  return { driver: tool("g++"), args: [...flags, ...CODE, ...level, "-std=gnu++23", "-fno-rtti", "-Wno-volatile", ...includes] }
}

/** arduino-pico's platform.txt, recipe.size.regex: a plain `size` counts the free heap in. */
function used(sections: string): string {
  const sum = (names: RegExp) => [...sections.matchAll(/^(\.\S+)\s+(\d+)/gm)].reduce((bytes, [, name, size]) => bytes + (names.test(name!) ? Number(size) : 0), 0)
  const flash = sum(/^\.(boot2|text|rodata|ARM\.extab|ARM\.exidx)$/)
  const ram = sum(/^\.(data|bss|ram_vector_table|uninitialized_ram|uninitialized_data)$/)
  return `Sketch uses ${flash} bytes of ${FLASH.length} of flash. Global variables use ${ram} bytes of ${RAM}.\n`
}

const coreFor = (board: Rp2350Board, arch: Arch): PreparedCore => ({
  title: `RP2350A (${BOARDS[board].name}), ${arch.cpu}`,
  release: "arduino-pico 6.5.0",
  notInstalled: "Pico 2 builds are not installed on this server; load a .elf, .bin or .uf2 built in the Arduino IDE",
  hz: 150000000,
  sources: path.join(core, "cores", "rp2040"),
  libraries: [path.join(core, "libraries"), path.join(ROOT, "libraries")],
  built: builtFor(board, arch),
  tool: toolOf(arch),
  objectLevel: ["-Os", "-w", "-g1"],
  warnings: ["-Wall", "-Wno-ignored-qualifiers"],
  absent: { headers: /^(BLE|BTstackLib|Bluetooth\w*|SerialBT|HID_Bluetooth|\w+(BT|BLE)|btstack|FreeRTOS|Adafruit_TinyUSB)\.h$/, why: "needs Bluetooth, FreeRTOS or Adafruit TinyUSB picked in the Arduino IDE's Tools menu, which builds here do not have" },
  size: { args: ["-A"], tell: used },
  compiler: (file, level) => compiler(board, arch, file, level),
  link: (objects, libraries) => ({
    driver: toolOf(arch)("g++"),
    args: [
      ...arch.flags,
      "-u",
      "_printf_float",
      "-u",
      "_scanf_float",
      `@${path.join(lib, arch.chip, "platform_wrap.txt")}`,
      `@${path.join(lib, "core_wrap.txt")}`,
      `@${path.join(core, "libraries", "LittleFS", "src", "wrap_lfs_wraps.inc")}`,
      ...arch.mended.map((name) => `-Wl,--wrap=${name}`),
      "-Wl,--check-sections",
      "-Wl,--gc-sections",
      "-Wl,--unresolved-symbols=report-all",
      "-Wl,--warn-common",
      `@${path.join(lib, "platform_undefined.txt")}`,
      `-Wl,--script=${path.join(builtFor(board, arch), "memmap.ld")}`,
      "-Wl,-Map=firmware.map",
      "-o",
      "firmware.elf",
      "-Wl,--no-warn-rwx-segments",
      "-Wl,--start-group",
      ...objects,
      ...libraries,
      ...["core.a", "boot2.o", ...(arch.mended.length ? [MENDED.object] : [])].map((f) => path.join(builtFor(board, arch), f)),
      ...prebuilt(arch),
      "-lm",
      "-lc",
      "-lstdc++",
      "-lc",
      "-Wl,--end-group",
    ],
  }),
})

/** Debug information goes, the call frame rules stay: without them the debugger loses the callers of delay(). */
async function slim(arch: Arch, files: string[], parallel: number) {
  const failed = await each(files, parallel, async (file) => {
    const out = await exec(toolOf(arch)("objcopy"), ["--strip-debug", "--keep-section=.debug_frame", file], path.dirname(file))
    return out.error && `${file}: ${out.output}`
  })
  if (failed) throw new Error(failed)
}

async function linkInputs(board: Rp2350Board, arch: Arch) {
  const built = builtFor(board, arch)
  const script = await readFile(path.join(lib, arch.chip, "memmap_default.ld"), "utf8")
  const values = { __FLASH_LENGTH__: FLASH.length, __EEPROM_START__: FLASH.eeprom, __FS_START__: FLASH.fileSystem, __FS_END__: FLASH.fileSystem, __RAM_LENGTH__: "512k", __PSRAM_LENGTH__: "0x000000" }
  await writeFile(path.join(built, "memmap.ld"), Object.entries(values).reduce((text, [name, value]) => text.replaceAll(name, String(value)), script))
  const includes = ["rp2350/hardware_regs/include", "common/pico_binary_info/include"].map((p) => `-I${path.join(core, "pico-sdk", "src", p)}`)
  const out = await exec(toolOf(arch)("gcc"), [...defines(board, BOARDS[board], arch), ...arch.flags, "-c", path.join(core, "boot2", arch.chip, "none.S"), ...includes, "-o", path.join(built, "boot2.o")], built)
  if (out.error) throw new Error(out.output)
  if (!arch.mended.length) return
  const strings = await exec(toolOf(arch)("gcc"), [...arch.flags, "-Os", "-g1", "-ffunction-sections", "-fno-builtin", "-c", MENDED.source, "-o", path.join(built, MENDED.object)], built)
  if (strings.error) throw new Error(strings.output)
}

type Prepared = { name: string; libraries: Library[]; skipped: Skipped[] }

export async function prepare(parallel: number): Promise<Prepared[]> {
  const out: Prepared[] = []
  for (const arch of Object.values(ARCHS)) {
    await slim(arch, prebuilt(arch), parallel)
    for (const board of Object.keys(BOARDS) as Rp2350Board[]) {
      const prepared = coreFor(board, arch)
      await prepareCore(prepared, parallel, { "Updater_Signing.h": "#define ARDUINO_SIGNING 0\n" })
      await linkInputs(board, arch)
      out.push({ name: path.basename(prepared.built), ...(await prepareLibraries(prepared, parallel)) })
      await slim(arch, (await walk(prepared.built)).filter((f) => /\.[ao]$/.test(f)), parallel)
    }
  }
  return out
}

export const buildRp2350 = (files: SourceFile[], options: BuildOptions = {}): Promise<BuildOutput> => buildSketch(coreFor(options.rp2350 ?? "rpipico2", ARCHS[options.arch ?? "arm"]), files, options)
