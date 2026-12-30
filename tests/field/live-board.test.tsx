import { afterEach, describe, expect, it } from "vitest"
import { glowOf } from "@/components/field/led-glow"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { boardSources, moduleSources } from "@/schematic/boards/model"
import type { PartState } from "@/schematic/types"
import { showBoard, unmountAll } from "./board"

const sizes = {
  SmdLed: [["silhouette", 2.4], ["simple", 8], ["full", 16]],
  AddressableLed: [["silhouette", 2.4], ["simple", 4.8], ["full", 5]],
} as const
type Lamp = keyof typeof sizes
type Tier = (typeof sizes)[Lamp][number][0]
const computed = (node: Element) => getComputedStyle(node)
const opacity = (node: Element) => Number(computed(node).opacity)

function lightOf(lamp: Element, tier: Tier, kind: Lamp) {
  const emitter = lamp.matches("[data-tier]") ? lamp : lamp.querySelector("[data-tier]")!
  expect(emitter.getAttribute("data-tier")).toBe(tier)
  const circle = emitter.querySelector(".led-halo")
  const haloed = kind === "AddressableLed" || tier === "full"
  expect.soft(circle && computed(circle).pointerEvents, `${kind} ${tier}: the halo ignores the pointer`).toBe(haloed ? "none" : null)
  const halo = circle ? opacity(circle) : 0
  if (tier === "full") return { core: opacity(emitter.querySelector(".led-core")!), halo }
  const reduced = [emitter, ...emitter.querySelectorAll("*")].find((node) => node.getAttribute("fill") === "var(--led-reduced)")!
  return { fill: computed(reduced).fill, halo }
}

/** What a lamp that looked like `dark` looks like at `level`. */
const lit = (dark: ReturnType<typeof lightOf>, level: number, haloed = true) => ({
  halo: !haloed ? 0 : expect.closeTo(0.1 * glowOf(level) + 0.16 * level, 3),
  ...(dark.fill !== undefined ? { fill: expect.not.stringContaining(dark.fill) } : { core: expect.closeTo(0.84 * level, 3) }),
})

const withLeds = [...boardSources, ...moduleSources].filter((source) => boardLayoutOf(source)!.parts.some((part) => part.kind === "SmdLed"))

/** Every size a lamp is drawn at, in both themes. */
function everyLook(id: string, kind: Lamp, look: (board: ReturnType<typeof showBoard>, tier: Tier, where: string) => void) {
  for (const theme of ["light", "dark"]) {
    document.documentElement.classList.toggle("dark", theme === "dark")
    for (const [tier, cellPx] of sizes[kind]) {
      const board = showBoard(id, cellPx)
      look(board, tier, `${theme} theme, ${tier}`)
      board.unmount()
    }
  }
}

const dotOf = (canvas: HTMLCanvasElement) => [...canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data]

function backlightOf(id: string) {
  const panel = moduleSources.find((source) => source.id === id)!.parts.find((part) => part.type === "display" || part.type === "screen")
  return panel && "backlight" in panel ? panel.backlight : undefined
}

function turnOf(node: SVGGraphicsElement) {
  const { a, b, c, d, e, f } = node.getScreenCTM()!
  return [a, b, c, d, e, f]
}

describe("a running board", () => {
  afterEach(() => {
    unmountAll()
    document.documentElement.classList.remove("dark")
  })

  it.each(withLeds.map((source) => [source.id, source] as const))("%s lights every simulated LED and puts it out again, at every size and in both themes", (id, source) => {
    const ids = boardLayoutOf(source)!.parts.flatMap((part) => (part.kind === "SmdLed" ? [part.bind] : []))
    const all = (level: number) => Object.fromEntries(ids.map((led) => [led, level]))
    everyLook(id, "SmdLed", (board, tier, where) => {
      const lights = () => ids.map((led) => lightOf(board.host.querySelector(`[data-lamp="${led}"]`)!, tier, "SmdLed"))
      board.report({ levels: all(0) })
      const dark = lights()
      expect(dark.map(({ halo }) => halo), `${where}: unlit`).toEqual(ids.map(() => 0))
      for (const level of [0.5, 1]) {
        board.report({ levels: all(level) })
        expect.soft(lights(), `${where}: level ${level}`).toEqual(dark.map((light) => lit(light, level, tier === "full")))
      }
      board.report({ levels: all(0) })
      expect(lights(), `${where}: out again`).toEqual(dark)
    })
  })

  it("shows the colour the chip of an addressable LED latched, and puts it out again", () => {
    everyLook("led-ring-12", "AddressableLed", (board, tier, where) => {
      const pixels = (rgb: number) => board.report({ digital: { colors: Array.from({ length: 12 }, () => rgb) } })
      const lights = () => [...board.host.querySelectorAll("[data-addressable-led]")].map((led) => lightOf(led, tier, "AddressableLed"))
      pixels(0)
      const dark = lights()
      expect(dark.map(({ halo }) => halo), `${where}: unlit`).toEqual(Array(12).fill(0))
      pixels(0xff0000)
      const red = lights()
      expect.soft(red, `${where}: red`).toEqual(dark.map((light) => lit(light, 1)))
      pixels(0x0000ff)
      const recoloured = lights().filter((light, i) => JSON.stringify(light) !== JSON.stringify(red[i]))
      expect.soft(recoloured, `${where}: the reduced fill is the colour`).toHaveLength(tier === "full" ? 0 : 12)
      pixels(0)
      expect(lights(), `${where}: out again`).toEqual(dark)
    })
  })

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

  const placed = (node: Element) => JSON.stringify([node.getBoundingClientRect(), computed(node).fill, turnOf(node as SVGGraphicsElement)])
  it.each<[string, string, string, Record<string, PartState>, Record<string, string>?]>([
    ["a joystick tilts", "open746i-c", ".joystick .stick", { JOY_A: { pressed: true } }],
    ["a trimmer turns", "lx-lcbst", "[data-trimmer] [data-feature=wiper]", {}, { vout: "9 V" }],
    ["an encoder turns", "ky-040", "[data-push-encoder] [data-feature=rotor]", { SHAFT: { turns: 3 } }],
  ])("%s and comes back, at every size", (_, id, part, states, props) => {
    for (const cellPx of [2, 8, 60]) {
      const board = showBoard(id, cellPx)
      const look = () => placed(board.host.querySelector(part)!)
      const rest = look()
      board.set(states, props)
      expect(look(), `${cellPx} px per cell`).not.toBe(rest)
      board.set({})
      expect(look(), `${cellPx} px per cell`).toBe(rest)
      board.unmount()
    }
  })
})
