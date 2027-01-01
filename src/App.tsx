import * as React from "react"
import { BenchLoading } from "@/components/field/BenchLoading"
import { toast } from "sonner"
import { DotField, type DotFieldHandle, type FieldState } from "@/components/field/DotField"
import { DEFAULT_PIN_NUMBERS } from "@/components/field/package-number"
import { DEFAULT_TEXT_SCALE } from "@/components/field/text-scale"
import { MenuBar } from "@/components/menu/MenuBar"
import { GRID } from "@/schematic/geometry"
import { PaletteHost } from "@/components/palette/PaletteHost"
import { clampWidth, PALETTE_SEARCH_EVENT, RAIL_PX, savedFolded, saveFolded, savedWidth } from "@/components/palette/dock-width"
import { paletteModeOf, useSizeClass } from "@/hooks/use-size-class"
import { PanelLeftIcon } from "lucide-react"
import { notePlaced } from "@/components/palette/recents"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { exampleBySlug, examples, showcase, type Example } from "@/schematic/examples"
import { exampleBench, programExample } from "@/project/prebuilt"
import { NewerSchematicError } from "@/schematic/migrate"
import { emptySchematic, type Schematic } from "@/schematic/types"
import { HDL_ACCEPT, readHdlFiles } from "@/components/hdl/files"
import { useEvent } from "@/hooks/use-event"
import { MENU_H_TOUCH, useIsMobile } from "@/hooks/use-mobile"
import { announceUpgrade, refuseDocument, tabProject, useProjects } from "@/hooks/use-projects"
import { fileName, nameFromFile, openedFile, projectFile, shareLink } from "@/project/project-store"
import type { Original } from "@/project/storage"
import { cubeBench, importNotes, readCubeProject, unsupportedChip, type ProjectEntry } from "@/project/cubemx"
import { dropEntries, filesEntries, isProjectDrop, isZip, pickFolder } from "@/project/entries"
import { downloadBlob } from "@/lib/download"
import { dispatch } from "@/lib/keys"
import { KEYMAP } from "@/lib/keymap"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ProjectsSheet } from "@/components/projects/ProjectsSheet"
import { UnreadableRoomError } from "@/collab/room"
import { forgetHostedRoom, hostedProject, hostedRoom, rememberHostedProject, roomFromPath, roomLink, useLive } from "@/collab/use-live"
import { LiveCursors } from "@/components/share/LiveCursors"
import { ShareDialog } from "@/components/share/ShareDialog"
import { WhatsNew } from "@/components/whats-new/WhatsNew"
import { useWhatsNew } from "@/components/whats-new/use-whats-new"
import { track } from "@/lib/analytics"
import { offerLink, sharesNatively } from "@/lib/offer-link"
import { praise, useStarPrompt } from "@/hooks/use-star-prompt"
import { reportError, stage, timed } from "@/lib/telemetry/report"
import { reportFiles } from "@/lib/telemetry/visit"
import { PART_PARAM, partFromSearch } from "@/lib/part-link"

/** Height of the menu bar; the sidebar is fixed, so it has to be told to start below it. */
const MENU_H = 28

const emptyState: FieldState = {
  hasSelection: false,
  hasObjects: false,
  isEmpty: true,
  canUndo: false,
  canRedo: false,
  canPaste: false,
  running: false,
  started: false,
  speed: 1,
  textScale: DEFAULT_TEXT_SCALE,
  showPinNumbers: DEFAULT_PIN_NUMBERS,
  probing: false,
  benchHidden: false,
  dockMaximized: false,
  dockOpen: false,
  scope: false,
  logic: false,
  bus: false,
  graph: false,
  operatingPoint: false,
  computer: false,
  code: false,
}

const ROOM_FOR_DOCK = "(min-width: 840px) and (min-height: 700px)"

