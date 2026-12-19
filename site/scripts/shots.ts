import { chromium } from "playwright"
import sharp from "sharp"

const APP = process.env.EMUL_URL ?? "http://127.0.0.1:5173"
const OUT = "src/assets/examples"
const SETTLE_MS = Number(process.env.SETTLE_MS ?? 4000)

const slugs = process.argv.slice(2)
if (!slugs.length) throw new Error("usage: pnpm shots <example-id>...")

const browser = await chromium.launch()
for (const slug of slugs) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: "dark" })
  await page.goto(`${APP}/?example=${encodeURIComponent(slug)}`, { waitUntil: "load" })
  await page.waitForTimeout(1500)
  const run = page.getByRole("button", { name: "Run", exact: true })
  if (await run.isVisible().catch(() => false)) await run.click()
  await page.waitForTimeout(SETTLE_MS)
  const png = await page.screenshot({ clip: { x: 288, y: 28, width: 1152, height: 838 } })
  await sharp(png).webp({ quality: 82 }).toFile(`${OUT}/${slug}.webp`)
  console.log(`${OUT}/${slug}.webp`)
  await page.close()
}
await browser.close()
