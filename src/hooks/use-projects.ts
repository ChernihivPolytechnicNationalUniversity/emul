import { reportError } from "@/lib/telemetry/report"
import * as React from "react"
import { toast } from "sonner"
import { fileName, originalFile, parseProject, readShare, schematicText, sharedId, thumbnail, type ReadProject } from "@/project/project-store"
import {
  addProject,
  ChangedElsewhere,
  deleteProject,
  isOutOfRoom,
  lastProject,
  listOriginals,
  listProjects,
  newProjectId,
  NoRoomForOriginal,
  onTakeover,
  readOriginal,
  readProject,
  readWithOriginals,
  renameProject,
  setLastProject,
  StorageHeld,
  StorageTakenOver,
  writeProject,
  type Original,
  type ProjectMeta,
} from "@/project/storage"
import { NewerSchematicError, type Upgrade } from "@/schematic/migrate"
import { emptySchematic, holdsNothing, type Schematic } from "@/schematic/types"
import { checkedDoc } from "@/schematic/use-schematic"
import { useEvent } from "./use-event"
import { entryKind, track } from "@/lib/analytics"
import { downloadBlob } from "@/lib/download"
import { isUp } from "@/lib/while-updating"

const DELAY = 500
const TRY_AGAIN = 5000
const CHANNEL = "emul-projects"
const TAB_KEY = "emul-project"
const STORAGE_TOAST = "storage"
const UNSAVED_TOAST = "unsaved"

type Message = { id: string; at: number } | { list: true }

export type Projects = {
  current: ProjectMeta | null
  list: ProjectMeta[]
  originals: readonly Original[]
  returning: boolean
  shared: boolean
  keep: (doc: Schematic) => Promise<void>
  visit: (name: string, doc: Schematic, original?: string) => Promise<boolean>
  ready: boolean
  onChange: (doc: Schematic) => void
  create: (name: string, doc?: Schematic, original?: string) => Promise<void>
  open: (id: string) => Promise<void>
  rename: (id: string, name: string) => Promise<void>
  duplicate: (id: string) => Promise<void>
  remove: (id: string, first?: () => Promise<void>) => Promise<void>
  restore: (original: Original) => Promise<void>
  saveOriginal: (original: Original) => Promise<void>
  read: (id: string) => Promise<{ meta: ProjectMeta; doc: Schematic } | null>
}

