/** What a project asks the ESP8266 compiler for. The compiler itself: tests/compilers/esp8266-build.test.ts. */
import { describe, expect, it, vi } from "vitest"
import { buildOpt, buildOptions, buildTarget } from "@/project/board-build"
import { mainFile } from "@/project/files"
import { template } from "@/project/template"
import { getDef } from "@/schematic/registry"

vi.stubEnv("ESP8266_ROOT", "/no-esp8266-here") // read as the worker's module loads
const { buildEsp8266 } = await import("../../backend/worker/src/esp8266")

describe("ESP8266 projects", () => {
  it.each(["nodemcu-devkit", "esp-12e"])("%s is compiled as an Arduino sketch at -Os", (id) => {
    const def = getDef(id)!
    const board = { id: "b", def: id, x: 0, y: 0, props: {} } as never
    expect(buildTarget(def)).toBe("esp8266ex")
    expect(buildOpt(board, "esp8266ex")).toBe("-Os")
    expect(buildOptions(board, def, "esp8266ex")).toEqual({ opt: "-Os" })
    expect(mainFile(template("esp8266ex"))).toBe("Blink.ino")
  })

  it("a server without the toolchain says so", async () => {
    expect(await buildEsp8266(template("esp8266ex"))).toMatchObject({ ok: false, error: expect.stringContaining("not installed") })
  })
})
