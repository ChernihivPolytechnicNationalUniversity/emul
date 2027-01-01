import { arduinoReleases, compareVersions } from "emul-shared/arduino-index"
import { BUNDLED_HALS, crateSetup, lineOf, newestOn, otherLine, type CrateNeeds, type Features } from "emul-shared/crate-setup"
import { CATALOGUE_IDS, type Catalogue, type LibraryHit, type LibraryPick } from "emul-shared/libraries"
import { TARGETS, type Target } from "emul-shared/source"
import type { FastifyInstance } from "fastify"
import { HITS, searchArduino, type Listed } from "../search-arduino.ts"

const FRESH_MS = 6 * 60 * 60 * 1000
const CACHE_S = 60 * 60
const DAY_S = 24 * CACHE_S
const MOST_BESIDE = 40
const VERSION = "^[0-9][0-9A-Za-z.+-]{0,63}$"
const ARCHITECTURE: Partial<Record<Target, string>> = { atmega328p: "avr", esp8266ex: "esp8266", rp2350a: "rp2040" }
const CRATES = "https://crates.io/api/v1/crates"

let listed: { at: number; read: Promise<Listed[]> } | null = null

async function readListed(): Promise<Listed[]> {
  const latest = new Map<string, Listed>()
  for await (const r of arduinoReleases()) {
    const known = latest.get(r.name)
    if (known && compareVersions(known.version, r.version) >= 0) continue
    latest.set(r.name, { name: r.name, version: r.version, about: (r.sentence ?? "").slice(0, 200), page: r.repository?.replace(/\.git$/, ""), architectures: r.architectures ?? [], headers: r.providesIncludes ?? [] })
  }
  return [...latest.values()]
}

function arduinoList(): Promise<Listed[]> {
  if (listed && Date.now() - listed.at < FRESH_MS) return listed.read
  const last = listed
  const next = { at: Date.now(), read: readListed() }
  listed = next
  next.read.catch(() => {
    if (listed === next) listed = last
  })
  return next.read
}

type Crate = { name: string; description: string | null; max_stable_version: string | null; newest_version: string }
const CRATE_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

async function fromCrates<T>(path: string): Promise<T | null> {
  const res = await fetch(`${CRATES}${path}`, { headers: { "user-agent": "emul library search" }, signal: AbortSignal.timeout(10_000) })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`crates.io answered ${res.status}`)
  return (await res.json()) as T
}

/** The crates marked for chips, and the one named exactly so: many that run on a chip (smoltcp) carry no mark. */
async function searchCrates(query: string): Promise<LibraryHit[]> {
  const [named, marked] = await Promise.all([
    CRATE_NAME.test(query) ? fromCrates<{ crate: Crate }>(`/${query}`) : null,
    fromCrates<{ crates: Crate[] }>(`?${new URLSearchParams({ q: query, category: "no-std", per_page: String(HITS) })}`),
  ])
  const found = [...(named ? [named.crate] : []), ...(marked?.crates ?? []).filter((c) => c.name !== named?.crate.name)]
  return found.slice(0, HITS).map((c) => ({ name: c.name, version: c.max_stable_version ?? c.newest_version, about: (c.description ?? "").trim().replace(/\s+/g, " ").slice(0, 200), page: `https://crates.io/crates/${c.name}` }))
}

