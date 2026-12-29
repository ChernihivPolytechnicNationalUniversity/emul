import { readFileSync } from "node:fs"
import { parse } from "../../backend/worker/node_modules/smol-toml"
import { describe, expect, it } from "vitest"
import { BUNDLED_HALS, crateSetup, newestOn, otherLine } from "emul-shared/crate-setup"
import { librariesOf, withLibrary } from "emul-shared/libraries"

const needs = (crate_id: string, req: string) => [{ crate_id, req, kind: "normal" }]

describe("a crate as a chip can build it", () => {
  it("drops the default features that need a computer, whatever they are behind, and keeps the rest", () => {
    const features = { default: ["std", "full", "ipv4"], std: [], full: ["dep:log"], ipv4: [] }
    expect(crateSetup("net", "0.14.0", features, [], "stm32f411ce")).toEqual([{ name: "net", version: "0.14.0", defaultFeatures: false, features: ["ipv4"] }])
  })

  it("is left as published when nothing in it needs changing", () => {
    expect(crateSetup("ssd1306", "0.10.0", { default: ["graphics"], graphics: [] }, needs("embedded-hal", "^1"), "stm32f411ce")).toEqual([{ name: "ssd1306", version: "0.10.0" }])
  })

  it("picks the closest chip a driver knows, and the HAL it was written for", () => {
    const features = { stm32f407: [], stm32f429: [], stm32f42x: [], stm32f746: [] }
    expect(crateSetup("stm32-eth", "0.8.2", features, needs("stm32f4xx-hal", "^0.21"), "stm32f429zi")).toEqual([
      { name: "stm32f4xx-hal", version: "0.21" },
      { name: "stm32-eth", version: "0.8.2", features: ["stm32f429"] },
    ])
    expect(crateSetup("x", "1.0.0", {}, needs("stm32f4xx-hal", "^0.23"), "stm32f429zi")).toEqual([{ name: "x", version: "1.0.0" }])
  })

  it("finds the version line another library was written for, and its newest release", () => {
    expect(otherLine(needs("smoltcp", "^0.12"), "smoltcp", "0.14.0")).toBe("0.12")
    expect(otherLine(needs("smoltcp", "^0.12"), "smoltcp", "0.12.1")).toBeNull()
    expect(otherLine(needs("heapless", "^1.2"), "heapless", "1.9.0")).toBeNull()
    expect(newestOn(["0.14.0", "0.12.1-rc.1", "0.12.0", "0.11.0"], "0.12")).toBe("0.12.0")
  })

  it("knows the HALs the build service has", () => {
    const { dependencies } = parse(readFileSync("backend/worker/rust/arm/Cargo.toml", "utf8")) as { dependencies: Record<string, { version: string }> }
    for (const { name, version } of Object.values(BUNDLED_HALS)) expect.soft(dependencies[name]!.version).toBe(`=${version}`)
  })

  it("is written to Cargo.toml with its features and read back", () => {
    const files = withLibrary([{ path: "src/main.rs", content: "" }], { name: "smoltcp", version: "0.12.0", defaultFeatures: false, features: ["proto-ipv4"] }, { target: "stm32f429zi", options: {} })
    expect(files[1]!.content).toBe('[dependencies]\nsmoltcp = { version = "0.12.0", default-features = false, features = ["proto-ipv4"] }\n')
    expect(librariesOf(files)).toEqual([{ name: "smoltcp", version: "0.12.0" }])
  })
})
