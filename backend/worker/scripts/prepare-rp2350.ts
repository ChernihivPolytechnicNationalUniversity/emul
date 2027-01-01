import { availableParallelism } from "node:os"
import { prepare } from "../src/rp2350.ts"

const failures: string[] = []
for (const { name, libraries, skipped } of await prepare(availableParallelism())) {
  console.log(`${name}: ${libraries.map((l) => l.name).join(", ")}`)
  for (const s of skipped) failures.push(`${name}, ${s.name}: ${/error: .*/.exec(s.log)?.[0] ?? s.log.slice(0, 300)}`)
}
if (failures.length) throw new Error(`not built: ${failures.join("; ")}`)
