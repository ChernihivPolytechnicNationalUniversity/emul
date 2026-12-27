import { chromium, type Browser, type Locator, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { byModel } from "../../src/schematic/boards/layouts"
import { assemblyHeader, sourceFor } from "../../src/schematic/boards/model"
import { choose, inkOf, openPage, visit } from "./library"

let browser: Browser
let page: Page
const prefix = "field-assemblies-boardassembly--"
const stories = {
  "nodemcu-devkit": "nodemcu-devkit", "nodemcu-v-3": "nodemcu-v3", "d-1-mini": "d1-mini", "d-1-r-1": "d1-r1", "d-1-r-2": "d1-r2",
  "arduino-uno": "arduino-uno", "arduino-nano": "arduino-nano", "weact-blackpill": "weact-blackpill-f411",
  "nucleo-f-429-zi": "nucleo-f429zi", "nucleo-l-476-rg": "nucleo-l476rg", "stm-32-f-4-discovery": "stm32f4-discovery",
  "olimex-stm-32-h-405": "olimex-stm32-h405", "netduino-plus-2": "netduino-plus-2", "open-746-i-c": "open746i-c",
}

const framedHeaders: Record<string,string[]> = { "open746i-c": ["base:CN2","base:CN3"], "nucleo-l476rg": ["CN6","CN8"] }
const captions: Record<string,string[]> = {
  "nodemcu-devkit": [], "nodemcu-v3": [], "d1-mini": [], "d1-r1": [], "d1-r2": [],
  "arduino-uno": ["ICSP"],
  "arduino-nano": [],
  "weact-blackpill-f411": [],
  "nucleo-f429zi": [],
  "nucleo-l476rg": ["POWER","AIN"],
  "stm32f4-discovery": ["P1","P2"],
  "olimex-stm32-h405": ["JTAG"],
  "netduino-plus-2": ["Digital I/O","Analog In","Power"],
  "open746i-c": ["SPI","USART3","QUADSPI","I2C","I2S","SDMMC","CAN1","CAN2","SAI1","ULPI","ETH","8BIT FMC","DCMI","POWER","AIN","ICSP"],
}

declare global {
  interface Window {
    pinchBoard(viewport: HTMLElement, percent: number, x: number, y: number): Promise<void>
  }
}

function installPinch() {
  window.pinchBoard = async (viewport,percent,x,y) => {
    const previous = Number(viewport.dataset.zoom)
    const gesture = (type: string, distance: number) => {
      for (const side of [-1,1]) viewport.dispatchEvent(new PointerEvent(type,{
        pointerId:side+2,pointerType:"touch",isPrimary:side === -1,clientX:x+side*distance,clientY:y,bubbles:true,
      }))
    }
    gesture("pointerdown",percent === 10 ? 800 : previous)
    gesture("pointermove",percent)
    gesture("pointerup",percent)
    for (let frame = 0; frame < 60 && Number(viewport.dataset.zoom) !== percent; frame++) await new Promise(requestAnimationFrame)
    if (Number(viewport.dataset.zoom) !== percent) throw Error("missed "+percent)
    await new Promise(requestAnimationFrame)
  }
}

beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser, { viewport: { width: 1320, height: 900 }, hasTouch: true })
  await page.addInitScript(installPinch)
})
afterAll(async () => browser?.close())

async function show(slug: string, theme = "light") {
  const root = await visit(page,prefix+slug,theme)
  await root.locator("[data-pcb]").first().waitFor()
  return root
}

async function center(target: Locator) {
  return target.evaluate(n => {
    const m = (n as SVGGraphicsElement).getScreenCTM()!
    return { x: m.e, y: m.f, px: Math.hypot(m.a,m.b) }
  })
}

const view = () => page.locator("[data-board-view]").evaluate(node => getComputedStyle(node).transform)
const selected = () => page.locator("[data-assembly] [data-def]").evaluate(node => node.getAttribute("data-selected") === "true")

async function expectMarkerAt(root: Locator, pin: string, placement: Locator) {
  const marker = root.locator(`[data-object][data-pin="${pin}"] [data-marker]`)
  expect(await marker.count(),pin).toBe(1)
  const box = (await marker.boundingBox())!
  const point = await center(placement)
  expect(box.x+box.width/2,pin).toBeCloseTo(point.x,1)
  expect(box.y+box.height/2,pin).toBeCloseTo(point.y,1)
}

const links = ["ZeroOhmLink","ZeroOhmSelector","SolderBridge"]
const controls = [...links,"PushButton","SlideSwitch","SmdLed","UsbConnector","DcConnector","Joystick"]

