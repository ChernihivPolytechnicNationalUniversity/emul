import type { APIRoute, GetStaticPaths } from "astro"
import { existsSync } from "node:fs"
import path from "node:path"
import sharp from "sharp"
import data from "../../data/parts.gen.json"

const dir = path.resolve(process.cwd(), "src/assets/parts")
const W = 1200
const H = 630
const PAD = 40

export const getStaticPaths: GetStaticPaths = () => data.parts.filter((p) => existsSync(path.join(dir, `${p.id}-light.webp`))).map((p) => ({ params: { part: p.id } }))

export const GET: APIRoute = async ({ params }) => {
  const part = await sharp(path.join(dir, `${params.part}-light.webp`)).resize(W - 2 * PAD, H - 2 * PAD, { fit: "inside" }).flatten({ background: "#ffffff" }).toBuffer()
  const png = await sharp({ create: { width: W, height: H, channels: 3, background: "#ffffff" } }).composite([{ input: part, gravity: "center" }]).png().toBuffer()
  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png" } })
}