export async function libraries(app: FastifyInstance) {
  app.get<{ Params: { catalogue: Catalogue }; Querystring: { q: string; target: Target } }>(
    "/libraries/:catalogue",
    {
      schema: {
        params: { type: "object", properties: { catalogue: { type: "string", enum: CATALOGUE_IDS } } },
        querystring: { type: "object", required: ["q", "target"], properties: { q: { type: "string", minLength: 1, maxLength: 80 }, target: { type: "string", enum: TARGETS } } },
      },
    },
    async (req, reply) => {
      const { catalogue } = req.params
      const query = req.query.q.trim()
      if (!query) return reply.code(400).send({ ok: false, error: "nothing to search for" })
      try {
        if (catalogue === "arduino") return { ok: true, hits: searchArduino(await arduinoList(), query, ARCHITECTURE[req.query.target] ?? "") }
        const key = `libraries:rust:2:${query.toLowerCase()}`
        const cached = await app.redis.get(key)
        const hits = cached ? (JSON.parse(cached) as LibraryHit[]) : await searchCrates(query)
        if (!cached) await app.redis.set(key, JSON.stringify(hits), "EX", CACHE_S)
        return { ok: true, hits }
      } catch (e) {
        req.log.error(e)
        return reply.code(502).send({ ok: false, error: "The library catalogue does not answer. Try again in a minute." })
      }
    },
  )

  /** A release never changes, a list of releases does: how long each is kept. */
  async function kept<T>(path: string, seconds: number): Promise<T | null> {
    const key = `crates:${path}`
    const known = await app.redis.get(key)
    if (known) return JSON.parse(known) as T
    const got = await fromCrates<T>(path)
    if (got) await app.redis.set(key, JSON.stringify(got), "EX", seconds)
    return got
  }
  const versionsOf = async (name: string) => ((await kept<{ versions: { num: string; yanked: boolean }[] }>(`/${name}/versions`, CACHE_S))?.versions ?? []).filter((v) => !v.yanked).map((v) => v.num)
  const needsOf = async (name: string, version: string) => (await kept<{ dependencies: CrateNeeds[] }>(`/${name}/${version}/dependencies`, DAY_S))?.dependencies ?? []
  const featuresOf = async (name: string, version: string) => (await kept<{ version: { features: Features } }>(`/${name}/${version}`, DAY_S))?.version.features ?? null

  async function picksFor(name: string, wanted: string, beside: LibraryPick[], target: Target): Promise<LibraryPick[] | null> {
    const others = await Promise.all(
      beside.map(async (b) => {
        const version = newestOn(await versionsOf(b.name), lineOf(b.version))
        return { ...b, needs: version ? await needsOf(b.name, version) : [] }
      }),
    )
    const line = others.map((o) => otherLine(o.needs, name, wanted)).find(Boolean)
    const version = (line && newestOn(await versionsOf(name), line)) || wanted
    const [features, needs] = await Promise.all([featuresOf(name, version), needsOf(name, version)])
    if (!features) return null
    const moved = await Promise.all(
      beside.map(async (b) => {
        const asked = otherLine(needs, b.name, b.version)
        const fitting = asked && newestOn(await versionsOf(b.name), asked)
        return fitting ? crateSetup(b.name, fitting, (await featuresOf(b.name, fitting)) ?? {}, [], target) : []
      }),
    )
    const hals = new Set(Object.values(BUNDLED_HALS).map((h) => h.name))
    return [...moved.flat().filter((m) => !hals.has(m.name)), ...crateSetup(name, version, features, needs, target)]
  }

  app.post<{ Params: { name: string }; Body: { version: string; target: Target; beside: LibraryPick[] } }>(
    "/libraries/rust/:name",
    {
      schema: {
        params: { type: "object", properties: { name: { type: "string", pattern: CRATE_NAME.source } } },
        body: {
          type: "object",
          required: ["version", "target", "beside"],
          properties: {
            version: { type: "string", pattern: VERSION },
            target: { type: "string", enum: TARGETS },
            beside: { type: "array", maxItems: MOST_BESIDE, items: { type: "object", required: ["name", "version"], additionalProperties: false, properties: { name: { type: "string", pattern: CRATE_NAME.source }, version: { type: "string", pattern: VERSION } } } },
          },
        },
      },
    },
    async (req, reply) => {
      const { name } = req.params
      const { version, target, beside } = req.body
      try {
        const picks = await picksFor(name, version, beside, target)
        return picks ? { ok: true, picks } : reply.code(404).send({ ok: false, error: `no ${name} ${version} on crates.io` })
      } catch (e) {
        req.log.error(e)
        return reply.code(502).send({ ok: false, error: "crates.io does not answer. Try again in a minute." })
      }
    },
  )
}