for (const [slug,id] of Object.entries(stories)) {
  it(id+" gives every control in the layout an operable target in both detail modes", async () => {
    const root = await show(slug)
    const board = byModel.get(id)!
    const expected = board.parts.map(p => {
      const count = p.kind === "Jumper" ? p.links.length : Number(controls.includes(p.kind))
      return [p.ref,count]
    }).sort()
    for (const mode of ["Focus","All parts"]) {
      await root.getByRole("combobox",{ name:"Detail" }).selectOption(mode)
      const viewport = root.locator(`[data-detail="${mode}"]`)
      const actual = await viewport.locator("[data-ref]").evaluateAll(nodes => nodes.map(n => [
        n.getAttribute("data-ref"),n.querySelectorAll(':is([role=button],[role=switch],[role=slider],.joystick)[tabindex="0"]').length,
      ]).sort())
      expect.soft(actual,mode+" control counts by reference").toEqual(expected)
      expect(await viewport.locator("[data-object][data-pin]:is([tabindex],[role=button],[aria-pressed])").count()).toBe(0)
    }
  })

  it(id + " renders one matching library component per placement in All parts", async () => {
    const root = await show(slug)
    await root.getByRole("combobox",{ name:"Detail" }).selectOption("All parts")
    await root.locator('[data-detail="All parts"]').waitFor()
    const rows = await root.locator("[data-ref]").evaluateAll(items => {
      const markers: Record<string,string> = {
        RadioModule:"[data-radio-module]",PrintedAntenna:"[data-printed-antenna]",
        Pin:"text",PinHeader:"svg[data-header]",TemporaryRibbon:"[data-ribbon]",SmdLed:"[data-led]",
        IcPackage:"[data-ic-package]",PushButton:"[data-push-button]",Jumper:"[data-jumper]",Joystick:".joystick",
        SlideSwitch:"[data-slide-switch]",SolderBridge:"[data-solder-bridge]",ZeroOhmLink:"[data-zero-ohm-link]",
        ZeroOhmSelector:"[data-zero-ohm-selector]",UsbConnector:"[data-usb]",DcConnector:"[data-dc]",EthernetConnector:"[data-ethernet]",
      }
      return items.map(item => {
        const kind = item.getAttribute("data-part")!
        const selector = markers[kind] ?? `[data-mounted-part="${kind}"]`
        return [item.getAttribute("data-ref"),kind,item.querySelectorAll(selector).length]
      })
    })
    const layout = byModel.get(id)!
    expect(rows.sort()).toEqual(layout.parts.map(p => [p.ref,p.kind,1]).sort())
    for (const part of layout.parts) if (part.kind === "Pin") {
      await expectMarkerAt(root,part.bind,root.locator(`[data-ref="${part.ref}"]`))
    }
    expect(await root.locator("[data-board-view] :is(script,foreignObject,image,use,style,canvas)").count()).toBe(0)
    expect(await root.locator("[data-pcb]").count()).toBe(layout.daughter ? 2 : 1)
    expect(await root.locator("[data-reserved] [data-soon]").count()).toBe(layout.soon.length)
    expect(await root.locator("[data-table]:not(svg[data-header] *)").count()).toBe(0)
    expect(await root.locator("[data-assembly] text").evaluateAll(nodes => nodes.filter(n => getComputedStyle(n).pointerEvents !== "none").map(n => n.textContent)),
      "lettering never takes a press from the control under it").toEqual([])
  })

  it(id + " fits every cable, keeps pin labels inside the PCB and exposes only the reviewed contacts", async () => {
    const root = await show(slug)
    const board = byModel.get(id)!
    const source = sourceFor(id)
    const complete = await root.locator("[data-assembly]").getAttribute("data-assembly")
    expect(complete).toBe(id)
    expect(await root.locator("[data-ref]").count()).toBe(board.parts.length)
    expect(await root.locator("[data-soon]").count()).toBe(board.soon.length)
    const singles = source.pins.filter(pin => pin.id === "BOOT0" || (id !== "open746i-c" && pin.id.startsWith("VCP-")))
    expect((await root.locator("[data-part=Pin] text").allTextContents()).sort()).toEqual(singles.map(p => p.label || p.id).sort())
    expect(await root.locator("[data-reserved] :is([data-pin],[tabindex],[role=button])").count()).toBe(0)
    expect(await root.locator("[data-header-name]").allTextContents()).toEqual(captions[id])
    expect(await root.locator("[data-bracket]").evaluateAll(nodes => nodes.map(n => n.closest("[data-ref]")?.getAttribute("data-ref"))))
      .toEqual(framedHeaders[id] ?? [])
    const banks = board.parts.flatMap(p => p.kind === "PinHeader" || p.kind === "TemporaryRibbon" ? assemblyHeader(source,p).rows.flat().map(pin => pin.id) : [])
    const expected = [...banks,...singles.map(pin => pin.id)].sort()
    for (let step = 0; step < 2; step++) {
      const result = await root.evaluate((node, fit) => {
        const host = node.querySelector("[data-zoom]")!.getBoundingClientRect()
        const board = node.querySelector("[data-pcb]")!.getBoundingClientRect()
        const inside = (box: DOMRect,r: DOMRect) => r.left >= box.left-1 && r.top >= box.top-1 && r.right <= box.right+1 && r.bottom <= box.bottom+1
        const labels = Array.from(node.querySelectorAll("[data-header] text"))
        const pins = Array.from(node.querySelectorAll("[data-object][data-pin]"))
        return {
          clipped: fit && (!inside(host,node.querySelector("[data-face]")!.getBoundingClientRect()) ||
            pins.some(pin => !inside(host,pin.querySelector("[data-marker]")!.getBoundingClientRect()))),
          outside: labels.filter(n => !inside(board,window.inkBox(n))).map(n => n.textContent),
          contacts: pins.map(n => n.getAttribute("data-pin")).sort(),
          hidden: fit ? pins.filter(n => {
            const r = n.querySelector("[data-marker]")!.getBoundingClientRect()
            return !n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
          }).map(n => n.getAttribute("data-pin")) : [],
        }
      },step === 0)
      expect.soft(result.clipped,"Fit includes connectors").toBe(false)
      expect.soft(result.outside,"Pin names").toEqual([])
      expect.soft(result.contacts).toEqual(expected)
      expect.soft(result.hidden,"Blocked contacts").toEqual([])
      if (!step) await root.getByRole("button",{ name: "Zoom in" }).click()
    }
  })

  it(id + " keeps control gestures separate from panning and changes detail in both directions", async () => {
    const root = await show(slug,"dark")
    const original = await view()
    for (const button of await root.locator("[data-push-button]").all()) {
      const { x,y } = await center(button)
      await page.mouse.move(x,y)
      await page.mouse.down()
      await expect.poll(() => button.getAttribute("aria-pressed")).toBe("true")
      await page.mouse.move(x+30,y+30)
      await page.mouse.up()
      await expect.poll(() => button.getAttribute("aria-pressed")).toBe("false")
    }
    for (const target of await root.locator("[data-usb],[data-dc],[data-part=SmdLed] [role=button],[data-slide-switch][role=switch]").all()) {
      const { x,y } = await center(target.locator("xpath=ancestor::*[@data-ref][1]"))
      const attr = await target.getAttribute("role") === "switch" ? "aria-checked" : "aria-pressed"
      const initial = await target.getAttribute(attr)
      await page.mouse.click(x,y)
      await expect.poll(() => target.getAttribute(attr)).toBe(initial === "true" ? "false" : "true")
      await page.mouse.click(x,y)
      await expect.poll(() => target.getAttribute(attr)).toBe(initial)
    }
    for (const target of await root.locator("[data-slide-switch][role=slider]").all()) {
      const { x,y } = await center(target.locator("xpath=ancestor::*[@data-ref][1]"))
      const initial = await target.getAttribute("aria-valuenow")
      expect(initial).not.toBe("2")
      await page.mouse.click(x,y)
      await expect.poll(() => target.getAttribute("aria-valuenow")).toBe("2")
      await target.press(initial === "3" ? "End" : "Home")
      await expect.poll(() => target.getAttribute("aria-valuenow")).toBe(initial)
    }
    expect(await view()).toBe(original)
    expect(await selected()).toBe(false)
    const visiblePins = await root.locator("[data-object][data-pin]").count()
    const canvas = root.locator("[data-zoom]")
    await canvas.focus()
    await page.mouse.move(500,400)
    const wheel = (direction: number) => canvas.evaluate((node,sign) => {
      for (let i = 0; i < 25; i++) node.dispatchEvent(new WheelEvent("wheel",{ clientX:500,clientY:400,deltaY:100*sign,ctrlKey:true,cancelable:true }))
    },direction)
    await wheel(1)
    await expect.poll(() => canvas.getAttribute("data-zoom")).toBe("10")
    expect(await root.locator("[data-push-button][data-tier=silhouette]").count()).toBeGreaterThan(0)
    expect(await root.locator("[data-part=PinHeader] text,[data-part=Pin] text,[data-part=SmdLed] text").count()).toBe(0)
    expect(await root.locator("[data-slot=pins] [data-object]").count()).toBe(0)
    expect(visiblePins).toBeGreaterThan(0)
    expect(await root.locator("[data-pins] path").evaluateAll(paths =>
      paths.reduce((count,path) => count+path.getAttribute("d")!.split("M").length-1,0))).toBe(visiblePins)
    await wheel(-1)
    await expect.poll(() => canvas.getAttribute("data-zoom")).toBe("800")
    expect(await root.locator("[data-push-button][data-tier=full]").count()).toBeGreaterThan(0)
    expect(await root.locator("[data-header-name]").allTextContents()).toEqual(captions[id])
    await page.keyboard.press("0")
    await expect.poll(view).toBe(original)
  }, 90_000)
}

for (const [slug,id] of Object.entries(stories)) {
  const parts = byModel.get(id)!.parts.filter(p => links.includes(p.kind))
  if (!parts.length) continue
  it(id+" toggles every fixed link independently by pointer, keyboard and touch", async () => {
    const root = await show(slug)
    const initialView = await view()
    const states = () => root.locator("[data-ref] [data-pair]").evaluateAll(nodes => Object.fromEntries(nodes.map(n =>
      [n.closest("[data-ref]")!.getAttribute("data-ref")!,n.getAttribute("data-pair")])))
    const initial = await states()
    expect(Object.keys(initial).sort()).toEqual(parts.map(p => p.ref).sort())
    for (const part of parts) {
      const target = root.locator(`[data-ref="${part.ref}"] [data-pair]`)
      const { x,y } = await center(target)
      const pair = initial[part.ref]
      const three = part.kind === "ZeroOhmSelector" || part.kind === "SolderBridge" && part.pads === 3
      const [off,on] = three ? ["1-2","2-3"] : ["open","1-2"]
      if ("active" in part) expect(pair,part.ref).toBe(part.active ? on : off)
      const changed = { ...initial,[part.ref]:pair === on ? off : on }
      await page.mouse.click(x,y)
      expect(await states(),part.ref+" click").toEqual(changed)
      expect(await target.getAttribute("aria-pressed")).toBe(String(changed[part.ref] === on))
      await page.keyboard.press("Space")
      expect(await states(),part.ref+" Space").toEqual(initial)
      await page.keyboard.press("Enter")
      expect(await states(),part.ref+" Enter").toEqual(changed)
      await page.touchscreen.tap(x,y)
      expect(await states(),part.ref+" tap").toEqual(initial)
    }
    const first = root.locator(`[data-ref="${parts[0].ref}"] [data-pair]`)
    await first.press("Enter")
    const changed = await states()
    expect(changed).not.toEqual(initial)
    await root.getByRole("combobox",{ name:"Detail" }).selectOption("All parts")
    for (const angle of [90,180,270,0]) {
      await root.getByRole("button",{ name:"Rotate clockwise" }).click()
      await root.locator(`[data-rotation="${angle}"]`).waitFor()
      const blocked = await root.locator("[data-pair]").evaluateAll(nodes => nodes.flatMap(n => {
        const box = n.querySelector('[data-feature="case"]')!.getBoundingClientRect()
        const points = [.1,.5,.9]
        const owns = (x: number,y: number) => n.contains(document.elementFromPoint(box.left+box.width*x,box.top+box.height*y))
        return points.every(x => points.every(y => owns(x,y))) ? [] : [n.closest("[data-ref]")!.getAttribute("data-ref")]
      }))
      expect.soft(blocked,id+" copper lands at "+angle+"°").toEqual([])
    }
    await root.getByRole("button",{ name: "Zoom in" }).click()
    await root.getByRole("button",{ name: "Fit", exact: true }).click()
    await root.getByRole("combobox",{ name:"Detail" }).selectOption("Focus")
    expect(await states()).toEqual(changed)
    await first.press("Space")
    expect(await states()).toEqual(initial)
    expect(await selected()).toBe(false)
    await expect.poll(view).toBe(initialView)
  })
}

