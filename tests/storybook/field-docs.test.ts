import { existsSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import type { StoryIndex } from 'storybook/internal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../../storybook-static')
const index: StoryIndex = JSON.parse(readFileSync(resolve(root, 'index.json'), 'utf8'))
const entries = Object.values(index.entries)
const titles = new Set(entries.filter(e => e.title.startsWith('Field/') || e.importPath.startsWith('./src/components/field/')).map(e => e.title))
const origin = 'http://storybook.test'
let browser: Browser
let page: Page

beforeAll(async () => {
  browser = await chromium.launch()
  page = await browser.newPage()
  page.setDefaultTimeout(5_000)
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    const path = resolve(root, '.' + url.pathname)
    if (url.origin !== origin || !path.startsWith(root + sep) || !existsSync(path)) return route.abort()
    return route.fulfill({ path })
  })
})

afterAll(async () => browser?.close())

it('keeps the Pin playground first and includes its wiring, role and placement examples', () => {
  const pins = entries.filter(e => e.title === 'Field/Pin' && e.type === 'story').map(e => e.id)
  expect(pins[0]).toBe('field-pin--playground')
  expect(pins).toEqual(expect.arrayContaining([
    'field-pin--connections', 'field-pin--electrical-roles', 'field-pin--labels',
    'field-pin--detail', 'field-pin--module-placement', 'field-pin--arduino-uno',
  ]))
})

