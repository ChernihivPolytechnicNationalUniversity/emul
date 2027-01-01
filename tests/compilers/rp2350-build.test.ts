/** @module-tag slow */
/** The build service's Pico 2 path (backend/worker/src/rp2350.ts) with arduino-pico and its compiler, and its programs on the boards. */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { RP2350_ARCHS, type Rp2350Arch, type SourceFile } from "emul-shared/source"
import { DEFAULT_NETWORK } from "@/net/doc"
import { buildOptions } from "@/project/board-build"
import { startersFor } from "@/project/starters"
import { getDef } from "@/schematic/registry"
import { partKey } from "@/schematic/types"
import { buildRp2350 } from "../../backend/worker/src/rp2350"
import { boardBench } from "../lib/board-bench"
import { debugSession } from "../lib/debug-session"
import { networkBench } from "../lib/network-bench"

const sketch = (content: string): SourceFile[] => [{ path: "Test.ino", content }]
const buildFor = (board: string, files: SourceFile[], arch?: Rp2350Arch) => buildRp2350(files, buildOptions({ id: "b", def: board, x: 0, y: 0, build: { arch } }, getDef(board)!, "rp2350a"))
/** Every pair of offsets in a word and every length: each function against the same done byte by byte. */
const TEXT_AT_ANY_ADDRESS = `
alignas(4) char from[40], to[40], want[40];
String wrong;
void copied(const char *name, const void *end, const void *wanted) {
  for (int i = 0; i < 40; i++) if (to[i] != want[i]) wrong += name;
  if (end != wanted) wrong += name;
  memset(to, 7, 40), memset(want, 7, 40);
}
void compared(const char *name, int is, int wanted) { if ((is > 0) != (wanted > 0) || (is < 0) != (wanted < 0)) wrong += name; }
void setup() {
  Serial.begin(115200);
  copied("", 0, 0);
  for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) for (int n = 0; n < 24; n++) {
    char *s = from + i, *d = to + j, *w = want + j;
    auto put = [&](int count) { for (int k = 0; k < count; k++) w[k] = k < n ? s[k] : 0; };
    for (int k = 0; k < 30; k++) s[k] = k < n ? 'a' + k : 0;
    put(n + 1), copied("strcpy ", strcpy(d, s), d);
    put(n + 1), copied("stpcpy ", stpcpy(d, s), d + n);
    put(n + 5), copied("strncpy ", strncpy(d, s, n + 5), d);
    put(n), copied("stpncpy ", stpncpy(d, s, n), d + n);
    put(n + 1), copied("memccpy ", memccpy(d, s, 0, 30), d + n + 1);
    w[0] = 'x', d[0] = 'x', d[1] = 0;
    for (int k = 0; k <= n; k++) w[k + 1] = s[k];
    copied("strcat ", strcat(d, s), d);
    for (int other = 0; other < n; other++) for (int step = -1; step <= 1; step++) {
      for (int k = 0; k <= n; k++) d[k] = s[k];
      d[other] += step;
      compared("memcmp ", memcmp(d, s, n), step);
      compared("strcmp ", strcmp(d, s), step);
      compared("strncmp ", strncmp(d, s, n), step);
      compared("strncmp ", strncmp(d, s, other), 0);
    }
    memset(to, 7, 40);
  }
}
void loop() {
  Serial.println("wrong: " + wrong + ".");
  delay(100);
}
`
const COMPILERS: Record<Rp2350Arch, string> = { arm: "arm-none-eabi-g++", riscv: "riscv32-unknown-elf-g++" }
const starter = (board: string, name: string) => startersFor("rp2350a", getDef(board)!).find((s) => s.name === name)!.files

/** A board with the program its editor offers, and a terminal open on its USB port. */
async function running(board: string, files: SourceFile[], arch: Rp2350Arch) {
  const out = await buildFor(board, files, arch)
  expect(out.error, out.log).toBeUndefined()
  expect(out.log).not.toContain("warning:")
  const b = boardBench(board, "", out.elf!, "firmware.elf")
  const port = `${b.board.id}:USB:0`
  let heard = ""
  const listen = () => {
    for (const c of b.loop.snapshot()?.serial?.[port] ?? []) if (c.kind === "rx") heard += new TextDecoder().decode(Uint8Array.from(c.bytes))
  }
  const run = (seconds: number, each = () => {}) => b.run(seconds, () => (listen(), each()))
  b.start()
  run(0.4)
  b.loop.setPortLines(port, { open: true, dtr: true, rts: true })
  return { ...b, run, heard: () => heard, type: (text: string) => b.loop.sendSerialBytes(port, new TextEncoder().encode(text)) }
}

