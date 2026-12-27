import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { glowOf } from "@/components/field/led-glow"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { boardSources, moduleSources } from "@/schematic/boards/model"
import type { PartState } from "@/schematic/types"
import { showBoard, unmountAll } from "./board"

afterEach(unmountAll)

const CELLS = { silhouette: 2, simple: 8, full: 60 } as const
const layoutTiers = Object.entries(CELLS) as [keyof typeof CELLS, number][]
const computed = (node: Element) => getComputedStyle(node)
const opacity = (node: Element) => Number(computed(node).opacity)

function lightOf(lamp: Element, tier: keyof typeof CELLS) {
  const emitter = lamp.matches("[data-tier]") ? lamp : lamp.querySelector("[data-tier]")!
  expect(emitter.getAttribute("data-tier")).toBe(tier)
  const circle = emitter.querySelector(".led-halo")!
  expect.soft(computed(circle).pointerEvents).toBe("none")
  const halo = opacity(circle)
  if (tier === "full") return { core: opacity(emitter.querySelector(".led-core")!), halo }
  const reduced = [emitter, ...emitter.querySelectorAll("*")].find((node) => node.getAttribute("fill") === "var(--led-reduced)")!
  return { fill: computed(reduced).fill, halo }
}

function expectLight(shown: ReturnType<typeof lightOf>, dark: ReturnType<typeof lightOf>, level: number, what: string) {
  expect.soft(dark.halo, `${what}: unlit`).toBe(0)
  expect.soft(shown.halo, `${what}: halo`).toBeCloseTo(0.1 * glowOf(level) + 0.16 * level, 3)
  if ("fill" in shown) {
    expect.soft(shown.fill, `${what}: the reduced fill follows the level`).not.toBe(dark.fill)
    return
  }
  expect.soft(shown.core, `${what}: core`).toBeCloseTo(0.84 * level, 3)
}

const withLeds = [...boardSources, ...moduleSources].filter((source) => boardLayoutOf(source)!.parts.some((part) => part.kind === "SmdLed"))

describe.each(["light", "dark"])("%s theme", (theme) => {
  beforeEach(() => {
    document.documentElement.classList.toggle("dark", theme === "dark")
    return () => document.documentElement.classList.remove("dark")
  })

  describe.each([["silhouette", 2.4], ["simple", 4.8], ["full", 5]] as const)("%s tier", (tier, cellPx) => {
    it.each(withLeds.map(({ id }) => id))("%s: every simulated LED lights and goes dark again", (id) => {
      const board = showBoard(id, cellPx)
      const ids = boardLayoutOf(withLeds.find((source) => source.id === id)!)!.parts.flatMap((part) => (part.kind === "SmdLed" ? [part.bind] : []))
      const all = (level: number) => Object.fromEntries(ids.map((led) => [led, level]))
      const lights = () => ids.map((led) => lightOf(board.host.querySelector(`[data-lamp="${led}"]`)!, tier))
      board.report({ levels: all(0) })
      const dark = lights()
      board.report({ levels: all(0.5) })
      lights().forEach((light, i) => expectLight(light, dark[i], 0.5, ids[i]))
      board.report({ levels: all(1) })
      lights().forEach((light, i) => expectLight(light, dark[i], 1, ids[i]))
      board.report({ levels: all(0) })
      expect(lights()).toEqual(dark)
    })

    it("an addressable LED shows the colour its chip latched and goes dark again", () => {
      const board = showBoard("led-ring-12", cellPx)
      const pixels = (rgb: number) => board.report({ digital: { colors: Array.from({ length: 12 }, () => rgb) } })
      const lights = () => [...board.host.querySelectorAll("[data-addressable-led]")].map((led) => lightOf(led, tier))
      pixels(0)
      const dark = lights()
      expect(dark).toHaveLength(12)
      pixels(0xff0000)
      const red = lights()
      red.forEach((light, i) => expectLight(light, dark[i], 1, `red ${i}`))
      pixels(0x0000ff)
      if (tier !== "full") lights().forEach((light, i) => expect(light, `blue ${i}`).not.toEqual(red[i]))
      pixels(0)
      expect(lights()).toEqual(dark)
    })
  })
})

