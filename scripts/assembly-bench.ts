import { chromium } from "playwright"
import { openPage, visit } from "../tests/storybook/library.ts"

const browser = await chromium.launch()
try {
  const page = await openPage(browser,{ viewport:{ width:1320,height:900 } })
  await page.addInitScript("globalThis.__name = (f) => f")
  for (const slug of ["open-746-i-c","nucleo-f-429-zi","stm-32-f-4-discovery","arduino-uno"]) {
    const root = await visit(page,"field-assemblies-boardassembly--"+slug)
    await root.locator("[data-board-view]").waitFor()
    const field = root.locator("svg[data-zoom]")
    const result = await field.evaluate(async element => {
      if (document.hidden) throw Error("The benchmark requires a visible page")
      const svg = element as SVGSVGElement
      const view = svg.querySelector<SVGGElement>("[data-board-view]")!
      const box = svg.getBoundingClientRect()
      const clientX = Math.round(box.x+box.width*.45)
      const clientY = Math.round(box.y+box.height*.55)
      const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve))
      const wheel = (deltaY: number) => svg.dispatchEvent(new WheelEvent("wheel",{ clientX,clientY,deltaY,cancelable:true }))
      const scale = () => Number(view.getAttribute("transform")!.split("scale(")[1].slice(0,-1))
      const start = scale()
      const frames: number[] = []
      let changes = 0
      let edits = 0
      const observer = new MutationObserver(records => {
        for (const change of records) {
          if (change.target === view && change.attributeName === "transform") changes++
          else edits++
        }
      })
      const run = async (steps: number) => {
        let last = await frame()
        for (let i=0; i<steps; i++) {
          wheel(-15)
          const next = await frame()
          frames.push(next-last)
          last = next
        }
        const during = scale()/start
        await new Promise(resolve => setTimeout(resolve,320))
        const end = scale()/start
        svg.dispatchEvent(new KeyboardEvent("keydown",{ key:"0",bubbles:true }))
        await frame()
        await frame()
        return { during,end }
      }
      await run(12)
      frames.length = 0
      observer.observe(view,{ subtree:true,attributes:true,childList:true })
      const steps = 48
      const { during,end } = await run(steps)
      observer.disconnect()
      const sorted = frames.toSorted((a,b) => a-b)
      const percentile = (p: number) => +sorted[Math.ceil(p*steps)-1].toFixed(1)
      return { nodes:view.querySelectorAll("*").length,steps,changes,edits,p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),
        slow:frames.filter(t => t>34).length, during:+during.toFixed(3),end:+end.toFixed(3) }
    })
    const box = (await field.boundingBox())!
    await page.mouse.move(box.x+8,box.y+8)
    await page.mouse.down()
    const pan = await field.evaluate(async element => {
      const view = element.querySelector<SVGGElement>("[data-board-view]")!
      const start = view.getScreenCTM()!.e
      const box = element.getBoundingClientRect()
      const frames = []
      let last = await new Promise<number>(resolve => requestAnimationFrame(resolve))
      let edits = 0
      const observer = new MutationObserver(records => {
        edits += records.filter(record => record.target !== view).length
      })
      observer.observe(view,{ subtree:true,attributes:true,childList:true })
      for (let i=1; i<=48; i++) {
        element.dispatchEvent(new PointerEvent("pointermove",{ pointerId:1,clientX:box.x+8+i*2,clientY:box.y+8+i,buttons:1,isPrimary:true,bubbles:true }))
        const time = await new Promise<number>(resolve => requestAnimationFrame(resolve))
        frames.push(time-last)
        last = time
      }
      observer.disconnect()
      const sorted = frames.toSorted((a,b) => a-b)
      return { p95:+sorted[45].toFixed(1),p99:+sorted[47].toFixed(1),edits,dx:Math.round(view.getScreenCTM()!.e-start) }
    })
    await page.mouse.up()
    console.log(slug,JSON.stringify({ ...result,pan }))
    if (pan.edits || pan.dx !== 96) process.exitCode = 1
    if (result.during < 2 || Math.abs(result.end-Math.exp(.0018*15*result.steps)) > .005) process.exitCode = 1
  }
} finally {
  await browser.close()
}