describe("Pico 2 build service", () => {
  beforeAll(() => {
    const libraries = join(process.env.RP2350_ROOT ?? "/opt/rp2350", "built", "rpipico2w-riscv", "libraries.json")
    if (!existsSync(libraries)) throw new Error(`no ${libraries}: copy /opt/rp2350 out of the image \`docker build --target rp2350 -f backend/worker/Dockerfile .\` makes`)
  })

  it.each(RP2350_ARCHS.flatMap((arch) => [["pico-2", arch] as const, ["pico-2-w", arch] as const]))("the starting sketch on %s for %s blinks once a second and counts the seconds on USB", async (board, arch) => {
    const b = await running(board, starter(board, "Blink"), arch)
    const changes: number[] = []
    let last = b.lit()
    b.run(3.2, () => {
      if (b.lit() === last) return
      last = b.lit()
      changes.push(b.loop.snapshot()!.time)
    })
    expect(changes.length).toBeGreaterThanOrEqual(5)
    changes.slice(2).forEach((at, i) => expect.soft(at - changes[i], "on to on, off to off").toBeNear(1, 0.02))
    expect(b.heard()).toContain("2\r\n3\r\n")
    expect(b.problems()).toEqual([])
  }, 60_000)

  it.each(RP2350_ARCHS)("the Serial program for %s answers in capitals over USB", async (arch) => {
    const b = await running("pico-2", starter("pico-2", "Serial"), arch)
    b.run(0.2)
    b.type("pico")
    b.run(0.2)
    expect(b.heard()).toContain("PICO")
  }, 60_000)

  it.each(RP2350_ARCHS)("text is copied and compared at any address on %s", async (arch) => {
    const b = await running("pico-2", sketch(TEXT_AT_ANY_ADDRESS), arch)
    b.run(0.5)
    expect(b.heard()).toContain("wrong: .\r\n")
  }, 60_000)

  it.each(RP2350_ARCHS)("the Web page program for %s on a Pico 2 W joins the Wi-Fi and its page switches the LED", async (arch) => {
    const out = await buildFor("pico-2-w", starter("pico-2-w", "Web page"), arch)
    expect(out.error, out.log).toBeUndefined()
    expect(out.log).not.toContain("warning:")
    const b = boardBench("pico-2-w", "", out.elf!, "firmware.elf")
    const t = networkBench(b.doc)
    t.set(DEFAULT_NETWORK)
    const address = () => t.network.boardOf(b.board.id)?.ip
    await t.advance(8, () => !!address())
    await t.advance(0.5)
    expect(await t.page(address()!, "on")).toContain("The LED is on")
    await t.advance(0.1)
    expect(t.loop.snapshot()!.parts[partKey(b.board.id, "LED")]?.on).toBe(true)
    t.close()
  }, 60_000)

  it.each(RP2350_ARCHS)("puts a compile error for %s on the sketch's own line", async (arch) => {
    const out = await buildFor("pico-2", sketch("void setup() {\n  nothing();\n}\nvoid loop() {}\n"), arch)
    expect(out).toMatchObject({ ok: false, error: `${COMPILERS[arch]} exited with 1` })
    expect(out.log).toContain("Test.ino:2:3: error: 'nothing' was not declared")
  })

  it("says which headers are not there, and which ask for an option of the Arduino IDE", async () => {
    const including = (header: string) => buildFor("pico-2-w", sketch(`#include <${header}>\nvoid setup() {}\nvoid loop() {}\n`))
    const unknown = await including("NoSuchThing.h")
    expect(unknown.log).toContain("Test.ino:1:10: fatal error: NoSuchThing.h: No such file")
    expect(unknown.error).toBe("arm-none-eabi-g++ exited with 1")
    expect((await including("BLE.h")).error).toContain("BLE.h needs Bluetooth")
  })

  it("takes the project's own sources and headers, and a library only one of them includes", async () => {
    const out = await buildFor("pico-2", [
      ...sketch('#include "lib/lamp.h"\nvoid setup() { lamp(); }\nvoid loop() {}\n'),
      { path: "lib/lamp.h", content: "void lamp();\n" },
      { path: "lib/lamp.cpp", content: '#include "lamp.h"\n#include <Servo.h>\nServo s;\nvoid lamp() { s.attach(2); }\n' },
    ])
    expect(out.error, out.log).toBeUndefined()
    expect(out.log).toContain("# libraries: Servo;")
  })

  it.each(RP2350_ARCHS)("a build for %s runs its cores and stops on the sketch's line, and delay() shows its caller", async (arch) => {
    const files = sketch("int count;\nvoid wait(int turns) {\n  delay(turns);\n}\nvoid setup() {}\nvoid loop() {\n  count++;\n  wait(count * 2);\n}\n")
    const { elf, error, log } = await buildRp2350(files, { opt: "-O0", arch })
    expect(error, log).toBeUndefined()
    const stopped = (at: string) => debugSession(elf!, "firmware.elf", at).stop()
    expect((await stopped("setup")).regs?.arch).toBe(arch)
    const frames = async (at: string) => (await stopped(at)).frames.map((f) => ({ name: f.name.replace(/\(.*/, ""), line: f.line, file: f.file?.split("/").at(-1) }))
    expect((await frames("loop"))[0]).toEqual({ name: "loop", line: 7, file: "Test.ino" })
    expect((await frames("delay")).slice(1, 3)).toEqual([{ name: "wait", line: 3, file: "Test.ino" }, { name: "loop", line: 8, file: "Test.ino" }])
  })
})