const dotOf = (canvas: HTMLCanvasElement) => [...canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data]

describe("displays", () => {
  it("a colour panel shows its frame at the backlight's level", () => {
    const board = showBoard("lcd7-f", 30)
    const frame = new Uint8ClampedArray(800 * 480 * 4).fill(255)
    const display = { seq: 1, width: 800, height: 480, frame } as never
    const glass = () => board.host.querySelector<HTMLCanvasElement>("[data-glass]")!
    const backlight = backlightOf("lcd7-f")
    board.report({ display, levels: backlight ? { [backlight]: 0.4 } : {} })
    expect(dotOf(glass())).toEqual([255, 255, 255, 255])
    expect(opacity(glass())).toBeCloseTo(backlight ? 0.4 : 1)
    board.report({ display: undefined, levels: backlight ? { [backlight]: 0 } : {} })
    expect(dotOf(glass())[3]).toBe(0)
  })

  it.each(["lcd-1602", "lcd-1602-i2c", "oled-ssd1306-i2c", "oled-ssd1306-i2c-32", "oled-ssd1306-spi"])("%s shows the dots and glass its model reports", (id) => {
    const board = showBoard(id, 30)
    const backlight = backlightOf(id)
    const screen = (version: number, dot: number) => ({ screen: { width: 2, height: 1, dots: [dot, 0], glass: "#102030", ink: "#f0f0f0", unlit: backlight ? { glass: "#000000", ink: "#000000" } : undefined, version } })
    const levels = (level: number) => (backlight ? { [backlight]: level } : {})
    const canvas = () => board.host.querySelector<HTMLCanvasElement>("[data-glass]")!
    board.report({ digital: screen(1, 255), levels: levels(1) })
    expect(dotOf(canvas())).toEqual([240, 240, 240, 255])
    const glasses = () => [...board.host.querySelectorAll("[data-display-panel] rect")].map((rect) => computed(rect).fill)
    expect(glasses()).toContain("rgb(16, 32, 48)")
    board.report({ digital: screen(2, 0), levels: levels(1) })
    expect(dotOf(canvas())).toEqual([16, 32, 48, 255])
    board.stop()
    expect(glasses()).not.toContain("rgb(16, 32, 48)")
  })
})

function backlightOf(id: string) {
  const panel = moduleSources.find((source) => source.id === id)!.parts.find((part) => part.type === "display" || part.type === "screen")
  return panel && "backlight" in panel ? panel.backlight : undefined
}

function turnOf(node: SVGGraphicsElement) {
  const { a, b, c, d, e, f } = node.getScreenCTM()!
  return [a, b, c, d, e, f]
}

describe("controls", () => {
  const placed = (node: Element) => JSON.stringify([node.getBoundingClientRect(), computed(node).fill, turnOf(node as SVGGraphicsElement)])
  const moves: [string, string, string, Record<string, PartState>, Record<string, string>?][] = [
    ["a joystick tilts", "open746i-c", ".joystick .stick", { JOY_A: { pressed: true } }],
    ["a trimmer turns", "lx-lcbst", "[data-trimmer] [data-feature=wiper]", {}, { vout: "9 V" }],
    ["an encoder turns", "ky-040", "[data-push-encoder] [data-feature=rotor]", { SHAFT: { turns: 3 } }],
  ]
  it.each(layoutTiers.flatMap(([tier, cellPx]) => moves.map((move) => [move[0], tier, cellPx, ...move.slice(1)] as [string, string, number, string, string, Record<string, PartState>, Record<string, string>?])))("%s at tier %s", (_, __, cellPx, id, part, states, props) => {
    const board = showBoard(id, cellPx)
    const look = () => placed(board.host.querySelector(part)!)
    const rest = look()
    board.set(states, props)
    expect(look()).not.toBe(rest)
    board.set({})
    expect(look()).toBe(rest)
  })
})