for (const theme of ["light","dark"]) it("board controls never paint a scaled browser outline in "+theme, async () => {
  for (const [slug,pins,selectors] of [
    ["nucleo-f-429-zi",["CN9-12","VCP-TX"],["[data-usb]","[data-ref=LD1] [role=button]"]],
    ["open-746-i-c",["P15-40"],["[data-dc]","[data-slide-switch]",".joystick","[data-push-button]"]],
  ] as const) {
    const root = await show(slug,theme)
    for (const id of pins) {
      const pin = root.locator(`[data-object][data-pin="${id}"]`)
      await pin.locator("[data-marker]").click()
      const style = await pin.evaluate(n => [n === document.activeElement,getComputedStyle(n).outlineStyle,getComputedStyle(n).boxShadow])
      expect.soft(style,id).toEqual([false,"none","none"])
      expect(await selected(),id).toBe(false)
    }
    for (const selector of selectors) {
      const target = root.locator(selector).first()
      const point = target.locator("[data-marker],[data-feature=case],[data-joystick-case]").first()
      const box = (await point.boundingBox())!
      await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
      const style = await target.evaluate(n => [n === document.activeElement,getComputedStyle(n).outlineStyle,getComputedStyle(n).boxShadow])
      expect.soft(style,selector).toEqual([true,"none","none"])
      const edge = () => point.evaluate(n => {
        const css = getComputedStyle(n)
        return [css.strokeWidth,css.vectorEffect,css.stroke]
      })
      const pointer = await edge()
      await page.keyboard.press("Space")
      const focused = await edge()
      expect.soft(focused.slice(0,2),selector).toEqual(["2px","non-scaling-stroke"])
      expect.soft(focused[2],selector).not.toBe("none")
      await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2)
      expect.soft(await edge(),selector+" after tap").toEqual(pointer)
    }
  }
})

const CHROME_SNAPS_A_TAP_TO_A_BUTTON_WITHIN_PX = 16
const aroundFinger = [0,5,CHROME_SNAPS_A_TAP_TO_A_BUTTON_WITHIN_PX].flatMap(r => [[r,0],[-r,0],[0,r],[0,-r],[r,r],[r,-r],[-r,r],[-r,-r]])

async function bareSpot(root: Locator) {
  return root.locator("[data-perimeter]").first().evaluate((node,aroundFinger) => {
    const plate = node as SVGPathElement
    const hit = plate.closest("[data-def]")!.querySelector("[data-hit]")!
    const { left,top,width,height } = plate.getBoundingClientRect()
    const inverse = plate.getScreenCTM()!.inverse()
    for (let row=3; row<57; row++) for (let column=3; column<57; column++) {
      const x = Math.round(left+width*column/60), y = Math.round(top+height*row/60)
      if (!plate.isPointInFill(new DOMPoint(x,y).matrixTransform(inverse))) continue
      if (aroundFinger.every(([dx,dy]) => document.elementFromPoint(x+dx,y+dy) === hit)) return { x,y }
    }
    throw Error("No bare board to press")
  },aroundFinger)
}

for (const [slug,id] of Object.entries(stories)) {
  it(id+" is selected by one press, released by the next, and keeps its selection through a drag", async () => {
    const root = await show(slug)
    const { x,y } = await bareSpot(root)
    const viewport = root.locator("[data-zoom]")
    const plates = root.locator("[data-slot=selection] [data-plate]")
    const presses = { mouse: () => page.mouse.click(x,y), touch: () => page.touchscreen.tap(x,y) }
    for (const [name,press] of Object.entries(presses)) for (const expected of [true,false,true,false]) {
      await press()
      await expect.poll(selected,{ message: name }).toBe(expected)
      expect(await plates.count(),name).toBe(expected ? 2 : 0)
    }
    await page.mouse.click(x,y)
    await expect.poll(selected).toBe(true)
    const face = root.locator("[data-face]")
    const before = await center(face)
    await viewport.focus()
    await page.mouse.move(x,y)
    await page.keyboard.down("Space")
    await page.mouse.down()
    await page.mouse.move(x+24,y+16)
    await page.mouse.up()
    await page.keyboard.up("Space")
    expect(await selected(),"after a drag").toBe(true)
    const after = await center(face)
    expect(after.x-before.x).toBeCloseTo(24)
    expect(after.y-before.y).toBeCloseTo(16)
    await page.mouse.click(x+24,y+16)
    await expect.poll(selected).toBe(false)
    await viewport.press("Space")
    await expect.poll(selected).toBe(true)
    await viewport.press("Escape")
    await expect.poll(selected).toBe(false)
    await viewport.press("Enter")
    await expect.poll(selected).toBe(true)
    await viewport.click({ position: { x: 8, y: 8 } })
    await expect.poll(selected).toBe(false)
  })
}

it("Nucleo selection leaves the four break slots and the five mounts unchanged", async () => {
  const root = await show("nucleo-f-429-zi")
  const rims = () => root.locator("[data-opening]").evaluateAll(nodes => nodes.map(n => n.outerHTML))
  const before = await rims()
  expect(before).toHaveLength(9)
  await root.locator("[data-zoom]").press("Space")
  await expect.poll(selected).toBe(true)
  expect(await rims()).toEqual(before)
  await root.getByRole("combobox",{ name:"Detail" }).selectOption("All parts")
  expect(await rims()).toEqual(before)
})

it("each mapped post is exposed only while its cap is off", async () => {
  const root = await show("open-746-i-c")
  const before = await view()
  for (const [i,id] of ["VBAT","VREF+","VCP-TX","VCP-RX","VCP-CTS","VCP-RTS"].entries()) {
    const ref = i < 2 ? "core:POWER JMP" : "base:JMP2."+(2*i-3)+"-"+(2*i-2)
    const jumper = root.locator(`[data-ref="${ref}"]`)
    const cap = jumper.getByRole("button",{name:i === 0 ? "Posts 1–3" : i === 1 ? "Posts 2–4" : "Posts 1–2"})
    const pin = root.locator(`[data-object][data-pin="${id}"]`)
    await cap.click()
    await expectMarkerAt(root,id,jumper.locator(`[data-post="${i < 2 ? i+3 : 2}"]`))
    await pin.locator("[data-marker]").click()
    expect(await selected()).toBe(false)
    expect(await cap.getAttribute("aria-pressed"),id).toBe("false")
    await cap.click()
    expect(await pin.count()).toBe(0)
    await cap.click()
    expect(await pin.locator("[data-marker]").count(),id).toBe(1)
    await cap.click()
  }
  expect(await selected()).toBe(false)
  expect(await view()).toBe(before)
})

for (const [slug,id] of Object.entries(stories)) {
  const jumpers = byModel.get(id)!.parts.filter(p => p.kind === "Jumper")
  if (!jumpers.length) continue
  it(id+" lets the user tap each cap and refit it without a board gesture", async () => {
    const root = await show(slug)
    const before = await view()
    for (const p of jumpers) {
      const bank = root.locator(`[data-ref="${p.ref}"]`)
      const caps = bank.getByRole("button",{ name:/^Posts / })
      expect(await caps.count(),p.ref).toBe(p.links.length)
      const fitted = () => caps.evaluateAll(nodes => nodes.map(n => n.getAttribute("aria-pressed") === "true"))
      const initial = await fitted()
      for (const [i,link] of p.links.entries()) {
        const cap = caps.nth(i)
        await cap.tap()
        const changed = await fitted()
        expect(changed[i],link).toBe(!initial[i])
        await cap.click()
        const left = await fitted()
        for (const [j,on] of initial.entries()) if (on && !left[j]) await caps.nth(j).click()
        expect(await fitted(),link).toEqual(initial)
      }
    }
    expect(await selected()).toBe(false)
    expect(await view()).toBe(before)
  })
}

