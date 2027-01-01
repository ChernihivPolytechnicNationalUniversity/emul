import { describe, expect, it } from "vitest"
import { LANGUAGES, languageOf, languagesFor } from "emul-shared/languages"
import { sourcePath, TARGETS } from "emul-shared/source"
import { buildTarget } from "@/project/board-build"
import { mainFile } from "@/project/files"
import { startersFor } from "@/project/starters"
import { getDef } from "@/schematic/registry"

const offered = (id: string) => {
  const def = getDef(id)!
  return startersFor(buildTarget(def)!, def)
}
const languagesOf = (id: string) => [...new Set(offered(id).map((s) => s.language))]

describe("the programs a board can start from", () => {
  it.each(TARGETS)("%s has a blink and an empty program in each of its languages", (t) => {
    const starters = startersFor(t)
    for (const language of languagesFor(t)) expect.soft(starters.filter((s) => s.language === language).map((s) => s.name), language).toEqual(expect.arrayContaining(["Blink", "Empty"]))
    for (const s of starters) {
      expect.soft(languageOf(s.files), s.id).toBe(s.language)
      expect.soft(s.files.map((f) => sourcePath(f.path)), s.id).toEqual(s.files.map((f) => f.path))
      expect.soft(LANGUAGES[s.language].extensions.some((e) => mainFile(s.files)!.endsWith(e)), s.id).toBe(true)
    }
  })

  it("a board is offered only the languages that build for it", () => {
    expect.soft(languagesOf("arduino-uno")).toEqual(["arduino", "c", "cpp", "rust"])
    expect.soft(languagesOf("nucleo-f429zi")).toEqual(["c", "cpp", "rust"])
    expect.soft(languagesOf("nodemcu-devkit")).toEqual(["arduino"])
    expect.soft(["pico-2", "pico-2-w", "rp2354a"].map(languagesOf)).toEqual([["arduino"], ["arduino"], ["arduino"]])
    expect.soft(languagesOf("pic16f628a")).toEqual(["c", "assembly"])
    expect.soft(languagesOf("atmega328p"), "arduino-hal has no clock but 16 MHz").toEqual(["arduino", "c", "cpp"])
  })

  it("the serial program is offered only where the board has a USB serial port", () => {
    const withSerial = ["arduino-uno", "arduino-nano", "nucleo-f429zi", "nucleo-f767zi", "nucleo-f446re", "nucleo-l476rg", "nodemcu-devkit", "pico-2", "pico-2-w"]
    const without = ["atmega328p", "stm32f4-discovery", "netduino-plus-2", "weact-blackpill-f411", "stm32f429zi", "stm32f446re", "stm32f767zi", "esp-12e", "pic16f628a", "rp2350a"]
    const hasSerial = (id: string) => offered(id).some((s) => s.name === "Serial")
    expect.soft(withSerial.filter((id) => !hasSerial(id))).toEqual([])
    expect.soft(without.filter(hasSerial)).toEqual([])
  })

  it("a bare STM32 is given no crystal, and the Netduino its own LED and 25 MHz", () => {
    const text = (id: string) => offered(id).filter((s) => s.name === "Blink").map((s) => s.files.at(-1)!.content).join("\n")
    expect.soft(text("stm32f405rg")).not.toMatch(/hse|HSE/)
    expect.soft(text("netduino-plus-2")).toContain("Config::hse(25.MHz())")
    expect.soft(text("netduino-plus-2")).toContain("GPIOA, GPIO_PIN_10")
  })
})
