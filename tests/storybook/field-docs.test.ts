import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { review, inspectGroup } from './review'
import { catalogue } from './catalogue'
import { choose, openPage, visit } from './library'
import { openingKinds } from '@/schematic/pcb'
import { sampleShapes } from '@/schematic/boards/pcb-examples'
import { boardHeader } from '@/schematic/boards/headers'
import { open746ic } from '@/schematic/components/open746i-c'

let browser: Browser
let page: Page
let sample: Page
let second: Page

beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
  sample = await openPage(browser)
  second = await openPage(browser)
})

afterAll(async () => browser?.close())

const content = () => page.locator('#storybook-docs .sbdocs-content')
const stage = () => content().locator('.ref-preview .sb-story')
const switchGroup = (name: string) => inspectGroup(content(), name)

const example = (id: string) => visit(sample, id)

it('follows the assembly guide to the same PinHeader story for both module pinouts', async () => {
  const guide = await visit(page, 'guides-board-and-module-assembly--docs')
  const link = guide.getByRole('link', { name: 'Compare module headers' })
  const target = new URL((await link.getAttribute('href'))!, page.url()).searchParams.get('path')
  expect(target).toBe('/story/field-contacts-pinheader--modules')
  const headers = await example(target!.slice('/story/'.length))
  const source = headers.getByRole('combobox', { name: 'Source' })
  for (const [model, name, ids] of [
    ['Keypad 4×4', 'KEYPAD', ['C4', 'C3', 'C2', 'C1', 'R4', 'R3', 'R2', 'R1']],
    ['CH341A USB-I²C/SPI adapter', 'CH341A', ['VCC', 'VCC2', 'GND', 'SDA', 'CS0', 'SCL', 'CS1', 'GND2', 'CS2', 'VCC3', 'SCK', 'TXD', 'MOSI', 'RXD', 'MISO', 'GND3']],
  ] as const) {
    await source.selectOption({ label: model })
    const pins = headers.locator(`[data-header="${name}"] [data-pin]`)
    await expect.poll(() => pins.count()).toBe(ids.length)
    const assignments = await pins.evaluateAll(nodes => nodes.map(node =>
      [Number(node.getAttribute('data-number')), node.getAttribute('data-pin')] as const))
    expect(assignments.sort(([a], [b]) => a - b)).toEqual(ids.map((id, i) => [i + 1, id]))
    expect(await headers.locator('tbody tr th').allTextContents()).toEqual(ids.map((_, i) => String(i + 1)))
  }
})

