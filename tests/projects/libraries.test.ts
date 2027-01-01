import { describe, expect, it } from "vitest"
import { librariesOf, missingLibrary, withArch, withLibrary, withoutLibrary, type LibraryBoard } from "emul-shared/libraries"
import type { Rp2350Arch, SourceFile } from "emul-shared/source"

const UNO: LibraryBoard = { target: "atmega328p", options: { arduino: "uno" } }
const NODEMCU: LibraryBoard = { target: "esp8266ex", options: { esp8266: "nodemcuv2" } }
const F411: LibraryBoard = { target: "stm32f411ce", options: {} }
const file = (path: string, content = ""): SourceFile => ({ path, content })
const sketch = file("sketch.ino", "void setup() {}\nvoid loop() {}\n")
const rust = file("src/main.rs", "#![no_std]")
const textOf = (files: readonly SourceFile[], path: string) => files.find((f) => f.path === path)?.content

describe("libraries of an Arduino sketch", () => {
  it("writes the first one into a sketch.yaml the Arduino CLI reads, for the board it is on", () => {
    const uno = withLibrary([sketch], { name: "FastLED", version: "3.7.0" }, UNO)
    expect(textOf(uno, "sketch.yaml")).toBe(
      "profiles:\n  main:\n    fqbn: arduino:avr:uno\n    platforms:\n      - platform: arduino:avr (1.8.6)\n    libraries:\n      - FastLED (3.7.0)\ndefault_profile: main\n",
    )
    expect(textOf(withLibrary([sketch], { name: "FastLED", version: "3.7.0" }, NODEMCU), "sketch.yaml")).toContain("fqbn: esp8266:esp8266:nodemcuv2\n")
    const pico = textOf(withLibrary([sketch], { name: "FastLED", version: "3.7.0" }, { target: "rp2350a", options: { rp2350: "rpipico2w" } }), "sketch.yaml")
    expect(pico).toContain("fqbn: rp2040:rp2040:rpipico2w\n")
    expect(pico).toContain("platform: rp2040:rp2040 (6.5.0)\n")
    const riscv = withLibrary([sketch], { name: "FastLED", version: "3.7.0" }, { target: "rp2350a", options: { arch: "riscv" } })
    expect(textOf(riscv, "sketch.yaml")).toContain("fqbn: rp2040:rp2040:rpipico2:arch=riscv\n")
  })

  it("name an RP2350's cores in sketch.yaml as they are chosen, and leave its other options alone", () => {
    const fqbn = (was: string, arch: Rp2350Arch) => /fqbn: (.*)/.exec(textOf(withArch([sketch, { path: "sketch.yaml", content: `profiles:\n  main:\n    fqbn: ${was} # mine\n` }], arch), "sketch.yaml") ?? "")?.[1]
    expect(fqbn("rp2040:rp2040:rpipico2", "riscv")).toBe("rp2040:rp2040:rpipico2:arch=riscv # mine")
    expect(fqbn("rp2040:rp2040:rpipico2w:arch=riscv,freq=200", "arm")).toBe("rp2040:rp2040:rpipico2w:freq=200 # mine")
    expect(fqbn("arduino:avr:uno", "riscv")).toBe("arduino:avr:uno # mine")
    expect(withArch([sketch], "riscv")).toEqual([sketch])
  })

  it("changes a version in place and removes a library, keeping comments and the other profiles", () => {
    const own = file("sketch.yaml", "# mine\nprofiles:\n  uno:\n    fqbn: arduino:avr:uno\n    libraries:\n      - FastLED (3.7.0)\n      - dir: ../own\n  other:\n    fqbn: x:y:z\n    libraries:\n      - Servo (1.2.0)\n")
    const updated = withLibrary([sketch, own], { name: "FastLED", version: "3.9.0" }, UNO)
    expect(librariesOf(updated)).toEqual([{ name: "FastLED", version: "3.9.0" }])
    const text = textOf(withoutLibrary(updated, "FastLED", UNO), "sketch.yaml")
    expect(text).not.toContain("FastLED")
    for (const kept of ["# mine", "dir: ../own", "Servo (1.2.0)"]) expect(text).toContain(kept)
  })

  it("reads a dependency entry as a library", () => {
    const own = file("sketch.yaml", "profiles:\n  uno:\n    libraries:\n      - dependency: UtilLib (1.3.4)\n")
    expect(librariesOf([sketch, own])).toEqual([{ name: "UtilLib", version: "1.3.4" }])
  })

  it("reads Wokwi's libraries.txt and carries it over when a library is added", () => {
    const wokwi = file("libraries.txt", "# list\nServo\nMySensors@2.3.0\nmine@wokwi:abc\n")
    expect(librariesOf([sketch, wokwi])).toEqual([
      { name: "Servo", version: "" },
      { name: "MySensors", version: "2.3.0" },
    ])
    expect(librariesOf(withLibrary([sketch, wokwi], { name: "FastLED", version: "3.7.0" }, UNO)).map((l) => l.name)).toEqual(["Servo", "MySensors", "FastLED"])
  })
})

describe("libraries of a Rust project", () => {
  it("writes the first one into a new Cargo.toml", () => {
    expect(textOf(withLibrary([rust], { name: "ssd1306", version: "0.10.0" }, F411), "Cargo.toml")).toBe('[dependencies]\nssd1306 = "0.10.0"\n')
  })

  it("adds after the last dependency, updates in place and leaves the rest of the file alone", () => {
    const own = file("Cargo.toml", '[package]\nname = "x"\n\n[dependencies]\n# display\nnb = "1"\n\n[features]\nfast = []\n')
    const added = withLibrary([rust, own], { name: "ssd1306", version: "0.10.0" }, F411)
    expect(textOf(added, "Cargo.toml")).toBe('[package]\nname = "x"\n\n[dependencies]\n# display\nnb = "1"\nssd1306 = "0.10.0"\n\n[features]\nfast = []\n')
    expect(librariesOf(withLibrary(added, { name: "nb", version: "1.1.0" }, F411))).toContainEqual({ name: "nb", version: "1.1.0" })
    expect(textOf(withoutLibrary(added, "ssd1306", F411), "Cargo.toml")).toBe(own.content)
  })

  it("removes a dependency written as a table of its own", () => {
    const own = file("Cargo.toml", '[dependencies]\nnb = "1"\n\n[dependencies.serde]\nversion = "1"\ndefault-features = false\n')
    expect(librariesOf(withoutLibrary([rust, own], "serde", F411))).toEqual([{ name: "nb", version: "1" }])
  })
})

describe("the library a failed build asks for", () => {
  it.each([
    ["sketch.ino:1:10: fatal error: FastLED.h: No such file or directory", "FastLED"],
    ["main.c:1:10: fatal error: drivers/lcd.h: No such file or directory", "lcd"],
    ["src/main.rs:3:5: error: unresolved import `ssd1306` [E0432]", "ssd1306"],
    ["src/main.rs:3:5: error: cannot find module or crate: use of unresolved module or unlinked crate `ssd1306` [E0433]", "ssd1306"],
    ["main.c:4:1: error: expected ';' before '}' token", null],
  ])("%s", (log, name) => {
    expect(missingLibrary(log)).toBe(name)
  })
})
