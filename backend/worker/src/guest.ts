import { readFile, writeFile } from "node:fs/promises"
import { withArchives } from "./archives.ts"
import { buildProject } from "./builders.ts"
import { prepareCrates } from "./rust.ts"
import { expectSteps, reportSteps, stepsOf } from "./steps.ts"
import { synth } from "./synth.ts"
import { MAX_RESULT, packResult, type VmOutput, type VmRequest } from "./vm.ts"

const [from, to] = process.argv.slice(2) as [string, string]
const request = JSON.parse(await readFile(from, "utf8")) as VmRequest

async function answer(): Promise<VmOutput> {
  switch (request.kind) {
    case "build": {
      const files = await withArchives(request.target, request.files, request.libraries ?? [])
      expectSteps(await stepsOf(request.target, files, request.options?.arduino))
      return buildProject(request.target, files, request.options)
    }
    case "prepare":
      return prepareCrates(request.target)
    case "synth":
      return synth(request.files, request.options)
  }
}

const stopReporting = reportSteps(to, MAX_RESULT)
const out = await answer().catch((e: Error): VmOutput => ({ ok: false, log: "", error: e.message }))
stopReporting()
await writeFile(to, packResult(out), { flag: "r+" })