describe('Field/Boards/PCB', () => {
  it('fits the Open746I-C connectors and toggles only the PCB selection', async () => {
    const layouts = await example('field-boards-pcb--boards')
    const assembly = layouts.locator('[data-assembly="open746i-c"]')
    await assembly.locator('[data-daughter=Core746I]').waitFor()
    expect(await assembly.locator('[data-object][data-pin^="P15-"]').count()).toBe(40)
    expect(await assembly.locator('[data-pcb]').count()).toBe(2)
    expect(await assembly.locator('[data-body] [data-def="open746i-c"]').count()).toBe(1)
    expect(await layouts.locator('[data-def]').count()).toBe(1)
    expect(await layouts.locator('.parts').count()).toBe(0)
    const bounds = await layouts.getByRole('region', { name: 'PCB preview' }).boundingBox()
    const tips = await assembly.locator('[data-usb],[data-dc]').evaluateAll(parts => parts.map(part => part.getBoundingClientRect().top))
    expect(tips.length).toBeGreaterThan(0)
    expect(Math.min(...tips)).toBeGreaterThanOrEqual(bounds!.y)
    await choose(layouts.getByRole('checkbox', { name: 'Show assembly' }), false)
    const profile = layouts.getByRole('combobox', { name: 'PCB profile' })
    expect(await profile.inputValue()).toBe('Open746I-C')
    await profile.selectOption('Nucleo-F429ZI')
    await expect.poll(() => layouts.locator('[data-opening="Edge slot"]').count()).toBe(2)
    await profile.selectOption('Open746I-C')
    await expect.poll(() => layouts.locator('[data-opening]').count()).toBe(8)
    const viewport = layouts.getByRole('region', { name: 'PCB preview' })
    const board = viewport.getByRole('button', { name: 'Select board' })
    await board.waitFor()
    const line = viewport.locator('[data-perimeter]')
    expect(await line.getAttribute('stroke-width')).toBe('3')
    await board.click()
    await expect.poll(() => line.getAttribute('stroke-width')).toBe('3.6')
    expect(await viewport.locator('[data-plate-fill]').evaluate(el => getComputedStyle(el).opacity)).toBe('0.045')
    await board.press('Enter')
    await expect.poll(() => line.getAttribute('stroke-width')).toBe('3')
    expect(await viewport.locator('[data-opening=Mount]').count()).toBe(8)
    const picker = layouts.getByRole('combobox', { name: 'PCB profile' })
    expect(await picker.locator('option').count()).toBe(9)
    await picker.selectOption('Arduino Nano')
    await expect.poll(() => viewport.locator('[data-pcb]').getAttribute('viewBox')).toBe('0 0 17.78 43.18')
    await picker.selectOption('Open746I-C')
    await expect.poll(() => viewport.locator('[data-opening=Mount]').count()).toBe(8)
  })

  it('resizes the primary PCB in Controls, switches to a diameter and resets its dimensions', async () => {
    const docs = await visit(page, 'field-boards-pcb--docs')
    const field = (key: string) => docs.locator(`.field-controls input[name="${key}"]`)
    const outline = docs.getByRole('combobox', { name: 'Outline' })
    const size = () => stage().locator('[data-pcb]').getAttribute('viewBox')
    await field('width').fill('80.5')
    await field('height').fill('50')
    await expect.poll(size).toBe('0 0 80.5 50')
    const toggle = docs.locator('.ref-preview .docblock-code-toggle')
    await toggle.click()
    const code = docs.locator('.ref-preview pre').first()
    await expect.poll(() => code.textContent()).toContain('width={80.5}')
    expect(await code.textContent()).toMatch(/import .*BoardSample.* from/)
    expect(await code.textContent()).toContain('height={50}')
    expect(await code.textContent()).not.toMatch(/useArgs|updateArgs|isCircular/)
    await toggle.click()
    await outline.selectOption('Ring')
    await field('diameter').fill('60.25')
    await expect.poll(size).toBe('0 0 60.25 60.25')
    expect(await field('width').count()).toBe(0)
    expect(await stage().locator('[data-opening]').count()).toBe(6)
    await docs.getByRole('button', { name: 'Reset controls' }).click()
    await expect.poll(size).toBe('0 0 64 42')
    expect(await stage().locator('[data-opening]').count()).toBe(5)
  })

  it('resizes the board in millimetres without moving or scaling the openings', async () => {
    const docs = await visit(page, 'field-boards-pcb--editor')
    const board = docs.getByRole('group', { name: 'Board dimensions' })
    const input = (label: string) => board.getByLabel(label + ' (mm)', { exact: true })
    const outline = board.getByLabel('Outline')
    const image = docs.locator('[data-pcb]')
    const size = () => image.getAttribute('viewBox')
    const cuts = () => image.locator('mask path').evaluateAll(paths => paths.map(p => [p.getAttribute('d'), p.getAttribute('transform')]))
    await expect.poll(size).toBe('0 0 64 42')
    const initial = await cuts()
    expect(initial).toHaveLength(5)
    await input('Board width').fill('80.5')
    await input('Board height').fill('50')
    await input('Corner radius').fill('5')
    await expect.poll(size).toBe('0 0 80.5 50')
    await expect.poll(() => image.locator('[data-perimeter]').getAttribute('d')).toContain('a5 5')
    expect(await cuts()).toEqual(initial)
    await image.click({ position: { x: 25, y: 25 } })
    expect(await image.getAttribute('data-selected')).toBe('false')
    expect(await image.getByRole('button').count()).toBe(0)
    await input('Board width').fill('0')
    await input('Board width').blur()
    expect(await input('Board width').inputValue()).toBe('80.5')
    for (const shape of ['Disc', 'Ring']) {
      await outline.selectOption(shape)
      await input('Board diameter').fill('60.25')
      await expect.poll(size).toBe('0 0 60.25 60.25')
      expect(await input('Board width').count()).toBe(0)
      expect(await input('Board height').count()).toBe(0)
      expect(await image.locator('[data-opening]').count()).toBe(shape === 'Disc' ? 5 : 6)
    }
    await outline.selectOption('Shield')
    await expect.poll(size).toBe('0 0 80.5 50')
    expect(await input('Corner radius').count()).toBe(0)
    await input('Board width').fill('64')
    await input('Board height').fill('42')
    await expect.poll(size).toBe('0 0 64 42')
    expect(await cuts()).toEqual(initial)
  })

  it('moves one slot by drag, arrow and exact coordinates, supports removing every opening and adding one again', async () => {
    const docs = await visit(page, 'field-boards-pcb--editor')
    const slot = docs.getByRole('button', { name: 'Move opening 5' })
    const x = docs.getByLabel('X (mm)', { exact: true })
    const y = docs.getByLabel('Y (mm)', { exact: true })
    await slot.press('ArrowRight')
    await expect.poll(() => x.inputValue()).toBe('39')
    await slot.press('Shift+ArrowUp')
    await expect.poll(() => y.inputValue()).toBe('18.9')
    await slot.hover()
    const box = await slot.boundingBox()
    await page.mouse.down()
    await page.mouse.move(box!.x - 30, box!.y, { steps: 4 })
    await page.mouse.up()
    expect(Number(await x.inputValue())).toBeLessThan(39)
    await x.fill('0')
    await y.fill('21.5')
    await docs.getByLabel('Length (mm)').fill('18')
    await docs.getByLabel('Angle (°)').fill('30')
    const opening = docs.locator('[data-opening="Slot"]')
    await expect.poll(() => opening.getAttribute('transform')).toContain('translate(0 21.5) rotate(30)')
    expect(await opening.locator('path').first().getAttribute('d')).toContain('h14')
    await docs.getByLabel('Type', { exact: true }).selectOption('Keyhole')
    await expect.poll(() => docs.locator('[data-opening=Keyhole]').count()).toBe(1)
    for (let n = 4; n >= 0; n--) {
      await docs.getByRole('button', { name: 'Remove opening' }).click()
      expect(await docs.locator('[data-opening]').count()).toBe(n)
    }
    await docs.getByRole('button', { name: 'Add opening' }).click()
    expect(await docs.locator('[data-opening=Mount]').count()).toBe(1)
  })

  it('keeps every contour and cut available and describes the active machining operation', async () => {
    const docs = await visit(page, 'field-boards-pcb--editor')
    const type = docs.getByRole('combobox', { name: 'Type', exact: true })
    const outline = docs.getByRole('combobox', { name: 'Outline' })
    const notes = docs.locator('.board-heading span, .board-inspector p, .board-footer span')
    const messages = new Set<string>()
    async function collect() {
      for (const note of await notes.allInnerTexts()) messages.add(note)
    }
    expect(await type.locator('option').allTextContents()).toEqual([...openingKinds])
    expect(await outline.locator('option').allTextContents()).toEqual([...sampleShapes])
    for (const kind of openingKinds) {
      await type.selectOption(kind)
      await expect.poll(() => docs.locator('[data-opening]').last().getAttribute('data-opening')).toBe(kind)
      await collect()
    }
    for (const shape of sampleShapes) {
      await outline.selectOption(shape)
      await expect.poll(() => docs.locator('[data-opening]').count()).toBe(shape === 'Castellated' ? 21 : shape === 'Ring' ? 6 : 5)
      await collect()
    }
    await docs.getByLabel('X (mm)', { exact: true }).fill('-1')
    await collect()
    for (let i = 0; i < 5; i++) await docs.getByRole('button', { name: 'Remove opening' }).click()
    await collect()
    for (const hint of [/arrow keys/, /both rounded ends/, /1\.65 times/, /Only the centre bore/, /Stops inside the board/, /cover stays/, /left edge/,
      /Plus 1 fixed/, /Plus 16 fixed/, /outside the board/, /Add an opening/]) expect.soft([...messages].filter(text => hint.test(text)).length, String(hint)).toBeGreaterThan(0)
    for (const message of messages) expect.soft(review(message), message).toEqual([])
  })

  it('introduces every PCB example under its own title with counts that match the catalogue', async () => {
    const { playground: _, ...examples } = catalogue['field-boards-pcb'].examples
    const introductions = new Set<string>()
    for (const [slug, title] of Object.entries(examples)) {
      const root = await example('field-boards-pcb--' + slug)
      if (!await root.locator('.ref-intro').count()) continue
      expect.soft(await root.locator('h1').innerText()).toBe(title)
      const text = await root.locator('.ref-intro').innerText()
      introductions.add(text)
      expect.soft(review(text), slug).toEqual([])
      if (slug === 'profiles') expect(text).toContain(String(sampleShapes.length))
      if (slug === 'openings') expect(text).toContain(String(openingKinds.length))
    }
    expect(introductions.size).toBeGreaterThanOrEqual(6)
  })

  it('cuts through the laminate but stops at blind and covered vias', async () => {
    const alpha = await (await example('field-boards-pcb--openings')).locator('[data-pcb]').evaluateAll(nodes => Promise.all(nodes.map(async svg => {
      const copy = svg.cloneNode(true) as SVGSVGElement
      const img = new Image()
      img.src = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(copy))
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const centre = ctx.getImageData(img.width / 2, img.height / 2, 1, 1).data[3]
      return [svg.querySelector('[data-opening]')!.getAttribute('data-opening'), centre] as const
    })))
    const values = Object.fromEntries(alpha)
    for (const kind of ['Mount', 'Plated bore', 'Square land', 'Slot', 'Window', 'Counterbore', 'Countersink', 'Overlapping drills']) {
      expect.soft(values[kind], kind).toBe(0)
    }
    for (const kind of ['Blind via', 'Tented via']) expect.soft(values[kind], kind).toBe(255)
  })
})

