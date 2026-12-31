import type { BuildRecord } from "@/debug/sources"

export type PendingBuild = { job: string; record: BuildRecord & { chip: string }; at: number }

const KEY = "emul.builds.pending"
const LIFE_MS = 60 * 60 * 1000

function all(): Record<string, PendingBuild> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, PendingBuild>
    return Object.fromEntries(Object.entries(saved).filter(([, b]) => Date.now() - b.at < LIFE_MS))
  } catch {
    return {}
  }
}

function save(builds: Record<string, PendingBuild>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(builds))
  } catch {
    return
  }
}

export const buildKey = (project: string, board: string) => `${project}/${board}`

export const pendingBuild = (key: string): PendingBuild | undefined => all()[key]

export const rememberBuild = (key: string, build: PendingBuild) => save({ ...all(), [key]: build })

export function forgetBuild(key: string, job?: string) {
  const builds = all()
  if (!builds[key] || (job && builds[key].job !== job)) return
  delete builds[key]
  save(builds)
}
