import { chromium, type Browser, type Locator, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { entries, openPage, visit } from "./library"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
  await page.addInitScript(() => {
    const events: string[] = []
    Object.assign(window, { automaticInput: events })
    for (const name of ["pointerdown", "click", "keydown", "input", "change", "focusin"]) {
      document.addEventListener(name, event => {
        if (event.target instanceof Element && event.target.closest("#storybook-root, .sb-story")) events.push(name)
      }, true)
    }
  })
})
afterAll(async () => browser?.close())

const subjects: Record<string, string> = {
  "boards-pcb": "[data-pcb]",
  "boards-boardbracket": "[data-silk-role=legend]",
  "boards-boardline": "[data-silk-role=line]",
  "boards-boardlogo": "[data-silk-role=logo]",
  "boards-boardtext": "[data-silk-role=legend]",
  "boards-printedantenna": "[data-printed-antenna]",
  "boards-soon": "[data-soon]",
  "contacts-jumper": "[data-jumper]",
  "contacts-pin": "figure svg",
  "contacts-pinheader": "[data-header]",
  "connectors-dcconnector": "[data-dc]",
  "connectors-ethernetconnector": "[data-ethernet]",
  "connectors-ffctail": "[data-ffc-tail]",
  "connectors-temporaryribbon": "[data-ribbon=P15]",
  "connectors-usbconnector": "[data-usb]",
  "controls-joystick": ".joystick",
  "controls-membranekey": "[data-membrane-key]",
  "controls-pushbutton": "[data-push-button]",
  "controls-pushencoder": "[data-push-encoder]",
  "controls-trimmer": "[data-trimmer]",
  "contacts-solderbridge": "[data-solder-bridge]",
  "contacts-zeroohmlink": "[data-zero-ohm-link]",
  "contacts-zeroohmselector": "[data-zero-ohm-selector]",
  "controls-slideswitch": "[data-slide-switch]",
  "displays-displaypanel": "[data-display-panel]",
  "indicators-addressableled": "[data-addressable-led]",
  "indicators-bicolourled": "[data-bicolour]",
  "indicators-smdled": ".smd-led",
  "mechanical-instrumentcase": "[data-instrument-case]",
  "mechanical-membrane": "[data-membrane]",
  "packages-radiomodule": "[data-radio-module]",
  "packages-icpackage": "[data-ic-package]",
  "passives-chipcapacitor": '[data-mounted-part="ChipCapacitor"]',
  "passives-chipresistor": '[data-mounted-part="ChipResistor"]',
  "passives-electrolyticcan": '[data-mounted-part="ElectrolyticCan"]',
  "passives-ferritebead": '[data-mounted-part="FerriteBead"]',
  "passives-inductor": '[data-mounted-part="Inductor"]',
  "passives-polarisedcapacitor": '[data-mounted-part="PolarisedCapacitor"]',
  "passives-resistorarray": '[data-mounted-part="ResistorArray"]',
  "passives-tantalumcapacitor": '[data-mounted-part="TantalumCapacitor"]',
  "passives-transformer": '[data-mounted-part="Transformer"]',
  "protection-esdsuppressor": '[data-mounted-part="EsdSuppressor"]',
  "protection-fuse": '[data-mounted-part="Fuse"]',
  "protection-varistor": '[data-mounted-part="Varistor"]',
  "semiconductors-chipdiode": '[data-mounted-part="ChipDiode"]',
  "semiconductors-transistor": '[data-mounted-part="Transistor"]',
  "sensors-accelerometer": '[data-mounted-part="Accelerometer"]',
  "sensors-gassensor": "[data-gas-sensor]",
  "sensors-sealedprobe": "[data-sealed-probe]",
  "sensors-ultrasonictransducer": "[data-transducer]",
  "timing-crystal": '[data-mounted-part="Crystal"]',
}

async function initialState(root: Locator) {
  return root.evaluate(async element => {
    const sample = () => ({
      text: (element as HTMLElement).innerText,
      states: Array.from(element.querySelectorAll("[aria-pressed],[data-direction],[data-plugged],[data-shunt],[data-tier],[data-opening]"),
        node => ["aria-pressed", "data-direction", "data-plugged", "data-shunt", "data-tier", "data-opening"].map(key => node.getAttribute(key))),
      animations: element.getAnimations({ subtree: true }).filter(a => a.playState === "running").length,
    })
    const first = sample()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return { first, last: sample(), events: (window as Window & { automaticInput?: string[] }).automaticInput }
  })
}

it("every library part has one subject to look for on its page", () => {
  const pages = entries.filter(e => e.type === "docs" && /^Field\/(?!Symbols\/|Assemblies\/)/.test(e.title))
  expect(pages.map(e => e.id).sort()).toEqual(Object.keys(subjects).map(key => "field-" + key + "--docs").sort())
})

for (const { id, title } of entries.filter(e => e.id.endsWith("--playground"))) {
  const key = id.slice("field-".length, -"--playground".length)
  const part = subjects[key]
  it(`${title}: Story block and Canvas open the same untouched Playground`, async () => {
    const docs = await visit(page, id.replace("--playground", "--docs"))
    const preview = docs.locator(".sb-story")
    const start = await initialState(preview)
    expect.soft(start.events, "Docs").toEqual([])
    expect.soft(start.first).toEqual(start.last)
    expect.soft(start.last.animations).toBe(0)
    if (part) {
      expect.soft(await preview.locator(part).count(), "One component").toBe(1)
      expect.soft(await preview.locator("[data-edge],animate,animateTransform,animateMotion").count()).toBe(0)
    }
    const story = await visit(page, id)
    await page.locator("body.sb-show-main").waitFor()
    const canvas = await initialState(story)
    expect.soft(canvas.events, "Canvas").toEqual([])
    expect.soft(canvas.first).toEqual(canvas.last)
    expect.soft(canvas.last).toEqual(start.last)
    if (part) expect.soft(await story.locator(part).count()).toBe(1)
  })
}