describe('Field/Contacts/PinHeader', () => {
  const pick = async (name: string) => {
    const bank = content().getByRole('combobox', { name: 'Pin bank' })
    await bank.focus()
    await bank.selectOption(name)
  }
  beforeEach(async () => {
    await visit(page, 'field-contacts-pinheader--docs')
    await stage().locator('figure').first().waitFor()
  })

  it('keeps the playground free of board metadata and shows the group caption only when filled', async () => {
    const preview = stage()
    const name = content().locator('.docblock-argstable textarea[name="name"]')
    const captions = preview.locator('[data-header-name]')
    const brackets = preview.locator('[data-bracket]')
    expect(await name.inputValue()).toBe('')
    expect.soft(await preview.locator('output').count()).toBe(0)
    expect.soft(await preview.innerText()).not.toMatch(/Open746I-C|CN2|1 × 8|2\.54 mm/)
    expect.soft(await captions.count()).toBe(0)
    expect.soft(await brackets.count()).toBe(0)
    await name.fill('POWER')
    await expect.poll(() => captions.allTextContents()).toEqual(['POWER'])
    await expect.poll(() => brackets.count()).toBe(1)
    await name.fill('   ')
    await expect.poll(() => captions.count()).toBe(0)
    await expect.poll(() => brackets.count()).toBe(0)
    await name.fill('')
    await expect.poll(() => name.inputValue()).toBe('')
  })

  const unnamedOnTheRealModule = 'branched-names'

  it('keeps names on every reference example, a common body colour and the correct POWER range', async () => {
    const names: string[] = []
    const colours: string[] = []
    for (const slug of Object.keys(catalogue['field-contacts-pinheader'].examples).slice(1)) {
      const root = await visit(page, 'field-contacts-pinheader--' + slug)
      if (slug !== unnamedOnTheRealModule) names.push(...await root.locator('svg[data-header]:not([data-assembly] *)').evaluateAll(nodes => nodes.map(node => node.querySelector('[data-header-name]')?.textContent?.trim() ?? '')))
      colours.push(...await root.locator('[data-header-body]').evaluateAll(items => items.map(e => getComputedStyle(e).fill)))
    }
    expect(Object.keys(catalogue['field-contacts-pinheader'].examples)).toContain(unnamedOnTheRealModule)
    expect(names.length).toBeGreaterThanOrEqual(16)
    expect(names.every(Boolean)).toBe(true)
    expect(names).toEqual(expect.arrayContaining(['POWER', 'JTAG', 'ICSP', 'I2C', 'SWD']))
    expect(new Set(colours).size).toBe(1)
    expect(colours[0]).not.toMatch(/none|transparent/)
    const labels = await example('field-contacts-pinheader--labels')
    expect(await labels.locator('[data-bracket]').count()).toBe(1)
    const covered = await labels.locator('[data-header="POWER"]').evaluate(el => {
      const bracket = el.querySelector('[data-bracket]')!.getBoundingClientRect()
      return [...el.querySelectorAll('[data-pin]')].filter(pin => {
        const box = pin.querySelector('[data-marker]')!.getBoundingClientRect()
        const centre = box.top + box.height / 2
        return centre > bracket.top && centre < bracket.bottom
      }).map(pin => pin.getAttribute('data-pin'))
    })
    expect(covered).toEqual(['CN2-4', 'CN2-5', 'CN2-6', 'CN2-7', 'CN2-8'])
  })

  it('edits the inclusive bracket range in source order and keeps it on the same pins', async () => {
    const preview = stage()
    const controls = content().locator('.docblock-argstable')
    const name = controls.locator('textarea[name="name"]')
    const first = controls.locator('input[name="bracketStart"]')
    const last = controls.locator('input[name="bracketEnd"]')
    const range = () => preview.locator('[data-bracket]').evaluateAll(nodes => nodes.map(node => {
      const { y, height } = (node as SVGGraphicsElement).getBBox()
      return [y + 1, y + height]
    }))
    expect(await first.count()).toBe(0)
    await name.fill('POWER')
    await expect.poll(() => first.inputValue()).toBe('4')
    await expect.poll(() => last.inputValue()).toBe('8')
    await expect.poll(range).toEqual([[4,8]])
    await first.fill('2')
    await last.fill('5')
    await expect.poll(range).toEqual([[2,5]])
    await switchGroup('View')
    await choose(controls.getByRole('radio', { name: '90', exact: true }))
    await switchGroup('Labels')
    await expect.poll(range).toEqual([[4,7]])
    await last.fill('2')
    await expect.poll(range).toEqual([[7,7]])
    await last.fill('1')
    await expect.poll(() => preview.getByRole('alert').count()).toBe(1)
    expect(await range()).toEqual([])
    await pick('I2C')
    await expect.poll(() => last.inputValue()).toBe('5')
    await expect.poll(() => first.inputValue()).toBe('1')
    await expect.poll(range).toEqual([[1,5]])
    expect(await preview.getByRole('alert').count()).toBe(0)
    await choose(controls.getByRole('radio', { name: 'End', exact: true }))
    await expect.poll(() => first.count()).toBe(0)
    expect(await last.count()).toBe(0)
    expect(await range()).toEqual([])
    await choose(controls.getByRole('radio', { name: 'Bracket', exact: true }))
    await expect.poll(range).toEqual([[1,5]])
    await name.fill('')
    await expect.poll(range).toEqual([])
    await switchGroup('View')
    await choose(controls.getByRole('radio', { name: '0', exact: true }))
    await switchGroup('Labels')
    await pick('POWER')
    await expect.poll(() => last.count()).toBe(0)
  })

  it('keeps every table beside its pins without detached legends', async () => {
    const group = await example('field-contacts-pinheader--printed-labels')
    expect.soft(await stage().getByRole('button', { name: 'PMOD' }).count()).toBe(0)
    expect.soft(await group.locator('[data-leader]').count()).toBe(0)
    const misaligned = await group.locator('[data-table]').evaluateAll(tables => tables.flatMap(table => {
      const body = table.closest('[data-header]')!.querySelector('[data-header-body]')!.getBoundingClientRect()
      const box = table.getBoundingClientRect()
      const aligned = box.right < body.left || box.left > body.right
        ? Math.max(Math.abs(box.top - body.top), Math.abs(box.bottom - body.bottom))
        : Math.max(Math.abs(box.left - body.left), Math.abs(box.right - body.right))
      return aligned > 1 ? [table.closest('[data-header]')!.getAttribute('data-header')] : []
    }))
    expect.soft(misaligned).toEqual([])
  })

  it('keeps the long EXT2 supply inside its own cell at both scales without shrinking neighbouring signals', async () => {
    const examples = stage()
    await pick('EXT2')
    await expect.poll(() => examples.locator('[data-cell="EXT2-23"]').count()).toBe(1)
    const results = []
    for (const zoom of [100,175]) {
      await content().locator('.field-controls [name="zoom"]').fill(String(zoom))
      await expect.poll(() => examples.locator('[data-header="EXT2"] [data-marker]').first().evaluate(el => el.getBoundingClientRect().width)).toBeCloseTo(9.6 * zoom / 100, 1)
      results.push(...await examples.locator('[data-header="EXT2"]').evaluateAll(headers => headers.map(header => {
        const cell = (n: number) => header.querySelector<SVGGElement>(`[data-cell="EXT2-${n}"]`)!
        const text = (n: number) => cell(n).querySelector('text')!
        const font = (n: number) => Number(text(n).getAttribute('font-size'))
        const box = cell(23).querySelector('rect')!.getBoundingClientRect()
        const labels = Array.from(cell(23).querySelectorAll('text'))
        const label = labels.map(t => window.inkBox(t))
        return {
          signal: labels.map(t => t.textContent),
          accessible: header.querySelector('[data-pin="EXT2-23"]')!.getAttribute('aria-label')!.includes('+5V_USB'),
          count: header.querySelectorAll('[data-cell]').length,
          separate: label.length === 2 && label[0].bottom <= label[1].top + 1,
          normal: font(24) === font(1) && font(1) === font(26),
          inside: label.every(line => line.left > box.left && line.right < box.right && line.top > box.top && line.bottom < box.bottom),
        }
      })))
    }
    expect(results).toEqual(Array(2).fill({ signal: ['+5V','USB'], accessible: true, count: 26, separate: true, normal: true, inside: true }))
    await pick('POWER')
    await expect.poll(() => examples.locator('[data-table]').count()).toBe(0)
  })

  it('keeps mixed ETH cells aligned with their pins through all rotations, mirrors and table settings', async () => {
    const preview = stage()
    const controls = content().locator('.docblock-argstable')
    const radio = async (name: string) => {
      const field = controls.getByRole('radio', { name, exact: true })
      await field.scrollIntoViewIfNeeded()
      await field.click()
      await expect.poll(() => field.isChecked(), { message: name }).toBe(true)
    }
    const toggle = (name: string, value: boolean) =>
      controls.locator(`label:has(input[name="${name}"])`).getByText(value ? 'True' : 'False', { exact: true }).click()
    const sample = preview.locator('figure').first()
    await pick('ETH')
    await expect.poll(() => sample.locator('[data-cell]').count()).toBe(12)
    expect(await sample.locator('[data-row-name]').allTextContents()).toEqual(['1','2'])
    expect(await sample.locator('[data-bracket]').count()).toBe(0)
    await sample.locator('[data-pin="P11-8"] [data-marker]').click()
    await expect.poll(() => preview.locator('output').innerText()).toContain('ETH_CRS_DV')
    const side = () => sample.evaluate(el => {
      const frame = el.querySelector('[data-table]')!.getBoundingClientRect()
      const body = el.querySelector('[data-header-body]')!.getBoundingClientRect()
      return frame.right < body.left ? 'left' : frame.bottom < body.top ? 'top' : frame.left > body.right ? 'right' : 'bottom'
    })
    await switchGroup('View')
    for (const mirrored of [false,true]) {
      if (mirrored) await toggle('mirror',true)
      for (const [i,angle] of [0,90,180,270].entries()) {
        await radio(String(angle))
        await expect.poll(side).toBe(['left','top','right','bottom'][(i + (mirrored ? 2 : 0)) % 4])
        for (const figure of await preview.locator('figure').all()) {
          const misses = await figure.evaluate((el, horizontal) => {
            const coordinate = (element: Element) => {
              const b = element.getBoundingClientRect()
              return horizontal ? b.x + b.width / 2 : b.y + b.height / 2
            }
            return [...el.querySelectorAll('[data-cell]')].filter(cell => {
              const ids = cell.getAttribute('data-cell')!.split(' ')
              const positions = ids.map(id => coordinate(el.querySelector(`[data-pin="${id}"] [data-marker]`)!))
              return Math.abs(coordinate(cell) - positions.reduce((a,b) => a+b,0) / ids.length) > 1
            }).map(cell => cell.textContent)
          }, angle === 90 || angle === 270)
          expect.soft(misses).toEqual([])
        }
        expect(await sample.locator('[data-pin="P11-8"]').getAttribute('aria-pressed')).toBe('true')
      }
    }
    await radio('0')
    await toggle('mirror',false)
    await switchGroup('Labels')
    await choose(controls.locator('input[value="Right"][name$="-labelSide"]'))
    await expect.poll(side).toBe('right')
    const shared = controls.locator('textarea[name="sharedPositions"]')
    expect(await shared.inputValue()).toBe('1, 2')
    await shared.fill('1')
    await expect.poll(() => sample.locator('[data-cell]').count()).toBe(13)
    await shared.fill('3')
    await expect.poll(() => preview.getByRole('alert').innerText()).toMatch(/different/i)
    expect(await sample.locator('[data-cell]').count()).toBe(14)
    await shared.fill('')
    await expect.poll(() => preview.getByRole('alert').count()).toBe(0)
    await expect.poll(() => sample.locator('[data-cell]').count()).toBe(14)
    await shared.fill('1-2')
    await expect.poll(() => sample.locator('[data-cell]').count()).toBe(12)
    await radio('Grid')
    await expect.poll(() => sample.locator('[data-table]').getAttribute('data-table')).toBe('Grid')
    await radio('Open')
    await expect.poll(() => sample.locator('[data-table] path').count()).toBe(0)
    expect(await controls.locator('input[name="tableOffset"]').count()).toBe(0)
    await radio('Inline')
    await expect.poll(() => preview.locator('[data-table]').count()).toBe(0)
    await expect.poll(() => shared.count()).toBe(0)
    await toggle('stagger',true)
    await expect.poll(() => sample.locator('[data-stagger]').count()).toBe(6)
    await toggle('stagger',false)
    await pick('POWER')
  })

  it('centres the ICSP title on the bracket between its two arms', async () => {
    const icsp = (await example('field-contacts-pinheader--programming')).locator('[data-header="ICSP"]')
    const offset = await icsp.evaluate(svg => {
      const text = svg.querySelector('[data-header-name]')!
      const label = text.getBoundingClientRect()
      const path = svg.querySelector('[data-bracket]')!.getBoundingClientRect()
      return {
        x: label.left + label.width / 2 - path.left - path.width / 2,
        y: label.top + label.height / 2 - path.top,
        size: parseFloat(getComputedStyle(text).fontSize),
      }
    })
    expect(Math.abs(offset.x)).toBeLessThan(1)
    expect(Math.abs(offset.y)).toBeLessThan(1)
    expect(offset.size).toBeGreaterThanOrEqual(11)
  })

  it('keeps row names, bank identities, secondary labels and adjacent grounds independent', async () => {
    const stageView = stage()
    const controls = content().locator('.docblock-argstable')
    const sample = stageView.locator('figure').first()
    const radio = async (name: string) => {
      const field = controls.getByRole('radio', { name, exact: true })
      await field.scrollIntoViewIfNeeded()
      await field.click()
      await expect.poll(() => field.isChecked(), { message: name }).toBe(true)
    }
    const shared = controls.locator('textarea[name="sharedPositions"]')
    const names = controls.locator('textarea[name="rowNames"]')
    await pick('SAI1')
    await expect.poll(() => sample.locator('[data-cell]').count()).toBe(10)
    expect(await shared.inputValue()).toBe('1, 2, 5, 6, 7, 8')
    await shared.fill('1-2, 5-8')
    for (const [num,bank] of [[9,'A'],[10,'B']]) {
      await sample.locator(`[data-pin="P9-${num}"] [data-marker]`).click()
      await expect.poll(() => stageView.locator('output').innerText()).toContain('SAI1_SCK_' + bank)
    }
    await switchGroup('Rows')
    await names.fill('A, A')
    await expect.poll(() => stageView.getByRole('alert').innerText()).toMatch(/distinct/)
    await names.fill('A, B')
    await controls.getByRole('combobox', { name: 'Row name position' }).selectOption({ label: 'Both' })
    await expect.poll(() => sample.locator('[data-row-name]').allTextContents()).toEqual(['A','A','B','B'])
    await switchGroup('Labels')
    await pick('JTAG')
    await expect.poll(() => sample.locator('[data-pin^="JTAG-"]').count()).toBe(20)
    await expect.poll(() => shared.count()).toBe(0)
    await radio('Table')
    await shared.waitFor()
    await expect.poll(() => sample.locator('[data-cell]').count()).toBe(20)
    await expect.poll(() => sample.locator('[data-secondary-label]').allTextContents()).toEqual(['10k→GND','10k→GND'])
    await pick('POWER')
    await expect.poll(() => sample.locator('[data-pin^="CN2-"]').count()).toBe(8)
    await expect.poll(() => shared.count()).toBe(0)
    await radio('Table')
    await expect.poll(() => sample.locator('[data-cell]').count()).toBe(8)
    await shared.fill('6-7')
    await expect.poll(() => sample.locator('[data-cell="CN2-6 CN2-7"]').allTextContents()).toEqual(['GND'])
    expect(await sample.locator('[data-pin]').count()).toBe(8)
    await content().getByRole('button', { name: 'Reset controls' }).click()
    await expect.poll(() => sample.locator('[data-table]').count()).toBe(0)
  })

  it('builds the Netduino power step with PinHeader controls alone and preserves NC', async () => {
    await pick('Netduino power')
    const sample = stage()
    const field = content().locator('textarea[name="depths"]')
    const sections = () => sample.locator('[data-table="Grid"]').count()
    await expect.poll(sections).toBe(2)
    expect(await sample.locator('[data-header-name]').allTextContents()).toEqual(['Power'])
    expect(await sample.locator('[data-cell="NC"]').textContent()).toBe('')
    expect(await sample.locator('[data-pin="NC"] [data-nc]').count()).toBe(1)
    const before = await sample.locator('[data-header-name]').boundingBox()
    await content().locator('input[name="captionOffset"]').fill('0')
    await expect.poll(async () => (await sample.locator('[data-header-name]').boundingBox())!.y).toBeLessThan(before!.y)
    await field.fill('1,2')
    await expect.poll(() => sample.getByRole('alert').count()).toBe(1)
    await field.fill('1,1,1,2,2,2,3,3')
    await expect.poll(sections).toBe(3)
    await field.fill('')
    await expect.poll(sections).toBe(1)
    await pick('Netduino analog')
    await expect.poll(() => sample.locator('[data-header-name]').allTextContents()).toEqual(['Analog In'])
    expect(await sample.locator('[data-pin]').count()).toBe(6)
  })

  it('links the Open746I-C board to each of its 25 mapped headers', async () => {
    const board = await example('field-contacts-pinheader--open-board')
    const targets = board.locator('[data-slot=pins]')
    await targets.first().waitFor()
    expect(await targets.locator('[data-object][data-pin][role=button][tabindex="0"]').count()).toBe(358)
    expect(await board.locator('[data-assembly="open746i-c"] [data-daughter]').count()).toBe(1)
    const detail = board.locator('[data-header-detail] [data-header]')
    expect(await detail.getAttribute('data-header')).toBe('POWER')
    await targets.locator('[data-pin^="P4-"]').first().click()
    await expect.poll(() => detail.getAttribute('data-header')).toBe('I2C')
    expect(await detail.locator('[data-row-name]').allTextContents()).toEqual(['I2C1', 'I2C4'])
    await targets.locator('[data-pin^="CN5-"]').first().press('Enter')
    await expect.poll(() => detail.getAttribute('data-header')).toBe('ICSP')
    expect(await detail.locator('[data-pin]').count()).toBe(6)
    const select = board.getByRole('combobox')
    const refs = await select.locator('option').evaluateAll(nodes => nodes.map(n => n.getAttribute('value')!))
    expect(new Set(refs).size).toBe(25)
    for (const ref of refs) {
      await select.selectOption(ref)
      const current = targets.locator(`[data-pin^="${ref}-"]`)
      await expect.poll(() => current.locator('xpath=self::*[@aria-pressed="true"]').count()).toBe(1)
      const ids = await current.evaluateAll(pins => pins.map(p => p.getAttribute('data-pin')))
      expect(ids.length).toBeGreaterThan(0)
      const expected = boardHeader(open746ic,ref)!.rows.flat().map(pin => pin.id)
      expect(ids.sort(), ref).toEqual(expected.toSorted())
      expect(await detail.locator('[data-pin]').evaluateAll(pins => pins.map(p => p.getAttribute('data-pin'))), ref).toEqual(expected)
      expect.soft(await detail.locator('[data-bracket]').count(), ref).toBe(['CN2', 'CN3'].includes(ref) ? 1 : 0)
      const untitled = ['P18','P19','P20','P21','CN1','CN4'].includes(ref)
      expect.soft(await detail.locator('[data-header-name]').count(), ref).toBe(untitled ? 0 : 1)
      if (untitled) expect.soft(await board.locator(`[data-ref="base:${ref}"] [data-header-name]`).count(),ref).toBe(0)
      expect(await detail.evaluate(svg => svg.getBoundingClientRect().width - svg.parentElement!.clientWidth), ref).toBeLessThan(1)
    }
  })

  it('keeps SDMMC on the right and its nine printed signals below P6 in both board views', async () => {
    const board = await example('field-contacts-pinheader--open-board')
    const catalogue = await visit(second, 'field-contacts-pinheader--boards')
    await board.locator('[data-object][data-pin^="P6-"] [data-marker]').first().click()
    await catalogue.getByRole('combobox', { name: 'Source' }).selectOption('Open746I-C')
    await catalogue.getByRole('combobox', { name: 'Connector' }).selectOption('P6')
    for (const view of [board.locator('[data-header-detail]'), catalogue]) {
      const detail = view.locator('[data-header="SDMMC"]')
      await detail.waitFor()
      expect.soft(await detail.locator('[data-bracket]').count()).toBe(0)
      const printed = await detail.evaluate(svg => {
        const body = svg.querySelector('[data-header-body]')!.getBoundingClientRect()
        const name = svg.querySelector('[data-header-name]')!.getBoundingClientRect()
        const labels = [...svg.querySelectorAll('text')].filter(el => el.getBoundingClientRect().top >= body.bottom)
        return { right: name.left > body.right, vertical: name.height > name.width, signals: labels.map(el => el.textContent) }
      })
      expect.soft(printed).toEqual({ right: true, vertical: true, signals: ['3.3V', 'GND', 'D0', 'CMD', 'CLK', 'D3', 'D2', 'D1', 'CD'] })
    }
    await catalogue.locator('[data-pin="P6-4"] [data-marker]').click()
    expect(await catalogue.locator('[data-pin="P6-4"]').getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps the selected I2C bus through rotation, mirroring and a custom caption', async () => {
    const preview = stage()
    const controls = content().locator('.docblock-argstable')
    await pick('I2C')
    const group = preview.locator('figure').first()
    expect(await preview.innerText()).not.toMatch(/Open746I-C|P4|2 × 5|2\.54 mm/)
    expect(await preview.locator('[data-header-name], [data-bracket]').count()).toBe(0)
    const chosen = group.locator('[data-pin="P4-5"]')
    await chosen.locator('[data-marker]').click()
    await expect.poll(() => preview.locator('output').innerText()).toContain('I2C4_SDA')
    await switchGroup('View')
    for (const angle of [90, 180, 270, 0]) {
      const rotation = controls.getByRole('radio', { name: String(angle), exact: true })
      await rotation.click()
      await expect.poll(() => rotation.isChecked()).toBe(true)
      const horizontal = angle === 90 || angle === 270
      await expect.poll(() => group.locator('svg > g').first().getAttribute('transform')).toBe(horizontal ? 'rotate(-90)' : null)
      expect(await chosen.getAttribute('aria-pressed')).toBe('true')
    }
    const mirror = controls.locator('label:has(input[name="mirror"])')
    const first = group.locator('[data-row-name]').first()
    for (const mirrored of [true, false]) {
      await mirror.getByText(mirrored ? 'True' : 'False', { exact: true }).click()
      await expect.poll(() => mirror.locator('input').isChecked()).toBe(mirrored)
      await expect.poll(() => first.textContent()).toBe(mirrored ? 'I2C4' : 'I2C1')
    }
    const name = controls.locator('textarea[name="name"]')
    await switchGroup('Labels')
    await name.fill('BUS')
    await expect.poll(() => name.inputValue()).toBe('BUS')
    await expect.poll(() => preview.locator('[data-header-name]').allTextContents()).toEqual(['BUS'])
    await name.fill('')
    await expect.poll(() => name.inputValue()).toBe('')
    await expect.poll(() => preview.locator('[data-header-name], [data-bracket]').count()).toBe(0)
    expect(await group.locator('[data-row-name]').allTextContents()).toEqual(['I2C1', 'I2C4'])
    expect(await chosen.getAttribute('aria-pressed')).toBe('true')
    await pick('POWER')
  })
})

describe('Field/Contacts/Pin', () => {
  beforeEach(async () => {
    await visit(page, 'field-contacts-pin--docs')
    await stage().locator('figure').first().waitFor()
  })

  it('keeps separate Pin label controls together with the placement control', async () => {
    const controls = content().locator('.docblock-argstable')
    const names = async () => (await controls.locator('tbody tr > td:first-child').allTextContents()).map(name => name.replace(/\*$/, ''))
    expect(await names()).toEqual(['Contact type', 'Connection', 'Mount', 'Label', 'Field zoom (%)'])
    await controls.locator('textarea[name="label"]').fill('PA14')
    await controls.getByRole('combobox', { name: 'Connection' }).selectOption('1 wire')
    await expect.poll(names).toEqual(['Contact type', 'Connection', 'Mount', 'Label', 'Secondary label', 'Label side', 'Wire colour', 'Field zoom (%)'])
    const description = (name: string) => controls.getByRole('row').filter({ hasText: name }).locator('td').nth(1)
    expect(await description('Mount').innerText()).toMatch(/wired/i)
    expect(await description('Wire colour').innerText()).toMatch(/auto/i)
    expect(await controls.getByRole('radio').count()).toBe(6)
    expect(await controls.locator('select option').count()).toBeGreaterThanOrEqual(13)
    expect(await controls.getByRole('slider').count()).toBe(1)
    expect(await controls.getByRole('textbox').count()).toBe(2)
  })

  it('updates the Pin snippet with the selected mount and returns to the socket', async () => {
    const example = content().locator('.ref-preview')
    const toggle = example.locator('.docblock-code-toggle')
    const code = example.locator('pre').first()
    const controls = content().locator('.docblock-argstable')
    await toggle.click()
    await code.waitFor()
    expect(await code.textContent()).toMatch(/import\s*\{[^}]*\bPinPreview\b[^}]*\}\s*from/)
    for (const name of ['Lead', 'Socket']) {
      const mount = controls.getByRole('radio', { name })
      await mount.click()
      await expect.poll(() => code.textContent()).toContain(`mount="${name}"`)
      await expect.poll(() => mount.isChecked()).toBe(true)
      expect(await example.getByRole('button', { name: 'Incomplete code snippet' }).count()).toBe(0)
    }
    await toggle.click()
  })

  it('keeps the electrical roles gallery with a marker and description for each role', async () => {
    const roles = (await example('field-contacts-pin--electrical-roles')).locator('dl')
    expect(await roles.locator('dt svg').count()).toBeGreaterThanOrEqual(24)
    expect(await roles.locator('dd').count()).toBe(await roles.locator('dt').count())
  })

  it('shows only the H405 pull-downs in the double row and keeps real NC crossed', async () => {
    const rows = (await example('field-contacts-pin--labels')).locator('figure')
    expect(await rows.locator('[data-secondary-label]').allTextContents()).toEqual(['10k→GND', '10k→GND'])
    const jtag = rows.nth(1)
    for (const [id, name] of [['JTAG-11', 'RTCK'], ['JTAG-17', 'NC']]) {
      const pin = jtag.locator(`[data-pin="${id}"]`)
      expect(await pin.locator('text').textContent()).toBe(name + ' 10k→GND')
      expect(await pin.locator('[data-nc], path, title, [role=tooltip]').count()).toBe(0)
      const ordinary = jtag.locator('[data-pin="JTAG-13"] [data-marker]')
      const fill = (e: Element) => getComputedStyle(e).fill
      expect(await pin.locator('[data-marker]').evaluate(fill)).toBe(await ordinary.evaluate(fill))
    }
    expect(await (await example('field-contacts-pin--arduino-uno')).locator('[data-pin="POWER-1"] [data-nc]').count()).toBe(1)
  })

  it('shows the H405 labels in their controls and lets either line be edited separately', async () => {
    const stage = content().locator('.ref-preview .sb-story')
    const input = content().locator('textarea[name="label"]')
    const secondInput = content().locator('textarea[name="secondaryLabel"]')
    const secondary = stage.locator('figure [data-secondary-label]')
    const select = (name: string) => content().getByRole('combobox', { name: ['Node', 'NC'].includes(name) ? 'Contact type' : 'Connection' }).selectOption({ label: name })
    expect(await secondInput.count()).toBe(0)
    await select('Node')
    await expect.poll(() => input.inputValue()).toBe('RTCK')
    await expect.poll(() => secondInput.inputValue()).toBe('10k→GND')
    await select('NC')
    await expect.poll(() => input.inputValue()).toBe('')
    await expect.poll(() => secondInput.count()).toBe(0)
    await input.fill('NRST')
    await expect.poll(() => secondInput.inputValue()).toBe('')
    await input.fill('')
    await expect.poll(() => secondInput.count()).toBe(0)
    await select('Node')
    await select('2 wires')
    await expect.poll(() => secondary.allTextContents()).toEqual(['10k→GND'])
    expect(await stage.locator('figure [data-pin-junction]').count()).toBe(1)
    await expect.poll(() => secondInput.inputValue()).toBe('10k→GND')
    await secondInput.fill('')
    await expect.poll(() => stage.locator('figure text').allTextContents()).toEqual(['RTCK'])
    await secondInput.fill('4.7k→3V3')
    await expect.poll(() => secondary.allTextContents()).toEqual(['4.7k→3V3'])
    await input.fill('SENSE')
    await expect.poll(() => stage.locator('figure text').allTextContents()).toEqual(['SENSE 4.7k→3V3'])
    await select('Contact')
    await expect.poll(() => stage.locator('figure text').count()).toBe(0)
    await select('Free')
    await expect.poll(() => secondary.count()).toBe(1)
    await expect.poll(() => secondInput.inputValue()).toBe('4.7k→3V3')
    await secondInput.fill('')
    await expect.poll(() => secondary.count()).toBe(0)
    await expect.poll(() => input.inputValue()).toBe('SENSE')
    await input.fill('')
    await expect.poll(() => stage.locator('figure text').count()).toBe(0)
    await select('NC')
  })

  it('edits the optional label and its side on the primary preview', async () => {
    const controls = content().locator('.docblock-argstable')
    const label = stage().locator('figure').first().locator('text')
    const input = controls.locator('textarea[name="label"]')
    expect(await label.count()).toBe(0)
    await input.fill('PA14')
    await label.waitFor()
    expect(await label.textContent()).toBe('PA14')
    await choose(controls.getByRole('radio', { name: 'left' }))
    await expect.poll(() => label.getAttribute('text-anchor')).toBe('end')
    await expect.poll(() => input.inputValue()).toBe('PA14')
    await input.fill('')
    await label.waitFor({ state: 'detached' })
  })
})