export function uniqueName(base: string, list: readonly ProjectMeta[]): string {
  const taken = new Set(list.map((p) => p.name))
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`
}

export function tabProject(): string | null {
  try {
    return sessionStorage.getItem(TAB_KEY)
  } catch {
    return null
  }
}

function setTabProject(id: string) {
  try {
    sessionStorage.setItem(TAB_KEY, id)
  } catch {
    return
  }
}

/** `?example=<slug>`: a link that opens an example rather than the visitor's last project. */
function exampleParam(): string | null {
  return new URLSearchParams(location.search).get("example")
}

/** Drop `?example=` once it has been acted on, so a reload does not open the example again; utm_* and the rest stay. */
function clearExampleParam() {
  const url = new URL(location.href)
  url.searchParams.delete("example")
  history.replaceState(history.state, "", url)
}

/**
 * What a visit opens when it comes without a project to go back to (or with `?example=`): a
 * name and a bench to start a project from, or null for the empty one.
 */
export type Landing = (example: string | null) => Promise<{ name: string; doc: Schematic } | null>

function newMeta(name: string, doc?: Schematic): ProjectMeta {
  const now = Date.now()
  return { id: newProjectId(), name, created: now, at: now, thumb: doc && thumbnail(doc) }
}

type Upgraded = Pick<Upgrade, "notes" | "rewired" | "setOut">

const isNotTheSame = ({ rewired, setOut }: Upgraded) => rewired.length > 0 || setOut.length > 0

const notTheSame = (what: string, { rewired }: Upgraded) => `${what} is not ${rewired.length ? "wired" : "laid out"} quite as it was`

const whatToCheck = ({ notes, rewired }: Upgraded) => [...(rewired.length ? [`Check the wiring of ${rewired.join(", ")}.`] : []), ...notes].join(" ")

export function announceUpgrade(upgrade: Upgraded, name?: string, saveOriginal?: () => void) {
  const { notes } = upgrade
  if (!notes.length && !isNotTheSame(upgrade)) return
  const action = saveOriginal && { label: "Save the old version", onClick: saveOriginal }
  if (!isNotTheSame(upgrade)) return void toast("Brought up to date from an older εmul", { description: notes.join(" "), duration: 15000, action })
  toast.warning(notTheSame(name ? `“${name}”` : "The circuit", upgrade), {
    description: `It was brought up to date from an older εmul. ${whatToCheck(upgrade)}`,
    duration: Infinity,
    action,
  })
}

export function refuseDocument(name: string, e: unknown, saveOriginal?: () => void) {
  if (e instanceof NewerSchematicError) return void toast.error(`“${name}” was saved by a newer εmul`, { description: "Reload the page to get that version. Nothing in it has been changed.", duration: Infinity })
  reportError("project-upgrade", e)
  toast.error(`“${name}” could not be brought up to this version of εmul`, {
    description: `${(e as Error)?.message ?? e}. It is left as it was saved.`,
    duration: Infinity,
    action: saveOriginal && { label: "Save it to a file", onClick: saveOriginal },
  })
}

function storageWarning(e: unknown): { title: string; description: string } {
  if (e instanceof StorageTakenOver) return { title: "A newer εmul has your projects now", description: "This tab can no longer save. Use File → Save to file to keep what is on the screen, then reload the page." }
  if (e instanceof StorageHeld) return { title: "Another tab of εmul is holding your projects", description: "Close it or reload it, then reload this page. Until then nothing here is saved." }
  if (e instanceof NewerSchematicError) return { title: "This project was saved by a newer εmul", description: "It is left as it is, and your changes are not saved. Use File → Save to file to keep them, then reload the page." }
  if (e instanceof NoRoomForOriginal) return { title: "There is no room to keep the version from before the update", description: "So your changes are not saved, and the stored project is as it was. Free some space, or take the old version out to a file and go on without it here." }
  return { title: "The bench is not being saved", description: `This browser refused its storage (${(e as Error)?.message ?? e}). Use File → Save to file to keep your work.` }
}

async function saveTextToFile(name: string, text: string): Promise<boolean> {
  try {
    downloadBlob(await originalFile(name, text), fileName(name))
    return true
  } catch (e) {
    toast.error("Could not make the file", { description: (e as Error).message })
    return false
  }
}

const NOT_WRITTEN_YET = ""

const settledAtOnce = () => Promise.resolve()

export function useProjects(load: (doc: Schematic) => void, landing?: Landing, fieldSettled: () => Promise<void> = settledAtOnce, fieldIsShared: () => boolean = () => false): Projects {
  const [current, setCurrent] = React.useState<ProjectMeta | null>(null)
  const [list, setList] = React.useState<ProjectMeta[]>([])
  const [originals, setOriginals] = React.useState<Original[]>([])
  const [returning, setReturning] = React.useState(false)
  const [shared, setShared] = React.useState(false)
  const viewing = React.useRef(false)
  const meta = React.useRef<ProjectMeta | null>(null)
  const onScreen = React.useRef<{ id: string } | null>(null)
  const stored = React.useRef(false)
  const saved = React.useRef<string | null>(null)
  const asLoaded = React.useRef<string | null>(null)
  const lastAsked = React.useRef(0)
  const beingDeleted = React.useRef<{ id: string } | null>(null)
  const visitedOriginal = React.useRef<string | undefined>(undefined)
  const pending = React.useRef<Schematic | null>(null)
  const saving = React.useRef<Promise<unknown>>(Promise.resolve())
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const stale = React.useRef(false)
  const warned = React.useRef<string | null>(null)
  const channel = React.useRef<BroadcastChannel | null>(null)

  const takeOriginalOut = React.useRef<(e: NoRoomForOriginal) => void>(() => {})

  const warn = useEvent((e: unknown) => {
    const { title, description } = storageWarning(e)
    if (warned.current === title) return
    warned.current = title
    const action = e instanceof NoRoomForOriginal ? { label: "Save it and go on", onClick: () => takeOriginalOut.current(e) } : undefined
    toast.warning(title, { id: STORAGE_TOAST, description, duration: Infinity, action })
  })

  const firstVisit = React.useRef(false)
  const savingAgain = () => {
    if (warned.current === null) return
    warned.current = null
    toast.dismiss(STORAGE_TOAST)
    toast.dismiss(UNSAVED_TOAST)
  }

  const post = (m: Message) => channel.current?.postMessage(m)

  const refresh = useEvent(async () => {
    setList(await listProjects())
    setOriginals(await listOriginals())
  })

  const show = (m: ProjectMeta, isStored: boolean) => {
    meta.current = m
    if (onScreen.current?.id !== m.id) onScreen.current = { id: m.id }
    stored.current = isStored
    setCurrent(m)
    setTabProject(m.id)
    document.title = firstVisit.current ? "εmul – Circuit Simulator" : `${m.name} – εmul`
    firstVisit.current = false
  }

  const listed = async () => (await listProjects().catch(() => null)) ?? list

  const projectAskedFor = (id: string): { id: string } => (onScreen.current?.id === id ? onScreen.current : { id })

  const partFromTheOtherTab = async (m: ProjectMeta, doc: Schematic, project: { id: string } | null): Promise<ProjectMeta> => {
    const now = Date.now()
    const { updatedFrom: _, ...own } = m
    const mine: ProjectMeta = { ...own, id: newProjectId(), name: uniqueName(`${m.name} copy`, await listed()), created: now, at: now, thumb: thumbnail(doc) }
    if (project) project.id = mine.id
    if (onScreen.current === project) {
      saved.current = NOT_WRITTEN_YET
      asLoaded.current = null
      show(mine, false)
    }
    toast.warning(`“${m.name}” was changed in another tab`, { description: `That version stays as it is. Yours goes on here as a project of its own, “${mine.name}”.`, duration: Infinity })
    return mine
  }

  const save = async (original: "kept" | "given up"): Promise<boolean> => {
    clearTimeout(timer.current)
    const doc = pending.current
    const m = meta.current
    if (!doc || !m || viewing.current) {
      pending.current = null
      return true
    }
    const wasStored = stored.current
    const project = onScreen.current
    let written: ProjectMeta
    try {
      const text = schematicText(doc)
      if (text === saved.current || text === asLoaded.current || (!wasStored && saved.current !== NOT_WRITTEN_YET && holdsNothing(doc))) {
        pending.current = null
        return true
      }
      const next: ProjectMeta = { ...m, at: Math.max(Date.now(), m.at + 1), thumb: thumbnail(doc) }
      const stored = await writeProject(next, text, { over: wasStored ? m.at : null, original }).catch(async (e: unknown) => {
        if (!(e instanceof ChangedElsewhere)) throw e
        return writeProject(await partFromTheOtherTab(m, doc, project), text, { over: null })
      })
      written = stored.meta
      if (stored.wasDeleted) toast.warning(`“${written.name}” was deleted in another tab`, { description: "You went on with it here, so it is in your projects again with your changes.", duration: Infinity })
      if (pending.current === doc) pending.current = null
      if (onScreen.current === project) {
        saved.current = text
        asLoaded.current = null
        show(written, true)
      }
    } catch (e) {
      warn(e)
      return false
    }
    savingAgain()
    if (!wasStored || written.id !== m.id) await setLastProject(written.id).catch(warn)
    post({ id: written.id, at: written.at })
    void refresh().catch(warn)
    return true
  }

  const flush = useEvent((original: "kept" | "given up" = "kept"): Promise<boolean> => {
    const run = saving.current.then(() => save(original))
    saving.current = run
    return run
  })

  const goOnWithoutOriginal = useEvent(async ({ original }: NoRoomForOriginal) => {
    warned.current = null
    if (!(await saveTextToFile(`${original.meta.name} before the update`, original.text))) return
    if (meta.current?.id === original.meta.id) await flush("given up")
  })
  React.useEffect(() => {
    takeOriginalOut.current = (e) => void goOnWithoutOriginal(e)
  }, [goOnWithoutOriginal])

  const savedOrLetGo = async (): Promise<boolean> => {
    await fieldSettled()
    do {
      if (!(await flush())) return letGo()
      await fieldSettled()
    } while (pending.current)
    return true
  }

  const letGo = (): Promise<boolean> =>
    new Promise((resolve) => {
      toast.error(`“${meta.current?.name}” has changes that are not saved`, {
        id: UNSAVED_TOAST,
        description: "Use File → Save to file to keep them, or go on without them.",
        duration: Infinity,
        cancel: { label: "Stay here", onClick: () => resolve(false) },
        action: {
          label: "Go on without them",
          onClick: () => {
            pending.current = null
            resolve(true)
          },
        },
        onDismiss: () => resolve(false),
      })
    })

  const leaveShare = () => {
    if (!viewing.current) return
    viewing.current = false
    setShared(false)
    if (sharedId()) history.replaceState(null, "", "/")
  }

  const enter = (m: ProjectMeta, text: string | null, doc: Schematic, isStored: boolean) => {
    leaveShare()
    clearTimeout(timer.current)
    pending.current = null
    saved.current = text
    asLoaded.current = isStored ? schematicText(checkedDoc(doc)) : null
    show(m, isStored)
    load(doc)
    void isUp(doc)
    if (isStored) void setLastProject(m.id).catch(warn)
  }

  const saveStoredToFile = async (id: string) => {
    const p = await readProject(id).catch(() => null)
    if (p) await saveTextToFile(p.meta.name, p.text)
  }

  const readUpgraded = async (id: string) => {
    let p: Awaited<ReturnType<typeof readProject>>
    try {
      p = await readProject(id)
    } catch (e) {
      if (e instanceof NewerSchematicError) refuseDocument((await listed()).find((q) => q.id === id)?.name ?? "The project", e)
      else warn(e)
      return null
    }
    if (!p) {
      toast.error("That project could not be opened")
      return null
    }
    const { meta: m, text } = p
    try {
      const opened = await parseProject(text)
      if (opened) return { meta: m, text, opened }
      toast.error(`“${m.name}” could not be read`, { description: "What is stored under that name is not a schematic. It is left as it is." })
    } catch (e) {
      refuseDocument(m.name, e, () => void saveStoredToFile(id))
    }
    return null
  }

  const enterUpdatedCopy = async ({ meta: m, text, opened }: NonNullable<Awaited<ReturnType<typeof readUpgraded>>>, asked: number): Promise<Schematic | null> => {
    const all = await listed()
    const earlier = all.find((p) => p.updatedFrom === m.id)
    if (earlier) {
      const doc = await bring(earlier.id, asked)
      if (doc) toast(`“${m.name}” opens as “${earlier.name}”`, { description: "It could not be brought up to date just as it was, so it stays untouched." })
      return doc
    }
    const next: ProjectMeta = { ...newMeta(uniqueName(`${m.name} updated`, all), opened.doc), updatedFrom: m.id }
    const updated = schematicText(opened.doc)
    const kept = await addWithOriginal(next, updated, undefined)
    if (!(await savedOrLetGo()) || asked !== lastAsked.current) return null
    enter(next, kept ? updated : null, opened.doc, kept)
    toast.warning(notTheSame(`“${next.name}”`, opened), {
      description: `So “${m.name}” stays in your projects untouched, next to it. ${whatToCheck(opened)}`,
      duration: Infinity,
      action: { label: "Save the old version", onClick: () => void saveTextToFile(m.name, text) },
    })
    post({ list: true })
    return opened.doc
  }

  async function bring(id: string, asked = lastAsked.current): Promise<Schematic | null> {
    const read = await readUpgraded(id)
    if (!read || !(await savedOrLetGo()) || asked !== lastAsked.current) return null
    const { meta: m, text, opened } = read
    if (isNotTheSame(opened)) return enterUpdatedCopy(read, asked)
    enter(m, text, opened.doc, true)
    announceUpgrade(opened, m.name, () => void saveTextToFile(`${m.name} before the update`, text))
    void refresh().catch(warn)
    return opened.doc
  }

  const open = useEvent(async (id: string) => {
    if (beingDeleted.current?.id === id && onScreen.current === beingDeleted.current) return
    const asked = ++lastAsked.current
    if (meta.current?.id === id) return
    if (!(await savedOrLetGo())) return
    await bring(id, asked)
    void refresh().catch(warn)
  })

  const addWithOriginal = async (next: ProjectMeta, text: string, original: string | undefined): Promise<boolean> => {
    const originals = original === undefined ? [] : [{ meta: next, text: original }]
    try {
      await addProject({ meta: next, text, originals })
      return true
    } catch (e) {
      if (!originals.length || !isOutOfRoom(e)) {
        warn(e)
        return false
      }
    }
    const added = await addWithOriginal(next, text, undefined)
    if (added) toast("There was no room to keep the old version of the file here", { description: "Keep the file itself: it is the version from before the update.", duration: Infinity })
    return added
  }

  const create = useEvent(async (name: string, doc: Schematic = emptySchematic(), original?: string) => {
    const asked = ++lastAsked.current
    if (!(await savedOrLetGo())) return
    const m = meta.current
    if (m && !stored.current && !viewing.current && holdsNothing(doc)) return
    const next = newMeta(uniqueName(name, await listed()), doc)
    const text = schematicText(doc)
    const kept = !holdsNothing(doc) && (await addWithOriginal(next, text, original))
    if (!(await savedOrLetGo()) || asked !== lastAsked.current) return void refresh().catch(warn)
    enter(next, kept ? text : null, doc, kept)
    if (!kept) return
    post({ list: true })
    void refresh().catch(warn)
  })

  const rename = useEvent(async (id: string, name: string) => {
    const clean = name.trim()
    const project = projectAskedFor(id)
    if (!clean || (onScreen.current === project && meta.current?.name === clean)) return
    if (onScreen.current === project) await flush()
    const isCurrent = onScreen.current === project
    if (isCurrent) show({ ...meta.current!, name: clean }, stored.current)
    try {
      if (!isCurrent || stored.current) await renameProject(project.id, clean)
      post({ list: true })
      await refresh()
    } catch (e) {
      warn(e)
    }
  })

  const duplicate = useEvent(async (id: string) => {
    const asked = projectAskedFor(id)
    if (onScreen.current === asked && !(await flush())) return
    try {
      const p = await readWithOriginals(asked.id)
      if (!p) return
      const now = Date.now()
      const { updatedFrom: _, ...own } = p.meta
      const next: ProjectMeta = { ...own, id: newProjectId(), name: uniqueName(`${p.meta.name} copy`, await listProjects()), created: now, at: now }
      await addProject({ meta: next, text: p.text, originals: p.originals })
      post({ list: true })
      await refresh()
    } catch (e) {
      toast.error("Could not duplicate the project", { description: (e as Error)?.message })
    }
  })

  const enterUntitled = (all: readonly ProjectMeta[]) => {
    enter(newMeta(uniqueName("Untitled", all)), null, emptySchematic(), false)
  }

  const putBack = async (gone: NonNullable<Awaited<ReturnType<typeof deleteProject>>>) => {
    try {
      await addProject(gone).catch(async (e: unknown) => {
        if ((e as Error)?.name !== "ConstraintError") throw e
        const meta: ProjectMeta = { ...gone.meta, id: newProjectId(), name: uniqueName(`${gone.meta.name} copy`, await listProjects()) }
        await addProject({ ...gone, meta })
      })
      post({ list: true })
      await refresh()
    } catch (e) {
      toast.error(`“${gone.meta.name}” could not be put back`, { description: (e as Error)?.message, duration: Infinity, action: { label: "Save it to a file", onClick: () => void saveTextToFile(gone.meta.name, gone.text) } })
    }
  }

  const remove = useEvent(async (id: string, first?: () => Promise<void>) => {
    const project = projectAskedFor(id)
    beingDeleted.current = project
    try {
      await removed(project, first)
    } finally {
      if (beingDeleted.current === project) beingDeleted.current = null
    }
  })

  const removed = async (project: { id: string }, first?: () => Promise<void>) => {
    const isCurrent = onScreen.current === project
    const asked = isCurrent ? ++lastAsked.current : lastAsked.current
    if (isCurrent) await first?.()
    if (isCurrent && !(await savedOrLetGo())) return
    let gone: Awaited<ReturnType<typeof deleteProject>>
    let rest: ProjectMeta[]
    try {
      gone = await deleteProject(project.id)
      if (onScreen.current === project) pending.current = null
      rest = await listProjects()
    } catch (e) {
      return void toast.error("Could not delete the project", { description: (e as Error)?.message })
    }
    post({ list: true })
    if (isCurrent && !(rest.length && (await bring(rest[0].id, asked))) && asked === lastAsked.current) enterUntitled(rest)
    void refresh().catch(warn)
    if (!gone) return
    const deleted = gone
    toast(`Deleted “${deleted.meta.name}”`, {
      description: deleted.originals.length ? "The version from before the update went with it." : undefined,
      action: { label: "Undo", onClick: () => void putBack(deleted) },
    })
  }

  const restore = useEvent(async (original: Original) => {
    try {
      const kept = await readOriginal(original)
      if (!kept) return void toast.error("The version from before the update is not there any more")
      const all = await listProjects()
      const name = all.find((p) => p.id === original.project)?.name ?? kept.meta.name
      const now = Date.now()
      const next: ProjectMeta = { ...kept.meta, id: newProjectId(), name: uniqueName(`${name} before the update`, all), created: now, at: now }
      await addProject({ meta: next, text: kept.text, originals: [] })
      post({ list: true })
      await open(next.id)
    } catch (e) {
      toast.error("Could not restore the version from before the update", { description: (e as Error)?.message })
    }
  })

  const saveOriginal = useEvent(async (original: Original) => {
    const kept = await readOriginal(original).catch(() => null)
    if (!kept) return void toast.error("The version from before the update is not there any more")
    await saveTextToFile(`${kept.meta.name} before the update`, kept.text)
  })

  const visit = useEvent(async (name: string, doc: Schematic, original?: string) => {
    const asked = ++lastAsked.current
    if (!(await savedOrLetGo()) || asked !== lastAsked.current) return false
    enter(newMeta(name), null, doc, false)
    viewing.current = true
    visitedOriginal.current = original
    setShared(true)
    return true
  })

  const view = useEvent(async (id: string) => {
    let got: ReadProject | null = null
    let refusal: unknown = null
    try {
      got = await readShare(id)
    } catch (e) {
      refusal = e
    }
    track("share-open", { ok: !!got })
    if (!got) {
      if (refusal instanceof NewerSchematicError) refuseDocument("The shared bench", refusal)
      else toast.error("That shared bench could not be opened", { description: "The link may be cut short, or the service is out of reach." })
      return false
    }
    if (await visit(got.name ?? "Shared bench", got.doc, got.original)) announceUpgrade(got, got.name)
    return true
  })

  const keep = useEvent(async (doc: Schematic) => {
    const m = meta.current
    if (!m || !viewing.current) return
    const now = Date.now()
    const next: ProjectMeta = { ...m, name: uniqueName(m.name, await listed()), created: now, at: now, thumb: thumbnail(doc) }
    const text = schematicText(doc)
    if (!(await addWithOriginal(next, text, visitedOriginal.current))) return
    await setLastProject(next.id).catch(warn)
    leaveShare()
    saved.current = text
    asLoaded.current = null
    show(next, true)
    post({ list: true })
    void refresh().catch(warn)
    toast.success(`Saved to your projects as “${next.name}”`)
  })

  const read = useEvent(async (id: string) => {
    const asked = projectAskedFor(id)
    const mine = pending.current
    if (onScreen.current === asked && !(await flush()) && mine) return { meta: meta.current!, doc: pending.current ?? mine }
    const got = await readUpgraded(asked.id)
    if (got) await isUp(got.opened.doc)
    if (got && isNotTheSame(got.opened)) announceUpgrade(got.opened, got.meta.name, () => void saveTextToFile(got.meta.name, got.text))
    return got && { meta: got.meta, doc: got.opened.doc }
  })

  const reload = useEvent(async () => {
    const m = meta.current
    if (!m) return
    const p = await readProject(m.id)
    if (!p || p.text === saved.current) return
    await bring(m.id)
  })

  const boot = useEvent(async () => {
    const all = await listProjects().catch((e: unknown) => {
      warn(e)
      return null
    })
    setList(all ?? [])
    setReturning(!!all?.length)
    if (all) post({ list: true })
    track("visit", { entry: entryKind(), returning: !!all?.length })
    const shareId = sharedId()
    if (shareId && (await view(shareId))) return
    if (shareId) history.replaceState(null, "", "/")
    const inRoom = location.pathname.startsWith("/r/")
    const fresh = async (slug: string | null) => {
      const got = inRoom ? null : await landing?.(slug).catch(() => null)
      if (!got) return false
      if (meta.current) return true
      const next = newMeta(uniqueName(got.name, all ?? []), got.doc)
      const text = schematicText(got.doc)
      const kept = await addWithOriginal(next, text, undefined)
      enter(next, kept ? text : null, got.doc, kept)
      post({ list: true })
      await refresh().catch(warn)
      return true
    }
    const asked = exampleParam()
    if (asked !== null) {
      clearExampleParam()
      if (await fresh(asked)) return
    }
    const recent = all?.length ? [tabProject(), await lastProject().catch(() => null)] : []
    for (const id of new Set(recent)) {
      const m = all?.find((p) => p.id === id)
      const doc = m && (await bring(m.id))
      if (!doc && meta.current) return
      if (!doc) continue
      if (!holdsNothing(doc) && !inRoom)
        toast(`“${m.name}” is back`, { description: "Projects are kept in this browser only. File → Save to file keeps a copy on disk." })
      return
    }
    firstVisit.current = asked === null && all !== null && !all.length
    if (firstVisit.current && (await fresh(null))) return
    firstVisit.current = false
    if (!meta.current) enterUntitled(all ?? [])
  })

  const booted = React.useRef(false)
  React.useEffect(() => {
    if (!booted.current) {
      booted.current = true
      void navigator.storage?.persist?.().catch(() => {})
      boot()
        .catch((e) => {
          warn(e)
          if (!meta.current) show(newMeta("Untitled"), false)
        })
    }

    const ch = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL)
    channel.current = ch
    if (ch)
      ch.onmessage = (e: MessageEvent<Message>) => {
        const m = e.data
        if ("list" in m) return void refresh().catch(warn)
        void refresh().catch(warn)
        if (m.id === meta.current?.id && m.at !== meta.current.at) stale.current = true
      }
    const onVisibility = () => {
      if (document.visibilityState === "hidden") return void flush()
      if (!stale.current || fieldIsShared()) return
      stale.current = false
      void (pending.current ? flush() : reload()).catch(warn)
    }
    const onHide = () => void flush()
    const retry = setInterval(() => {
      if (warned.current !== null && pending.current) void flush()
    }, TRY_AGAIN)
    onTakeover(async () => {
      await flush()
      warn(new StorageTakenOver())
    })
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("pagehide", onHide)
    return () => {
      clearInterval(retry)
      void flush()
      ch?.close()
      channel.current = null
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("pagehide", onHide)
    }
  }, [boot, flush, refresh, reload, warn, view, fieldIsShared])

  const onChange = React.useCallback(
    (doc: Schematic) => {
      pending.current = doc
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), DELAY)
    },
    [flush],
  )

  return { current, list, originals, returning, shared, keep, visit, ready: current !== null, onChange, create, open, rename, duplicate, remove, restore, saveOriginal, read }
}
