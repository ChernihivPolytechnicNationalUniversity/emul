import { describe, expect, it } from "vitest"
import { jobNow } from "../../backend/api/src/job-now"

type Kept = { state: "active" | "completed"; result: string | null }

function queueFinishingAfter(reads: number) {
  let left = reads
  const read = <T>(of: (kept: Kept) => T) => Promise.resolve(of(left-- > 0 ? { state: "active", result: null } : { state: "completed", result: "firmware" }))
  return { getJobState: () => read((k) => k.state), getJob: () => read((k) => ({ result: k.result })) }
}

const empty = { getJobState: () => Promise.resolve("unknown" as const), getJob: () => Promise.resolve(undefined) }

describe("asking about a build while it finishes", () => {
  it.each([
    [0, { state: "completed", job: { result: "firmware" } }],
    [1, { state: "active", job: { result: "firmware" } }],
    [2, { state: "active", job: { result: null } }],
  ])("never says it is finished without its result, %i reads before the end", async (reads, answer) => {
    expect(await jobNow([empty, queueFinishingAfter(reads)], "job")).toEqual(answer)
  })
})
