import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { chromium } from "playwright"

const root = path.resolve(process.env.DOCS_DIST ?? "site/dist")
const origin = "https://emul.digituni.org"
const locale = pathname => pathname.startsWith("/docs/zh-cn/") ? "/docs/zh-cn/" : "/docs/"
const { families } = JSON.parse(readFileSync("site/src/data/parts.gen.json", "utf8"))

// Parse the built HTML before any scripts run. Markdown inside components
// (for example, pin notes) can take a different path from the page body.
function inspect(html) {
  const doc = new DOMParser().parseFromString(html, "text/html")
  const hrefs = selector => [...doc.querySelectorAll(selector)].map(a => a.getAttribute("href"))
  return {
    links: hrefs("a[href], area[href]"),
    ids: [...doc.querySelectorAll("[id]")].map(el => el.id),
    sidebar: hrefs('#starlight__sidebar a[href*="/families/"]'),
    current: hrefs('#starlight__sidebar a[aria-current="page"]'),
  }
}

test("built documentation links resolve in their language without JavaScript", async t => {
  const files = readdirSync(root, { recursive: true }).filter(file => file.endsWith(".html"))
  assert.ok(files.length, "Build the documentation first")
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ javaScriptEnabled: false, offline: true })
  const pages = new Map()
  for (const file of files) {
    const url = "/docs/" + file.split(path.sep).join("/").replace(/index\.html$/, "")
    pages.set(url, await page.evaluate(inspect, readFileSync(path.join(root, file), "utf8")))
  }

  await t.test("article, pinout and navigation links point to existing pages and anchors", t => {
    const problems = []
    let count = 0
    for (const [from, { links }] of pages) {
      for (const href of links) {
        const url = new URL(href, origin + from)
        if (url.protocol === "part:") problems.push(`${from} unresolved link ${href}`)
        if (url.origin !== origin || !url.pathname.startsWith("/docs/")) continue
        const target = url.pathname.replace(/index\.html$/, "")
        if (path.posix.extname(target) && !target.endsWith(".html")) continue
        count++
        const dest = pages.get(target)
        if (!dest) problems.push(`${from} missing page ${href}`)
        else if (url.hash && !dest.ids.includes(decodeURIComponent(url.hash.slice(1)))) problems.push(`${from} missing anchor ${href}`)
        if (target.includes("/parts/") && locale(target) !== locale(from)) problems.push(`${from} wrong language ${href}`)
      }
    }
    t.diagnostic(`Checked ${count} links on ${pages.size} pages`)
    assert.equal(problems.length, 0, problems.slice(0, 20).join("\n"))
  })

  await t.test("each sidebar links to every family and marks the current overview", () => {
    for (const [from, { sidebar, current }] of pages) {
      if (/\/404(?:\.html|\/)$/.test(from)) continue
      const expected = families.map(f => `${locale(from)}families/${f.id}/`)
      assert.deepEqual(sidebar.sort(), expected.sort(), from)
      if (expected.includes(from)) assert.deepEqual(current, [from], from)
    }
  })
})
