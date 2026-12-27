import "./lib/all-parts"
import { writeFileSync } from "node:fs"
import { examples } from "@/schematic/examples"
import * as before from "../tests/lib/router-before-edge-bound"
import { answer, baselineFile, exampleScene, inputOf, randomScenes, sources } from "../tests/lib/router-edge-cases"

const scenes: string[] = []
let calls = 0
for (const scene of [...randomScenes(false), ...randomScenes(true), ...examples.map(exampleScene)]) {
  const input = inputOf(scene)
  const answers = scene.calls.map(call => JSON.stringify(answer(before, scene, call)))
  scenes.push(`{"name":${JSON.stringify(scene.name)},"input":"${input}","answers":[\n${answers.join(",\n")}\n]}`)
  calls += answers.length
}
writeFileSync(baselineFile, `{"sources":${JSON.stringify(sources)},"scenes":[\n${scenes.join(",\n")}\n]}\n`)
console.log(`Wrote ${calls} answers for ${scenes.length} scenes. Review the diff before accepting it.`)
