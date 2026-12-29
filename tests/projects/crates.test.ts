import { parse } from "../../backend/worker/node_modules/smol-toml"
import { describe, expect, it } from "vitest"
import { BUNDLED_HALS } from "emul-shared/crate-setup"
import { boardManifest, ownCrates, requestedCrates } from "../../backend/worker/src/crates"

type Dependency = { version?: string; features?: string[]; git?: string }
const manifestFor = async (board: "nano" | "stm32f411ce" | "stm32f746ig" | "stm32l476rg", text: string) => parse(await boardManifest(board, requestedCrates(text))).dependencies as Record<string, Dependency>

describe("libraries a Rust project names in Cargo.toml", () => {
  it("takes a version, features and default-features", () => {
    expect(requestedCrates('[dependencies]\nssd1306 = "0.10"\nserde = { version = "1", default-features = false, features = ["derive"] }')).toEqual({
      ssd1306: { version: "0.10" },
      serde: { version: "1", "default-features": false, features: ["derive"] },
    })
  })

  it.each([
    ["a path on the server", '[dependencies]\nx = { path = "/etc" }'],
    ["a git address", '[dependencies]\nx = { git = "http://10.0.0.1/x" }'],
    ["another registry", '[dependencies]\nx = { version = "1", registry = "own" }'],
    ["no version", "[dependencies]\nx = {}"],
    ["a name with a path in it", '[dependencies]\n"../x" = "1"'],
    ["broken TOML", "[dependencies\nx = 1"],
  ])("refuses %s", (_, text) => {
    expect(() => requestedCrates(text)).toThrow(/^Cargo\.toml: /)
  })

  it("reads nothing but the dependencies", async () => {
    const text = '[package]\nname = "x"\nbuild = "evil.rs"\n[patch.crates-io]\ncortex-m = { path = "/etc" }\n[build-dependencies]\ncc = "1"\n[dependencies]\nssd1306 = "0.10"'
    const manifest = parse(await boardManifest("stm32f411ce", requestedCrates(text)))
    expect(Object.keys(manifest).sort()).toEqual(["bin", "dependencies", "package"])
    expect(manifest.package).toMatchObject({ name: "firmware", build: false })
  })

  it("keeps the board's own HAL and its chip when the project names the HAL too", async () => {
    const own = await manifestFor("stm32f411ce", '[dependencies]\nstm32f4xx-hal = { version = "0.23", features = ["rtic2"] }')
    expect(own["stm32f4xx-hal"]!.features).toEqual(["stm32f411", "rtic2"])
    expect(Object.keys(own)).not.toContain("stm32f7xx-hal")
  })

  it("are matched to the same HAL release the board is built with", async () => {
    const built = Object.assign({}, ...(await Promise.all((["stm32f411ce", "stm32f746ig", "stm32l476rg"] as const).map((board) => manifestFor(board, ""))))) as Record<string, Dependency>
    const hals = Object.values(BUNDLED_HALS)
    expect(hals).toHaveLength(3)
    for (const { name, version } of hals) expect.soft(built[name]!.version, name).toBe(`=${version}`)
  })

  it("does not let a project replace the Arduino HAL's pinned source", async () => {
    const own = await manifestFor("nano", '[dependencies]\narduino-hal = "9"')
    expect(own["arduino-hal"]).toMatchObject({ git: "https://github.com/Rahix/avr-hal", features: ["arduino-nano"] })
    expect(own["arduino-hal"]).not.toHaveProperty("version")
  })
})

describe("crates a person uploads", () => {
  const HAL = { "arduino-hal": { git: "https://github.com/Rahix/avr-hal", rev: "1" } }
  const crate = (folder: string, toml: string) => [{ path: `lib/${folder}/Cargo.toml`, content: toml }, { path: `lib/${folder}/src/lib.rs`, content: "" }]
  const made = (files: ReturnType<typeof crate>) => ownCrates(files, HAL).map((c) => ({ name: c.name, manifest: parse(c.manifest) as Record<string, Record<string, unknown>> }))

  it("find each other and the board's HAL, and take the rest from crates.io", () => {
    const [a] = made([...crate("a", '[package]\nname = "a"\nedition = "2021"\n[dependencies]\nb = { path = "../elsewhere" }\narduino-hal = { git = "http://other" }\nheapless = "0.8"'), ...crate("b", '[package]\nname = "b"')])
    expect(a!.manifest.dependencies).toEqual({ b: { path: "../b" }, "arduino-hal": HAL["arduino-hal"], heapless: { version: "0.8" } })
  })

  it("run nothing of their own and name no other file of the server", () => {
    const [a] = made(crate("a", '[package]\nname = "a"\nbuild = "evil.rs"\n[lib]\npath = "/etc/passwd"\n[build-dependencies]\ncc = "1"'))
    expect(a!.manifest.package!.build).toBe(false)
    expect(a!.manifest.lib!.path).toBe("src/lib.rs")
    expect(a!.manifest).not.toHaveProperty("build-dependencies")
    expect(() => made(crate("a", '[package]\nname = "a"\n[dependencies]\nx = { path = "/etc" }'))).toThrow('x has "path"')
  })

  it("are refused without a manifest", () => {
    expect(() => made([{ path: "lib/a/src/lib.rs", content: "" }])).toThrow("lib/a has no Cargo.toml")
  })
})
