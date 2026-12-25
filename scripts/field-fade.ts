import "./lib/all-parts"
import { Buffer } from "node:buffer"
import { existsSync, readdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { chromium, type Page } from "playwright-core"
import { focusOpacities, ledRoom } from "@/schematic/boards/focus"
import { byModel } from "@/schematic/boards/layouts"
import { contactLabelsShown } from "@/schematic/detail"
import { beaconLength } from "@/schematic/focus"
import { GRID } from "@/schematic/geometry"
import { stamped } from "@/schematic/migrate"
import { getDef } from "@/schematic/registry"
import type { Schematic } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { BOARD_PITCH } from "./lib/stress"

const FIELD = process.env.EMUL_URL ?? "http://localhost:5173/"
const STORYBOOK = process.env.STORYBOOK_URL
const NOTCHES = 15
const NOTCH_MS = 60
const QUIET_MS = 1200
const REPEATS = 3
const EPSILON = 0.01
const boards = [
  { id: "nucleo-f429zi", story: "nucleo-f-429-zi", p95: 34 },
  { id: "open746i-c", story: "open-746-i-c", p95: 51 },
]
const several = ["nucleo-f429zi", "open746i-c", "nucleo-f429zi", "nucleo-f429zi", "open746i-c", "nucleo-f429zi"]

type Frame = { at: number; scale: number; opacity: Record<string, number>; lens: Record<string, number>; names: number; tiers: string }
type Scene = { name: string; root: string; view: string; pxPerScale: number }

let failed = 0
function check(what: string, ok: boolean, detail: string) {
  if (!ok) failed++
  console.log(`${ok ? "✓" : "✗"} ${what}: ${detail}`)
}

function chromiumExecutable() {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright")
  const newest = readdirSync(root).filter((name) => /^chromium-\d+$/.test(name)).sort((a, b) => Number(a.split("-")[1]) - Number(b.split("-")[1])).at(-1)
  const executable = newest && join(root, newest, "chrome-linux64", "chrome")
  if (!executable || !existsSync(executable)) throw new Error(`No Chromium build under ${root}`)
  return executable
}

const record = (page: Page, { root, view }: Scene) => page.evaluate(({ root, view }) => {
  const host = window as unknown as { frames: Frame[]; recording: number }
  host.frames = []
  const numbers = (nodes: NodeListOf<Element>, read: (node: Element) => [string, number]) => Object.fromEntries([...nodes].map(read))
  const sample = (at: number) => {
    const board = document.querySelector(root)!
    const moved = document.querySelector(view)!
    const transform = moved instanceof SVGElement ? moved.getAttribute("transform")! : (moved as HTMLElement).style.transform
    host.frames.push({
      at,
      scale: Number(/scale\(([^)]+)\)/.exec(transform)![1]),
      opacity: numbers(board.querySelectorAll("[data-ref][data-part]"), (node) => [node.getAttribute("data-ref")!, Number(node.getAttribute("opacity") ?? 1)]),
      lens: numbers(board.querySelectorAll("[data-ref] [data-grow]"), (node) => [node.closest("[data-ref]")!.getAttribute("data-ref")!, Number(/scale\(([^)]+)\)/.exec(node.getAttribute("transform")!)![1])]),
      names: [...board.querySelectorAll("[data-part=PinHeader]")].flatMap((bank) => [...bank.querySelectorAll("text")]).filter((text) => !text.closest("[data-part=PinHeader] > [aria-hidden]")).length,
      tiers: [...board.querySelectorAll("[data-ref] [data-tier]")].map((node) => node.getAttribute("data-tier")![1]).join(""),
    })
    host.recording = requestAnimationFrame(sample)
  }
  host.recording = requestAnimationFrame(sample)
}, { root, view })

const recorded = (page: Page) => page.evaluate(() => {
  const host = window as unknown as { frames: Frame[]; recording: number }
  cancelAnimationFrame(host.recording)
  return host.frames
})

async function gesture(page: Page, direction: 1 | -1) {
  for (let notch = 0; notch < NOTCHES; notch++) {
    await page.mouse.wheel(0, 100 * direction)
    await page.waitForTimeout(NOTCH_MS)
  }
  await page.waitForTimeout(QUIET_MS)
}

function peakOf(frames: Frame[]) {
  const last = frames.findLastIndex((frame, i) => i > 0 && frame.scale !== frames[i - 1].scale)
  return frames.flatMap((frame, i) => i && i <= last && (frame.tiers !== frames[i - 1].tiers || frame.names !== frames[i - 1].names)
    ? [{ ms: Math.max(frame.at - frames[i - 1].at, (frames[i + 1] ?? frame).at - frame.at), scale: frame.scale }] : [])
    .sort((a, b) => b.ms - a.ms).at(0)
}

const peaks = new Map<string, NonNullable<ReturnType<typeof peakOf>>[]>()

function judgePeak(name: string, limit: number) {
  const runs = (peaks.get(name) ?? []).toSorted((a, b) => a.ms - b.ms)
  check(`${name} peak frame`, runs.length === REPEATS && runs[0].ms <= limit, runs.map(({ ms, scale }) => `${ms.toFixed(1)} ms at ${(scale * 100).toFixed(0)} %`).join(", "))
}

