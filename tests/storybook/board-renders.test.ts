import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { byModel } from "../../src/schematic/boards/layouts"
import { openPage, visit } from "./library"

type Fiber = { flags: number; child: Fiber | null; sibling: Fiber | null; alternate: Fiber | null; memoizedProps: Record<string,unknown> | null }
type Host = { root?: { current: Fiber }; drawings: Map<string,string>; redraws: number; needless: string[]; __REACT_DEVTOOLS_GLOBAL_HOOK__: object }

let browser: Browser
let page: Page

function watchRenders() {
  const host = window as unknown as Host
  host.drawings = new Map()
  host.redraws = 0
  host.needless = []
  const drawingOf = (ref: string) => document.querySelector(`[data-board-view] [data-ref="${ref}"]`)?.innerHTML ?? ""
  const refOf = (fiber: Fiber) => {
    const props = fiber.memoizedProps
    return props?.source && "rotation" in props ? (props.part as { ref?: string } | undefined)?.ref : undefined
  }
  const drawn = (now: Fiber, before: Fiber, refs: Set<string>) => {
    const ref = refOf(now)
    if (now.flags & 1 && ref) refs.add(ref)
    if (now.child === before.child) return
    for (let child = now.child; child; child = child.sibling) if (child.alternate) drawn(child,child.alternate,refs)
  }
  host.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,renderers: new Map(),inject: () => 1,onCommitFiberUnmount() {},onPostCommitFiberRoot() {},
    onCommitFiberRoot(_: number,root: { current: Fiber }) {
      const { current } = root
      const refs = new Set<string>()
      if (current.alternate) drawn(current,current.alternate,refs)
      if (refs.size) host.root = root
      const zoom = document.querySelector<HTMLElement>("[data-zoom]")?.dataset.zoom
      for (const ref of refs) {
        const drawing = drawingOf(ref)
        if (host.drawings.get(ref) === drawing) host.needless.push(ref+" at "+zoom+" %")
        host.drawings.set(ref,drawing)
      }
      host.redraws += refs.size
    },
  }
}

const startWatching = (planted?: string) => page.evaluate(ref => {
  const host = window as unknown as Host
  host.drawings = new Map([...document.querySelectorAll("[data-board-view] [data-ref]")].map(node => [node.getAttribute("data-ref")!,node.innerHTML]))
  host.redraws = 0
  host.needless = []
  const pending = ref ? [host.root!.current] : []
  for (let fiber = pending.pop(); fiber; fiber = pending.pop()) {
    const props = fiber.memoizedProps
    if (props?.source && "tier" in props && (props.part as { ref?: string } | undefined)?.ref === ref) fiber.memoizedProps = { ...props,tier: "planted" }
    for (const next of [fiber.child,fiber.sibling]) if (next) pending.push(next)
  }
},planted)

const watched = () => page.evaluate(() => {
  const { redraws,needless } = window as unknown as Host
  return { redraws,needless }
})

async function open(slug: string) {
  const root = await visit(page,"field-assemblies-boardassembly--"+slug)
  await root.locator("[data-pcb]").first().waitFor()
  const box = (await root.locator("[data-zoom]").boundingBox())!
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
}

async function zoom(ticks: number, delta: number) {
  await page.keyboard.down("Control")
  try {
    for (let tick = 0; tick < ticks; tick++) {
      await page.mouse.wheel(0,delta)
      await page.waitForTimeout(16)
    }
  } finally {
    await page.keyboard.up("Control")
  }
  await page.locator("[data-board-view][data-view-moving]").waitFor({ state: "detached" })
}

beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser,{ viewport: { width: 1320,height: 900 } })
  await page.addInitScript(watchRenders)
})
afterAll(async () => browser?.close())

const WATCHED_ZOOM_LIMIT_MS = 90_000

const stories = { "nucleo-f-429-zi": "nucleo-f429zi","nucleo-l-476-rg": "nucleo-l476rg","open-746-i-c": "open746i-c","stm-32-f-4-discovery": "stm32f4-discovery","netduino-plus-2": "netduino-plus-2" }

for (const [slug,id] of Object.entries(stories)) it(id+" redraws a part only when its drawing changes", async () => {
  await open(slug)
  for (const [way,delta] of [["in",-3.6],["out",3.6]] as const) {
    await startWatching()
    await zoom(80,delta)
    const { redraws,needless } = await watched()
    expect(redraws,way).toBeGreaterThan(20)
    expect.soft([...new Set(needless)],way).toEqual([])
  }
},WATCHED_ZOOM_LIMIT_MS)

it("a planted needless redraw is caught", async () => {
  await open("nucleo-f-429-zi")
  await zoom(10,-20)
  const { parts } = byModel.get("nucleo-f429zi")!
  const planted = parts.find(p => p.kind === "IcPackage")!.ref
  await startWatching(planted)
  await zoom(1,-20)
  expect((await watched()).needless.map(fault => fault.split(" ")[0])).toEqual([planted])
})
