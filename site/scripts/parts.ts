import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { PARTS } from "../src/catalogue.ts"

const yaml = (s: string) => JSON.stringify(s)
let written = 0
for (const p of PARTS) {
  const file = `src/content/docs/parts/${p.category}/${p.id}.mdx`
  if (existsSync(file)) continue
  mkdirSync(dirname(file), { recursive: true })
  const description = p.description ? `${p.name}: ${p.description}. Pins, behaviour and limits of the simulated part in εmul.` : `${p.name} in εmul: pins, behaviour and limits of the simulated part.`
  writeFileSync(
    file,
    [
      "---",
      `title: ${yaml(p.name)}`,
      `description: ${yaml(description)}`,
      `part: ${p.id}`,
      "---",
      "",
      'import PartSpecs from "~/components/PartSpecs.astro"',
      'import Pinout from "~/components/Pinout.astro"',
      "",
      `<PartSpecs id="${p.id}" />`,
      "",
      "## Pinout",
      "",
      `<Pinout id="${p.id}" />`,
      "",
    ].join("\n"),
  )
  written++
}
console.log(`wrote ${written} part pages`)
