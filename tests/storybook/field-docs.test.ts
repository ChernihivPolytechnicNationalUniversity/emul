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
      await content().locator('h1').first().waitFor({ timeout: 20_000 })
      await page.waitForFunction(() => [...document.querySelectorAll('.sbdocs-content .sb-story')].every(s => s.firstElementChild?.hasChildNodes()), undefined, { timeout: 15_000 })
    }, 45_000)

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