it("Uno aligns the two lower captions and Open prints port names at the ends of the strips", async () => {
  const uno = await show("arduino-uno")
  const caption = (root: Locator, ref: string) => root.locator(`[data-ref="${ref}"] [data-header-name]`)
  const ink = uno.locator("[data-silk-role=legend]")
  expect(await ink.locator("text").allTextContents()).toEqual(["ARDUINO.CC","DIGITAL - PWM~","POWER","ANALOG IN"])
  expect(await ink.locator("path").count()).toBe(2)
  expect(await ink.locator('text[fill="var(--card)"]').count()).toBe(3)
  const grounds = uno.locator("[data-silk-role=contact]")
  expect(await grounds.locator("text").allTextContents()).toEqual(["GND","GND"])
  for (const plate of await grounds.all()) {
    const ids = (await plate.getAttribute("data-contacts"))!.split(" ")
    const xs = await Promise.all(ids.map(async id => {
      const marker = await uno.locator(`[data-pin="${id}"] [data-marker]`).boundingBox()
      return marker!.x+marker!.width/2
    }))
    const box = await plate.locator("path").boundingBox()
    expect(box!.x+box!.width/2).toBeCloseTo(xs.reduce((a,b) => a+b)/xs.length,1)
  }
  const power = await inkOf(ink.getByText("POWER",{ exact:true }))
  const analog = await inkOf(ink.getByText("ANALOG IN",{ exact:true }))
  expect(power.y).toBeCloseTo(analog.y,1)
  const open = await show("open-746-i-c")
  for (const ref of ["P1","P2","P3","P4","P5","P6","P7","P8","P9","P10","P11","P12","P13","CN5"]) {
    const name = await inkOf(caption(open,"base:"+ref))
    const strip = (await open.locator(`[data-ref="base:${ref}"] [data-header-body]`).boundingBox())!
    if (ref === "P5") expect(name.x+name.width,ref).toBeLessThan(strip.x)
    else if (["P3","P6","P10","P12","CN5"].includes(ref)) expect(name.x,ref).toBeGreaterThan(strip.x+strip.width)
    else expect(name.y,ref).toBeGreaterThan(strip.y+strip.height)
  }
  expect(await open.locator('[data-ref="base:P22–P24"] text').allTextContents()).toEqual(["3.3V","GND","5V"])
})

it("Olimex JTAG prints signals beside each contact and keeps the two pull-down notes", async () => {
  const root = await show("olimex-stm-32-h-405")
  const jtag = root.locator("[data-ref=JTAG]")
  expect(await jtag.locator("[data-table]").count()).toBe(0)
  expect(await jtag.locator("[data-pin] [data-secondary-label]").allTextContents()).toEqual(["10k→GND","10k→GND"])
  for (const id of ["JTAG-11","JTAG-17"]) {
    const target = jtag.locator(`[data-pin="${id}"]`)
    expect(await target.getAttribute("aria-label")).toContain(await target.locator("text").textContent())
  }
  const sides = await jtag.locator("[data-pin]").evaluateAll(nodes => nodes.map(n => {
    const pin = document.querySelector(`[data-object][data-pin="${n.getAttribute("data-pin")}"] [data-marker]`)!.getBoundingClientRect()
    const label = window.inkBox(n.querySelector("text")!)
    return Number(n.getAttribute("data-number")) % 2 ? label.right < pin.left : label.left > pin.right
  }))
  expect(sides).toEqual(Array(20).fill(true))
  const names = await jtag.locator('[data-pin] text[text-anchor="end"]').evaluateAll(nodes => nodes.map(n => window.inkLines(n as SVGTextElement)))
  const edge = names.find(([line]) => line.text === "TCK")![0]
  expect(names.flat().filter(line => Math.abs(line.right-edge.right) > .15*edge.size).map(line => line.text)).toEqual([])
  expect(names.filter(lines => lines.length > 1).map(lines => lines.map(line => line.text))).toEqual([["RTCK","10k→GND"],["NC","10k→GND"]])
  expect(await root.locator('[data-ref="EXT2"] [data-cell="EXT2-23"] text').allTextContents()).toEqual(["+5V","USB"])
})

it("field pan, keyboard and single-click movement restore the same view", async () => {
  const root = await show("arduino-uno")
  const chip = root.locator("[data-ref=ZU4]")
  const { x,y } = await center(chip)
  const start = await view()
  const viewport = root.locator("[data-zoom]")
  await viewport.focus()
  await page.mouse.move(x,y)
  await page.mouse.down({ button: "middle" })
  await page.mouse.move(x+32,y)
  await page.mouse.up({ button: "middle" })
  const moved = await view()
  expect((await center(chip)).x).toBeCloseTo(x+32)
  await viewport.press("ArrowLeft")
  await expect.poll(view).toBe(start)
  await page.mouse.wheel(-32,0)
  await expect.poll(view).toBe(moved)
  await page.keyboard.down("Space")
  await page.mouse.down()
  await page.mouse.move(x,y)
  await page.mouse.up()
  await page.keyboard.up("Space")
  await expect.poll(view).toBe(start)
  await root.getByRole("button",{ name: "Move right" }).click()
  await expect.poll(view).toBe(moved)
  await root.getByRole("button",{ name: "Fit", exact: true }).click()
  await expect.poll(view).toBe(start)
})

it("Docs exposes four board rotations and a reversible Focus comparison without losing device state", async () => {
  const root = await visit(page,prefix+"docs")
  const controls = root.locator(".field-controls")
  const preview = root.locator(".ref-preview")
  const angle = (n: number) => controls.getByRole("radio",{ name: String(n), exact: true })
  expect(await angle(90).count()).toBe(1)
  await controls.getByRole("combobox",{ name: "Board" }).selectOption({ label: "STM32F4 Discovery" })
  await preview.locator('[data-assembly=stm32f4-discovery]').waitFor()
  const zoom = controls.locator('input[name=zoom]')
  const cap = preview.locator('[data-part=ChipCapacitor]:not([opacity="0"]) [data-mounted-part]:visible')
  const led = preview.locator('[data-ref=LD2] [role=button]')
  const field = preview.locator('[data-zoom]')
  await zoom.fill("35")
  await expect.poll(() => field.getAttribute("data-zoom")).toBe("35")
  expect(await controls.getByRole("radio",{ name: "Focus" }).isChecked()).toBe(true)
  expect(await cap.count()).toBe(0)
  const shownAt = async (value: number) => {
    await zoom.fill(String(value))
    await expect.poll(() => field.getAttribute("data-zoom")).toBe(String(value))
    return cap.evaluateAll(nodes => nodes.map(n => n.closest("[data-ref]")!.getAttribute("data-ref")!).sort())
  }
  const steps = [40,60,80,100,140,200,300]
  const growing: string[][] = []
  for (const value of steps) growing.push(await shownAt(value))
  for (const [i,refs] of growing.entries()) if (i) expect(refs,"visible at "+steps[i]).toEqual(expect.arrayContaining(growing[i-1]))
  for (const [i,value] of [...steps.entries()].reverse()) expect(await shownAt(value),"on the way back to "+value).toEqual(growing[i])
  expect(await shownAt(35)).toEqual([])
  expect(await preview.locator('[data-object][data-pin]').count()).toBe(100)
  expect(await preview.locator('[data-part=SmdLed] [data-feature=label]').allTextContents()).toEqual(["LD2","LD3","LD4","LD5","LD6","LD7","LD8"])
  await led.press("Space")
  await choose(controls.getByRole("radio",{ name: "All parts" }))
  const count = byModel.get("stm32f4-discovery")!.parts.filter(p => p.kind === "ChipCapacitor").length
  await expect.poll(() => cap.count()).toBe(count)
  await choose(controls.getByRole("radio",{ name: "Focus" }))
  await expect.poll(() => cap.count()).toBe(0)
  await zoom.fill("300")
  await expect.poll(() => cap.count()).toBe(count)
  await zoom.fill("35")
  await expect.poll(() => cap.count()).toBe(0)
  for (const n of [90,180,270,0]) {
    await choose(angle(n))
    await expect.poll(() => field.getAttribute("data-rotation")).toBe(String(n))
    expect(await field.getAttribute("data-zoom")).toBe("35")
    expect(await led.getAttribute("aria-pressed")).toBe("true")
    expect(await led.getAttribute("data-lit")).not.toBeNull()
  }
  await field.press("r")
  await expect.poll(() => field.getAttribute("data-rotation")).toBe("90")
  await expect.poll(() => angle(90).isChecked()).toBe(true)
  await field.press("Shift+r")
  await expect.poll(() => field.getAttribute("data-rotation")).toBe("0")
  await expect.poll(() => angle(0).isChecked()).toBe(true)
})

