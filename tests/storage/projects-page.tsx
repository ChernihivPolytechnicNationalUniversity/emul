import * as React from "react"
import { createRoot, type Root } from "react-dom/client"
import { toast, Toaster } from "sonner"
import { vi } from "vitest"
import { atRest } from "./at-rest"
import { useProjects, type Landing, type Projects } from "@/hooks/use-projects"
import type { Schematic } from "@/schematic/types"
import { checkedDoc } from "@/schematic/use-schematic"
import { wipe, type Saved } from "./browser-store"

/** A page that keeps projects, without a field: what its drawing would be is at hand as `doc`. */
export type Bench = { projects: Projects; doc: Schematic | null }

type InOrder = (run: () => void, loaded?: Promise<void>) => Promise<void>

function fieldQueue(): InOrder {
  let tail: Promise<void> | null = null
  return (run, loaded) => {
    if (!tail && !loaded) return Promise.resolve(run())
    const next: Promise<void> = Promise.all([tail, loaded]).then(run)
    tail = next
    return next.finally(() => {
      if (tail === next) tail = null
    })
  }
}

type HarnessProps = { inOrder: InOrder; landing?: Landing; report: (projects: Projects, doc: Schematic | null) => void }

function Harness({ inOrder, landing, report }: HarnessProps) {
  const [doc, setDoc] = React.useState<Schematic | null>(null)
  const load = React.useCallback((next: Schematic) => void inOrder(() => setDoc(checkedDoc(next))), [inOrder])
  const projects = useProjects(load, landing, React.useCallback(() => inOrder(() => {}), [inOrder]))
  const { onChange } = projects
  React.useEffect(() => {
    if (doc) onChange(doc)
  }, [doc, onChange])
  React.useEffect(() => report(projects, doc))
  return null
}

let root: Root | null = null

export function openPage(landing?: Landing) {
  const bench = { projects: null as unknown as Projects, doc: null as Schematic | null }
  root = createRoot(document.body.appendChild(document.createElement("div")))
  const inOrder = fieldQueue()
  root.render(
    <>
      <Harness inOrder={inOrder} landing={landing} report={(projects, doc) => void Object.assign(bench, { projects, doc })} />
      <Toaster />
    </>,
  )
  return { bench, inOrder }
}

export async function visitPage(): Promise<Bench & { edit: (value: string) => void; paste: (value: string, loaded: Promise<void>) => Promise<void> }> {
  const { bench, inOrder } = openPage()
  await vi.waitUntil(() => bench.projects?.ready, 10_000)
  await atRest()
  const edit = (value: string) => {
    const doc = bench.doc!
    bench.projects.onChange({ ...doc, objects: doc.objects.map((o, i) => (i ? o : { ...o, props: { ...o.props, value } })) })
  }
  return Object.assign(bench, { edit, paste: (value: string, loaded: Promise<void>) => inOrder(() => edit(value), loaded) })
}

export const press = (title: string) => {
  const found = toast.getHistory().findLast((t) => "title" in t && String(t.title).startsWith(title)) as unknown as { action: { onClick: (e: unknown) => void } }
  found.action.onClick({ preventDefault: () => {} })
}
export const question = () => [...document.querySelectorAll<HTMLElement>("[data-sonner-toast]")].find((t) => t.textContent?.includes("has changes that are not saved") && t.dataset.removed === "false")
export const idOf = (p: Saved) => p.meta.id
/** As the browser asks a page that is left, without the five seconds a failed save waits for its next try. */
export const saveNow = () => void window.dispatchEvent(new PageTransitionEvent("pagehide"))
export const nameOf = (page: Bench) => page.projects.current?.name

let known = new Set<unknown>()
export const saidNow = () => toast.getHistory().filter((t) => !known.has(t)).map((t) => ("title" in t ? String(t.title) : ""))

export async function freshBrowser() {
  sessionStorage.clear()
  await wipe()
  known = new Set(toast.getHistory())
}

export async function leavePage() {
  toast.dismiss()
  await vi.waitUntil(() => !document.querySelector("[data-sonner-toast]"), 3000)
  root?.unmount()
  await atRest()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
}