describe('Field/Contacts/Jumper', () => {
  it('previews the entire cap on either pair even when hit areas split the centre post', async () => {
    const docs = await visit(page, 'field-contacts-jumper--docs')
    const closeUp = stage().locator('figure').first()
    const field = stage().locator('figure').last()
    const caps = () => stage().locator('[data-shunt]').evaluateAll(items => items.map(e => e.getAttribute('data-shunt')))
    const pair = (name: string) => closeUp.getByRole('button', { name: 'Posts ' + name })
    expect(await stage().locator('button').allTextContents()).toEqual([])
    await pair('1–2').click()
    await expect.poll(caps).toEqual([])
    for (const [i, name] of ['1–2', '2–3'].entries()) {
      const target = pair(name)
      await target.hover()
      expect(await target.evaluate(node => getComputedStyle(node).stroke)).toBe('none')
      const outline = closeUp.locator('[data-cap-outline]').nth(i)
      expect(await outline.evaluate(node => getComputedStyle(node).opacity)).toBe('1')
      const ends = await closeUp.locator('[data-post]').evaluateAll(posts => posts.map(post => {
        const box = post.getBoundingClientRect()
        return box.x + box.width / 2
      }))
      const box = (await outline.boundingBox())!
      expect(box.x).toBeLessThan(ends[i])
      expect(box.x + box.width).toBeGreaterThan(ends[i+1])
      expect(box.x + box.width / 2).toBeCloseTo((ends[i] + ends[i+1]) / 2, 1)
    }
    await pair('2–3').click()
    await expect.poll(caps).toEqual(['2-3'])
    await field.getByRole('button', { name: 'Posts 1–2' }).click()
    await expect.poll(caps).toEqual(['1-2'])
    await pair('1–2').press('Space')
    await expect.poll(caps).toEqual([])
    await pair('2–3').press('Enter')
    await expect.poll(caps).toEqual(['2-3'])
    const layout = docs.getByRole('combobox', { name: 'Post layout' })
    await layout.selectOption('Power block')
    await expect.poll(caps).toEqual(['1-4'])
    await layout.selectOption({ index: 0 })
    await expect.poll(() => layout.inputValue(), { timeout: 5000 }).toBe('Three posts')
    await expect.poll(caps).toEqual(['1-2'])
    await pair('2–3').click()
    await expect.poll(caps).toEqual(['2-3'])
  })

  it('keeps both selectors independent on touch and preserves the choice across label and scale changes', async () => {
    const touch = await openPage(browser, { hasTouch: true, viewport: { width: 390, height: 800 } })
    try {
      const docs = await visit(touch, 'field-contacts-jumper--docs', 'dark')
      const group = (name: string) => inspectGroup(docs, name)
      const field = (key: string) => docs.locator(`.field-controls [name="${key}"]`)
      const preview = docs.locator('.ref-preview')
      const caps = () => preview.locator('[data-shunt]').evaluateAll(items => items.map(e => e.getAttribute('data-shunt')))
      await docs.getByRole('combobox', { name: 'Post layout' }).selectOption('Dual selector')
      await expect.poll(caps).toEqual(['1-3'])
      await choose(docs.getByRole('group', { name: 'Fitted caps' }).getByRole('checkbox', { name: '3', exact: true }))
      await expect.poll(caps).toEqual(['1-3','2-4'])
      await preview.getByRole('button', { name: 'Posts 3–5' }).first().tap()
      await expect.poll(caps).toEqual(['3-5','2-4'])
      await field('angle').fill('90')
      await group('Label')
      await field('caption').fill('CFG')
      await field('labelSize').fill('2.5')
      await choose(docs.getByRole('radio', { name: '-90', exact: true }))
      const label = preview.locator('[data-feature=label]').first()
      await expect.poll(() => label.textContent()).toBe('CFG')
      await expect.poll(() => label.getAttribute('font-size')).toBe('2.5')
      await expect.poll(() => label.getAttribute('transform')).toContain('rotate(-90)')
      await group('View')
      await field('zoom').fill('10')
      await expect.poll(() => preview.locator('[data-jumper]').last().getAttribute('data-tier')).toBe('silhouette')
      await expect.poll(caps).toEqual(['3-5','2-4'])
      await preview.getByRole('button', { name: 'Posts 2–4' }).first().tap()
      await expect.poll(caps).toEqual(['3-5'])
    } finally {
      await touch.close()
    }
  })
})