for (const title of titles) {
  describe(title, () => {
    const component = entries.filter(e => e.title === title)
    const docs = component.filter(e => e.type === 'docs')
    const stories = component.filter(e => e.type === 'story')
    const content = () => page.locator('#storybook-docs .sbdocs-content')

    beforeAll(async () => {
      expect(title).toMatch(/^Field\//)
      expect(docs).toHaveLength(1)
      expect(stories.length).toBeGreaterThan(1)
      await page.goto(`${origin}/iframe.html?viewMode=docs&id=${docs[0].id}`, { timeout: 20_000 })
      await content().locator('h1').first().waitFor({ timeout: 45_000 })
      await page.waitForFunction(() => [...document.querySelectorAll('.sbdocs-content .sb-story')].every(s => s.firstElementChild?.hasChildNodes()), undefined, { timeout: 15_000 })
    }, 90_000)

    it('shows the first preview once, then controls and the remaining stories in order', async () => {
      expect.soft(docs[0].tags, 'Field pages use Autodocs').toContain('autodocs')
      expect.soft(docs[0].importPath).toBe(stories[0].importPath)
      const blocks = await content().evaluate(root => [...root.children].flatMap(block => {
        if (block.matches('h1, h2')) return [block.tagName + ' ' + block.textContent]
        if (block.matches('.sb-anchor')) return [...block.children].flatMap(child => {
          if (child.matches('h3')) return ['H3 ' + child.textContent]
          if (child.matches('.sbdocs-preview-actions') && child.querySelector('.docblock-code-toggle[aria-expanded="false"]')) return []
          return [child.querySelector('.sb-story')?.id ?? child.tagName]
        })
        if (block.querySelector('.docblock-argstable tbody :is(input, select, textarea, button)')) return ['Controls']
        return [block.tagName]
      }))
      expect(blocks).toEqual([
        'H1 ' + title.split('/').at(-1), `story--${stories[0].id}--primary`, 'Controls',
        'H2 Stories', ...stories.slice(1).flatMap(s => ['H3 ' + s.name, 'story--' + s.id]),
      ])
    })

    it('offers complete code snippets for every preview', async () => {
      const actions = content().locator('.sbdocs-preview-actions')
      expect(await actions.locator('.docblock-code-toggle').count()).toBe(stories.length)
      const warnings = await actions.getByRole('button', { name: 'Incomplete code snippet' })
        .evaluateAll(buttons => buttons.map(button => button.closest('.sb-anchor')?.id))
      expect(warnings).toEqual([])
    })

    it('keeps type badges and lists of control choices out of descriptions', async () => {
      const table = content().locator('.docblock-argstable')
      const rows = await table.evaluate((el: HTMLTableElement) => {
        const headers = [...el.tHead!.rows[0].cells].map(cell => cell.innerText.trim())
        const description = headers.indexOf('Description')
        const control = headers.indexOf('Control')
        return [...el.tBodies[0].rows].flatMap(row => {
          if (row.cells.length !== headers.length) return []
          const cell = row.cells[description]
          const text = cell.innerText.trim()
          const badges = [...cell.querySelectorAll('span, code, summary')].filter(item =>
            item.textContent.trim() && getComputedStyle(item).fontFamily.includes('monospace'))
          const choices = row.cells[control].querySelectorAll<HTMLInputElement | HTMLOptionElement>('option, input[type=radio], input[type=checkbox]')
          const values = new Set([...choices].map(choice => choice.value.toLowerCase()).filter(value => value && value !== 'on'))
          const words = text.toLowerCase().split(/[^\p{L}\p{N}-]+/u)
          const listed = words.filter((word, i) => values.has(word) && values.has(words[i + 1]))
          return [{ name: row.cells[0].innerText, text, badges: badges.length, listed }]
        })
      })
      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows) {
        expect.soft(row.badges, row.name).toBe(0)
        expect.soft(row.text, row.name).not.toMatch(/^(string|boolean|number|object|enum|array|function|Side)$/i)
        expect.soft(row.listed, row.name).toEqual([])
      }
    })

    it('keeps middle dots and bullet separators out of captions and accessible names', async () => {
      const labels = await content().evaluate(root => {
        const captions = root.cloneNode(true) as HTMLElement
        captions.querySelectorAll('[data-slot="component"], pre, code').forEach(n => n.remove())
        return [
          captions.textContent,
          ...Array.from(captions.querySelectorAll('[aria-label]'), n => n.getAttribute('aria-label')!),
        ]
      })
      expect(labels.filter(text => /[·•‧⋅∙]/u.test(text))).toEqual([])
    })

    if (title === 'Field/PinHeader') {
      const stage = () => content().locator('#story--field-pinheader--playground--primary')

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
        await expect.poll(() => captions.allTextContents()).toEqual(['POWER', 'POWER'])
        expect(await brackets.count()).toBe(2)
        await name.fill('   ')
        await expect.poll(() => captions.count()).toBe(0)
        expect(await brackets.count()).toBe(0)
        await name.fill('')
        await expect.poll(() => name.inputValue()).toBe('')
      })

      it('keeps names on every reference example, a common body colour and the correct POWER range', async () => {
        const headers = content().locator('.sb-story:not(#story--field-pinheader--playground--primary) svg[data-header]')
        expect(await headers.count()).toBeGreaterThanOrEqual(16)
        const names = await headers.evaluateAll(nodes => nodes.map(node => node.querySelector('[data-header-name]')?.textContent?.trim()))
        expect(names.every(Boolean)).toBe(true)
        expect(names).toEqual(expect.arrayContaining(['POWER', 'JTAG', 'ICSP', 'I2C', 'SWD']))
        const colours = await content().locator('[data-header-body]').evaluateAll(items => items.map(e => getComputedStyle(e).fill))
        expect(new Set(colours).size).toBe(1)
        expect(colours[0]).not.toMatch(/none|transparent/)
        const labels = content().locator('#story--field-pinheader--labels')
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
        const pick = (name: string) => preview.getByRole('button', { name, exact: true }).click()
        expect(await first.inputValue()).toBe('4')
        expect(await last.inputValue()).toBe('8')
        await name.fill('POWER')
        await expect.poll(range).toEqual([[4,8], [4,8]])
        await first.fill('2')
        await last.fill('5')
        await expect.poll(range).toEqual([[2,5], [2,5]])
        await controls.getByRole('radio', { name: '90°', exact: true }).check()
        await expect.poll(range).toEqual([[4,7], [4,7]])
        await last.fill('2')
        await expect.poll(range).toEqual([[7,7], [7,7]])
        await last.fill('1')
        await expect.poll(() => preview.getByRole('alert').count()).toBe(1)
        expect(await range()).toEqual([])
        await pick('I2C')
        await expect.poll(() => last.inputValue()).toBe('5')
        expect(await first.inputValue()).toBe('1')
        await expect.poll(range).toEqual([[1,5], [1,5]])
        expect(await preview.getByRole('alert').count()).toBe(0)
        await controls.getByRole('radio', { name: 'End', exact: true }).check()
        await expect.poll(() => first.count()).toBe(0)
        expect(await last.count()).toBe(0)
        expect(await range()).toEqual([])
        await controls.getByRole('radio', { name: 'Bracket', exact: true }).check()
        await expect.poll(range).toEqual([[1,5], [1,5]])
        await name.fill('')
        await expect.poll(range).toEqual([])
        await controls.getByRole('radio', { name: '0°', exact: true }).check()
        await pick('POWER')
        await expect.poll(() => last.inputValue()).toBe('8')
      })

      it('keeps every table beside its pins without detached legends', async () => {
        const group = content().locator('#story--field-pinheader--printed-labels')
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

      it('keeps mixed ETH cells aligned with their pins through all rotations, mirrors and table settings', async () => {
        const preview = stage()
        const controls = content().locator('.docblock-argstable')
        const pick = (name: string) => preview.getByRole('button', { name, exact: true }).click()
        const radio = (name: string) => controls.getByRole('radio', { name, exact: true }).check()
        const toggle = (name: string, value: boolean) =>
          controls.locator(`label[aria-label="${name}"]`).getByText(value ? 'True' : 'False', { exact: true }).click()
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
        for (const mirrored of [false,true]) {
          if (mirrored) await toggle('mirror',true)
          for (const [i,angle] of [0,90,180,270].entries()) {
            await radio(angle + '°')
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
        await radio('0°')
        await toggle('mirror',false)
        await radio('Right')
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
        const icsp = content().locator('#story--field-pinheader--programming [data-header="ICSP"]')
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
        const pick = (name: string) => stageView.getByRole('button', { name, exact: true }).click()
        const radio = (name: string) => controls.getByRole('radio', { name, exact: true }).check()
        const shared = controls.locator('textarea[name="sharedPositions"]')
        const names = controls.locator('textarea[name="rowNames"]')
        const last = controls.locator('input[name="bracketEnd"]')
        await pick('SAI1')
        await expect.poll(() => sample.locator('[data-cell]').count()).toBe(10)
        expect(await shared.inputValue()).toBe('1, 2, 5, 6, 7, 8')
        await shared.fill('1-2, 5-8')
        for (const [num,bank] of [[9,'A'],[10,'B']]) {
          await sample.locator(`[data-pin="P9-${num}"] [data-marker]`).click()
          await expect.poll(() => stageView.locator('output').innerText()).toContain('SAI1_SCK_' + bank)
        }
        await names.fill('A, A')
        await expect.poll(() => stageView.getByRole('alert').innerText()).toMatch(/distinct/)
        await names.fill('A, B')
        await controls.getByRole('combobox', { name: 'rowNamesAt' }).selectOption({ label: 'Both' })
        await expect.poll(() => sample.locator('[data-row-name]').allTextContents()).toEqual(['A','A','B','B'])
        await pick('JTAG')
        await expect.poll(() => last.inputValue()).toBe('10')
        await expect.poll(() => shared.count()).toBe(0)
        await radio('Table')
        await shared.waitFor()
        await expect.poll(() => sample.locator('[data-cell]').count()).toBe(20)
        await expect.poll(() => sample.locator('[data-secondary-label]').allTextContents()).toEqual(['10k→GND','10k→GND'])
        await pick('POWER')
        await expect.poll(() => last.inputValue()).toBe('8')
        await expect.poll(() => shared.count()).toBe(0)
        await radio('Table')
        await expect.poll(() => sample.locator('[data-cell]').count()).toBe(8)
        await shared.fill('6-7')
        await expect.poll(() => sample.locator('[data-cell="CN2-6 CN2-7"]').allTextContents()).toEqual(['GND'])
        expect(await sample.locator('[data-pin]').count()).toBe(8)
        await pick('POWER')
        await expect.poll(() => sample.locator('[data-table]').count()).toBe(0)
      })

      it('links the Open746I-C board to each of its 25 mapped headers', async () => {
        const board = content().locator('#story--field-pinheader--open-board')
        const targets = board.locator('[data-connector]')
        expect(await targets.count()).toBe(25)
        expect(await targets.locator('[data-pin]').count()).toBe(358)
        expect(await board.locator('[data-slot="component"][data-def="open746i-c"]').count()).toBe(1)
        const detail = board.locator('[data-header]')
        expect(await detail.getAttribute('data-header')).toBe('POWER')
        await board.locator('[data-connector="P4"]').click()
        await expect.poll(() => detail.getAttribute('data-header')).toBe('I2C')
        expect(await detail.locator('[data-row-name]').allTextContents()).toEqual(['I2C1', 'I2C4'])
        await board.locator('[data-connector="CN5"]').press('Enter')
        await expect.poll(() => detail.getAttribute('data-header')).toBe('ICSP')
        expect(await detail.locator('[data-pin]').count()).toBe(6)
        const select = board.getByRole('combobox')
        const refs = await targets.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-connector')!))
        for (const ref of refs) {
          await select.selectOption(ref)
          const current = board.locator(`[data-connector="${ref}"]`)
          await expect.poll(() => current.getAttribute('aria-pressed')).toBe('true')
          const ids = await current.locator('[data-pin]').evaluateAll(pins => pins.map(p => p.getAttribute('data-pin')))
          expect(await detail.locator('[data-pin]').evaluateAll(pins => pins.map(p => p.getAttribute('data-pin'))), ref).toEqual(ids)
          expect.soft(await detail.locator('[data-bracket]').count(), ref).toBe(['CN2', 'CN3'].includes(ref) ? 1 : 0)
          expect.soft(await detail.locator('[data-header-name]').count(), ref).toBe(1)
          expect(await detail.evaluate(svg => svg.getBoundingClientRect().width - svg.parentElement!.clientWidth), ref).toBeLessThan(1)
        }
      })

      it('keeps SDMMC on the right and its nine printed signals below P6 in both board views', async () => {
        const board = content().locator('#story--field-pinheader--open-board')
        const catalogue = content().locator('#story--field-pinheader--boards')
        await board.locator('[data-connector="P6"]').click()
        await catalogue.getByRole('combobox', { name: 'Source' }).selectOption('Open746I-C')
        await catalogue.getByRole('combobox', { name: 'Connector' }).selectOption('P6')
        for (const view of [board, catalogue]) {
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
        const pick = (name: string) => preview.getByRole('button', { name, exact: true }).click()
        await pick('I2C')
        const group = preview.locator('figure').first()
        expect(await preview.innerText()).not.toMatch(/Open746I-C|P4|2 × 5|2\.54 mm/)
        expect(await preview.locator('[data-header-name], [data-bracket]').count()).toBe(0)
        const chosen = group.locator('[data-pin="P4-5"]')
        await chosen.locator('[data-marker]').click()
        await expect.poll(() => preview.locator('output').innerText()).toContain('I2C4_SDA')
        for (const angle of [90, 180, 270, 0]) {
          const rotation = controls.getByRole('radio', { name: angle + '°', exact: true })
          await rotation.click()
          await expect.poll(() => rotation.isChecked()).toBe(true)
          const horizontal = angle === 90 || angle === 270
          await expect.poll(() => group.locator('svg > g').first().getAttribute('transform')).toBe(horizontal ? 'rotate(-90)' : null)
          expect(await chosen.getAttribute('aria-pressed')).toBe('true')
        }
        const mirror = controls.locator('label[aria-label="mirror"]')
        const first = group.locator('[data-row-name]').first()
        for (const mirrored of [true, false]) {
          await mirror.getByText(mirrored ? 'True' : 'False', { exact: true }).click()
          await expect.poll(() => mirror.locator('input').isChecked()).toBe(mirrored)
          await expect.poll(() => first.textContent()).toBe(mirrored ? 'I2C4' : 'I2C1')
        }
        const name = controls.locator('textarea[name="name"]')
        await name.fill('BUS')
        await expect.poll(() => name.inputValue()).toBe('BUS')
        await expect.poll(() => preview.locator('[data-header-name]').allTextContents()).toEqual(['BUS', 'BUS'])
        await name.fill('')
        await expect.poll(() => name.inputValue()).toBe('')
        await expect.poll(() => preview.locator('[data-header-name], [data-bracket]').count()).toBe(0)
        expect(await group.locator('[data-row-name]').allTextContents()).toEqual(['I2C1', 'I2C4'])
        expect(await chosen.getAttribute('aria-pressed')).toBe('true')
        await pick('POWER')
      })
    }

    if (title === 'Field/Pin') {
      it('keeps separate Pin label controls together with the placement control', async () => {
        const controls = content().locator('.docblock-argstable')
        const names = await controls.locator('tbody tr > td:first-child').allTextContents()
        expect(names.map(name => name.replace(/\*$/, ''))).toEqual(['Mount', 'Label', 'Secondary label', 'Label side', 'Wire colour', 'Field zoom (%)'])
        const description = (name: string) => controls.getByRole('row').filter({ hasText: name }).locator('td').nth(1)
        expect(await description('Mount').innerText()).toMatch(/wired/i)
        expect(await description('Wire colour').innerText()).toMatch(/auto/i)
        expect(await controls.getByRole('radio').count()).toBe(7)
        expect(await controls.locator('select option').count()).toBeGreaterThanOrEqual(13)
        expect(await controls.getByRole('slider').count()).toBe(1)
        expect(await controls.getByRole('textbox').count()).toBe(2)
      })

      it('updates the Pin snippet with the selected mount and returns to the socket', async () => {
        const example = content().locator('#anchor--primary--field-pin--playground')
        const toggle = example.locator('.docblock-code-toggle')
        const code = example.locator('pre').first()
        const controls = content().locator('.docblock-argstable')
        await toggle.click()
        await code.waitFor()
        expect(await code.textContent()).toMatch(/import\s*\{[^}]*\bPinPreview\b[^}]*\}\s*from/)
        for (const name of ['Package', 'Lead', 'Socket']) {
          await controls.getByRole('radio', { name }).check()
          await expect.poll(() => code.textContent()).toContain(`mount="${name}"`)
          expect(await example.getByRole('button', { name: 'Incomplete code snippet' }).count()).toBe(0)
        }
        await toggle.click()
      })

      it('keeps the electrical roles gallery with a marker and description for each role', async () => {
        const roles = content().locator('#story--field-pin--electrical-roles dl')
        expect(await roles.locator('dt svg').count()).toBeGreaterThanOrEqual(24)
        expect(await roles.locator('dd').count()).toBe(await roles.locator('dt').count())
      })

      it('shows only the H405 pull-downs in the double row and keeps real NC crossed', async () => {
        const rows = content().locator('#story--field-pin--labels figure')
        expect(await rows.locator('[data-secondary-label]').allTextContents()).toEqual(['10k→GND', '10k→GND'])
        const jtag = rows.nth(1)
        for (const [id, name] of [['JTAG-11', 'RTCK'], ['JTAG-17', 'NC']]) {
          const pin = jtag.locator(`[data-pin="${id}"]`)
          expect(await pin.locator('text').textContent()).toBe(name + '10k→GND')
          expect(await pin.locator('[data-nc], path, title, [role=tooltip]').count()).toBe(0)
          const ordinary = jtag.locator('[data-pin="JTAG-13"] [data-marker]')
          const fill = (e: Element) => getComputedStyle(e).fill
          expect(await pin.locator('[data-marker]').evaluate(fill)).toBe(await ordinary.evaluate(fill))
        }
        expect(await content().locator('#story--field-pin--arduino-uno [data-pin="POWER-1"] [data-nc]').count()).toBe(1)
      })

      it('shows the H405 labels in their controls and lets either line be edited separately', async () => {
        const stage = content().locator('#story--field-pin--playground--primary')
        const input = content().locator('textarea[name="label"]')
        const secondInput = content().locator('textarea[name="secondaryLabel"]')
        const secondary = stage.locator('figure [data-secondary-label]')
        const select = (name: string) => stage.getByRole('button', { name, exact: true }).click()
        expect(await secondInput.count()).toBe(1)
        await select('Node')
        await expect.poll(() => input.inputValue()).toBe('RTCK')
        await expect.poll(() => secondInput.inputValue()).toBe('10k→GND')
        await select('NC')
        await expect.poll(() => input.inputValue()).toBe('')
        await expect.poll(() => secondInput.inputValue()).toBe('')
        await select('Node')
        await select('2 wires')
        await expect.poll(() => secondary.allTextContents()).toEqual(['10k→GND', '10k→GND'])
        expect(await stage.locator('figure [data-pin-junction]').count()).toBe(2)
        await expect.poll(() => secondInput.inputValue()).toBe('10k→GND')
        await secondInput.fill('')
        await expect.poll(() => stage.locator('figure text').allTextContents()).toEqual(['RTCK', 'RTCK'])
        await secondInput.fill('4.7k→3V3')
        await expect.poll(() => secondary.allTextContents()).toEqual(['4.7k→3V3', '4.7k→3V3'])
        await input.fill('SENSE')
        await expect.poll(() => stage.locator('figure text').allTextContents()).toEqual(['SENSE4.7k→3V3', 'SENSE4.7k→3V3'])
        await select('Contact')
        await expect.poll(() => stage.locator('figure text').count()).toBe(0)
        await select('Free')
        await expect.poll(() => secondary.count()).toBe(2)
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
        const label = content().locator('#story--field-pin--playground--primary figure').first().locator('text')
        const input = controls.locator('textarea[name="label"]')
        expect(await label.count()).toBe(0)
        await input.fill('PA14')
        await label.waitFor()
        expect(await label.textContent()).toBe('PA14')
        await controls.getByRole('radio', { name: 'left' }).check()
        await expect.poll(() => label.getAttribute('text-anchor')).toBe('end')
        await expect.poll(() => input.inputValue()).toBe('PA14')
        await input.fill('')
        await label.waitFor({ state: 'detached' })
      })
    }
  })
}