for (const [slug,id] of Object.entries(stories)) {
  it(id+" rotates every contact and cable through four fitted views with readable labels", async () => {
    const root = await show(slug)
    const turn = root.getByRole("button",{ name: "Rotate clockwise" })
    expect(await turn.count()).toBe(1)
    const geometry = () => root.evaluate(node => {
      const box = node.querySelector("[data-face]")!.getBoundingClientRect()
      const host = node.querySelector("[data-zoom]")!.getBoundingClientRect()
      const pcb = node.querySelector("[data-pcb]")!.getBoundingClientRect()
      const inside = (a: DOMRect,b: DOMRect) => a.left >= b.left-1 && a.right <= b.right+1 && a.top >= b.top-1 && a.bottom <= b.bottom+1
      const labels = Array.from(node.querySelectorAll<SVGGraphicsElement>("[data-header] text,[data-soon] text"))
      const pins = Array.from(node.querySelectorAll("[data-object][data-pin]")).map(pin => {
        const r = pin.querySelector("[data-marker]")!.getBoundingClientRect()
        const x = r.left+r.width/2, y = r.top+r.height/2
        return { id: pin.getAttribute("data-pin"), x: (x-pcb.left)/pcb.width, y: (y-pcb.top)/pcb.height, hit: pin.contains(document.elementFromPoint(x,y)) }
      }).sort((a,b) => a.id!.localeCompare(b.id!))
      const markers = Array.from(node.querySelectorAll("[data-object] [data-marker]"))
      return { pins, fits: inside(box,host) && markers.every(marker => inside(marker.getBoundingClientRect(),host)),
        outside: labels.filter(n => !inside(window.inkBox(n),pcb)).map(n => n.textContent),
        inverted: labels.filter(n => n.getScreenCTM()!.a < -.001).map(n => n.textContent) }
    })
    const initial = await geometry()
    const original = await view()
    let before = initial.pins
    for (const n of [90,180,270,0]) {
      await turn.click()
      await expect.poll(() => root.locator("[data-zoom]").getAttribute("data-rotation")).toBe(String(n))
      const next = await geometry()
      expect.soft(next.fits,id+" "+n).toBe(true)
      expect.soft(next.outside,id+" labels").toEqual([])
      expect.soft(next.inverted,id+" upside down").toEqual([])
      expect.soft(next.pins.map(p => p.id)).toEqual(initial.pins.map(p => p.id))
      expect.soft(next.pins.filter((p,i) => !p.hit || Math.abs(p.x-1+before[i].y)>.001 || Math.abs(p.y-before[i].x)>.001),id+" "+n).toEqual([])
      before = next.pins
    }
    expect(await view()).toBe(original)
    await root.getByRole("button",{ name: "Rotate counterclockwise" }).click()
    await root.getByRole("button",{ name: "Zoom in" }).click()
    await root.getByRole("button",{ name: "Fit", exact: true }).click()
    expect(await root.locator("[data-zoom]").getAttribute("data-rotation")).toBe("270")
    await expect.poll(async () => (await geometry()).fits).toBe(true)
  })
}

it("Focus leaves Nucleo headers unchanged when a contact is pressed and Escape clears board selection", async () => {
  const root = await show("nucleo-f-429-zi")
  const viewport = root.locator("[data-zoom]")
  const pin = root.locator('[data-object][data-pin^="CN8-"]').first()
  const opacity = (ref: string) => root.locator("[data-ref="+ref+"]").evaluate(n => Number(getComputedStyle(n).opacity))
  const resting = await Promise.all(["CN8","CN7","U8","CN1","CN13","B1","LD1"].map(async ref => [ref,await opacity(ref)] as const))
  await pin.locator("[data-marker]").click()
  expect(await selected()).toBe(false)
  expect(await pin.getAttribute("aria-pressed")).toBeNull()
  for (const [ref,before] of resting) expect(await opacity(ref),ref).toBe(before)
  await viewport.press("Enter")
  await expect.poll(selected).toBe(true)
  await viewport.press("Escape")
  await expect.poll(selected).toBe(false)
  expect(await opacity("CN7")).toBe(1)
})

it("the rotated Open joystick maps pointer and keyboard to the same physical contact", async () => {
  const root = await show("open-746-i-c")
  const field = root.locator("[data-zoom]")
  const stick = root.locator(".joystick")
  for (const contact of ["left","down","right","up"]) {
    await field.press("r")
    const start = await view()
    const { x,y,px } = await center(stick)
    await page.mouse.move(x,y-3*px)
    await page.mouse.down()
    expect(await stick.getAttribute("data-direction")).toBe(contact)
    await page.mouse.up()
    await stick.focus()
    await page.keyboard.down("ArrowUp")
    expect(await stick.getAttribute("data-direction")).toBe(contact)
    await page.keyboard.up("ArrowUp")
    expect(await stick.getAttribute("data-direction")).toBe("neutral")
    expect(await view()).toBe(start)
  }
})

it("Open746I-C keeps its five joystick positions momentary and exposes the actual posts only when uncovered", async () => {
  const root = await show("open-746-i-c")
  const stick = root.locator(".joystick")
  const { x,y,px } = await center(stick)
  const position = () => stick.getAttribute("data-direction")
  const start = await view()
  for (const [dx,dy,expected] of [[0,0,"center"],[-3,0,"left"],[3,0,"right"],[0,-3,"up"],[0,3,"down"]] as const) {
    await page.mouse.move(x+dx*px,y+dy*px)
    await page.mouse.down()
    await expect.poll(position).toBe(expected)
    await page.mouse.up()
    await expect.poll(position).toBe("neutral")
  }
  await stick.focus()
  await page.keyboard.down("ArrowDown")
  await expect.poll(position).toBe("down")
  await page.keyboard.up("ArrowDown")
  await expect.poll(position).toBe("neutral")
  const power = root.locator('[data-jumper="Double"]')
  for (const [i,pin] of ["VBAT","VREF+"].entries()) {
    await power.getByRole("button",{ name:/^Posts / }).nth(i).click()
    expect(await root.locator('[data-object]:is([data-pin="VBAT"],[data-pin="VREF+"])').count()).toBe(i+1)
    expect(await root.locator(`[data-object][data-pin="${pin}"]`).count()).toBe(1)
  }
  for (const [i,pin] of ["TX","RX","CTS","RTS"].entries()) {
    const pair = root.locator(`[data-ref="base:JMP2.${2*i+1}-${2*i+2}"]`)
    await pair.getByRole("button").click()
    expect(await root.locator(`[data-object][data-pin="VCP-${pin}"]`).count()).toBe(1)
  }
  expect(await view()).toBe(start)
})

it("VCP legends clear the adjacent packages on Uno, Nano and Nucleo", async () => {
  for (const slug of ["arduino-uno","arduino-nano","nucleo-f-429-zi"]) {
    const root = await show(slug)
    for (let i = 0; i < 2; i++) {
      const contacts = await root.evaluate(node => {
        const packages = Array.from(node.querySelectorAll("[data-mounted-part],[data-ic-package],[data-push-button]"))
        return Array.from(node.querySelectorAll("[data-part=Pin] text"), label => {
          const a = window.inkBox(label)
          const under = packages.filter(item => {
            const b = item.getBoundingClientRect()
            return b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top
          })
          return [label.textContent,under.map(item => item.closest("[data-ref]")!.getAttribute("data-ref"))]
        }).sort()
      })
      expect.soft(contacts,slug).toEqual([["RX",[]],["TX",[]]])
      await root.getByRole("button",{ name: "Zoom in" }).click()
    }
  }
})