it('edits a generic label without loading a board preset, then checks placement and visibility', async () => {
  const docs = await visit(page, 'field-boards-boardtext--docs')
  const field = (key: string) => docs.locator(`.field-controls [name="${key}"]`)
  const legend = stage().locator('[data-silk-role=legend]')
  expect(await stage().locator('[data-bank]').count()).toBe(0)
  await field('text').fill('TEST')
  await field('textSize').fill('3')
  await expect.poll(() => legend.textContent()).toBe('TEST')
  await expect.poll(() => legend.locator('text').getAttribute('font-size')).toBe('3')
  await field('inverse').press('Space')
  await expect.poll(() => legend.locator('path').count()).toBe(0)
  await switchGroup('Placement')
  await field('dx').fill('3')
  await field('angle').fill('90')
  await expect.poll(() => legend.getAttribute('transform')).toBe('translate(25 9) rotate(90) scale(1)')
  await field('zoom').fill('10')
  await expect.poll(() => stage().locator('[data-silkscreen]').count()).toBe(0)
  await field('zoom').fill('100')
  await expect.poll(() => legend.textContent()).toBe('TEST')
})

it('restores independent text, backing, line and logo settings and composes them only in examples', async () => {
  const field = (key: string) => content().locator(`.field-controls [name="${key}"]`)
  const toggle = (key: string) => field(key).press('Space')
  const legend = stage().locator('[data-silk-role=legend]')
  await visit(page, 'field-boards-boardtext--docs')
  await field('text').fill('GND')
  await field('textSize').fill('2.5')
  await expect.poll(() => legend.textContent()).toBe('GND')
  expect(await legend.locator('path').count()).toBe(1)
  expect(await legend.locator('text').getAttribute('fill')).toBe('var(--card)')
  await toggle('inverse')
  await expect.poll(() => legend.locator('path').count()).toBe(0)
  expect(await legend.locator('text').getAttribute('fill')).toBe('var(--foreground)')
  await toggle('showText')
  await expect.poll(() => stage().locator('[data-silkscreen]').count()).toBe(0)
  for (const key of ['text', 'textSize', 'inverse']) await expect.poll(() => field(key).count()).toBe(0)
  await switchGroup('Placement')
  await switchGroup('Print')
  await toggle('showText')
  await expect.poll(() => legend.textContent()).toBe('GND')
  expect(await field('inverse').isChecked()).toBe(false)
  expect(await legend.locator('text').getAttribute('font-size')).toBe('2.5')

  await visit(page, 'field-boards-boardline--docs')
  await field('length').fill('9')
  await field('stroke').fill('0.4')
  await toggle('showLine')
  await expect.poll(() => field('length').count()).toBe(0)
  expect(await field('stroke').count()).toBe(0)
  await expect.poll(() => stage().locator('[data-silkscreen]').count()).toBe(0)
  await toggle('showLine')
  const rule = stage().locator('[data-silk-role=line]')
  await expect.poll(() => rule.locator('path').count()).toBe(1)
  expect(await rule.locator('text').count()).toBe(0)
  const line = await rule.locator('path').evaluate(path => {
    const { y, width, height } = (path as SVGPathElement).getBBox()
    return { y, width, height }
  })
  expect(line.width).toBeCloseTo(9)
  expect(line.height).toBeCloseTo(.4)
  expect(line.y + line.height / 2).toBeCloseTo(0)

  await visit(page, 'field-boards-boardlogo--docs')
  const logo = stage().locator('[data-silk-role=logo]')
  await field('symbolHeight').fill('5')
  await toggle('symbol')
  await expect.poll(() => logo.count()).toBe(0)
  await expect.poll(() => field('symbolHeight').count()).toBe(0)
  await toggle('symbol')
  await expect.poll(() => logo.count()).toBe(1)
  expect(await legend.count()).toBe(0)
  expect(Number(await field('symbolHeight').inputValue())).toBe(5)
  const assembly = await example('field-boards-boardline--arduino-uno')
  expect(await assembly.locator('[data-silk-role=logo]').count()).toBe(2)
  expect(await assembly.locator('[data-silk-role=legend]').count()).toBeGreaterThan(0)
})