function judge(name: string, id: string, frames: Frame[], pxPerScale: number, p95Limit: number | undefined) {
  const layout = byModel.get(id)!
  const source = getDef(id)!
  const room = ledRoom(layout)
  const leds = layout.parts.filter((p) => p.kind === "SmdLed")
  const model = frames.map(({ scale }) => {
    const px = scale * pxPerScale
    return {
      opacity: new Map(focusOpacities(layout, source, px)),
      lens: new Map(leds.map((p) => [p.ref, beaconLength(p.length, px, room.get(p.ref)!) / p.length])),
      named: contactLabelsShown(Math.round(px * MM_PER_CELL * 1e8) / 1e8),
    }
  })
  const lastMove = frames.findLastIndex((frame, i) => i > 0 && frame.scale !== frames[i - 1].scale)
  const sum = ({ opacity }: Frame) => Object.values(opacity).reduce((a, b) => a + b, 0)
  let off = { by: 0, at: "" }
  let jump = { by: 0, at: "" }
  let late = 0
  let lens = 0
  const count = new Map<boolean, number>()
  let misnamed = 0
  for (let i = 2; i < frames.length; i++) {
    const [now, before] = [frames[i], frames[i - 1]]
    const distance = (at: number) => Math.max(...Object.entries(now.opacity).map(([ref, shown]) => Math.abs(shown - (model[at].opacity.get(ref) ?? 1))))
    const lag = Math.min(distance(i), distance(i - 1))
    if (lag > off.by) off = { by: lag, at: `${(now.scale * 100).toFixed(0)} %` }
    lens = Math.max(lens, Math.min(...[i, i - 1].map((at) => Math.max(0, ...Object.entries(now.lens).map(([ref, shown]) => Math.abs(shown - model[at].lens.get(ref)!))))))
    for (const [ref, shown] of Object.entries(now.opacity)) {
      const change = Math.abs(shown - before.opacity[ref])
      const values = [i - 2, i - 1, i].map((at) => model[at].opacity.get(ref) ?? 1)
      const extra = change - (Math.max(...values) - Math.min(...values))
      if (extra > jump.by) jump = { by: extra, at: `${ref} at ${(now.scale * 100).toFixed(0)} %` }
      if (i > lastMove + 1) late = Math.max(late, change)
    }
    if (model[i].named === model[i - 1].named) {
      const expected = count.get(model[i].named)
      if (expected === undefined) count.set(model[i].named, now.names)
      else if (expected !== now.names) misnamed++
    }
  }
  const end = frames.at(-1)!
  const landed = frames[Math.min(lastMove + 1, frames.length - 1)]
  const steps = frames.slice(1, lastMove + 1).map((frame, i) => frame.at - frames[i].at).sort((a, b) => a - b)
  const p95 = steps[Math.floor(steps.length * 0.95)]
  const sums = frames.slice(0, lastMove + 1).map(sum)
  const values = new Set(sums.map((value) => value.toFixed(1))).size
  const expected = new Set(model.slice(0, lastMove + 1).map(({ opacity }) => [...opacity.values()].reduce((a, b) => a + b, 0).toFixed(1))).size
  const travel = `${sum(frames[0]).toFixed(1)} → ${sum(end).toFixed(1)} over ${lastMove} frames, ${values} values of ${expected} in the model`
  check(`${name} fades along the way`, values >= expected * 0.8 && Math.abs(sum(frames[0]) - sum(end)) > 1, travel)
  check(`${name} follows the shown scale within a frame`, off.by <= EPSILON, `worst ${off.by.toFixed(3)} ${off.at}`)
  check(`${name} lamps follow it too`, lens <= EPSILON, `worst ${lens.toFixed(3)}`)
  check(`${name} pin names switch on their own frame`, misnamed === 0, `${misnamed} frames off, ${[...count.values()].join(" / ")} names`)
  check(`${name} no frame outruns the model`, jump.by <= EPSILON, `worst ${jump.by.toFixed(3)} ${jump.at}`)
  check(`${name} rests when the scale does`, late <= EPSILON && landed.tiers === end.tiers && landed.names === end.names, `opacity ${late.toFixed(3)}, tiers ${landed.tiers === end.tiers ? "same" : "changed"}, names ${landed.names} → ${end.names}`)
  const longest = frames.slice(1, lastMove + 1).map((frame, i) => ({ ms: frame.at - frames[i].at, scale: frame.scale }))
    .sort((a, b) => b.ms - a.ms).slice(0, 3).map(({ ms, scale }) => `${ms.toFixed(1)} ms at ${(scale * 100).toFixed(0)} %`).join(", ")
  if (p95Limit) check(`${name} frame time`, p95 <= p95Limit, `p95 ${p95.toFixed(1)} ms, median ${steps[Math.floor(steps.length / 2)].toFixed(1)} ms, longest ${longest}`)
}