it("Open shows Core746I with 159 printed mates and the single working BOOT0 at P17-69", async () => {
  const root = await show("open-746-i-c")
  const daughter = root.locator("[data-daughter=Core746I]")
  const tab = root.locator("[data-ribbon=P15]")
  expect(await root.locator('[data-object][data-pin^="P15-"] [data-marker]').count()).toBe(40)
  expect(await tab.locator("[data-header-name]").count()).toBe(0)
  expect(await root.locator('[data-reserved="base:P15.ribbon"]').count()).toBe(0)
  expect(await daughter.locator("[data-pcb]").count()).toBe(1)
  const mates = await daughter.locator("[data-pads]").evaluateAll(paths => paths.flatMap(path => {
    const matrix = (path as SVGPathElement).getScreenCTM()!
    return [...path.getAttribute("d")!.matchAll(/M(-?[\d.]+) (-?[\d.]+)a([\d.]+)/g)].map(([,x,y,r]) => {
      const { x: left,y: top } = new DOMPoint(Number(x)+Number(r),Number(y)).matrixTransform(matrix)
      return { x: left,y: top }
    })
  }))
  expect(mates).toHaveLength(159)
  expect(await daughter.locator("[data-mate] text").count()).toBe(0)
  expect(await root.locator('[data-ref="base:P17"] text').allTextContents()).toEqual(["BOOT0"])
  expect(await daughter.locator("[data-pin], [tabindex]").count()).toBe(0)
  await expectMarkerAt(root,"BOOT0",root.locator('[data-ref="base:P17"]'))
  const boot = await center(root.locator('[data-ref="base:P17"]'))
  const distances = mates.map(at => Math.hypot(at.x-boot.x,at.y-boot.y)/boot.px).sort((a,b) => a-b)
  expect(distances[0],"BOOT0 fills the only gap of the 2 mm grid").toBeCloseTo(2,1)
  expect(distances.filter(d => d < 2.1)).toHaveLength(3)
  for (const ref of ["P18","P19","P20","P21"]) {
    const strip = root.locator('[data-ref="base:'+ref+'"]')
    expect(await strip.locator("[data-header-name], [data-bracket]").count()).toBe(0)
    expect(await strip.locator("[data-pin] text").count()).toBe(36)
  }
  expect(await root.locator('[data-ref="base:P5"] [data-header-name]').textContent()).toBe("I2S")
  const s2 = await root.locator('[data-ref="base:S2"] [data-slide-switch]').boundingBox()
  const board = await root.locator("[data-pcb]").first().boundingBox()
  const fromEdge = (s2!.y-board!.y)/boot.px
  expect(fromEdge,"on the photographs S2 ends at the upper edge").toBeLessThan(.5)
  expect(fromEdge,"S2 does not cross the line of the edge").toBeGreaterThan(0)
})

it("Open selection leaves the I2S table on the board surface and retains six independent JMP5 legends", async () => {
  const root = await show("open-746-i-c")
  const frame = root.locator('[data-ref="base:P5"] [data-table] > rect')
  const surface = await root.locator("[data-perimeter]").first().evaluate(n => getComputedStyle(n).fill)
  for (const active of [true,false]) {
    await root.locator("[data-zoom]").press("Space")
    await expect.poll(selected).toBe(active)
    expect(await frame.evaluate(n => getComputedStyle(n).fill)).toBe(surface)
    expect(await root.locator("[data-plate-fill]").count()).toBe(0)
  }
  const jmp = root.locator('[data-ref="base:JMP5"]')
  const names = () => jmp.locator("[data-post-label]").allTextContents()
  expect(await names()).toEqual(["PB8","PB9","A5","A4","PF6","PF7"])
  await jmp.getByRole("button",{name: "Posts 3–5"}).click()
  expect(await jmp.getByRole("button",{name: "Posts 4–6"}).getAttribute("aria-pressed")).toBe("true")
  expect(await names()).toEqual(["PB8","PB9","A5","A4","PF6","PF7"])
})

for (const theme of ["light","dark"]) it("Open P14 uses the field header palette and a status-only badge in "+theme, async () => {
  const root = await show("open-746-i-c",theme)
  const lcd = root.locator('[data-reserved="base:P14"]')
  await root.getByRole("button",{name: /reset to actual size/}).click()
  await expect.poll(() => root.locator("[data-zoom]").getAttribute("data-zoom")).toBe("100")
  expect(await lcd.locator("text").allTextContents()).toEqual(["soon"])
  expect(await lcd.locator("[data-soon]").getAttribute("aria-label")).toBe("P14 4.3inch LCD, drawing pending")
  expect(await lcd.locator("[data-sockets]").getAttribute("data-sockets")).toBe("40")
  const inks = await lcd.locator("[data-figure]").evaluateAll(nodes => {
    const pen = document.createElement("canvas").getContext("2d",{ willReadFrequently: true })!
    const lightness = (color: string) => {
      pen.fillStyle = color
      pen.fillRect(0,0,1,1)
      return pen.getImageData(0,0,1,1).data[1]
    }
    const probe = document.body.appendChild(document.createElement("i"))
    const [ink,paper] = ["--foreground","--background"].map(name => {
      probe.style.color = `var(${name})`
      return lightness(getComputedStyle(probe).color)
    })
    probe.remove()
    return nodes.map(n => Math.abs(lightness(getComputedStyle(n).fill)-paper)/Math.abs(ink-paper))
  })
  expect(inks[0],"the strip stands out from the board").toBeGreaterThan(.4)
  expect(inks[0],"the strip is the darkest shape of the panel").toBe(Math.max(...inks))
  expect(await root.locator("[data-reserved] [data-caption]").count()).toBe(0)
  expect(await root.locator('[data-ref^="base:JMP4."] [data-feature=label]').allTextContents()).toEqual(["KEY JMP"])
  const labels = root.locator('[data-ref^="base:JMP4."] [data-post-label],[data-ref^="base:JMP6."] [data-post-label]')
  expect(await labels.allTextContents()).toEqual(["A","PG2","B","PG3","C","PD4","D","PD5","CTR","PI11","WAKEUP","PA0"])
})

for (const [slug,id] of Object.entries(stories)) {
  it(id+" keeps every device anchored and restores its rendered detail through an entire zoom cycle", async () => {
    const root = await show(slug)
    await page.emulateMedia({ reducedMotion:"reduce" })
    try {
      for (const mode of ["Focus","All parts"]) {
        await root.getByRole("combobox",{ name:"Detail" }).selectOption(mode)
        const field = root.locator(`[data-detail="${mode}"]`)
        const faults = await field.evaluate(async element => {
          const viewport = element as HTMLElement
          const face = viewport.querySelector<SVGGElement>("[data-face]")!
          const nodes = [...face.querySelectorAll<SVGGElement>("[data-ref]")]
          const box = viewport.getBoundingClientRect()
          const x = Math.floor(box.left+box.width*.37), y = Math.floor(box.top+box.height*.53)
          const world = () => new DOMPoint(x,y).matrixTransform(face.getScreenCTM()!.inverse())
          const origin = world()
          const errors = new Set<string>()
          const snapshot = () => nodes.map(node => {
            const tier = node.querySelector("[data-tier]")?.getAttribute("data-tier") ?? ""
            const alpha = Number(Number(node.getAttribute("opacity") ?? 1).toFixed(6))
            return { alpha,
              tier:alpha ? ["","silhouette","simple","full"].indexOf(tier) : 0,
              labels:alpha ? node.querySelectorAll("text:not([aria-hidden=true] *)").length : 0,
              at:node.getAttribute("transform") }
          })
          const states = new Map<number,ReturnType<typeof snapshot>>()
          const zooms = [10,15,18,22,26,35,40,43,49,51,56,62,80,100,125,165,180,210,260,270,350,600,800]
          let previous: ReturnType<typeof snapshot> | undefined
          for (const zoom of [...zooms,...zooms.toReversed()]) {
            await window.pinchBoard(viewport,zoom,x,y)
            const point = world()
            if (Math.hypot(point.x-origin.x,point.y-origin.y) > .005) errors.add("anchor "+zoom)
            const current = snapshot()
            const saved = states.get(zoom)
            const cans = nodes.flatMap((node,i) => node.dataset.part === "ElectrolyticCan" ? [current[i]] : [])
            if (cans.length) {
              const first = cans[0]
              if (cans.some(c => c.alpha < .6 || c.tier !== first.tier || c.labels !== first.labels || c.alpha !== first.alpha))
                errors.add("mismatched capacitor bank "+zoom)
              if (zoom === 10 && (first.tier !== 1 || first.labels)) errors.add("missing capacitor silhouettes")
              if (zoom === 26 && (first.tier !== 2 || first.labels)) errors.add("missing capacitor bands")
              if (zoom === 100 && (first.tier !== 3 || first.labels !== 2)) errors.add("missing capacitor lettering")
            }
            for (const [i,now] of current.entries()) {
              const ref = nodes[i].dataset.ref
              const before = previous?.[i]
              if (!nodes[i].isConnected || (before && before.at !== now.at)) errors.add("moved "+ref)
              if (saved && JSON.stringify(now) !== JSON.stringify(saved[i])) errors.add("return "+ref+" at "+zoom)
              if (!saved && before && (now.alpha < before.alpha || now.tier < before.tier)) errors.add("reversal "+ref+" at "+zoom)
              if ((zoom >= 270 || viewport.dataset.detail === "All parts") && now.alpha !== 1) errors.add("hidden "+ref)
              if (now.alpha > 0 && !nodes[i].hasChildNodes()) errors.add("paint "+ref)
            }
            states.set(zoom,current)
            previous = current
          }
          return [...errors]
        })
        expect.soft(faults,mode).toEqual([])
      }
    } finally {
      await page.emulateMedia({ reducedMotion:"no-preference" })
    }
  },60000)
}