it('rotates and relabels the joystick independently of its cap, hit area and press bounce', async () => {
  const docs = await visit(page, 'field-controls-joystick--docs')
  const field = (key: string) => docs.locator(`.field-controls [name="${key}"]`)
  const stick = stage().locator('.joystick')
  expect(await stage().innerText()).not.toMatch(/JMP|GPIO|Open746/)
  await field('capDiameterMm').fill('3.8')
  await field('centerRadiusMm').fill('2.6')
  await expect.poll(() => stick.locator('.stick circle').getAttribute('r')).toBe('1.9')
  await expect.poll(() => stick.getAttribute('data-center-radius')).toBe('2.6')
  await choose(docs.getByRole('radio', { name: '90', exact: true }))
  await switchGroup('Markings')
  await field('upLabel').fill('UP')
  await field('labelSize').fill('2')
  const up = stick.locator('[data-id=up] text')
  await expect.poll(() => up.textContent()).toBe('UP')
  await expect.poll(() => up.getAttribute('font-size')).toBe('2')
  await expect.poll(() => up.getAttribute('transform')).toContain('rotate(-90')
  const before = Number(await up.getAttribute('y'))
  await field('labelGap').fill('1.5')
  await expect.poll(async () => Number(await up.getAttribute('y'))).toBeCloseTo(before - 1.5)
  expect(await stage().locator('[data-edge]').count()).toBe(0)
  await stick.focus()
  await page.keyboard.down('ArrowRight')
  await expect.poll(() => stick.getAttribute('data-direction')).toBe('up')
  await page.keyboard.up('ArrowRight')
  await expect.poll(() => stick.getAttribute('data-direction')).toBe('neutral')
})
