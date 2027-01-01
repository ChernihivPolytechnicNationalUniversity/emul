import { describe, expect, it } from "vitest"
import { uploadedAmong, withArchives } from "../../backend/worker/src/archives"

const file = (path: string, content = "") => ({ path, content })

describe("an uploaded library in a sketch", () => {
  it("stands in for the built-in one of that name, and for no other", () => {
    const replaced = uploadedAmong([file("lib/OneWire/OneWire.h"), file("lib/my-display/LiquidCrystal.h"), file("lib/my-display/config.h")])
    expect(["OneWire", "LiquidCrystal", "DallasTemperature", "Servo"].filter(replaced)).toEqual(["OneWire", "LiquidCrystal"])
  })

  it("is found by the folder its headers are included with", async () => {
    const files = [file("sketch.ino", "#include <ring/ring.h>\n"), file("lib/ring/include/ring/ring.h"), file("lib/ring/src/ring.c")]
    for (const target of ["esp8266ex", "rp2350a"] as const) {
      const built = await withArchives(target, files, [])
      expect(built.slice(0, files.length), target).toEqual(files)
      expect(built.slice(files.length).map((f) => f.path.replace(/[^/]+$/, "")), target).toEqual(["lib/ring/include/"])
    }
  })

  it("leaves projects in other languages as they are", async () => {
    const files = [file("main.c", '#include "ring/ring.h"\n'), file("lib/ring/include/ring/ring.h")]
    expect(await withArchives("atmega328p", files, [])).toEqual(files)
  })
})