export default function App() {
  const field = React.useRef<DotFieldHandle>(null)
  const [state, setState] = React.useState<FieldState>(emptyState)
  const sizeClass = useSizeClass()
  const paletteMode = paletteModeOf(sizeClass)
  const paletteToggle = paletteMode !== "bottom-sheet" && paletteMode !== "rail"
  /** Docked: unfolded rather than folded to its icon column; a sheet: shown. */
  const [dockOpen, setDockOpen] = React.useState(() => !savedFolded())
  const [sheetOpen, setSheetOpen] = React.useState(false)
  const paletteOpen = paletteMode === "dock" ? dockOpen : sheetOpen
  const setPaletteOpen = React.useCallback(
    (open: boolean) => {
      if (paletteMode !== "dock") return setSheetOpen(open)
      setDockOpen(open)
      saveFolded(!open)
    },
    [paletteMode],
  )
  const [paletteWidth, setPaletteWidth] = React.useState(savedWidth)
  const isMobile = useIsMobile()
  /** A part taken from the palette, waiting for a click on the field. */
  const [armed, setArmed] = React.useState<string | null>(() => partFromSearch(location.search)?.id ?? null)
  // "/" goes to the palette's search from anywhere outside a text field, as on most sites.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.key !== "/" || state.benchHidden || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !t || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable || t.closest('[data-slot="code-panel"]')) return
      e.preventDefault()
      if (paletteMode === "rail") return void window.dispatchEvent(new Event(PALETTE_SEARCH_EVENT))
      setPaletteOpen(true)
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-slot="palette-search"]')?.focus())
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [paletteMode, setPaletteOpen, state.benchHidden])
  const fileInput = React.useRef<HTMLInputElement>(null)
  /** Set while an example that came programmed is on its way to the field: it starts once loaded. */
  const autorun = React.useRef(false)
  const opens = React.useRef<Example["opens"]>(undefined)
  /** The example on its way to the field; anything else is a saved, shared or new project (a demo kept from an earlier visit too). */
  const comingExample = React.useRef<string | null>(null)
  const onLoad = React.useCallback((doc: Schematic) => {
    // The bench just opened is what to look at: a sheet of parts left up would cover it.
    setSheetOpen(false)
    field.current?.cameFrom(comingExample.current ?? "project")
    comingExample.current = null
    field.current?.load(doc)
    if (!autorun.current) return
    autorun.current = false
    field.current?.restart({ auto: true })
    if (!opens.current || !matchMedia(ROOM_FOR_DOCK).matches) return
    field.current?.openTab(opens.current)
  }, [])
  /**
   * An example as a project: its bench, its boards' sources, and the images prebuilt from them
   * (src/project/prebuilt.ts). Programmed, it runs as soon as it is on the field; a board the
   * images do not cover waits for Compile, with its code open.
   */
  const benchOf = React.useCallback(async (example: Example) => {
    const { doc, boards, ready, errors } = await exampleBench(example, GRID)
    for (const e of errors) {
      reportError("example-code", e)
      toast.error("Could not load the example's code", { description: e })
    }
    const programmed = await timed("firmware", example.id, () => programExample(example.id, boards, ready))
    autorun.current = programmed
    opens.current = example.opens
    comingExample.current = example.id
    return { name: example.name, doc, programmed, code: example.projects?.[0]?.ref }
  }, [])
  /** What a visit opens when it brings no project of its own: the example a link names, else the showcase. */
  const landing = React.useCallback(
    async (slug: string | null) => {
      const example = slug === null ? showcase : exampleBySlug(slug)
      if (!example) {
        toast(`There is no example “${slug}”`, { description: "Pick one from File → Examples." })
        return null
      }
      const { name, doc, programmed } = await benchOf(example)
      track("example-open", { example: example.id, via: slug === null ? "first-visit" : "link", programmed })
      return { name, doc }
    },
    [benchOf],
  )
  const [opening, setOpening] = React.useState(false)
  const fieldSettled = React.useCallback(() => field.current?.settled() ?? Promise.resolve(), [])
  const [cameWithProject] = React.useState(tabProject)
  const live = useLive(React.useCallback(() => field.current, []))
  const fieldIsShared = useEvent(() => live.room !== null)
  const store = useProjects(onLoad, landing, fieldSettled, fieldIsShared)
  React.useEffect(() => {
    if (!store.ready) return
    stage("bench-ready")
    const settled = setTimeout(reportFiles, 3000)
    return () => clearTimeout(settled)
  }, [store.ready])
  const hosting = live.host ? store.current?.id : undefined
  React.useEffect(() => {
    if (hosting) rememberHostedProject(hosting)
  }, [hosting])
  const leaveRoom = useEvent(async () => {
    if (live.room) await fieldSettled()
    await live.leave()
  })
  const projects = React.useMemo(
    () => ({
      ...store,
      open: async (id: string) => {
        if (id !== store.current?.id) await leaveRoom()
        await store.open(id)
      },
      create: async (name: string, doc?: Schematic, original?: string) => {
        await leaveRoom()
        await store.create(name, doc, original)
      },
      restore: async (original: Original) => {
        await leaveRoom()
        await store.restore(original)
      },
      remove: (id: string) => store.remove(id, leaveRoom),
    }),
    [store, leaveRoom],
  )
  const ghosts = React.useMemo(
    () => live.peers.flatMap((p) => (p.moving ? [{ key: p.clientId, color: p.color, ...p.moving }] : [])),
    [live.peers],
  )
  const peerSelections = React.useMemo(
    () => live.peers.filter((p) => p.selected.length).map((p) => ({ clientId: p.clientId, name: p.name, color: p.color, ids: p.selected })),
    [live.peers],
  )
  /** On a phone: the palette sheet's Field tab, the field's problem count, a tap that lowers the sheet. */
  const [fieldSlot, setFieldSlot] = React.useState<HTMLElement | null>(null)
  const [toolSlot, setToolSlot] = React.useState<HTMLElement | null>(null)
  const [problemCount, setProblemCount] = React.useState(0)
  const [fieldPeek, setFieldPeek] = React.useState(0)
  const onFieldPicked = React.useCallback(() => setFieldPeek((n) => n + 1), [])
  const [projectsOpen, setProjectsOpen] = React.useState(false)
  const [shareOpen, setShareOpen] = React.useState(false)
  const whatsNew = useWhatsNew({ ready: projects.ready, returning: projects.returning, quiet: projects.shared || !!live.room || location.pathname.startsWith("/r/") })

  useStarPrompt(state.running)

  const startLive = async () => {
    const doc = field.current?.doc()
    if (!doc) return
    let started: boolean
    try {
      started = await live.start(projects.current?.name ?? "Live bench", doc)
    } catch (e) {
      track("live-start", { ok: false })
      reportError("live-start", e)
      toast.error("Could not start a live session", { description: (e as Error).message })
      return live.leave()
    }
    track("live-start", { ok: started })
    if (!started) return
    const link = live.linkFor()
    if (link) await navigator.clipboard.writeText(link).then(() => toast.success("Live session started", { description: "Link copied: send it to whoever joins." }), () => {})
  }

  const { onChange: storeChange } = store
  const { onChange: liveChange } = live
  const onFieldChange = React.useCallback(
    (doc: Schematic, origin: object | null) => {
      storeChange(doc)
      liveChange(doc, origin)
    },
    [storeChange, liveChange],
  )

  const autoJoined = React.useRef(false)
  const joinLive = useEvent(async () => {
    const room = roomFromPath()
    if (room) {
      let refusal: unknown = null
      const got = await live.join(room).catch((e: unknown) => {
        refusal = e
        return null
      })
      track("live-join", { ok: !!got })
      if (!got) {
        if (!refusal && roomFromPath() !== room) return
        history.replaceState(null, "", "/")
        if (refusal instanceof NewerSchematicError || refusal instanceof UnreadableRoomError) return refuseDocument("The live session", refusal)
        return void toast.error("That live session is not there", { description: "It has ended, or the link is cut short." })
      }
      if (!(await store.visit(got.name, got.doc))) return live.leave()
      await live.enter().catch((e: unknown) => {
        live.leave()
        refuseDocument("The live session", e)
      })
      return
    }
    const hosted = hostedRoom()
    const doc = field.current?.doc()
    if (!hosted || !doc) return
    const itsProject = hostedProject() ?? cameWithProject
    if (!itsProject || ![store.current?.id, store.current?.updatedFrom].includes(itsProject)) {
      forgetHostedRoom()
      return void toast.warning("Your live session was not opened again", {
        description: "The project it belongs to is not the one open here, so nothing of this one was shared. The session goes on for whoever is in it.",
        duration: Infinity,
        action: { label: "Join it", onClick: () => location.assign(roomLink(hosted)) },
      })
    }
    await live.start(store.current?.name ?? "Live bench", doc).catch((e: unknown) => {
      live.leave()
      if (e instanceof NewerSchematicError || e instanceof UnreadableRoomError) refuseDocument("Your live session", e)
      else toast.error("Your live session could not be opened again", { description: `${(e as Error).message}. Your project is here as it was.` })
    })
  })
  const partLinked = React.useRef(false)
  React.useEffect(() => {
    if (!store.ready || partLinked.current) return
    partLinked.current = true
    if (!new URLSearchParams(location.search).has(PART_PARAM)) return
    const part = partFromSearch(location.search)
    const url = new URL(location.href)
    url.searchParams.delete(PART_PARAM)
    history.replaceState(history.state, "", url)
    track("part-link", { part: part?.id ?? "unknown" })
    if (!part) return void toast.error("That part is not in εmul", { description: "The link names a part the library does not have." })
    toast(`${part.name} is in your hand`, { description: "Click the bench to place it." })
  }, [store.ready])
  React.useEffect(() => {
    if (!store.ready || autoJoined.current) return
    autoJoined.current = true
    void joinLive()
  }, [store.ready, joinLive])
  const hdlInput = React.useRef<HTMLInputElement>(null)
  const importHdl = React.useCallback(() => hdlInput.current?.click(), [])
  const onHdlFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? [])
    e.target.value = ""
    if (!list.length) return
    const files = await readHdlFiles(list)
    if (!files.length) {
      toast.error("Nothing to import", { description: "Pick .vhd, .vhdl, .v or .sv files." })
      return
    }
    track("project-import", { kind: "hdl" })
    field.current?.importHdl(files)
  }

  const download = async (name: string, doc: Schematic) => downloadBlob(await projectFile(name, doc), fileName(name))

  const share = async () => {
    const doc = field.current?.doc()
    if (!doc) return
    const pending = toast.loading("Making a link…")
    let url: string
    try {
      url = await shareLink(projects.current?.name ?? "Shared bench", doc)
    } catch (e) {
      track("share-create", { ok: false })
      toast.error("Could not make a link", { description: (e as Error).message })
      return
    } finally {
      toast.dismiss(pending)
    }
    track("share-create", { ok: true })
    const name = projects.current?.name ?? "Shared bench"
    const offered = await offerLink(name, url)
    if (offered === "copied") toast.success("Link copied", { description: url })
    if (offered === "blocked")
      return void toast("Share link", {
        description: url,
        action: { label: sharesNatively() ? "Share" : "Copy", onClick: () => void offerLink(name, url).then((o) => o === "copied" && toast.success("Link copied")) },
      })
    if (offered !== "dismissed") praise("shared")
  }

  const exportImage = async () => {
    const png = await field.current?.exportPng()
    if (!png) return void toast.error("Could not draw the bench")
    downloadBlob(png, fileName(projects.current?.name ?? "bench").replace(/\.emul$/, ".png"))
  }

  const save = () => {
    const doc = field.current?.doc()
    if (doc) void download(projects.current?.name ?? "bench", doc)
  }

  const downloadProject = async (id: string) => {
    const p = await projects.read(id)
    if (p) await download(p.meta.name, p.doc)
  }

  const newProject = () => void projects.create("Untitled")

  const open = React.useCallback(() => fileInput.current?.click(), [])

  /**
   * An example with code comes programmed and running, its sources on the boards for reading
   * and changing (Compile then builds them as usual). One whose images are missing opens on
   * its code, for Compile.
   */
  const loadExample = async (example: Example) => {
    setOpening(true)
    const opened = await benchOf(example).catch((e: unknown) => {
      reportError("example-open", e)
      toast.error(`Cannot open ${example.name}`, { description: `${(e as Error).message}. Check the connection and try again.` })
      return null
    })
    setOpening(false)
    if (!opened) return
    const { name, doc, programmed, code } = opened
    track("example-open", { example: example.id, via: "menu", programmed })
    await projects.create(name, doc)
    autorun.current = false
    comingExample.current = null
    if (!code) return
    if (!programmed) return field.current?.openCode(code)
    toast(`${example.name} is running`, {
      description: "Its firmware came ready-built. Open the code to read or change it; Compile builds your version.",
      action: { label: "Open code", onClick: () => field.current?.openCode(code) },
    })
  }

  const openCubeProject = async (entries: Promise<ProjectEntry[]>) => {
    const pending = toast.loading("Reading project…")
    let project
    try {
      project = await readCubeProject(await entries)
    } catch (e) {
      toast.error("Cannot open project", { description: (e as Error).message })
      return
    } finally {
      toast.dismiss(pending)
    }
    const { target } = project
    track("project-import", { kind: "cube", chip: target ?? "unsupported" })
    if (!target) return void toast.error(unsupportedChip(project).title, { description: unsupportedChip(project).description })
    const bench = await cubeBench({ ...project, target }, GRID).catch((e: Error) => {
      toast.error("Cannot open project", { description: e.message })
    })
    if (!bench) return
    const { doc, board } = bench
    await projects.create(project.name, doc)
    field.current?.openCode(board.props!.ref!)
    toast.success(`Opened ${project.name}`, { description: [`${project.files.length} files.`, ...importNotes(project, target)].join(" ") })
  }

  const openCubeFolder = async () => {
    const files = await pickFolder()
    if (files.length) await openCubeProject(filesEntries(files))
  }

  const openFile = async (file: File) => {
    if (isZip(file)) return openCubeProject(filesEntries([file]))
    const read = await openedFile(file, file.name)
    if ("failure" in read) {
      toast.error("Cannot open file", { description: read.failure })
      return
    }
    await projects.create(read.name ?? nameFromFile(file.name), read.doc, read.original)
    track("project-import", { kind: "emul" })
    announceUpgrade(read, read.name ?? nameFromFile(file.name))
  }

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // Reset first: picking the same file twice in a row has to fire the change again.
    e.target.value = ""
    if (file) await openFile(file)
  }

  const onDropFiles = useEvent(async (list: File[]) => {
    const project = list.find((f) => /\.emul$/i.test(f.name))
    if (project) return openFile(project)
    const hdl = await readHdlFiles(list)
    if (hdl.length) {
      track("project-import", { kind: "hdl" })
      return field.current?.importHdl(hdl)
    }
    toast.error("Nothing to open", { description: "Drop an .emul file, an STM32 project folder or .zip, or .vhd/.v files." })
  })

  const onDropProject = useEvent((entries: Promise<ProjectEntry[]>) => openCubeProject(entries))

  React.useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files")
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = "copy"
    }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (isProjectDrop(e.dataTransfer!)) void onDropProject(dropEntries(e.dataTransfer!))
      else void onDropFiles(Array.from(e.dataTransfer!.files))
    }
    window.addEventListener("dragover", onOver)
    window.addEventListener("drop", onDrop)
    return () => {
      window.removeEventListener("dragover", onOver)
      window.removeEventListener("drop", onDrop)
    }
  }, [onDropFiles, onDropProject])

  // ⌘S and ⌘O belong to the browser until we take them.
  const onKey = useEvent((e: KeyboardEvent) => {
    dispatch(e, [
      { keys: KEYMAP.save, run: save },
      { keys: KEYMAP.open, run: open },
      { keys: KEYMAP.projects, run: () => setProjectsOpen(true) },
    ])
  })
  React.useEffect(() => {
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onKey])

  return (
    <TooltipProvider>
      <div className="flex h-dvh flex-col">
        <MenuBar
          field={field}
          state={state}
          sidebarOpen={paletteOpen}
          onSidebarToggle={() => setPaletteOpen(!paletteOpen)}
          fieldInset={state.benchHidden ? "0px" : paletteMode === "dock" ? (paletteOpen ? `${clampWidth(paletteWidth, sizeClass.width)}px` : `${RAIL_PX}px`) : paletteMode === "rail" ? `${RAIL_PX}px` : "0px"}
          project={projects.current?.name ?? null}
          recent={projects.list.filter((p) => p.id !== projects.current?.id).slice(0, 8)}
          onNew={newProject}
          onProjects={() => setProjectsOpen(true)}
          onOpenProject={(id) => void projects.open(id)}
          onOpenFile={open}
          onOpenCube={() => void openCubeFolder()}
          onSaveFile={save}
          onShare={() => void share()}
          onShareDialog={() => setShareOpen(true)}
          onLive={() => setShareOpen(true)}
          people={live.room ? [live.me, ...live.peers] : []}
          live={live.status}
          onExportPng={() => void exportImage()}
          onImportHdl={importHdl}
          onExample={(example) => void loadExample(example)}
          onWhatsNew={whatsNew.show}
          whatsNewUnread={whatsNew.unread}
          style={{ height: isMobile ? MENU_H_TOUCH : MENU_H }}
        />
        <SidebarProvider open style={{ minHeight: 0, flex: 1 } as React.CSSProperties}>
          <div className={state.benchHidden ? "hidden" : "contents"}>
            <PaletteHost
              mode={paletteMode}
              widthClass={sizeClass.width}
              open={paletteOpen}
              onOpenChange={setPaletteOpen}
              width={paletteWidth}
              onWidthChange={setPaletteWidth}
              field={{ slot: setFieldSlot, count: problemCount, peek: fieldPeek }}
              toolSlot={setToolSlot}
              addHidden={state.hasObjects && state.dockOpen}
              sidebar={{
                onPick: (item) => {
                  setArmed(null)
                  field.current?.addAtCenter(item.id)
                },
                armed,
                onArm: (item) => setArmed((a) => (a === item.id ? null : item.id)),
                onHdlNew: (language) => field.current?.newHdl(language),
                onHdlImport: () => importHdl(),
                onHdlOpen: (id) => field.current?.openHdl(id),
              }}
            />
          </div>
          <SidebarInset className="relative min-h-0 flex-1 overflow-hidden">
            {paletteToggle && !state.benchHidden && (
              <Button variant="ghost" size={state.dockMaximized ? "icon-xs" : "icon-sm"} className={cn("absolute z-10", state.dockMaximized ? "top-1 left-1.5" : "top-3 left-3")} onClick={() => setPaletteOpen(!paletteOpen)} aria-label={paletteOpen ? "Hide the parts" : "Show the parts"} aria-expanded={paletteOpen}>
                <PanelLeftIcon />
              </Button>
            )}
            {projects.shared && (
              <div className={cn("absolute left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 rounded-md border bg-background/95 py-1 pr-1 pl-3 text-xs shadow-sm backdrop-blur-sm", state.dockMaximized ? "bottom-3" : "top-3")}>
                <span className="text-muted-foreground">
                  {live.room ? "Live session: your edits reach everyone. Keep your own copy too?" : "Opened from a link: changes are not kept until you save it."}
                </span>
                <Button size="xs" onClick={() => void projects.keep(field.current?.doc() ?? emptySchematic())}>
                  Save to my projects
                </Button>
              </div>
            )}
            <DotField ref={field} onChange={onFieldChange} onStateChange={setState} onPointerWorld={live.onPointer}
              onMovePreview={live.onMove}
              onWirePreview={live.onWire}
              ghosts={ghosts}
              armed={armed}
              onArmedChange={setArmed}
              onPlaced={notePlaced}
              onHdlImport={importHdl}
              peerSelections={peerSelections}
              onSelectionShare={live.room ? live.onSelect : undefined}
              fieldSlot={paletteMode === "bottom-sheet" ? fieldSlot : null}
              onFieldPicked={onFieldPicked}
              onProblemCount={setProblemCount}
              projectName={projects.current?.name}
              projectId={projects.current?.id}
              live={!!live.room}
              belowBanner={!!projects.shared}
              paletteToggle={paletteToggle}
              toolSlot={toolSlot}
            >
              <LiveCursors peers={live.peers} />
            </DotField>
            {(!store.ready || opening) && <BenchLoading />}
          </SidebarInset>
        </SidebarProvider>
      </div>
      <ShareDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        live={{ ...live, leave: leaveRoom }}
        empty={state.isEmpty}
        onStart={() => void startLive()}
        onCopyLink={() => void share()}
        onExportPng={() => void exportImage()}
      />
      <WhatsNew
        features={whatsNew.shown}
        onClose={whatsNew.close}
        onAction={(feature, action) => {
          track("whats-new-action", { id: feature.id })
          const example = "example" in action ? examples.find((e) => e.id === action.example) : undefined
          if (example) void loadExample(example)
        }}
      />
      <ProjectsSheet open={projectsOpen} onOpenChange={setProjectsOpen} projects={projects} onNew={newProject} onDownload={(id) => void downloadProject(id)} />
      <input ref={fileInput} type="file" accept=".emul,.zip" className="hidden" onChange={onFile} />
      <input ref={hdlInput} type="file" multiple accept={HDL_ACCEPT} className="hidden" onChange={onHdlFiles} />
      {/* On a phone toasts stand above the run and zoom controls rather than over them. */}
      <Toaster position="bottom-center" richColors mobileOffset={{ bottom: "calc(var(--dock-height, 0px) + 5.5rem)" }} />
    </TooltipProvider>
  )
}
