import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { chromium } from "playwright"

const root = path.resolve(process.env.DOCS_DIST ?? "site/dist")
const widths = [320, 390, 1440]

// Run in the browser so the cascade, including Starlight's .not-content exclusions,
// is exercised on the actual markup of lessons, articles and generated pinouts.
async function checkTables() {
  for (const details of document.querySelectorAll("details:has(table)")) details.open = true
  // Include fonts first used by the newly visible rows.
  document.body.getBoundingClientRect()
  await document.fonts.ready
  const problems = []
  const tables = [...document.querySelectorAll("table")]
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const horizontal = matchMedia("(max-width: 22rem)").matches ? 0.25
    : matchMedia("(max-width: 40rem)").matches ? 0.5 : 0.75
  const matches = (value, size) => Math.abs(parseFloat(value) - size * rem) < 0.01
  // Resolve theme variables in the browser, independently of the table rules.
  const reference = document.createElement("span")
  reference.style.cssText = "position:absolute; font-size:var(--sl-text-sm); color:var(--sl-color-gray-3); border-bottom:1px solid var(--sl-color-hairline)"
  document.body.append(reference)
  const theme = getComputedStyle(reference)
  for (const table of tables) {
    const label = table.tHead?.innerText.trim().replace(/\s+/g, " ") || "(no header)"
    const bad = new Set()
    const style = getComputedStyle(table)
    const box = table.getBoundingClientRect()
    if (!table.tHead?.querySelector("th") || !table.querySelector("tbody td")) bad.add("missing header or data")
    if (style.display !== "table" || style.borderCollapse !== "collapse") bad.add("table layout")
    if (style.fontSize !== theme.fontSize) bad.add("font size")
    if (Math.abs(box.width - table.parentElement.clientWidth) > 1) bad.add("width")
    if (box.left < -1 || box.right > innerWidth + 1) bad.add("outside viewport")
    if (table.closest(".pinout[data-board]")) {
      if (table.tHead.rows[0].cells.length > 4) bad.add("too many pinout columns")
      for (const code of table.querySelectorAll("td code")) {
        const range = document.createRange()
        range.selectNodeContents(code)
        if (range.getClientRects().length > 1) bad.add(`split board pin: ${code.textContent.trim()}`)
      }
    }
    if (table.closest(".pinout[data-chip]")) {
      const range = document.createRange()
      for (const cell of table.querySelectorAll("th, td:not(:last-child)")) {
        range.selectNodeContents(cell.querySelector("code") ?? cell)
        if (range.getClientRects().length > 1) bad.add(`split pin label: ${cell.textContent.trim()}`)
      }
    }
    for (const cell of table.querySelectorAll("th, td")) {
      const s = getComputedStyle(cell)
      if (s.textAlign !== "left" || s.verticalAlign !== "top") bad.add("cell alignment")
      if (s.borderBottom !== theme.borderBottom) bad.add("row separators")
      if (s.paddingLeft !== s.paddingRight || !matches(s.paddingLeft, horizontal) ||
          s.paddingTop !== s.paddingBottom || !matches(s.paddingTop, 0.45)) bad.add("cell padding")
      if (cell.tagName === "TH" && (s.fontWeight !== "500" || s.color !== theme.color)) bad.add("header style")
      if (cell.scrollWidth > cell.clientWidth + 1) bad.add("cell overflow")
    }
    if (bad.size) problems.push(`${label} — ${[...bad].join(", ")}`)
  }
  reference.remove()
  return { count: tables.length, problems }
}

test("all documentation tables follow the site layout on mobile and desktop", async (t) => {
  const pages = readdirSync(root, { recursive: true })
    .filter(file => file.endsWith(".html") && /<table\b/i.test(readFileSync(path.join(root, file), "utf8")))
  assert.ok(pages.length, "Build the documentation first")
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ javaScriptEnabled: false })
  await page.route("**/*", route => {
    const { pathname } = new URL(route.request().url())
    if (!pathname.startsWith("/docs/") || !["document", "stylesheet", "font"].includes(route.request().resourceType())) return route.abort()
    return route.fulfill({ path: path.join(root, pathname.slice("/docs/".length)) })
  })
  const violations = []
  let count = 0
  for (const file of pages) {
    await page.goto("http://localhost/docs/" + file)
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 })
      const result = await page.evaluate(checkTables)
      assert.ok(result.count, file)
      if (width === widths[0]) count += result.count
      for (const issue of result.problems) violations.push(`${file} (${width}px) ${issue}`)
    }
  }
  t.diagnostic(`Checked ${count} tables on ${pages.length} pages at ${widths.join(", ")} px`)
  assert.deepEqual(violations, [])
})