it("every PCB profile opens the same assembly as its named example and can return to a bare outline", async () => {
  const root = await visit(page,"field-boards-pcb--boards")
  const choices = root.getByRole("combobox",{ name:"PCB profile" })
  const toggle = root.getByRole("checkbox",{ name:"Show assembly" })
  const boards = {
    "Open746I-C":"open746i-c", "Black Pill":"weact-blackpill-f411", "Nucleo-F429ZI":"nucleo-f429zi", "Nucleo-L476RG":"nucleo-l476rg",
    "Arduino Uno":"arduino-uno", "Arduino Nano":"arduino-nano", "STM32F4 Discovery":"stm32f4-discovery",
    "STM32-H405":"olimex-stm32-h405", "Netduino Plus 2":"netduino-plus-2",
  }
  expect((await choices.locator("option").allTextContents()).sort()).toEqual(Object.keys(boards).sort())
  for (const [label,id] of Object.entries(boards)) {
    await choices.selectOption(label)
    const board = root.locator(`[data-assembly="${id}"]`)
    await board.locator("[data-pcb]").first().waitFor()
    const expected = byModel.get(id)!
    expect(await board.locator("[data-ref]").evaluateAll(nodes => nodes.map(n => n.getAttribute("data-ref")).sort()))
      .toEqual(expected.parts.map(p => p.ref).sort())
    expect(await board.locator(`[data-body] svg[data-def="${id}"]`).count()).toBe(1)
    expect(await root.locator("[data-def]").count()).toBe(1)
    expect(await root.locator(".parts").count()).toBe(0)
    await choose(toggle, false)
    await expect.poll(() => root.locator("[data-assembly],[data-ref]").count()).toBe(0)
    expect(await root.locator("[data-pcb]").count()).toBe(1)
    const outline = await root.locator("[data-perimeter]").getAttribute("d")
    const pointer = root.getByRole("button",{ name: "Select board" })
    expect(await pointer.getAttribute("d")).toBe(outline)
    await pointer.press("Enter")
    expect(await root.locator("[data-plate-fill]").getAttribute("d")).toBe(outline)
    await choose(toggle)
  }
})

it("shows the fitted processor on each Black Pill model without changing the contact grid", async () => {
  const root = await show("weact-blackpill")
  const choices = root.getByRole("combobox",{ name:"Board model" })
  const pins = () => root.locator("[data-object][data-pin]").evaluateAll(items => items.map(n => n.getAttribute("data-pin")))
  const expected = await pins()
  for (const [suffix,mark] of [["f411","STM32F411CEU6"],["f401cc","STM32F401CCU6"],["f401ce","STM32F401CEU6"]]) {
    const id = "weact-blackpill-"+suffix
    await choices.selectOption(id)
    const chip = root.locator(`[data-assembly="${id}"] [data-ref="U1"] [data-feature=print]`)
    await expect.poll(() => chip.allTextContents()).toEqual([mark])
    expect(await pins()).toEqual(expected)
  }
})

it("applies every wheel delta during a continuous gesture and settles at the pointer in both directions", async () => {
  const root = await show("arduino-uno")
  const canvas = root.locator("[data-zoom]")
  const chip = root.locator("[data-ref=ZU4]")
  const before = await center(chip)
  for (const sign of [-1,1]) {
    await canvas.evaluate(async (viewport,{ sign,x,y }) => {
      for (let i=0; i<20; i++) {
        viewport.dispatchEvent(new WheelEvent("wheel",{ clientX:x,clientY:y,deltaY:sign*2.7,ctrlKey:true,cancelable:true }))
        await new Promise(requestAnimationFrame)
      }
    },{ sign,x:Math.floor(before.x),y:Math.floor(before.y) })
    const ratio = sign < 0 ? Math.exp(.01*2.7*20) : 1
    await expect.poll(async () => (await center(chip)).px/before.px).toBeCloseTo(ratio,4)
    const current = await center(chip)
    for (const axis of ["x","y"] as const) {
      const anchor = Math.floor(before[axis])
      expect(current[axis]-anchor).toBeCloseTo((before[axis]-anchor)*ratio,1)
    }
  }
})

for (const [slug,id] of Object.entries(stories)) {
  it(id+" scales every visible label and its anchor with the drawing in both directions", async () => {
    const root = await show(slug)
    await page.emulateMedia({ reducedMotion:"reduce" })
    try {
      for (const mode of ["Focus","All parts"]) {
        await root.getByRole("combobox",{ name:"Detail" }).selectOption(mode)
        const result = await root.locator(`[data-detail="${mode}"]`).evaluate(async element => {
          const viewport = element as HTMLElement
          const face = viewport.querySelector<SVGGElement>("[data-face]")!
          const box = viewport.getBoundingClientRect()
          const clientX = Math.round(box.left+box.width*.4), clientY = Math.round(box.top+box.height*.6)
          const seen = new Map<string,{ size:number; x:number; y:number; zoom:number; angle:number }>()
          const errors = new Map<string,string>()
          const zooms = [10,24,25,26,35,45,49,51,60,75,78,85,90,95,100,105,110,114,115,120,139,165,200,275,400,600,800]
          for (const zoom of [...zooms,...zooms.toReversed()]) {
            await window.pinchBoard(viewport,zoom,clientX,clientY)
            const inverse = face.getScreenCTM()!.inverse()
            const repeats = new Map<string,number>()
            const visible = new Set<string>()
            for (const node of face.querySelectorAll<SVGTextPositioningElement>("text,tspan")) {
              if (!node.textContent?.trim() || node.closest('[aria-hidden="true"]:not([data-silkscreen]),[opacity="0"]')) continue
              const part = node.closest<SVGGElement>("[data-ref],[data-reserved]")
              const kind = part?.dataset.part ?? (part ? "Soon" : "Print")
              const contact = node.closest<SVGGElement>("[data-pin],[data-cell],[data-contacts]")?.dataset
              const label = contact?.pin ?? contact?.cell ?? contact?.contacts
              const name = [label ?? part?.dataset.ref ?? part?.dataset.reserved, node.tagName, node.textContent].join("/")
              const index = repeats.get(name) ?? 0
              repeats.set(name,index+1)
              const key = name+"/"+index
              visible.add(key)
              const transform = inverse.multiply(node.getScreenCTM()!)
              const size = parseFloat(getComputedStyle(node).fontSize)*Math.hypot(transform.a,transform.b)
              const angle = Math.atan2(transform.b,transform.a)
              const { x,y } = new DOMPoint(node.x.baseVal[0]?.value,node.y.baseVal[0]?.value).matrixTransform(transform)
              const before = seen.get(key)
              if (!before) {
                if (!(size > 0)) throw Error("invisible "+key)
                seen.set(key,{ size,x,y,zoom,angle })
                continue
              }
              const report = (problem: string) => {
                const type = kind+" "+problem
                if (!errors.has(type)) errors.set(type,key+" at "+before.zoom+" → "+zoom+"%")
              }
              if (Math.abs(size/before.size-1) > .0001) report("changed size relative to board")
              if (Math.abs(Math.sin(angle-before.angle)) > .0001 || Math.cos(angle-before.angle) < 0) report("turned")
              if (Math.hypot(x-before.x,y-before.y) > .001) report("moved")
            }
            for (const [key,first] of seen) {
              if (visible.has(key) !== (zoom >= first.zoom)) errors.set("visibility",key+" at "+zoom+"%")
            }
          }
          return { errors:Object.fromEntries(errors), count:seen.size }
        })
        expect.soft(result.count,mode).toBeGreaterThan(20)
        expect.soft(result.errors,mode).toEqual({})
      }
    } finally {
      await page.emulateMedia({ reducedMotion:"no-preference" })
    }
  },60000)
}

