import { existsSync } from "node:fs"
import { chromium } from "playwright"
import sharp from "sharp"
import { PARTS } from "../src/catalogue.ts"

const APP = process.env.EMUL_URL ?? "http://127.0.0.1:5173"
const OUT = "src/assets/parts"
const all = process.argv.includes("--all")
const asked = process.argv.slice(2).filter((a) => !a.startsWith("--"))
const ids = asked.length ? asked : PARTS.map((p) => p.id)

const browser = await chromium.launch()
for (const theme of ["light", "dark"] as const) {
  const page = await browser.newPage({ deviceScaleFactor: 2 })
  for (const id of ids) {
    const file = `${OUT}/${id}-${theme}.webp`
    if (!all && !asked.length && existsSync(file)) continue
    const shoot = async () => {
      await page.goto(`${APP}/render-part.html?id=${encodeURIComponent(id)}&theme=${theme}`)
      await page.waitForSelector("body[data-ready]", { timeout: 30000 })
      await page.waitForTimeout(300)
      const raw = await page.locator("#part").screenshot({ omitBackground: true })
      const { width: W, height: H } = await sharp(raw).metadata()
      const { info: t } = await sharp(raw).trim({ threshold: 1 }).toBuffer({ resolveWithObject: true })
      const left = -(t.trimOffsetLeft ?? 0)
      const top = -(t.trimOffsetTop ?? 0)
      const x = Math.min(left, W! - left - t.width)
      const y = Math.min(top, H! - top - t.height)
      return sharp(raw).extract({ left: x, top: y, width: W! - 2 * x, height: H! - 2 * y }).png().toBuffer({ resolveWithObject: true })
    }
    let { data, info } = await shoot()
    if (await page.evaluate(() => document.body.dataset.tall === "1")) {
      const height = Math.min(info.height, Math.round(info.width * 0.75))
      const fade = Buffer.from(`<svg width="${info.width}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0.7" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`)
      data = await sharp(data).extract({ left: 0, top: 0, width: info.width, height }).composite([{ input: fade, blend: "dest-in" }]).png().toBuffer()
    }
    await sharp(data).webp({ quality: 88, alphaQuality: 100 }).toFile(file)
    console.log(file)
  }
  await page.close()
}
await browser.close()
