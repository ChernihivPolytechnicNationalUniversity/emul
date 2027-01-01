/** What a project asks the Pico 2 compiler for. The compiler itself: tests/compilers/rp2350-build.test.ts. */
import { describe, expect, it, vi } from "vitest"
import type { Rp2350Arch } from "emul-shared/source"
import { buildOptions, buildTarget } from "@/project/board-build"
import { template } from "@/project/template"
import { getDef } from "@/schematic/registry"

vi.stubEnv("RP2350_ROOT", "/no-rp2350-here") // read as the worker's module loads
const { buildRp2350 } = await import("../../backend/worker/src/rp2350")

describe("Pico 2 projects", () => {
  it("are compiled as Arduino sketches at -Os, for the board they are on and the cores it is set to", () => {
    const asked = (id: string, arch?: Rp2350Arch) => {
      const def = getDef(id)!
      return [buildTarget(def), buildOptions({ id: "b", def: id, x: 0, y: 0, build: { arch } }, def, "rp2350a")]
    }
    expect(asked("pico-2-w", "riscv")).toEqual(["rp2350a", { opt: "-Os", rp2350: "rpipico2w", arch: "riscv" }])
    expect(asked("rp2350a", "riscv")).toEqual(["rp2350a", { opt: "-Os", arch: "riscv" }])
    expect(asked("pico-2", "arm"), "as when nothing is set").toEqual(asked("pico-2"))
    expect(asked("pico-2-w")).toEqual(["rp2350a", { opt: "-Os", rp2350: "rpipico2w" }])
    for (const id of ["pico-2", "rp2350a", "rp2354a"]) expect(asked(id), id).toEqual(["rp2350a", { opt: "-Os" }])
  })

  it("a server without the toolchain says so", async () => {
    expect(await buildRp2350(template("rp2350a"))).toMatchObject({ ok: false, error: expect.stringContaining("not installed") })
  })
})
