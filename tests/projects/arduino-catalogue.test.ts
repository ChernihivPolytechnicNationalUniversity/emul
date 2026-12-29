import { describe, expect, it } from "vitest"
import { compareVersions, releasesIn, type ArduinoRelease } from "emul-shared/arduino-index"
import { searchArduino } from "../../backend/api/src/search-arduino"
import { fits, resolveLibraries, type Index, type Release } from "../../backend/worker/src/arduino-libraries"

const release = (name: string, version: string, dependencies?: Release["dependencies"]): Release => ({ name, version, url: "", size: 1, checksum: "", dependencies })
const index: Index = new Map([
  ["Display", [release("Display", "2.0.0", [{ name: "Bus", version: ">=1.0.0" }]), release("Display", "1.0.0")]],
  ["Bus", [release("Bus", "1.4.0", [{ name: "Display" }]), release("Bus", "0.9.0")]],
])
const named = (list: Release[]) => list.map((r) => `${r.name} ${r.version}`)

async function* cut(text: string, size: number) {
  const bytes = Buffer.from(text)
  for (let i = 0; i < bytes.length; i += size) yield await Promise.resolve(bytes.subarray(i, i + size))
}
async function collect(source: AsyncIterable<Buffer>) {
  const out: ArduinoRelease[] = []
  for await (const r of releasesIn(source)) out.push(r)
  return out
}

describe("the Arduino library index", () => {
  it.each([1, 7, 4096])("is read release by release when it arrives %i bytes at a time", async (size) => {
    const libraries = [
      { name: "A", sentence: 'brace } quote \\" and {', dependencies: [{ name: "B" }] },
      { name: "É", version: "1" },
    ]
    expect(await collect(cut(JSON.stringify({ libraries }, null, 2), size))).toEqual(libraries)
  })

  it("orders versions by number, a pre-release before its release", () => {
    expect(["1.10.0", "1.2", "2.0.0", "2.0.0-beta"].sort(compareVersions)).toEqual(["1.2", "1.10.0", "2.0.0-beta", "2.0.0"])
  })
})

describe("the releases a sketch is built with", () => {
  it("are the newest unless a version is named, with what they depend on, once each", () => {
    expect(named(resolveLibraries(index, [{ name: "Display", version: "" }]))).toEqual(["Display 2.0.0", "Bus 1.4.0"])
    expect(named(resolveLibraries(index, [{ name: "Display", version: "1.0.0" }]))).toEqual(["Display 1.0.0"])
  })

  it("name what is missing", () => {
    expect(() => resolveLibraries(index, [{ name: "Nope", version: "" }])).toThrow('no library "Nope"')
    expect(() => resolveLibraries(index, [{ name: "Bus", version: "3.0.0" }])).toThrow("the latest is 1.4.0")
  })

  it.each([
    ["1.4.0", ">=1.0.0", true],
    ["1.4.0", ">=1.0.0 && <1.4.0", false],
    ["1.4.0", "^1.2.0", true],
    ["2.0.0", "^1.2.0", false],
    ["1.4.0", "1.4", true],
  ])("%s for %s: %s", (version, wanted, expected) => {
    expect(fits(version, wanted)).toBe(expected)
  })
})

describe("searching the Arduino catalogue", () => {
  const listed = (name: string, architectures: string[], headers: string[] = [], about = "") => ({ name, version: "1.0.0", about, architectures, headers })
  const all = [listed("FastLED Extras", ["*"]), listed("FastLED", ["avr", "esp8266"]), listed("LED for ESP32", ["esp32"]), listed("Adafruit SSD1306", [], ["Adafruit_SSD1306.h"], "OLED display")]
  const found = (query: string, architecture: string) => searchArduino(all, query, architecture).map((h) => h.name)

  it("puts the exact name first and leaves out what the board cannot run", () => {
    expect(found("fastled", "avr")).toEqual(["FastLED", "FastLED Extras"])
    expect(found("led", "avr")).not.toContain("LED for ESP32")
  })

  it("finds a library by its header and by the words about it", () => {
    expect(found("Adafruit_SSD1306", "avr")).toEqual(["Adafruit SSD1306"])
    expect(found("oled adafruit", "avr")).toEqual(["Adafruit SSD1306"])
  })
})