for (const theme of ["light","dark"]) it("Uno zoom keeps the same ground legends, glyphs and pin spacing on every animated frame in "+theme, async () => {
  const root = await show("arduino-uno",theme)
  await root.getByRole("button",{ name:/reset to actual size/ }).click()
  await expect.poll(() => root.locator("[data-zoom]").getAttribute("data-zoom")).toBe("100")
  const result = await root.locator("[data-zoom]").evaluate(async element => {
    const viewport = element as HTMLElement
    const rect = (selector: string) => viewport.querySelector(selector)!.getBoundingClientRect()
    const marker = (id: string) => rect(`[data-pin="${id}"] [data-marker]`)
    const pin = marker("AD-1")
    const clientX = Math.floor(pin.left+pin.width/2), clientY = Math.floor(pin.top+pin.height/2)
    const text = viewport.querySelector<SVGTextElement>('[data-cell="AD-1"] text')!
    let edits = 0
    const observer = new MutationObserver(records => { edits += records.length })
    for (const bank of viewport.querySelectorAll("[data-part=PinHeader] [data-header]")) observer.observe(bank,{ subtree:true,attributes:true,childList:true,characterData:true })
    const samples = []
    for (const target of [65,175,100]) {
      const start = marker("AD-2").left-marker("AD-1").left
      const travel = Math.log(start/(target*.24))/.01
      const ticks = Math.ceil(Math.abs(travel)/40)
      for (let tick=0; tick<ticks; tick++) viewport.dispatchEvent(new WheelEvent("wheel",{ clientX,clientY,deltaY:travel/ticks,ctrlKey:true,cancelable:true }))
      for (let frame=0; frame<90; frame++) {
        await new Promise(requestAnimationFrame)
        const ground = viewport.querySelectorAll('[data-contacts] text')
        const box = window.inkBox(text)
        const a0 = marker("AD-1")
        const pitch = marker("AD-2").left-a0.left
        samples.push({ pitch,angle:box.height > box.width,ink:box.height/pitch,
          size:parseFloat(getComputedStyle(text).fontSize)*Math.abs(text.getScreenCTM()!.b)/pitch,
          gap:(a0.top+a0.height/2-box.top-box.height/2)/pitch,
          grounds:ground.length,duplicates:viewport.querySelectorAll('[data-cell*="POWER-6"] text:not(:empty), [data-cell="IOH-7"] text:not(:empty)').length })
        if (Number(viewport.dataset.zoom) === target) break
      }
    }
    observer.disconnect()
    return { samples,edits }
  })
  expect(result.edits).toBe(0)
  expect(Math.min(...result.samples.map(s => s.pitch))).toBeCloseTo(15.6,2)
  expect(Math.max(...result.samples.map(s => s.pitch))).toBeCloseTo(42,2)
  expect(result.samples.at(-1)!.pitch).toBeCloseTo(24,2)
  for (const s of result.samples) {
    expect.soft(s.grounds).toBe(2)
    expect.soft(s.duplicates).toBe(0)
    expect.soft(s.angle).toBe(true)
    expect.soft(s.size).toBeCloseTo(.59,3)
    expect.soft(s.ink).toBeCloseTo(.65,1)
    expect.soft(s.gap).toBeCloseTo(1.58,1)
  }
})

it("WeAct P1 and P2 print outside the rails and leave the seven-pitch component area clear at every rotation", async () => {
  const root = await show("weact-blackpill")
  const canvas = root.locator("[data-zoom]")
  for (const mode of ["Focus","All parts"]) {
    await root.getByRole("combobox",{ name:"Detail" }).selectOption(mode)
    for (const rotation of [0,90,180,270]) {
      await root.locator(`[data-detail="${mode}"][data-rotation="${rotation}"]`).waitFor()
      const errors = await canvas.evaluate(element => {
        const inverse = element.querySelector<SVGGElement>("[data-face]")!.getScreenCTM()!.inverse()
        const bounds = (node: Element) => {
          const r = window.inkBox(node)
          const a = new DOMPoint(r.left,r.top).matrixTransform(inverse)
          const b = new DOMPoint(r.right,r.bottom).matrixTransform(inverse)
          return { left:Math.min(a.x,b.x),right:Math.max(a.x,b.x),top:Math.min(a.y,b.y),bottom:Math.max(a.y,b.y) }
        }
        const body = (ref:string) => bounds(element.querySelector(`[data-ref="${ref}"] [data-header-body]`)!)
        const top = body("P1"), bottom = body("P2"), swd = body("P3")
        const failures: string[] = []
        if (Math.abs(bottom.top-top.top-17.78)>.001) failures.push("row spacing")
        if (Math.abs((swd.top-top.bottom)-(bottom.top-swd.bottom))>.001) failures.push("debug header off centre")
        const pins = element.querySelectorAll("[data-header] [data-pin]")
        if (pins.length !== 44) failures.push("contact count")
        for (const pin of pins) {
          const name = pin.getAttribute("data-pin")!
          const text = bounds(pin.querySelector("text")!)
          if (name.startsWith("P1") ? text.bottom >= top.top : name.startsWith("P2") ? text.top <= bottom.bottom : text.left <= swd.right)
            failures.push(name)
        }
        for (const label of element.querySelectorAll("[data-feature=label],[data-header-name]")) {
          const text = bounds(label)
          if (text.top <= top.bottom || text.bottom >= bottom.top) failures.push(label.textContent!)
        }
        return failures
      })
      expect.soft(errors,mode+" "+rotation).toEqual([])
      await canvas.press("r")
    }
  }
})

it("the visible board and selection use the same mechanical corners and shield cutouts", async () => {
  for (const [slug,radius] of [["open-746-i-c",12.7],["weact-blackpill",.43],["nucleo-f-429-zi",2],["stm-32-f-4-discovery",.6],
    ["olimex-stm-32-h-405",0],["arduino-nano",0],["arduino-uno",0],["netduino-plus-2",0]] as const) {
    const root = await show(slug)
    await root.locator("[data-zoom]").press("Space")
    await expect.poll(selected).toBe(true)
    const defects = await root.locator("[data-pcb]").first().evaluate((element,{ slug,radius }) => {
      const pcb = element as SVGSVGElement
      const { width,height } = pcb.viewBox.baseVal
      const errors: string[] = []
      const edge = pcb.querySelector<SVGPathElement>("[data-perimeter]")!
      const plates = [...document.querySelectorAll<SVGPathElement>("[data-plate] path")]
      if (plates.length !== 2) errors.push("missing selection")
      const paths = [edge,...plates].map(path => ({
        path, fromBoard: path.getScreenCTM()!.inverse().multiply(edge.getScreenCTM()!),
      }))
      const probe = (x:number,y:number,inside:boolean) => {
        for (const { path,fromBoard } of paths) {
          const point = new DOMPoint(x,y).matrixTransform(fromBoard)
          if (path.isPointInFill(point) !== inside) errors.push((path === edge ? "outline " : "selection ")+x+","+y)
        }
      }
      if (radius) {
        for (const x of [0,width]) for (const y of [0,height]) for (const f of [.24,.35]) {
          const d = radius*f
          probe(Math.abs(x-d),Math.abs(y-d),f>.3)
        }
      } else if (slug === "arduino-nano" || slug === "olimex-stm-32-h-405") {
        for (const x of [.1,width-.1]) for (const y of [.1,height-.1]) probe(x,y,true)
      } else {
        probe(width-2,6,false)
        probe(width-2.7,6,true)
        probe(width-1,height/2,true)
        if (slug === "netduino-plus-2") {
          const y = 13.84+(height-53.34)/2
          probe(9.5,y,false)
          probe(9.75,y,true)
        }
      }
      return errors
    },{ slug,radius })
    expect.soft(defects,slug).toEqual([])
  }
},60000)

it("Open keeps the carrier name clear of the plugged Core746I cable, and of the lower headers with the plug in and out", async () => {
  const root = await show("open-746-i-c")
  const socket = root.locator('[data-ref="core:USB.J1"] [data-usb]')
  await page.emulateMedia({ reducedMotion:"reduce" })
  try {
    for (const plugged of ["true","false"]) {
      await expect.poll(() => socket.getAttribute("data-plugged")).toBe(plugged)
      const name = await inkOf(root.getByText("Open7XXI-C",{ exact:true }))
      const obstacles = ['[data-ref="base:P10"] [data-header]','[data-ref="base:P12"] [data-header]']
      if (plugged === "true") obstacles.push('[data-ref="core:USB.J1"] [data-usb] > g')
      for (const selector of obstacles) {
        const item = root.locator(selector)
        expect(await item.count(),selector).toBe(1)
        const b = (await item.boundingBox())!
        expect.soft(Math.max(b.x-name.x-name.width,name.x-b.x-b.width,b.y-name.y-name.height,name.y-b.y-b.height),selector+" plugged "+plugged).toBeGreaterThan(0)
      }
      await socket.click()
    }
  } finally {
    await page.emulateMedia({ reducedMotion:"no-preference" })
  }
})