async function openField(page: Page, ids: string[]) {
  await page.goto(FIELD, { waitUntil: "domcontentloaded" })
  await page.waitForSelector("[data-slot=dot-field-viewport]")
  await page.waitForFunction(() => !document.title.startsWith("εmul"), undefined, { timeout: 15_000 })
  const schematic = { objects: ids.map((def, i) => ({ id: "ABCDEF"[i], def, x: (i % 3) * BOARD_PITCH.x + 20 * GRID, y: Math.floor(i / 3) * BOARD_PITCH.y + 20 * GRID, rotation: 0, props: { ref: "ABCDEF"[i] } })), wires: [], parts: {} } as unknown as Schematic
  await page.setInputFiles("input[type=file]", { name: "fade.emul", mimeType: "application/octet-stream", buffer: Buffer.from(JSON.stringify({ format: "emul-project", version: 1, name: "fade", schematic: stamped(schematic) })) })
  await page.waitForFunction(() => document.title.startsWith("fade "), undefined, { timeout: 60_000 })
  await page.waitForTimeout(2000)
}

const browser = await chromium.launch({ executablePath: chromiumExecutable() })
for (const theme of ["light", "dark"] as const) for (const { id, story, p95 } of boards) {
  const scenes: (Scene & { open: (page: Page) => Promise<void>; control: boolean })[] = [
    { name: "field", root: "[data-body=A]", view: "[data-slot=dot-field-content]", pxPerScale: GRID / MM_PER_CELL, open: (page) => openField(page, [id]), control: true },
  ]
  if (STORYBOOK) scenes.push({
    name: "Storybook", root: "[data-board-view]", view: "[data-board-view]", pxPerScale: 1, control: false,
    open: async (page) => {
      await page.goto(`${STORYBOOK}iframe.html?viewMode=story&id=field-assemblies-boardassembly--${story}&globals=theme:${theme}`)
      await page.waitForSelector("[data-board-view]")
      await page.waitForTimeout(2000)
    },
  })
  for (const scene of scenes) {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, colorScheme: theme })
    await page.addInitScript("globalThis.__name = (f) => f")
    page.on("pageerror", (error) => check(`${scene.name} ${id} page error`, false, error.message))
    await scene.open(page)
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark")
    const box = (await page.locator(scene.root === "[data-body=A]" ? "[data-body=A] [data-slot=component]" : scene.root).first().boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    if (scene.control) await page.keyboard.down("Control")
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 100)
      await page.waitForTimeout(NOTCH_MS)
    }
    await page.waitForTimeout(QUIET_MS)
    for (let run = 0; run < REPEATS; run++) for (const [label, direction] of [["in", -1], ["out", 1]] as const) {
      await record(page, scene)
      await gesture(page, direction)
      const name = `${scene.name} ${id} ${theme} zoom ${label}`
      const frames = await recorded(page)
      const peak = peakOf(frames)
      if (peak) peaks.set(name, [...peaks.get(name) ?? [], peak])
      judge(name, id, frames, scene.pxPerScale, scene.name === "field" ? p95 : undefined)
      if (scene.name === "field" && run === REPEATS - 1) judgePeak(name, p95)
    }
    await page.close()
  }
}
for (const theme of ["light", "dark"] as const) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, colorScheme: theme })
  await page.addInitScript("globalThis.__name = (f) => f")
  page.on("pageerror", (error) => check("several boards page error", false, error.message))
  await openField(page, several)
  await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark")
  const boxes = () => page.evaluate(() => [...document.querySelectorAll("[data-body] [data-slot=component]")].map((node) => {
    const { left, top, right, bottom } = node.getBoundingClientRect()
    return { left, top, right, bottom }
  }))
  const inView = async () => (await boxes()).filter(({ left, top, right, bottom }) => left >= 0 && top >= 0 && right <= 1500 && bottom <= 1000).length
  await page.mouse.move(750, 500)
  await page.keyboard.down("Control")
  for (let i = 0; i < 20 && (await inView()) < several.length; i++) {
    await page.mouse.wheel(0, 100)
    await page.waitForTimeout(400)
  }
  check(`several boards ${theme} start on screen`, (await inView()) === several.length, `${await inView()} of ${several.length}`)
  for (const [at, id] of [[0, "nucleo-f429zi"], [1, "open746i-c"]] as const) {
    const root = `[data-body=${"ABCDEF"[at]}]`
    const box = (await page.locator(`${root} [data-slot=component]`).boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const scene = { name: "several", root, view: "[data-slot=dot-field-content]", pxPerScale: GRID / MM_PER_CELL }
    for (let run = 0; run < REPEATS; run++) for (const [label, direction] of [["in", -1], ["out", 1]] as const) {
      await record(page, scene)
      await gesture(page, direction)
      const name = `several boards at ${id} ${theme} zoom ${label}`
      const frames = await recorded(page)
      const peak = peakOf(frames)
      if (peak) peaks.set(name, [...peaks.get(name) ?? [], peak])
      judge(name, id, frames, scene.pxPerScale, 51)
      if (run === REPEATS - 1) judgePeak(name, 51)
    }
  }
  await page.close()
}
await browser.close()
console.log(failed ? `${failed} checks failed` : "all checks passed")
process.exit(failed ? 1 : 0)
