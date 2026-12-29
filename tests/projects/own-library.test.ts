import { describe, expect, it } from "vitest"
import { languageOf, mainOf, type Language } from "emul-shared/languages"
import type { ProjectEntry } from "@/project/cubemx"
import { ownLibraries, readOwnLibrary, withOwnLibrary, withoutOwnLibrary } from "@/project/own-library"

const entry = (path: string, text = ""): ProjectEntry => ({ path, size: text.length, read: () => Promise.resolve(new TextEncoder().encode(text)) })
const pathsOf = async (entries: ProjectEntry[]) => (await readOwnLibrary(entries, "upload")).files.map((f) => f.path)

describe("a C or C++ library a person uploads", () => {
  it("is named by library.properties and leaves examples, tests and other files out", async () => {
    const entries = [entry("Lcd-1.2.0/library.properties", "name=My Lcd\nversion=1.2.0\n"), entry("Lcd-1.2.0/src/lcd.h"), entry("Lcd-1.2.0/src/lcd.cpp"), entry("Lcd-1.2.0/examples/a/a.cpp"), entry("Lcd-1.2.0/test/t.c"), entry("Lcd-1.2.0/README.md")]
    expect(await pathsOf(entries)).toEqual(["lib/My_Lcd/lcd.cpp", "lib/My_Lcd/lcd.h"])
  })

  it("is named by its folder without the version when it says nothing itself", async () => {
    expect(await pathsOf([entry("u8g2-2.35.9/u8.h"), entry("u8g2-2.35.9/utility/x.c")])).toEqual(["lib/u8g2/u8.h", "lib/u8g2/utility/x.c"])
    expect(await pathsOf([entry("lcd.h"), entry("lcd.c")])).toEqual(["lib/upload/lcd.c", "lib/upload/lcd.h"])
  })

  it("is refused without a header, or when it does not fit the project", async () => {
    await expect(readOwnLibrary([entry("a/readme.txt")], "a")).rejects.toThrow("No C or C++ library here")
    await expect(readOwnLibrary([entry("a/x.h"), ...Array.from({ length: 200 }, (_, i) => entry(`a/${i}.c`))], "a")).rejects.toThrow("at most 200")
  })

  it("keeps include/ beside src/, and the files templates and inline functions live in", async () => {
    expect(await pathsOf([entry("ring-main/include/ring/ring.h"), entry("ring-main/src/ring.cxx"), entry("ring-main/src/priv.h")])).toEqual(["lib/ring/include/ring/ring.h", "lib/ring/src/priv.h", "lib/ring/src/ring.cpp"])
    expect(await pathsOf([entry("f/f.hh"), entry("f/f.tpp"), entry("f/f.inl")])).toEqual(["lib/f/f.hh", "lib/f/f.inl", "lib/f/f.tpp"])
  })

  it("does not change what language the project is in", async () => {
    const files = withOwnLibrary([{ path: "main.c", content: "" }], await readOwnLibrary([entry("lcd/lcd.h"), entry("lcd/lcd.cpp")], "lcd"))
    expect([languageOf(files), mainOf(files)]).toEqual(["c", "main.c"])
  })

  it("replaces its older copy and goes away whole, without touching the project's files", async () => {
    const main = { path: "main.c", content: "" }
    const first = withOwnLibrary([main], await readOwnLibrary([entry("lcd/lcd.h"), entry("lcd/old.c")], "lcd"))
    const second = withOwnLibrary(first, await readOwnLibrary([entry("lcd/lcd.h")], "lcd"))
    expect(second.map((f) => f.path)).toEqual(["lib/lcd/lcd.h", "main.c"])
    expect(ownLibraries(second)).toEqual(["lcd"])
    expect(withoutOwnLibrary(second, "lcd")).toEqual([main])
  })
})

describe("a library in the project's own language", () => {
  const upload = (entries: ProjectEntry[], language: Language) => readOwnLibrary(entries, "upload", language).then((l) => l.files.map((f) => f.path))

  it("is a crate in a Rust project", async () => {
    expect(await upload([entry("greeter-0.3.0/Cargo.toml"), entry("greeter-0.3.0/src/lib.rs"), entry("greeter-0.3.0/tests/t.rs"), entry("greeter-0.3.0/README.md")], "rust")).toEqual(["lib/greeter/Cargo.toml", "lib/greeter/src/lib.rs"])
    await expect(upload([entry("lcd/lcd.h"), entry("lcd/lcd.c")], "rust")).rejects.toThrow("No Rust library here")
  })

  it("is macros to include in an assembly one", async () => {
    expect(await upload([entry("macros/leds.inc"), entry("macros/README.md")], "assembly")).toEqual(["lib/macros/leds.inc"])
  })
})
