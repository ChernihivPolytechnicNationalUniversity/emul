import { promisify } from "node:util"
import { gzip } from "node:zlib"
import type { Job } from "bullmq"
import { withoutDebug } from "emul-shared/elf"
import { FULL_IMAGE, RUN_IMAGE, jobKeys, type Artifact, type JobData, type JobKind, type Outcome } from "emul-shared/jobs"
import type { SourceFile } from "emul-shared/source"
import { buildProject } from "./builders.ts"
import { synth } from "./synth.ts"
import { download, upload } from "./store.ts"
import { buildInVm, hasVm, synthInVm } from "./vm.ts"

type Handler = (job: Job<JobData>) => Promise<Outcome>

/** The project, fetched by the job's presigned URLs. */
async function sources(job: Job<JobData>): Promise<SourceFile[]> {
  return Promise.all(job.data.sources.map(async (s) => ({ path: s.path, content: (await download(s.url)).toString("utf8") })))
}

const packed = promisify(gzip)

/** Puts one file into the job's `out/` by its presigned URL and describes it for the result. */
async function emit(job: Job<JobData>, name: string, body: Buffer | string, contentType: string): Promise<Artifact> {
  const url = job.data.outputs[name]
  if (!url) throw new Error(`no output URL for ${name}`)
  if (contentType === GZIP) await upload(url, body, contentType)
  else await upload(url, await packed(body), contentType, "gzip")
  return { name, key: jobKeys(job.id!).out(name), size: Buffer.byteLength(body), contentType }
}

const GZIP = "application/gzip"
const TEXT = "text/plain; charset=utf-8"

/**
 * One handler per job kind, each answering with the files it left in `out/` and whether the
 * project passed. A thrown error is the service's failure, not the project's.
 */
export const handlers: Record<JobKind, Handler> = {
  /** Walks the project like a build would and leaves a log: a smoke test of the pipeline. */
  async echo(job) {
    const files = await sources(job)
    const log = [`echo for ${job.data.target}`, ...files.map((f) => `  ${f.path}  ${Buffer.byteLength(f.content)} B`)].join("\n") + "\n"
    return { ok: true, artifacts: [await emit(job, "build.log", log, TEXT)] }
  },
  /** Compile the project for its chip; a compile error is `ok: false` with the log. */
  async build(job) {
    if (!job.data.target) throw new Error("a build job needs a target")
    const files = await sources(job)
    const { target, options } = job.data
    const out = await (hasVm ? buildInVm(target, files, options, (stage, percent) => void job.updateProgress({ stage, percent }).catch(() => {})) : buildProject(target, files, options))
    const artifacts = [await emit(job, "build.log", out.log, TEXT)]
    const run = out.elf ? withoutDebug(out.elf) : null
    for (const [name, image] of [[RUN_IMAGE, run], [FULL_IMAGE, out.elf]] as const)
      if (image && job.data.outputs[name]) artifacts.push(await emit(job, name, await packed(image), GZIP))
    if (out.elf) artifacts.push(await emit(job, "firmware.elf", out.elf, "application/octet-stream"))
    if (out.map) artifacts.push(await emit(job, "firmware.map", out.map, TEXT))
    return { ok: out.ok, artifacts, error: out.error }
  },
  async synth(job) {
    const files = await sources(job)
    const { options } = job.data
    const out = await (hasVm ? synthInVm(files, options) : synth(files, options))
    const artifacts = [await emit(job, "build.log", out.log, TEXT)]
    if (out.netlist) artifacts.push(await emit(job, "netlist.json", JSON.stringify(out.netlist), "application/json"))
    return { ok: out.ok, artifacts, error: out.error }
  },
}
