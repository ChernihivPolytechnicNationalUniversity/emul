type Jobs<J, S> = { getJobState(id: string): Promise<S | "unknown">; getJob(id: string): Promise<J | undefined> }

/** The state is read before the job, so a job that reads as finished always carries its result. */
export async function jobNow<J, S>(queues: Jobs<J, S>[], id: string): Promise<{ job: J; state: S | "unknown" } | undefined> {
  const found = await Promise.all(
    queues.map(async (queue) => {
      const state = await queue.getJobState(id)
      const job = await queue.getJob(id)
      return job && { job, state }
    }),
  )
  return found.find((f) => f !== undefined)
}
