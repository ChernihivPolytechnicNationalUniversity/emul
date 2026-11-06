import * as React from "react"
import { createPortal, flushSync } from "react-dom"
import { cn } from "@/lib/utils"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { Inspector, type SerialSummary } from "@/components/inspector/Inspector"
import { WirePalette } from "@/components/inspector/WirePalette"
import { paletteDrag } from "@/components/palette/palette-actions"
import { QuickInsert } from "@/components/palette/QuickInsert"
import { opensQuickInsert, type KeyTarget, type Rect as ScreenRect } from "@/components/palette/quick-insert"
import { bendsOnRoute, DIR, GRID as FIELD_GRID, nudgeRoutes, objectPins, objectRect, resolvePin, routeBox, Router, snap, touches, unionOf, type FlipAxis, type Point } from "@/schematic/geometry"
import { SpatialIndex } from "@/schematic/spatial"
import { fieldDetail } from "./detail"
import { savedTextScale, saveTextScale } from "./text-scale"
import { buildNets } from "@/schematic/nets"
import { autoNetColor, semanticNetColor, wireColorVar, AUTO_COLOR_ORDER, DEFAULT_SIGNAL_COLOR, wireColorFor, type WireColorKey } from "@/schematic/wire-colors"
import { MAX_BUSES, partKey, pinKey, type PinRef, type PlacedObject, type Schematic } from "@/schematic/types"
import { afterDefs, defIds, defsQueue, ensureDefs, getDef, getMeta, notifyLibrary, partInitial, pinName, setLibrary } from "@/schematic/registry"
import { newModuleId, TEMPLATES } from "@/schematic/hdl"
import type { HdlLanguage } from "emul-shared/hdl"
import { languageOf } from "emul-shared/hdl"
import type { SourceFile } from "emul-shared/source"
import { bytesToBase64 } from "@/lib/bytes"
import { composing, dispatch, keepsPageInPlace, matches, matchesAny, matchesDigitPlace, ownsKeys, typesAhead } from "@/lib/keys"
import { KEYMAP, labelFor, stopUnlessAppCommand } from "@/lib/keymap"
import { addsToSelection, primaryClick } from "@/lib/pointer"
import { useEvent } from "@/hooks/use-event"
import { useSchematic, type Clip } from "@/schematic/use-schematic"
import { contactCheck, designatorRects, freeSpot, landingOffset, placementCheck, type PlacementScene } from "@/schematic/placement"
import { toast } from "sonner"
import { DT } from "@/sim/speeds"
import { useSimulation } from "@/sim/use-simulation"
import type { BenchMark, UsbLogLine } from "@/sim/loop"
import { analyserChannels } from "@/components/logic/analyser-parts"
import type { Ch341State, MasterOp } from "@/sim/ch341"

/** The USB-I²C/SPI adapter the Bus tab's Send… drives. */
const CH341A_DEF = "usb-i2c-spi-ch341a"
import { boardFromObject, DebugController } from "@/debug/session"
import type { BuildRecord } from "@/debug/sources"
import { Scope, type ScopeMode } from "@/components/scope/Scope"
import { SCOPE_COLUMNS, TIMEBASES } from "@/components/scope/timebase"
import { TraceStore } from "@/components/scope/trace-store"
import { LogicAnalyser } from "@/components/logic/LogicAnalyser"
import { LOGIC_SPANS, DEFAULT_DECODER, type DecoderConfig } from "@/components/logic/decoder-config"
import { usartOnLine } from "@/sim/usart-line"
import { LogicStore } from "@/components/logic/logic-store"
import { LogicSession } from "@/components/logic/logic-session"
import { Dock, type DockBadge } from "@/components/dock/Dock"
import { useDockLayout } from "@/components/dock/use-dock-layout"
import { DEFAULT_LAYOUT, isVisible, revealBeside, show as showDockTab, toggle, type DockTab } from "@/components/dock/dock-layout"
import { ComputerPanel } from "@/components/computer/ComputerPanel"
import { BusPanel, type RevealResult } from "@/components/bus/BusPanel"
import { BusSession, type BusRow } from "@/components/bus/bus-session"
import { BUS_ROLES, LINE_ROLES, PROTOCOL_LABEL, busDecoder, busNets, busProbeId, busProbes, detectBuses, detectUart, nextBusColor, nextBusName, netChoices, onboardGuess, pinsFromNets, prefillRoles, probeMoves, resolveBus, tapsFor, savedBus, type BusGuess, type BusProtocol, type BusRole, type BusWatch, type LineGuess, type UartGuess } from "@/components/bus/bus-model"
import { BusSignalsDialog } from "@/components/bus/BusSignalsDialog"
import type { StackId } from "@/components/logic/meaning"
import { PortBadges } from "@/components/computer/PortBadges"
import { SerialStore, type SourceLog } from "@/components/computer/serial-store"
import { HidStore } from "@/components/computer/hid-store"
import { UsbLogStore } from "@/components/computer/usb-log-store"
import { diagnosePort, diagnoseUsbPort, padLabel } from "@/components/computer/port-diagnosis"
import { PortNamer, serialSources, sourceOnNet, type PortFormat, type SerialSource } from "@/components/computer/sources"
import type { EditorHandle } from "@/components/code/Editor"
import { PanelLoading } from "@/components/code/PanelLoading"
import { Button } from "@/components/ui/button"


/** Monaco is a few megabytes; it loads the first time the code panel opens, not with the page. */
const CodePanel = React.lazy(() => import("@/components/code/CodePanel").then((m) => ({ default: m.CodePanel })))
const HdlPanel = React.lazy(() => import("@/components/hdl/HdlPanel").then((m) => ({ default: m.HdlPanel })))
import { ComponentView } from "./ComponentView"
import { SelectionLayer } from "./SelectionLayer"
import { MeasureLayer } from "./MeasureLayer"
import { PinLayer } from "./PinLayer"
import { FieldReadout, ProbeReadout, type HoverTarget } from "./Readout"
import { useElementSize } from "@/hooks/use-element-size"
import { ScaleBar } from "./ScaleBar"
import { SimControls } from "./SimControls"
import { FieldCanvas } from "./FieldCanvas"
import { exportPng } from "./export-image"
import { useThemeName } from "./field-palette"
import { TextCanvas } from "./TextCanvas"
import { labelArea, labelCanvasFits, SymbolRaster, TextRaster } from "./symbol-raster"
import { PendingWireLayer, WireLayer, type PendingWire } from "./WireLayer"
import { bentWirePoints, pendingPoints } from "./pending-wire"
import { GhostLayer, PlacementGhost, type Ghost } from "./GhostLayer"
import { casingTrim, wireCornerRadius } from "./wire-style"
import { BendDrag, MoveDrag, planBend, planMove } from "./move-drag"
import { ContactPreview } from "./contact-preview"
import { contactsAfterMove } from "@/schematic/contacts"
import { WireFlow } from "./wire-flow"
import { ZoomControls } from "./ZoomControls"
import { useMeasure, MAX_HELD, PROBE_ID, type ProbePoint } from "./use-measure"
import { useSelection, type Rect } from "./use-selection"
import { useViewport } from "./use-viewport"
import { FieldPanel, FieldToggle, type FieldTarget, type PeerSelection } from "@/components/explorer/FieldPanel"
import { fieldEntries, searchField, type FieldHit } from "@/components/explorer/field-index"
import { runtimeProblems, sortProblems, staticProblems } from "@/components/explorer/problems"
import { useIsMobile } from "@/hooks/use-mobile"
import { useSizeClass } from "@/hooks/use-size-class"
import { useSampled } from "@/hooks/use-sampled"

/** 1 cell = 2.54 mm (0.1"), the standard header pitch, so pins land on grid nodes. */
const GRID = FIELD_GRID
/** Everything the app menu drives on the field. */
export type DotFieldHandle = {
  /** Place a component of the given definition id at the center of the current view. */
  addAtCenter: (defId: string) => void
  /** Replace the schematic and bring it into view. */
  load: (doc: Schematic) => void
  merge: (doc: Schematic) => void
  /** The document as it stands, for saving. */
  doc: () => Schematic
  exportPng: () => Promise<Blob | null>
  clear: () => void
  undo: () => void
  redo: () => void
  cut: () => void
  copy: () => void
  paste: () => void
  duplicate: () => void
  selectAll: () => void
  deselectAll: () => void
  deleteSelected: () => void
  rotate: (delta: 45 | -45) => void
  flip: (axis: FlipAxis) => void
  zoomIn: () => void
  zoomOut: () => void
  resetView: () => void
  toggleRun: () => void
  restart: () => void
  setSpeed: (speed: number) => void
  setTextScale: (scale: number) => void
  toggleProbe: () => void
  toggleScope: () => void
  toggleLogic: () => void
  /** The Computer tab: the PC's serial ports. */
  toggleComputer: () => void
  /** The Bus tab: the watched buses' transactions. */
  toggleBus: () => void
  /** The dock's tabs, split, height and ratio back to how they started. */
  resetDock: () => void
  toggleCode: () => void
  /** Show the code of the board with this designator. */
  openCode: (ref: string) => void
  newHdl: (language: HdlLanguage) => void
  importHdl: (files: SourceFile[]) => void
  openHdl: (id: string) => void
  /** Everything on the field in view (Shift+1). */
  fitAll: () => void
  /** The selection in view (Shift+2, F), everything when nothing is selected. */
  zoomToSelection: () => void
  /** Open the field explorer's search (⌘F). */
  find: () => void
  /** Go to the next problem (F8). */
  nextProblem: () => void
}

/** What the menu needs to know to label and enable its items. */
export type FieldState = {
  hasSelection: boolean
  /** Objects, not just wires, are selected: what cut/copy/rotate act on. */
  hasObjects: boolean
  isEmpty: boolean
  canUndo: boolean
  canRedo: boolean
  canPaste: boolean
  running: boolean
  /** False before the first solver step: there is nothing to start over from. */
  started: boolean
  speed: number
  textScale: number
  probing: boolean
  scope: boolean
  logic: boolean
  bus: boolean
  computer: boolean
  code: boolean
}

type DotFieldProps = Omit<React.ComponentProps<typeof ContextMenuTrigger>, "ref" | "onChange"> & {
  ref?: React.Ref<DotFieldHandle>
  grid?: number
  onSelectionChange?: (rect: Rect | null) => void
  /** Called whenever the schematic document changes. */
  onChange?: (doc: Schematic) => void
  /** Called whenever something the menu shows changes. */
  onStateChange?: (state: FieldState) => void
  onPointerWorld?: (point: Point | null) => void
  onMovePreview?: (move: { ids: string[]; dx: number; dy: number } | null) => void
  onWirePreview?: (points: Point[] | null) => void
  ghosts?: readonly Ghost[]
  /** A part taken from the palette: a click on the field puts it there, Shift+click puts it and keeps it in hand. */
  armed?: string | null
  onArmedChange?: (defId: string | null) => void
  /** A part placed from the palette, by a click, a drop or the keyboard. */
  onPlaced?: (defId: string) => void
  /** Pick .vhd / .v files to import: a search for HDL in Quick Insert offers it. */
  onHdlImport?: () => void
  /** What the others in a live session have selected: avatars on the explorer's rows. */
  peerSelections?: readonly PeerSelection[]
  /** This client's selection changed: the others' explorers show it. */
  onSelectionShare?: (ids: string[]) => void
  /** On a phone: the palette sheet's "Field" tab, where the explorer is drawn. */
  fieldSlot?: HTMLElement | null
  /** On a phone, a row was tapped: the sheet goes down so the field shows what it points at. */
  onFieldPicked?: () => void
  /** How many problems the field has, for the sheet's tab. */
  onProblemCount?: (count: number) => void
  projectName?: string
}

/** A point on screen, px from the window's corner: an event's clientX and clientY. */
type ScreenPoint = { x: number; y: number }

const EMPTY_IDS: ReadonlySet<string> = new Set()
const NO_PEERS: readonly PeerSelection[] = []
const FIELD_OPEN_KEY = "emul.field.open"
const savedFieldOpen = () => {
  try {
    return localStorage.getItem(FIELD_OPEN_KEY) === "1"
  } catch {
    return false
  }
}
/** How far a finger may wander and still have tapped, px. */
const TAP_SLOP = 8

const CLEAR_OF_CONTROLS_PX = 80
/** The field's bottom strip the scale bar and zoom controls take (bottom-4 … bottom-14 and the bar's label). */
const CONTROLS_STRIP_PX = 88

const PINS_WORTH_RASTERISING = 1200
const PINS_WORTH_KEEPING_RASTERISED = 800

function targetAt(clientX: number, clientY: number): HoverTarget | null {
  const el = document.elementFromPoint(clientX, clientY)
  if (!el) return null
  const pinEl = el.closest<SVGElement>("[data-pin]")
  const objEl = pinEl?.closest<SVGElement>("[data-object]")
  if (pinEl && objEl) return { kind: "pin", ref: { object: objEl.dataset.object!, pin: pinEl.dataset.pin! } }
  const wire = el.closest<SVGElement>("[data-wire]")?.dataset.wire
  return wire ? { kind: "wire", id: wire } : null
}

function pinAt(clientX: number, clientY: number): PinRef | null {
  const target = targetAt(clientX, clientY)
  return target?.kind === "pin" ? target.ref : null
}

export function DotField({ ref, className, grid = GRID, onSelectionChange, onChange, onStateChange, onPointerWorld, onMovePreview, onWirePreview, ghosts, armed = null, onArmedChange, onPlaced, onHdlImport, peerSelections = NO_PEERS, onSelectionShare, fieldSlot = null, onFieldPicked, onProblemCount, projectName, children, ...props }: DotFieldProps) {
  const { containerRef, contentRef, overlayRef, scale, view, worldPerPixel, panning, spaceHeld, zoomIn, zoomOut, reset, fitTo, reveal, show, toWorld, isPanStart, startPan, movePan, endPan, setOnPinchStart } = useViewport(grid)
  const marquee = useSelection(toWorld, worldPerPixel, grid)
  const { boxRef: marqueeRef } = marquee
  const sch = useSchematic(grid)
  setLibrary(sch.doc.library)
  React.useEffect(() => notifyLibrary(), [sch.doc.library])
  const [hdlId, setHdlId] = React.useState<string | null>(null)
  const hdlOpen = sch.doc.library?.find((m) => m.id === hdlId) ?? null
  const measure = useMeasure()
  const [simRunning, setSimRunning] = React.useState(false)
  const onFailure = React.useCallback(
    (f: { ref: string; damage: { reason: string } }) => toast.error(`${f.ref} burnt out`, { description: f.damage.reason }),
    [],
  )
  // Simulated seconds per real second; 1 is real time.
  const [speed, setSpeed] = React.useState(1)
  const [textScale, setTextScale] = React.useState(savedTextScale)
  React.useEffect(() => void saveTextScale(textScale), [textScale])

  // --- the dock: Computer, Logic, Scope as tabs, one pane or two ---------------
  const [dock, setDock] = useDockLayout()
  const toggleTab = React.useCallback((tab: DockTab) => setDock((l) => toggle(l, tab)), [setDock])
  const showTab = React.useCallback((tab: DockTab) => setDock((l) => showDockTab(l, tab)), [setDock])

  // --- oscilloscope -----------------------------------------------------------
  // Samples are collected only while the scope is on screen.
  const scopeOpen = isVisible(dock, "scope")
  const [scopeWindow, setScopeWindow] = React.useState<number>(TIMEBASES[4])
  const [scopeMode, setScopeMode] = React.useState<ScopeMode>("sweep")
  const [trace] = React.useState(() => new TraceStore())
  const [traceVersion, setTraceVersion] = React.useState(0)
  const onTrace = React.useCallback<NonNullable<Parameters<typeof useSimulation>[2]>["onTrace"] & object>(
    (chunk, probes) => {
      trace.push(chunk, probes)
      setTraceVersion(trace.version)
    },
    [trace],
  )
  // Samples are only collected while the scope is open; the bucket follows the timebase.
  const traceBucket = scopeOpen ? Math.max(DT, scopeWindow / SCOPE_COLUMNS) : 0

  // --- logic analyser ----------------------------------------------------------
  const logicOpen = isVisible(dock, "logic")
  const [logicSpan, setLogicSpan] = React.useState<number>(LOGIC_SPANS[7])
  const [decoder, setDecoder] = React.useState<DecoderConfig>(DEFAULT_DECODER)
  const [logic] = React.useState(() => new LogicStore())
  const [logicVersion, setLogicVersion] = React.useState(0)
  // A decoder set up keeps the capture running with the tab in the background or the dock folded,
  // as a real analyser records whatever window is in front: a byte sent from the Computer tab
  // is in the capture when you come back.
  // --- the bus monitor (the Bus tab) ------------------------------------------------
  // Watched buses put probes of their own on the field and are decoded from the same capture,
  // each into the Bus tab's log, which outlives the capture's window.
  const { objects: docObjects, wires: docWires } = sch.doc
  const [router] = React.useState(() => new Router(designatorRects))
  const nets = React.useMemo(() => buildNets(docObjects, docWires, grid), [docObjects, docWires, grid])
  // Kept with the schematic (B1), tied to the nets by a list of pins per signal (B10): resolved
  // against the document as it is, so a part removed moves a probe along the wire and Undo brings it back.
  const busCtx = React.useMemo(() => ({ objects: docObjects, nets, defOf: (o: PlacedObject) => getDef(o.def) }), [docObjects, nets])
  const buses = React.useMemo(() => (sch.doc.buses ?? []).map((b) => resolveBus(b, busCtx)), [sch.doc.buses, busCtx])
  const [busSession] = React.useState(() => new BusSession())
  const [busVersion, setBusVersion] = React.useState(0)
  const busesNow = React.useRef(buses)
  React.useEffect(() => {
    busesNow.current = buses
    // A setting changed, a bus added or gone, with the bench paused: the log shows it now, not at the next chunk.
    if (busSession.sync(logic, buses)) setBusVersion(busSession.version)
  }, [buses, busSession, logic])
  const logicCapture = logicOpen || buses.length > 0 || (decoder.protocol !== "none" && Object.values(decoder.roles).some(Boolean))
  // The decoded rows, the device layer and the trigger live here, beside the capture, not in the tab.
  const [logicSession] = React.useState(() => new LogicSession())
  const decoderNow = React.useRef(decoder)
  React.useEffect(() => {
    decoderNow.current = decoder
  }, [decoder])
  const onLogic = React.useCallback<NonNullable<Parameters<typeof useSimulation>[2]>["onLogic"] & object>(
    (chunk, probes) => {
      logic.push(chunk, probes)
      const cfg = decoderNow.current
      if (cfg.protocol !== "none") {
        logicSession.sync(logic, cfg)
        // A fired trigger stops the bench where it happened and brings the analyser up on that row.
        if (logicSession.check(cfg.protocol)) {
          setSimRunning(false)
          showTab("logic")
        }
      }
      if ((busesNow.current.length || busSession.info.size) && busSession.sync(logic, busesNow.current)) setBusVersion(busSession.version)
      setLogicVersion(logic.version)
    },
    [logic, logicSession, busSession, showTab],
  )

  // What happened to the boards within a run (B4): a reset, an outage, a new image. Logic draws a line
  // where, the Bus log a separator between the transactions it fell between; the ports have it in
  // their streams already (the worker puts it there).
  const onMarks = React.useCallback(
    (marks: BenchMark[]) => {
      logic.mark(marks)
      for (const m of marks) busSession.mark(m.t, m.text, m.object)
      setBusVersion(busSession.version)
    },
    [logic, busSession],
  )
  // A probe that moved along its wire (B10: the part it sat on removed, or back with Undo), or a bus
  // that lost a line it needs: marked where the capture is now, in the Bus log and on the waveform.
  const busesBefore = React.useRef(buses)
  React.useEffect(() => {
    const before = new Map(busesBefore.current.map((b) => [b.id, b]))
    busesBefore.current = buses
    const at = logic.end
    const out: BenchMark[] = []
    for (const b of buses) {
      const was = before.get(b.id)
      if (!was) continue
      for (const text of probeMoves(was, b, (id) => docObjects.some((o) => o.id === id))) out.push({ t: at, object: b.device, kind: "probe", text })
    }
    if (!out.length) return
    logic.mark(out)
    for (const m of out) busSession.mark(m.t, m.text, m.object)
    setBusVersion(busSession.version)
  }, [buses, logic, busSession, docObjects])

  // --- the PC's serial ports (the Computer tab) ---------------------------------
  const [serial] = React.useState(() => new SerialStore())
  const [serialVersion, setSerialVersion] = React.useState(0)
  const onSerial = React.useCallback<NonNullable<Parameters<typeof useSimulation>[2]>["onSerial"] & object>(
    (delta) => {
      serial.push(delta)
      setSerialVersion(serial.version)
    },
    [serial],
  )
  const [hidStore] = React.useState(() => new HidStore())
  const [hidVersion, setHidVersion] = React.useState(0)
  const onHid = React.useCallback<NonNullable<Parameters<typeof useSimulation>[2]>["onHid"] & object>(
    (delta, hids) => {
      hidStore.push(delta, hids)
      setHidVersion(hidStore.version)
    },
    [hidStore],
  )
  const [usbLog] = React.useState(() => new UsbLogStore())
  const [usbLogVersion, setUsbLogVersion] = React.useState(0)
  const onUsbLog = React.useCallback(
    (delta: Record<string, UsbLogLine[]>) => {
      usbLog.push(delta)
      setUsbLogVersion(usbLog.version)
    },
    [usbLog],
  )
  const [portNamer] = React.useState(() => new PortNamer())
  /** Line settings the user gave each board's port; a terminal on the bench keeps its own in its props. */
  const [portFormats, setPortFormats] = React.useState<ReadonlyMap<string, PortFormat>>(() => new Map())
  const [serialSelected, setSerialSelected] = React.useState<string | null>(null)

  // --- code panel -------------------------------------------------------------
  const [codeOpen, setCodeOpen] = React.useState(false)
  const codeEditor = React.useRef<EditorHandle | null>(null)
  // The menu's Undo/Redo follow the focus: the text's own history while the cursor is in the code.
  const undo = React.useCallback(() => (codeEditor.current?.focused() ? codeEditor.current.undo() : sch.undo()), [sch])
  const redo = React.useCallback(() => (codeEditor.current?.focused() ? codeEditor.current.redo() : sch.redo()), [sch])
  /** The board whose code the panel shows: the last one selected, kept while other things are picked. */
  const [codeBoardId, setCodeBoardId] = React.useState<string | null>(null)
  const boards = React.useMemo(() => sch.doc.objects.filter((o) => getDef(o.def)?.chip), [sch.doc.objects])
  const selectedBoard = boards.findLast((o) => sch.selectedObjects.has(o.id))
  if (selectedBoard && selectedBoard.id !== codeBoardId) setCodeBoardId(selectedBoard.id)
  // The one board on the schematic needs no picking.
  const codeBoard = boards.find((o) => o.id === codeBoardId) ?? (boards.length === 1 ? boards[0]! : null)
  // An image goes onto the board with what it was built from, which the debugger reads (nothing
  // for one from elsewhere, whose sources the debugger then asks for).
  const onFirmware = useEvent((id: string, name: string, bytes: Uint8Array, build?: BuildRecord) => {
    const obj = sch.doc.objects.find((o) => o.id === id)
    const def = obj && getDef(obj.def)
    const boot = def?.mcuProgramBoot
    if (def && boot && !(sch.doc.parts[partKey(id, boot)] ?? partInitial(def, boot)).on) {
      toast.error(`${obj.props?.ref || getDef(obj.def)?.name} not programmed`, {
        description: "Flashing goes through the ST bootloader. Set BOOT to SYSTEM and compile again.",
      })
      return false
    }
    sch.setProps(id, { firmware: name, firmwareData: bytesToBase64(bytes), firmwareBuild: build ? JSON.stringify(build) : "" })
    return true
  })

  // --- the debugger ----------------------------------------------------------------
  // One controller for the bench: it reaches the cores through the simulation worker (set
  // below, once the hook has made it) and drives Run/Pause and the code panel.
  const [debug] = React.useState(
    () =>
      new DebugController({
        setRunning: (running) => setSimRunning(running),
        reveal: (object) => {
          setCodeBoardId(object)
          setCodeOpen(true)
        },
      }),
  )
  React.useEffect(() => debug.sync(boards.map((o) => boardFromObject(o, getDef(o.def)?.chip ?? ""))), [debug, boards])
  React.useEffect(() => debug.onRunning(simRunning), [debug, simRunning])

  // A logic analyser on the bench (B-analyser): plugged in, its wired channels are the PC's Logic channels.
  const schParts = sch.doc.parts
  const analysers = React.useMemo(
    () => analyserChannels({ objects: docObjects, nets, defOf: (o) => getDef(o.def), partState: (o, part) => schParts[partKey(o.id, part)] ?? partInitial(getDef(o.def)!, part) }),
    [docObjects, nets, schParts],
  )
  // The scope's probes, each watched bus's on its lines and each analyser channel (read against ground, recorded exactly).
  const simProbes = React.useMemo(() => (buses.length || analysers.length ? [...measure.probes, ...analysers.map((c) => c.probe), ...busProbes(buses)] : measure.probes), [measure.probes, buses, analysers])
  const { sim, simStore, restart, started, sendSerial, sendSerialBytes, sendBreak, partCommand, setPortFormat, setPortLines, resetPort, hidOutput, setHidLocks, debug: debugApi } = useSimulation(sch.doc, simRunning, {
    speed,
    contacts: nets.contacts,
    probes: simProbes,
    onFailure,
    traceBucket,
    onTrace,
    logic: logicCapture,
    onLogic,
    onMarks,
    onSerial,
    onHid,
    onUsbLog,
    onDebugStop: (stops) => debug.onStop(stops),
    onRunning: setSimRunning,
  })
  React.useLayoutEffect(() => debug.attach(debugApi), [debug, debugApi])
  // Sends waiting for their bus's probes: this runs after the hook has posted the new probes (its
  // effects come first), so the worker takes the transfer after them.
  React.useEffect(() => {
    if (!pendingSends.current.length) return
    for (const p of pendingSends.current.splice(0)) partCommand(p.adapter, p.cmd)
  }, [simProbes, partCommand])
  /**
   * Start the bench over, from the toolbar or the menu alike: the instruments' records start over
   * with it (their clock is back at zero), the Bus log keeps what it has as a run of its own.
   */
  const restartBench = useEvent(() => {
    restart()
    // Captures start afresh (their time axis starts over); logs keep their runs under a separator (B4).
    trace.clear()
    logic.clear()
    busSession.restart()
    serial.restart(busSession.run)
    hidStore.restart(busSession.run)
    usbLog.restart(busSession.run)
    setHidVersion(hidStore.version)
    setBusVersion(busSession.version)
    setSimRunning(true)
  })
  const index = React.useMemo(() => new SpatialIndex(docObjects, grid), [docObjects, grid])
  const routes = React.useMemo(
    () => nudgeRoutes(router.routeAll(docObjects, docWires, grid), nets.netOfWire, grid),
    [router, docObjects, docWires, grid, nets],
  )
  const wireById = React.useMemo(() => new Map(docWires.map((w) => [w.id, w])), [docWires])

  const visibleObjects = React.useMemo(() => (view.w > 0 ? index.query(view) : docObjects), [index, view, docObjects])
  const visibleRoutes = React.useMemo(() => (view.w > 0 ? routes.filter((r) => touches(routeBox(r), view)) : routes), [routes, view])
  const detail = React.useMemo(() => fieldDetail(grid, scale, visibleObjects.length, textScale), [grid, scale, visibleObjects, textScale])
  const sheetText = React.useMemo(() => ({ boost: detail.textBoost, pinSize: detail.pinLabelSize }), [detail.textBoost, detail.pinLabelSize])

  const dragLayerRef = React.useRef<HTMLDivElement>(null)
  const [lifted, setLifted] = React.useState<ReadonlySet<string>>(() => new Set())
  const liftedObjects = React.useMemo(() => (lifted.size ? visibleObjects.filter((o) => lifted.has(o.id)) : []), [visibleObjects, lifted])
  const staticObjects = React.useMemo(() => (lifted.size ? visibleObjects.filter((o) => !lifted.has(o.id)) : visibleObjects), [visibleObjects, lifted])
  const liftedWires = React.useMemo(() => {
    if (!lifted.size) return new Set<string>()
    const ids = new Set<string>()
    for (const w of docWires) if (lifted.has(w.from.object) && lifted.has(w.to.object)) ids.add(w.id)
    return ids
  }, [docWires, lifted])
  const liftedRoutes = React.useMemo(() => (liftedWires.size ? visibleRoutes.filter((r) => liftedWires.has(r.id)) : []), [visibleRoutes, liftedWires])
  const staticRoutes = React.useMemo(() => (liftedWires.size ? visibleRoutes.filter((r) => !liftedWires.has(r.id)) : visibleRoutes), [visibleRoutes, liftedWires])

  const [textRaster] = React.useState(() => new TextRaster())
  const [symbolRaster] = React.useState(() => new SymbolRaster())
  const visiblePins = React.useMemo(() => visibleObjects.reduce((sum, o) => sum + (getDef(o.def)?.pins.length ?? 0), 0), [visibleObjects])
  const [rasterising, setRasterising] = React.useState(false)
  const worthIt = detail.labels && visiblePins >= (rasterising ? PINS_WORTH_KEEPING_RASTERISED : PINS_WORTH_RASTERISING)
  if (worthIt !== rasterising) setRasterising(worthIt)
  const labelsOnCanvas = worthIt && labelCanvasFits(view, scale)
  const sheeted = React.useCallback(
    (object: PlacedObject) =>
      nets.contacts.size === 0 || !objectPins(object, grid).some((p) => nets.contacts.has(p.key)),
    [nets.contacts, grid],
  )
  const onSheet = React.useMemo(() => (labelsOnCanvas ? sheeted : undefined), [labelsOnCanvas, sheeted])
  const labelledObjects = React.useMemo(
    () => (labelsOnCanvas ? staticObjects.filter(sheeted) : []),
    [labelsOnCanvas, staticObjects, sheeted],
  )
  const liftedLabels = React.useMemo(
    () => (labelsOnCanvas ? liftedObjects.filter(sheeted) : []),
    [labelsOnCanvas, liftedObjects, sheeted],
  )
  const liftedArea = React.useMemo(() => labelArea(liftedLabels, grid), [liftedLabels, grid])
  const autoColor = React.useMemo(() => {
    const m = new Map<string, WireColorKey>()
    for (const net of nets.nets) m.set(net, autoNetColor(nets.kindsOf(net)))
    return m
  }, [nets])
  const colorOf = React.useCallback(
    (wireId: string): WireColorKey => {
      const chosen = wireById.get(wireId)?.color
      if (chosen) return chosen
      const net = nets.netOfWire(wireId)
      return (net === undefined ? undefined : autoColor.get(net)) ?? DEFAULT_SIGNAL_COLOR
    },
    [wireById, nets, autoColor],
  )
  const routeById = React.useMemo(() => new Map(routes.map((r) => [r.id, r])), [routes])
  const bendsOf = React.useCallback(
    (wireId: string) => {
      const points = wireById.get(wireId)?.points
      const route = routeById.get(wireId)
      return points && route ? bendsOnRoute(route.pts, points) : points
    },
    [wireById, routeById],
  )
  const pinNetColor = React.useCallback(
    (key: string) => {
      const net = nets.netOfPin(key)
      const wire = net && nets.wiresOf(net)[0]
      return wire ? wireColorVar(colorOf(wire)) : undefined
    },
    [nets, colorOf],
  )
  const [hoveredWire, setHoveredWire] = React.useState<string | null>(null)
  const hoveredNet = hoveredWire === null ? null : (nets.netOfWire(hoveredWire) ?? null)
  const [flow] = React.useState(() => new WireFlow())
  React.useEffect(() => () => flow.dispose(), [flow])
  React.useEffect(() => {
    flow.push(sim.wireCurrentAbs, sim.wirePhase, sim.live, sim.paused)
  }, [flow, sim])

  const hasSelection = sch.selectedObjects.size > 0 || sch.selectedWires.size > 0
  const hasObjects = sch.selectedObjects.size > 0
  const isEmpty = sch.doc.objects.length === 0

  // --- clipboard --------------------------------------------------------------
  // The clip lives here; the system clipboard gets a JSON copy so a schematic fragment can
  // travel between tabs, and a paste that carries one is preferred over the local clip.
  const [clip, setClip] = React.useState<Clip | null>(null)
  /** How many times the current clip was pasted; each paste lands one cell further. */
  const pasted = React.useRef(0)

  const { copySelected, paste: pasteClip } = sch
  const scene = useEvent((): PlacementScene => ({ objects: docObjects, wires: docWires, routes, grid }))
  const revealPlaced = (objects: readonly PlacedObject[], dx: number, dy: number) => {
    const landed = objects.map((o) => ({ ...o, x: o.x + dx, y: o.y + dy }))
    if (landed.length) reveal(unionOf(landed.flatMap((o) => [objectRect(o, grid), ...designatorRects(o, grid)])), CLEAR_OF_CONTROLS_PX)
  }
  /** A part's file failed to load (the network dropped): say so, nothing is placed. */
  const cannotLoad = useEvent((e: unknown) => toast.error("Cannot load the part", { description: `${(e as Error)?.message ?? e}. Check the connection and try again.` }))
  /** Documents, merges and pastes go in in the order they came, each once its parts have loaded. */
  const inOrder = React.useMemo(() => defsQueue((e) => cannotLoad(e)), [cannotLoad])
  const pasteFree = useEvent((c: Clip, dx: number, dy: number) =>
    inOrder(defIds(c), () => {
      const probes = c.objects.map((o) => ({ ...o, id: `paste:${o.id}` }))
      const at = freeSpot(scene(), probes, { x: dx, y: dy })
      pasteClip(c, at.x, at.y)
      revealPlaced(probes, snap(at.x, grid), snap(at.y, grid))
    }),
  )
  const addFree = useEvent((defId: string, center: Point) => {
    const def = getDef(defId)
    if (!def) return sch.add(defId, center)
    const probe: PlacedObject = { id: "placing", def: defId, x: snap(center.x - (def.width * grid) / 2, grid), y: snap(center.y - (def.height * grid) / 2, grid) }
    const at = freeSpot(scene(), [probe])
    const added = sch.add(defId, { x: center.x + at.x, y: center.y + at.y })
    if (added) revealPlaced([added], 0, 0)
    return added
  })
  /** Place a part in the first free spot near a point, once its file has loaded. */
  const addFreeLoaded = useEvent((defId: string, center: Point, then?: () => void) =>
    afterDefs([defId], () => {
      if (addFree(defId, center)) then?.()
    }, cannotLoad),
  )
  // Stable for the menu's handle, which is built once.
  const placed = useEvent((defId: string) => onPlaced?.(defId))
  /** The armed part where the pointer is: the spot is the student's, nothing is nudged. */
  const placeArmed = useEvent((e: React.PointerEvent, defId: string) => {
    // Read the event now: a part still loading is placed when its file is here.
    const at = toWorld(e.clientX, e.clientY)
    const more = e.shiftKey
    if (!more) onArmedChange?.(null)
    afterDefs([defId], () => {
      const added = sch.add(defId, at)
      if (!added) return
      sch.selectObject(added.id)
      placed(defId)
    }, cannotLoad)
  })
  // A part taken in hand starts loading at once: by the click it is usually here.
  React.useEffect(() => {
    if (armed) void ensureDefs([armed])?.catch(() => {})
  }, [armed])
  /** Where the pointer is over the field while a part is in hand: the ghost's spot. */
  const [armedAt, setArmedAt] = React.useState<Point | null>(null)
  const copy = React.useCallback(() => {
    const c = copySelected()
    if (!c) return
    setClip(c)
    pasted.current = 0
    const text = JSON.stringify({ emul: c })
    navigator.clipboard?.writeText(text).catch(() => {})
    return text
  }, [copySelected])
  const paste = React.useCallback(
    (c: Clip | null = clip) => {
      if (!c) return
      pasted.current += 1
      pasteFree(c, pasted.current * grid, pasted.current * grid)
    },
    [clip, pasteFree, grid],
  )
  const duplicate = React.useCallback(() => {
    const c = copySelected()
    if (c) pasteFree(c, grid, grid)
  }, [copySelected, pasteFree, grid])
  const cut = React.useCallback(() => {
    const text = copy()
    sch.removeSelected()
    return text
  }, [copy, sch])

  const initialDoc = React.useRef(sch.doc)
  React.useEffect(() => {
    if (sch.doc !== initialDoc.current) onChange?.(sch.doc)
  }, [sch.doc, onChange])
  React.useEffect(
    () =>
      onStateChange?.({
        hasSelection,
        hasObjects,
        isEmpty,
        canUndo: sch.canUndo,
        canRedo: sch.canRedo,
        canPaste: clip !== null,
        running: simRunning,
        started,
        speed,
        textScale,
        probing: measure.active,
        scope: scopeOpen,
        logic: logicOpen,
        bus: isVisible(dock, "bus"),
        computer: isVisible(dock, "computer"),
        code: codeOpen,
      }),
    [onStateChange, hasSelection, hasObjects, isEmpty, sch.canUndo, sch.canRedo, clip, simRunning, started, speed, textScale, measure.active, scopeOpen, logicOpen, dock, codeOpen],
  )

  /** The net under the last right-click, if it was on a wire or a pin: "Watch bus…" offers to watch it. */
  const [menuNet, setMenuNet] = React.useState<string | null>(null)
  const [menuBoard, setMenuBoard] = React.useState<string | null>(null)
  /** World point under the last right-click (or long press), where "Add here…" puts a part. */
  const menuPoint = React.useRef<Point>({ x: 0, y: 0 })
  /** The same point on screen, where Quick Insert opens from the menu. */
  const menuClient = React.useRef<ScreenPoint>({ x: 0, y: 0 })
  /** The pointer's last screen point over the field; null once it has left. "A" opens Quick Insert there. */
  const pointerClient = React.useRef<ScreenPoint | null>(null)

  // --- quick insert ----------------------------------------------------------
  /** Quick Insert, open: the world point the part goes to, the screen point and bench box the panel stands by. */
  const [quick, setQuick] = React.useState<{ world: Point; client: ScreenPoint; bounds: ScreenRect } | null>(null)
  /** The part Enter would place from Quick Insert: its ghost stands at the point. */
  const [quickPreview, setQuickPreview] = React.useState<string | null>(null)
  const closeQuick = React.useCallback(() => setQuick(null), [])
  /** Open Quick Insert at a screen point: the pointer's, else the middle of the bench. */
  const openQuick = useEvent((client?: ScreenPoint) => {
    const r = containerRef.current?.getBoundingClientRect()
    if (!r) return
    const at = client ?? pointerClient.current ?? { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    onArmedChange?.(null)
    setQuick({ world: toWorld(at.x, at.y), client: at, bounds: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } })
  })
  /** A part from Quick Insert: centred on its point (or the nearest free spot), selected, so R and X act on it next. */
  const insertAt = useEvent((defId: string, at: Point) =>
    afterDefs([defId], () => {
      const added = addFree(defId, at)
      if (!added) return
      sch.selectObject(added.id)
      placed(defId)
    }, cannotLoad),
  )

  const viewCenter = React.useCallback((): Point => {
    const el = containerRef.current
    const r = el?.getBoundingClientRect()
    return toWorld((r?.left ?? 0) + (el?.clientWidth ?? 0) / 2, (r?.top ?? 0) + (el?.clientHeight ?? 0) / 2)
  }, [containerRef, toWorld])

  const theme = useThemeName()
  const exportImage = useEvent(async () => {
    const host = containerRef.current
    if (!host) return null
    return exportPng({ host, theme, objects: docObjects, routes, grid, colorOf, symbols: symbolRaster, texts: textRaster, textScale })
  })

  const newHdl = useEvent((language: HdlLanguage) => {
    const taken = new Set((sch.doc.library ?? []).map((m) => m.name))
    let n = 1
    while (taken.has(`${language === "vhdl" ? "counter" : "counter_v"}${n > 1 ? n : ""}`)) n++
    const name = `${language === "vhdl" ? "counter" : "counter_v"}${n > 1 ? n : ""}`
    const id = newModuleId()
    sch.setModule({ id, name, files: [TEMPLATES[language](name)] })
    setHdlId(id)
  })

  /** The explorer's commands, made further down: the menu reaches them through here. */
  const explorerKeys = React.useRef<(Pick<DotFieldHandle, "fitAll" | "zoomToSelection" | "find" | "nextProblem"> & { previousProblem: () => void }) | null>(null)
  const { load } = sch
  React.useImperativeHandle(
    ref,
    () => ({
      addAtCenter: (defId) => {
        addFreeLoaded(defId, viewCenter(), () => placed(defId))
      },
      load: (next) =>
        inOrder(defIds(next), () => {
          // A new document has no simulation history: drop the frozen picture as well.
          setSimRunning(false)
          restart()
          trace.clear()
          logic.clear()
          // Another bench: its buses come with it (B1), and the log of this one's means nothing there.
          busSession.reset()
          load(next)
          const rects = next.objects.map((o) => objectRect(o, grid))
          if (rects.length === 0) return
          // Grown by a cell on each side: wires are routed outside the component boxes.
          const x = Math.min(...rects.map((r) => r.x)) - grid
          const y = Math.min(...rects.map((r) => r.y)) - grid
          fitTo({
            x,
            y,
            w: Math.max(...rects.map((r) => r.x + r.w)) + grid - x,
            h: Math.max(...rects.map((r) => r.y + r.h)) + grid - y,
          })
        }),
      merge: (next) => inOrder(defIds(next), () => sch.replace(next)),
      doc: () => sch.doc,
      exportPng: exportImage,
      clear: () => {
        setSimRunning(false)
        restart()
        trace.clear()
        logic.clear()
        busSession.reset()
        sch.clear()
      },
      undo,
      redo,
      cut,
      copy,
      paste: () => paste(),
      duplicate,
      selectAll: sch.selectAll,
      deselectAll: sch.deselectAll,
      deleteSelected: sch.removeSelected,
      rotate: (delta) => sch.rotate(sch.selectedObjects, delta),
      flip: (axis) => sch.flip(sch.selectedObjects, axis),
      zoomIn,
      zoomOut,
      resetView: reset,
      toggleRun: () => setSimRunning((r) => !r),
      restart: restartBench,
      setSpeed,
      setTextScale,
      toggleProbe: measure.toggle,
      toggleScope: () => toggleTab("scope"),
      toggleLogic: () => toggleTab("logic"),
      toggleBus: () => toggleTab("bus"),
      toggleComputer: () => toggleTab("computer"),
      resetDock: () => setDock((l) => ({ ...DEFAULT_LAYOUT, open: l.open, active: [l.active[0], null] })),
      toggleCode: () => setCodeOpen((o) => !o),
      openCode: (ref) => {
        const board = sch.doc.objects.find((o) => o.props?.ref === ref)
        if (board) setCodeBoardId(board.id)
        setCodeOpen(true)
      },
      newHdl,
      importHdl: (files) => {
        const hdl = files.filter((f) => languageOf(f.path))
        if (!hdl.length) return
        const id = newModuleId()
        const name = hdl[0]!.path.replace(/^.*\//, "").replace(/\.[^.]+$/, "")
        sch.setModule({ id, name, files: hdl })
        setHdlId(id)
      },
      openHdl: (id) => setHdlId(id),
      fitAll: () => explorerKeys.current?.fitAll(),
      zoomToSelection: () => explorerKeys.current?.zoomToSelection(),
      find: () => explorerKeys.current?.find(),
      nextProblem: () => explorerKeys.current?.nextProblem(),
    }),
    [addFreeLoaded, inOrder, placed, load, viewCenter, fitTo, grid, sch, undo, redo, cut, copy, paste, duplicate, zoomIn, zoomOut, reset, restart, restartBench, trace, logic, busSession, toggleTab, setDock, measure.toggle, exportImage, newHdl],
  )

  // --- moving objects -------------------------------------------------------
  const [drag] = React.useState(() => new MoveDrag())
  React.useEffect(() => () => void drag.clearAndFinish(), [drag])

  const beginMove = useEvent((e: React.PointerEvent, id: string, toggle: boolean) => {
    flushSync(() => sch.selectObject(id, toggle))
    marquee.clear()
    if (toggle) return
    const content = contentRef.current
    if (!content) return
    const moving = sch.selectedObjects.has(id) ? sch.selectedObjects : new Set([id])
    if (detail.canvas || labelsOnCanvas) setLifted(moving)
    const pinsDrawn = detail.pins && !detail.canvas
    drag.begin({
      ...planMove(content, docObjects, docWires, moving, toWorld(e.clientX, e.clientY), grid, wireCornerRadius(grid), casingTrim(grid), {
        element: detail.canvas || labelsOnCanvas ? dragLayerRef.current : null,
        whole: detail.canvas,
      }),
      blocked: placementCheck(scene(), docObjects.filter((o) => moving.has(o.id))),
      contacts: pinsDrawn ? new ContactPreview(content, contactsAfterMove(docObjects, moving, grid, (area) => index.query(area)), { grid, wires: docWires, netColor: pinNetColor }) : undefined,
    })
  })

  const trackMove = useEvent((at: Point) => {
    drag.track(at)
    const move = drag.preview()
    if (move) onMovePreview?.(move)
  })

  const endMove = useEvent(() => {
    onMovePreview?.(null)
    if (lifted.size) setLifted(EMPTY_IDS)
    const done = drag.clearAndFinish()
    if (!done || (!done.dx && !done.dy)) return
    const blocked = done.plan.blocked
    const landNearest = (refuse: (dx: number, dy: number) => boolean) =>
      landingOffset([refuse, contactCheck(scene(), docObjects.filter((o) => done.plan.startPositions.has(o.id)))], done.dx, done.dy, grid)
    const at = blocked?.(done.dx, done.dy) ? landNearest(blocked) : { x: done.dx, y: done.dy }
    if (at.x || at.y) sch.moveTo(done.plan.startPositions, at.x, at.y)
  })

  const onBodyPointerDown = useEvent((e: React.PointerEvent<SVGSVGElement>, id: string) => {
    if (!primaryClick(e) || spaceHeld) return
    e.stopPropagation()
    beginMove(e, id, addsToSelection(e))
    e.currentTarget.setPointerCapture(e.pointerId)
  })
  const onBodyPointerMove = useEvent((e: React.PointerEvent<SVGSVGElement>) => {
    if (drag.active) trackMove(toWorld(e.clientX, e.clientY))
  })
  const onBodyPointerUp = useEvent((e: React.PointerEvent<SVGSVGElement>) => {
    endMove()
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  })

  const objectAt = useEvent((clientX: number, clientY: number): string | null => {
    const at = toWorld(clientX, clientY)
    let found: string | null = null
    for (const o of index.query({ x: at.x, y: at.y, w: 0, h: 0 })) {
      const r = objectRect(o, grid)
      if (at.x >= r.x && at.x <= r.x + r.w && at.y >= r.y && at.y <= r.y + r.h) found = o.id
    }
    return found
  })
  const onBodyContextMenu = useEvent((id: string) => sch.selectObject(id))

  // --- measuring: readout under the cursor, probe tips on click ---------------
  const [hover, setHover] = React.useState<{
    target: HoverTarget
    x: number
    y: number
  } | null>(null)

  const hoverAt = React.useRef<{ x: number; y: number } | null>(null)
  const hoverFrame = React.useRef(0)
  const probeHover = useEvent(() => {
    hoverFrame.current = 0
    const at = hoverAt.current
    if (!at) return
    const target = targetAt(at.x, at.y)
    setHover((prev) => (target ? { target, x: at.x, y: at.y } : prev === null ? prev : null))
  })
  const forgetHover = useEvent(() => {
    hoverAt.current = null
    if (hoverFrame.current) cancelAnimationFrame(hoverFrame.current)
    hoverFrame.current = 0
    setHover((prev) => (prev === null ? prev : null))
  })
  React.useEffect(() => () => void (hoverFrame.current && cancelAnimationFrame(hoverFrame.current)), [])
  const updateHover = (e: React.PointerEvent) => {
    if (panning || spaceHeld || pending || drag.active || marquee.isDragging()) {
      forgetHover()
      return
    }
    hoverAt.current = { x: e.clientX, y: e.clientY }
    if (!hoverFrame.current) hoverFrame.current = requestAnimationFrame(probeHover)
  }

  /** A probe tip on a pin sits on the pin; one on a wire sits where the wire was clicked. */
  const probeAtPin = (ref: PinRef): ProbePoint | null => {
    const found = resolvePin(sch.doc.objects, ref, grid)
    return found && { ref, at: found.point, label: pinName(sch.doc.objects, ref) }
  }
  const probeOnWire = (wireId: string, clientX: number, clientY: number): ProbePoint | null => {
    const w = sch.doc.wires.find((x) => x.id === wireId)
    if (!w) return null
    return {
      ref: w.from,
      at: toWorld(clientX, clientY),
      label: pinName(sch.doc.objects, w.from),
      onWire: true,
    }
  }

  // A probe on a pin follows it around the field; one put down on a wire stays where it was
  // clicked, since that point is the net rather than any one terminal.
  const { drop: dropTips } = measure
  React.useEffect(() => {
    const ids = new Set(sch.doc.objects.map((o) => o.id))
    dropTips((ref) => !ids.has(ref.object))
  }, [sch.doc.objects, dropTips])
  const liveTip = (tip: ProbePoint | null): ProbePoint | null => {
    if (!tip || tip.onWire) return tip
    const found = resolvePin(sch.doc.objects, tip.ref, grid)
    return found ? { ...tip, at: found.point } : tip
  }
  const tips = { a: liveTip(measure.tips.a), b: liveTip(measure.tips.b) }
  const heldTips = measure.held.map((c) => ({
    ...c,
    tips: { a: liveTip(c.tips.a)!, b: liveTip(c.tips.b) },
  }))

  // --- wiring: drag from pin to pin, or click bend by bend ------------------
  const [pending, setPending] = React.useState<PendingWire | null>(null)
  React.useEffect(() => {
    onWirePreview?.(pending ? pendingPoints(docObjects, index, pending, grid) : null)
  }, [pending, docObjects, index, grid, onWirePreview])
  const snapPoint = (p: Point): Point => ({
    x: snap(p.x, grid),
    y: snap(p.y, grid),
  })

  const kindsAt = (ref: PinRef) => {
    const net = nets.netOfPin(pinKey(ref.object, ref.pin))
    if (net) return [...nets.kindsOf(net)]
    const found = resolvePin(docObjects, ref, grid)
    return found ? [found.pin.kind] : []
  }
  const autoColorFor = (from: PinRef, to?: PinRef | null): WireColorKey =>
    autoNetColor([...kindsAt(from), ...(to ? kindsAt(to) : [])])

  const finishWire = (target: PinRef) => {
    if (pending) sch.addWire(pending.from, target, pending.points, pending.chosen ? pending.color : undefined)
    setPending(null)
  }

  /** Land the pending wire on an existing one: a junction goes in at that point. */
  const tapInto = (wireId: string, clientX: number, clientY: number) => {
    if (!pending) return false
    sch.tapWire(wireId, toWorld(clientX, clientY), pending.from, pending.points, pending.chosen ? pending.color : undefined)
    setPending(null)
    return true
  }

  /** Finish on whatever is under the cursor: a pin, else a wire. Returns false if neither. */
  const finishAt = (clientX: number, clientY: number) => {
    const under = targetAt(clientX, clientY)
    if (under?.kind === "wire") return tapInto(under.id, clientX, clientY)
    const target = under?.ref
    if (target && !(pending && target.object === pending.from.object && target.pin === pending.from.pin)) {
      finishWire(target)
      return true
    }
    return false
  }

  const onPinPointerDown = useEvent((e: React.PointerEvent<SVGElement>, object: string, pin: string) => {
    if (!primaryClick(e)) return
    e.stopPropagation()
    if (measure.active) {
      const tip = probeAtPin({ object, pin })
      if (tip) measure.pick(tip)
      return
    }
    if (pending?.mode === "click") {
      finishWire({ object, pin })
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    const from = { object, pin }
    setPending({
      from,
      cursor: toWorld(e.clientX, e.clientY),
      target: null,
      points: [],
      mode: "drag",
      color: autoColorFor(from),
      chosen: false,
    })
  })
  const onPinPointerMove = useEvent((e: React.PointerEvent<SVGElement>) => {
    if (pending?.mode !== "drag") return
    const target = pinAt(e.clientX, e.clientY)
    setPending({
      ...pending,
      cursor: toWorld(e.clientX, e.clientY),
      target,
      color: pending.chosen ? pending.color : autoColorFor(pending.from, target),
    })
  })
  const onPinPointerUp = useEvent((e: React.PointerEvent<SVGElement>) => {
    if (pending?.mode !== "drag") return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (finishAt(e.clientX, e.clientY)) return
    // Released on empty space: keep the wire, switch to click mode. A drag adds its end as a bend.
    const cursor = toWorld(e.clientX, e.clientY)
    const moved = pinAt(e.clientX, e.clientY) === null
    setPending({
      ...pending,
      cursor,
      target: null,
      mode: "click",
      points: moved ? [snapPoint(cursor)] : [],
    })
  })

  /** Bend handles of a selected wire. */
  const [bend] = React.useState(() => new BendDrag())
  React.useEffect(() => () => bend.cancel(), [bend])
  const onBendPointerDown = useEvent((e: React.PointerEvent<SVGGElement>, wire: string, index: number) => {
    if (!primaryClick(e)) return
    e.stopPropagation()
    const content = contentRef.current
    const w = wireById.get(wire)
    if (!content || !w?.points) return
    e.currentTarget.setPointerCapture(e.pointerId)
    bend.begin(planBend(content, docObjects, w, index, grid, wireCornerRadius(grid), casingTrim(grid)))
  })
  const onBendPointerMove = useEvent((e: React.PointerEvent<SVGGElement>) => {
    if (!bend.active) return
    bend.track(snapPoint(toWorld(e.clientX, e.clientY)))
    const move = bend.preview()
    const w = move && wireById.get(move.wire)
    if (w && onWirePreview) onWirePreview(bentWirePoints(docObjects, index, w.from, w.to, move.points, grid))
  })
  const onBendPointerUp = useEvent((e: React.PointerEvent<SVGGElement>) => {
    onWirePreview?.(null)
    const done = bend.clearAndFinish()
    if (done) sch.setWirePoints(done.wire, done.points)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  })
  const onInsertBend = useEvent((wireId: string, index: number, clientX: number, clientY: number) => {
    const w = wireById.get(wireId)
    if (!w) return
    const points = (w.points ?? []).slice()
    points.splice(index, 0, snapPoint(toWorld(clientX, clientY)))
    sch.setWirePoints(wireId, points)
    sch.selectWire(wireId)
  })
  const onRemoveBend = useEvent((wireId: string, index: number) => {
    const w = wireById.get(wireId)
    if (!w?.points) return
    sch.setWirePoints(
      wireId,
      w.points.filter((_, i) => i !== index),
    )
  })

  const onWirePointerDown = useEvent((e: React.PointerEvent<SVGPathElement>, id: string) => {
    if (!primaryClick(e)) return
    e.stopPropagation()
    if (measure.active) {
      const tip = probeOnWire(id, e.clientX, e.clientY)
      if (tip) measure.pick(tip)
      return
    }
    if (pending?.mode === "click" && tapInto(id, e.clientX, e.clientY)) return
    sch.selectWire(id, addsToSelection(e))
    marquee.clear()
  })
  const onWirePointerEnter = useEvent((id: string) => {
    if (pending || drag.active || marquee.isDragging()) return
    setHoveredWire(id)
  })
  const onWirePointerLeave = useEvent(() => setHoveredWire(null))

  const paintSelected = useEvent((color: WireColorKey | undefined, segmentOnly = false) => {
    const ids = new Set<string>()
    for (const id of sch.selectedWires) {
      const net = segmentOnly ? undefined : nets.netOfWire(id)
      if (net) for (const w of nets.wiresOf(net)) ids.add(w)
      else ids.add(id)
    }
    sch.setWireColors([...ids].map((id) => [id, color] as const))
  })

  const autoColorAllNets = useEvent(() => {
    const entries: [string, WireColorKey | undefined][] = []
    let next = 0
    for (const net of nets.nets) {
      const color = semanticNetColor(nets.kindsOf(net)) ?? AUTO_COLOR_ORDER[next++ % AUTO_COLOR_ORDER.length]
      for (const id of nets.wiresOf(net)) entries.push([id, color])
    }
    sch.setWireColors(entries)
  })

  const clearWireColors = useEvent(() => sch.setWireColors(sch.doc.wires.map((w) => [w.id, undefined] as const)))

  /** Where a finger came down on bare field: lifted there without travelling, it was a tap. */
  const tap = React.useRef<Point | null>(null)
  // A second finger turns whatever the first one started into a pinch: nothing it began lands.
  const cancelGesture = useEvent(() => {
    if (drag.active) {
      drag.clearAndFinish()
      onMovePreview?.(null)
      if (lifted.size) setLifted(EMPTY_IDS)
    }
    if (bend.active) {
      bend.cancel()
      onWirePreview?.(null)
    }
    if (pending?.mode === "drag") setPending(null)
    marquee.clear()
    forgetHover()
    tap.current = null
  })
  React.useEffect(() => setOnPinchStart(cancelGesture), [setOnPinchStart, cancelGesture])

  // --- field pointer handling: pan or marquee --------------------------------
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (armed && e.button === 0 && !isPanStart(e)) {
      // A finger may be panning to find the spot: the part lands on a tap, when the finger comes up where it went down.
      if (e.pointerType === "touch") {
        tap.current = { x: e.clientX, y: e.clientY }
        startPan(e)
      } else placeArmed(e, armed)
    } else if (isPanStart(e)) startPan(e)
    // A click on bare field while probing is a miss, not a selection.
    else if (measure.active) return
    else if (primaryClick(e) && pending?.mode === "click") {
      if (!finishAt(e.clientX, e.clientY))
        setPending({
          ...pending,
          points: [...pending.points, snapPoint(toWorld(e.clientX, e.clientY))],
        })
    } else if (primaryClick(e)) {
      const onCanvas = detail.canvas ? objectAt(e.clientX, e.clientY) : null
      if (onCanvas) {
        e.currentTarget.setPointerCapture(e.pointerId)
        beginMove(e, onCanvas, addsToSelection(e))
        return
      }
      // A finger on bare field pans, the way every map does; a tap clears the selection.
      if (e.pointerType === "touch") {
        tap.current = { x: e.clientX, y: e.clientY }
        startPan(e)
        return
      }
      sch.deselectAll()
      marquee.start(e)
    }
  }
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerClient.current = { x: e.clientX, y: e.clientY }
    onPointerWorld?.(toWorld(e.clientX, e.clientY))
    if (armed && e.pointerType !== "touch") setArmedAt(toWorld(e.clientX, e.clientY))
    if (movePan(e)) return
    if (drag.active) {
      trackMove(toWorld(e.clientX, e.clientY))
      return
    }
    if (pending?.mode === "click") {
      setPending({
        ...pending,
        cursor: toWorld(e.clientX, e.clientY),
        target: pinAt(e.clientX, e.clientY),
      })
      return
    }
    updateHover(e)
    marquee.move(e)
  }
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const tapped = tap.current && Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) < TAP_SLOP
    tap.current = null
    // A part dragged out of the palette lands where the button comes up.
    if (armed && paletteDrag.active && e.type === "pointerup") return placeArmed(e, armed)
    if (armed && tapped && e.type === "pointerup") {
      endPan(e)
      return placeArmed(e, armed)
    }
    if (tapped && e.type === "pointerup") {
      sch.deselectAll()
      setHoveredWire(null)
    }
    if (endPan(e)) return
    if (drag.active) {
      endMove()
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
      return
    }
    const rect = marquee.end(e)
    onSelectionChange?.(rect)
    if (rect) sch.selectInRect(rect)
  }


  // --- keyboard --------------------------------------------------------------
  /** A card over the field (inspector, scope, analyser) keeps its keys from the field's shortcuts, all but the app's commands and Quick Insert's: those work from anywhere. */
  const keepKeys = (e: React.KeyboardEvent) => {
    if (!opensQuickInsert(e.nativeEvent, "text")) stopUnlessAppCommand(e)
  }
  /** Where a key was typed: the code editor and a dialog keep every key; a text field keeps its letters. */
  const keyTarget = (e: KeyboardEvent): KeyTarget => {
    const t = e.target as HTMLElement | null
    if (t?.closest?.('[data-slot="code-panel"], .monaco-editor, [role="dialog"], [role="alertdialog"]')) return "code"
    return ownsKeys(e.target) ? "text" : "field"
  }
  const onKey = useEvent((e: KeyboardEvent) => {
    if (composing(e)) return
    const where = keyTarget(e)
    if (!e.repeat && opensQuickInsert(e, where)) {
      // Open already: the command key's K closes it, "A" is a letter for its box and never shuts it.
      if (quick) {
        e.preventDefault()
        if (e.ctrlKey || e.metaKey) closeQuick()
        else document.querySelector<HTMLInputElement>('[data-slot="quick-insert-search"]')?.focus()
        return
      }
      // Nothing opens over a wire being drawn, a probe or a drag under way.
      if (pending || measure.active || drag.active || paletteDrag.active) return
      e.preventDefault()
      return openQuick()
    }
    if (where !== "field") return
    // ⌘F finds on the field from the bench or the explorer; in its own box (a text field) it is the browser's.
    if (matches(e, KEYMAP.find) && !e.defaultPrevented) {
      e.preventDefault()
      return explorerKeys.current?.find()
    }
    if (matchesAny(e, KEYMAP.remove) && (!e.defaultPrevented || keepsPageInPlace(e))) {
      sch.removeSelected()
      return
    }
    if (matches(e, KEYMAP.deselect) && e.isTrusted && !e.defaultPrevented) {
      // A part in hand is put down first; the selection stays.
      if (armed) return void onArmedChange?.(null)
      if (measure.active) measure.stop()
      sch.deselectAll()
      setPending(null)
      setHoveredWire(null)
      return
    }
    const commands = [
      { keys: KEYMAP.undo, run: () => sch.undo() },
      { keys: KEYMAP.redo, run: () => sch.redo() },
      { keys: KEYMAP.selectAll, run: () => sch.selectAll() },
      { keys: KEYMAP.duplicate, run: duplicate },
      { keys: KEYMAP.code, run: () => setCodeOpen((o) => !o) },
    ]
    // A menu or a list that types ahead keeps plain letters; the explorer's list is the field's own and does not.
    const typing = typesAhead(e.target) && !(e.target as HTMLElement | null)?.closest?.('[data-slot="field-panel"]')
    if (dispatch(e, commands) || typing) return
    const color = pending || sch.selectedWires.size > 0 ? wireColorFor(e) : undefined
    if (color) {
      e.preventDefault()
      if (pending) setPending({ ...pending, color, chosen: true })
      else paintSelected(color, e.shiftKey)
      return
    }
    // Shift+1 everything, Shift+2 the selection, Shift+0 life size, on the digits' places; a wire being
    // drawn or selected keeps the digits for its colours.
    if (!pending && sch.selectedWires.size === 0 && !e.defaultPrevented) {
      const view = [
        { keys: KEYMAP.fitAll, run: () => explorerKeys.current?.fitAll() },
        { keys: KEYMAP.zoomToSelection, run: () => explorerKeys.current?.zoomToSelection() },
        { keys: KEYMAP.actualSize, run: reset },
      ].find(({ keys }) => matchesDigitPlace(e, keys))
      if (view) {
        e.preventDefault()
        return view.run()
      }
    }
    const selected = () => sch.selectedObjects.size > 0
    dispatch(e, [
      { keys: KEYMAP.measure, run: () => measure.toggle() },
      { keys: KEYMAP.scope, run: () => toggleTab("scope") },
      { keys: KEYMAP.logic, run: () => toggleTab("logic") },
      { keys: KEYMAP.computer, run: () => toggleTab("computer") },
      { keys: KEYMAP.bus, run: () => toggleTab("bus") },
      { keys: KEYMAP.rotate, when: selected, run: () => sch.rotate(sch.selectedObjects, 45) },
      { keys: KEYMAP.rotateBack, when: selected, run: () => sch.rotate(sch.selectedObjects, -45) },
      { keys: KEYMAP.flipHorizontal, when: selected, run: () => sch.flip(sch.selectedObjects, "horizontal") },
      { keys: KEYMAP.flipVertical, when: selected, run: () => sch.flip(sch.selectedObjects, "vertical") },
      { keys: KEYMAP.zoomToSelection, run: () => explorerKeys.current?.zoomToSelection() },
      { keys: KEYMAP.nextProblem, run: () => explorerKeys.current?.nextProblem() },
      { keys: KEYMAP.previousProblem, run: () => explorerKeys.current?.previousProblem() },
    ])
  })
  // Cut/copy/paste ride the native events so the system clipboard sees them too.
  const onCopy = useEvent((e: ClipboardEvent) => {
    if (ownsKeys(e.target) || !sch.selectedObjects.size) return
    e.preventDefault()
    const text = copy()
    if (text) e.clipboardData?.setData("text/plain", text)
  })
  const onCut = useEvent((e: ClipboardEvent) => {
    if (ownsKeys(e.target) || !sch.selectedObjects.size) return
    e.preventDefault()
    const text = cut()
    if (text) e.clipboardData?.setData("text/plain", text)
  })
  const onPaste = useEvent((e: ClipboardEvent) => {
    if (ownsKeys(e.target)) return
    e.preventDefault()
    const text = e.clipboardData?.getData("text/plain")
    let external: Clip | null = null
    try {
      const parsed = text ? (JSON.parse(text) as { emul?: Clip }) : null
      if (parsed?.emul && Array.isArray(parsed.emul.objects)) external = parsed.emul
    } catch {
      // Not ours; fall back to the local clip.
    }
    paste(external ?? undefined)
  })
  React.useEffect(() => {
    window.addEventListener("keydown", onKey)
    window.addEventListener("copy", onCopy)
    window.addEventListener("cut", onCut)
    window.addEventListener("paste", onPaste)
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("copy", onCopy)
      window.removeEventListener("cut", onCut)
      window.removeEventListener("paste", onPaste)
    }
  }, [onKey, onCopy, onCut, onPaste])

  const cursor = panning ? "cursor-grabbing" : spaceHeld ? "cursor-grab" : armed ? "cursor-copy" : "cursor-precise"
  const probeReading = sim.probe(PROBE_ID)
  const { selectedObjects, selectedWires, doc: schDoc, setPart } = sch
  const selectedObjectList = React.useMemo(
    () => docObjects.filter((o) => selectedObjects.has(o.id)),
    [docObjects, selectedObjects],
  )
  // --- field explorer --------------------------------------------------------
  const isPhone = useIsMobile()
  const [fieldOpen, setFieldOpenState] = React.useState(savedFieldOpen)
  const setFieldOpen = React.useCallback((open: boolean) => {
    setFieldOpenState(open)
    try {
      localStorage.setItem(FIELD_OPEN_KEY, open ? "1" : "0")
    } catch {
      // Storage off: the panel stays as set until the page reloads.
    }
  }, [])
  // The code panel is wide: while it is open the explorer folds to its column, unless opened over it on purpose.
  const [fieldOverCode, setFieldOverCode] = React.useState(false)
  const codeShown = codeOpen || !!hdlOpen
  if (!codeShown && fieldOverCode) setFieldOverCode(false)
  // Under the large size class the field is too narrow to give a column away: the explorer stays folded,
  // whatever a wider window left saved, until it is opened here on purpose.
  const { width: widthClass } = useSizeClass()
  const roomy = widthClass === "large" || widthClass === "xl"
  const [fieldOverNarrow, setFieldOverNarrow] = React.useState(false)
  if (roomy && fieldOverNarrow) setFieldOverNarrow(false)
  const fieldShown = fieldOpen && (!codeShown || fieldOverCode) && (roomy || fieldOverNarrow)
  const showField = React.useCallback((open: boolean) => {
    setFieldOpen(open)
    setFieldOverCode(open)
    setFieldOverNarrow(open)
  }, [setFieldOpen])
  const fieldSearch = React.useRef<HTMLInputElement>(null)
  const [fieldQuery, setFieldQuery] = React.useState("")
  const [hitIndex, setHitIndex] = React.useState(-1)
  const searchedFor = React.useDeferredValue(fieldQuery)
  const fieldIndex = React.useMemo(() => fieldEntries(docObjects), [docObjects])
  const hits = React.useMemo(() => searchField(docObjects, searchedFor, fieldIndex), [docObjects, searchedFor, fieldIndex])
  const searching = searchedFor.trim() !== ""
  /** While a search is on, the field shows its hits and dims the rest. */
  const lit = React.useMemo(() => (searching ? new Set(hits.map((h) => h.object)) : null), [searching, hits])
  const objectById = React.useMemo(() => new Map(docObjects.map((o) => [o.id, o])), [docObjects])
  const staticFound = React.useMemo(() => staticProblems(docObjects, nets), [docObjects, nets])
  // The solver reports many times a second; the list follows a few times a second.
  const runtimeSim = useSampled(sim, 250)
  const problems = React.useMemo(() => sortProblems([...staticFound, ...runtimeProblems(docObjects, runtimeSim)], docObjects), [staticFound, docObjects, runtimeSim])
  const [activeProblem, setActiveProblem] = React.useState<string | null>(null)
  /** The pointer on an explorer row: the field rings the object, the camera stays. */
  const [hoverObject, setHoverObject] = React.useState<string | null>(null)
  /** A pin the search or a problem went to: a ring on the field. */
  const [markedPin, setMarkedPin] = React.useState<{ object: string; pin: string } | null>(null)

  const rectOf = React.useCallback((target: FieldTarget) => {
    const o = objectById.get(target.object)
    if (!o) return null
    if (target.pin) {
      const at = objectPins(o, grid).find((p) => p.pin.id === target.pin)?.point
      if (at) return { x: at.x - grid, y: at.y - grid, w: 2 * grid, h: 2 * grid }
    }
    return objectRect(o, grid)
  }, [objectById, grid])
  /** Select what a row points at and bring it into sight, moving the camera only if it has to. */
  const goTo = useEvent((target: FieldTarget, add?: boolean) => {
    const r = rectOf(target)
    if (!r) return
    sch.selectObject(target.object, add)
    setMarkedPin(target.pin ? { object: target.object, pin: target.pin } : null)
    show(r, { minPx: target.pin ? 48 : 24 })
  })
  /** The hits of what is typed now: a key straight after typing can come before the deferred list has caught up. */
  const currentHits = () => (fieldQuery === searchedFor ? hits : searchField(docObjects, fieldQuery, fieldIndex))
  const goToHit = useEvent((i: number) => {
    const hit: FieldHit | undefined = currentHits()[i]
    if (!hit) return
    setHitIndex(i)
    goTo(hit.kind === "pin" ? { object: hit.object, pin: hit.pin } : { object: hit.object })
  })
  const stepHit = useEvent((delta: 1 | -1) => {
    const n = currentHits().length
    if (!n) return
    goToHit(hitIndex < 0 ? (delta > 0 ? 0 : n - 1) : (hitIndex + delta + n) % n)
  })
  const onFieldQuery = React.useCallback((q: string) => {
    setFieldQuery(q)
    setHitIndex(-1)
    setMarkedPin(null)
  }, [])
  const goToProblem = useEvent((key: string) => {
    const p = problems.find((x) => x.key === key)
    if (!p) return
    setActiveProblem(key)
    if (p.object) goTo({ object: p.object, pin: p.pin })
  })
  /** F8 / Shift+F8: the next or previous problem, round the list. */
  const stepProblem = useEvent((delta: 1 | -1) => {
    if (!problems.length) return
    const at = problems.findIndex((p) => p.key === activeProblem)
    const next = problems[at < 0 ? (delta > 0 ? 0 : problems.length - 1) : (at + delta + problems.length) % problems.length]!
    goToProblem(next.key)
  })
  /** ⌘F: the explorer opens with its search box ready; the text in it selected to type over. */
  const openFind = useEvent(() => {
    showField(true)
    requestAnimationFrame(() => {
      fieldSearch.current?.focus()
      fieldSearch.current?.select()
    })
  })
  const boundsOf = React.useCallback((objs: readonly PlacedObject[]) => {
    const r = unionOf(objs.map((o) => objectRect(o, grid)))
    return { x: r.x - grid, y: r.y - grid, w: r.w + 2 * grid, h: r.h + 2 * grid }
  }, [grid])
  /** Shift+1: everything on the field in view, no closer than twice life size. */
  const fitAll = useEvent(() => {
    if (docObjects.length) fitTo(boundsOf(docObjects), 48, 2)
  })
  /** Shift+2 / F: the selection in view, or everything when nothing is selected. */
  const zoomToSelection = useEvent(() => {
    if (!selectedObjectList.length) return fitAll()
    fitTo(boundsOf(selectedObjectList), 64, 2)
  })
  React.useLayoutEffect(() => {
    explorerKeys.current = { fitAll, zoomToSelection, find: openFind, nextProblem: () => stepProblem(1), previousProblem: () => stepProblem(-1) }
  })
  React.useEffect(() => onProblemCount?.(problems.filter((p) => p.severity !== "info").length), [problems, onProblemCount])
  // The others in a live session see what this client has selected.
  React.useEffect(() => onSelectionShare?.([...selectedObjects]), [selectedObjects, onSelectionShare])
  // --- the Computer tab's sources and what it does with them -----------------------
  const serialList = React.useMemo(() => serialSources(sch.doc, sim.ports, portFormats, portNamer, (object) => sim.mcu(object)?.usb, sim.hids), [sch.doc, sim, portFormats, portNamer])
  // A terminal's charset is a prop; the log decodes what arrives in it, and breaks its hex rows at the line's pauses.
  React.useEffect(() => {
    for (const src of serialList) {
      if (src.kind === "usb" || src.kind === "hid") continue
      serial.setCharset(src.id, src.charset)
      serial.setFormat(src.id, src.baud, src.frame)
    }
  }, [serial, serialList])
  // Each run starts its ports at 115200 8N1: put back what the user chose.
  React.useEffect(() => {
    if (!started) return
    for (const [id, f] of portFormats) setPortFormat(id, f.baud, f.frame)
  }, [started, portFormats, setPortFormat])
  const onSerialSend = useEvent((id: string, data: string | number[]) => (typeof data === "string" ? sendSerial(id, data) : sendSerialBytes(id, data)))
  /** Why an open port is silent or garbled, from the MCU on its line (the Computer tab's one line). */
  const diagnoseSerial = useEvent((source: SerialSource, log: SourceLog | undefined) => {
    const st = sim.ports[source.id]
    if (!st) return null
    if (st.usb) return diagnoseUsbPort({ open: st.open, dtr: st.dtr, openedAt: st.openedAt, now: sim.time, lastRx: log?.lastRx ?? null })
    const byId = new Map(sch.doc.objects.map((o) => [o.id, o]))
    return diagnosePort({
      port: source,
      line: st.line,
      openedAt: st.openedAt,
      log: { lastRx: log?.lastRx ?? null, framing: log?.framing ?? 0, parity: log?.parity ?? 0 },
      now: sim.time,
      mcu: (object) => sim.mcu(object),
      runsFirmware: (object) => !!getDef(byId.get(object)?.def ?? "")?.chip,
      ref: (object) => byId.get(object)?.props?.ref || getDef(byId.get(object)?.def ?? "")?.name || object,
      pin: (object, pad) => padLabel((name) => getDef(byId.get(object)?.def ?? "")?.pins.find((p) => p.mcu === name)?.label)(object, pad),
    })
  })
  const onSerialLine = useEvent((id: string, baud: number, frame: string) => {
    const src = serialList.find((x) => x.id === id)
    if (!src) return
    // A terminal on the bench keeps its line settings in its props, where the Inspector shows them too.
    if (src.kind === "terminal") return sch.setProps(src.object, { baud: String(baud), format: frame })
    setPortFormats((m) => new Map(m).set(id, { baud, frame }))
    setPortFormat(id, baud, frame)
  })
  const onSerialLocate = useEvent((object: string) => {
    // The bench has to be on screen to show the part on it.
    if (dock.maximized) setDock((l) => ({ ...l, maximized: false }))
    goTo({ object })
  })
  /** Open the Computer tab on a source: a port badge on a board, the Inspector's "Open in Computer". */
  const openSerial = useEvent((id: string) => {
    setSerialSelected(id)
    showTab("computer")
  })
  /** The Inspector's line about a part's port: which COM, counters, the last line received. */
  const serialOf = useEvent((object: string): SerialSummary | undefined => {
    const src = serialList.find((x) => x.object === object && x.kind !== "usb" && x.kind !== "hid")
    if (!src || src.kind === "usb" || src.kind === "hid") return undefined
    const log = serial.peek(src.id)
    return {
      id: src.id,
      name: src.name,
      kind: src.kind,
      plugged: src.plugged,
      open: src.open,
      baud: src.baud,
      frame: src.frame,
      rxBytes: log?.rxBytes ?? 0,
      txBytes: log?.txBytes ?? 0,
      framing: log?.framing ?? 0,
      parity: log?.parity ?? 0,
      breaks: log?.breaks ?? 0,
      last: log?.text.findLast((r) => r.kind === "rx")?.text ?? null,
    }
  })
  const computerShown = isVisible(dock, "computer")
  // A port being read in the Computer tab has nothing unread to flag on the bench.
  const serialUnread = (id: string) =>
    computerShown && id === (serialSelected ?? (serialList.find((x) => x.kind !== "usb") ?? serialList[0])?.id) ? { rows: 0, faults: 0 } : serialList.find((x) => x.id === id)?.kind === "hid" ? { rows: hidStore.unread(id), faults: 0 } : serial.unread(id)
  // --- Send… (master): the PC's transfers through a USB-I²C/SPI adapter on the bench ------------
  const sendAdapters = React.useMemo(
    () =>
      docObjects
        .filter((o) => o.def === CH341A_DEF)
        .map((o) => ({ id: o.id, name: `${o.props?.ref ?? "U?"} · CH341A`, plugged: (schParts[partKey(o.id, "USB")] ?? partInitial(getDef(o.def)!, "USB")).on !== false })),
    [docObjects, schParts],
  )
  const sendSeq = React.useRef(0)
  /**
   * A transfer for an adapter: the adapter's lines are watched first if they are not (the Bus tab
   * then logs what the PC sent, decoded from the wires like anything else), and the bench runs.
   */
  const sendFromPc = useEvent((adapter: string, op: MasterOp) => {
    const pin = (p: string) => pinKey(adapter, p)
    const pins: Partial<Record<BusRole, string>> = op.kind === "i2c" ? { sda: pin("SDA"), scl: pin("SCL") } : { sck: pin("SCK"), mosi: pin("MOSI"), miso: pin("MISO"), cs: pin(`CS${op.cs}`) }
    const key = busNets(pins, nets)
    const cmd = { send: op, seq: ++sendSeq.current }
    if (!buses.some((b) => busNets(b.pins, nets) === key)) {
      watchBus({ protocol: op.kind, pins, stack: "auto" })
      // Sent once the new bus's probes have gone to the worker (the effect below): sooner, the
      // transfer — half a millisecond — would be over before anything records it.
      pendingSends.current.push({ adapter, cmd })
    } else partCommand(adapter, cmd)
    if (!simRunning) setSimRunning(true)
  })
  const pendingSends = React.useRef<{ adapter: string; cmd: unknown }[]>([])

  // --- the Bus tab's actions -----------------------------------------------------------
  /** Watch a bus found from a wire: its probes go down, the Bus tab comes up on it (asked for, so no surprise). */
  const watchBus = useEvent((g: Pick<BusGuess, "protocol" | "pins" | "stack">) => {
    const key = busNets(g.pins, nets)
    const had = buses.find((b) => busNets(b.pins, nets) === key)
    if (!had && buses.length >= MAX_BUSES) {
      toast.error(`${MAX_BUSES} buses are watched already`, { description: "Stop watching one in the Bus tab (its ⋯ menu) to watch another." })
      return
    }
    // Unique across the peers of a live session: two of them watching at once must not share a bus.
    const id = had?.id ?? crypto.randomUUID()
    if (!had) {
      const taken = [...buses.map((b) => b.name), ...[...busSession.info.values()].map((i) => i.name)]
      const color = nextBusColor(buses)
      sch.setBuses((list) => [...list, savedBus(g, id, nextBusName(g.protocol, taken), color, busCtx)])
    }
    busSession.setView({ bus: id })
    setBusVersion(busSession.version)
    showTab("bus")
  })
  // What "Watch bus…" offers for the net right-clicked: the bus already watched there, the buses its
  // pins' names make it part of, or (a net that names nothing) the line on its own.
  // The firmware's blocks are read as the menu opens, not on every snapshot (B11, T2).
  const simNow = React.useRef(sim)
  simNow.current = sim
  const menuBuses = React.useMemo(() => {
    if (!menuNet) return null
    const watched = buses.find((b) => Object.values(b.pins).some((k) => nets.netOfPin(k!) === menuNet))
    if (watched) return { watched, guesses: [] as BusGuess[], line: null, uart: null as UartGuess | null, ports: [] as typeof serialList }
    const ctx = { ...busCtx, firmware: (object: string) => simNow.current?.mcu(object)?.buses }
    const guesses = detectBuses(menuNet, ctx)
    // UART is the Computer tab's (what the line says) and Logic's (its frames): the Bus tab watches I²C, SPI and 1-Wire.
    const uart = detectUart(menuNet, ctx)
    // A board's port only on its own line, not on every net the board is on.
    const ports = serialList.filter((src) => sourceOnNet(src, nets.pinsOf(menuNet), docObjects, simNow.current?.ports[src.id]?.line))
    const first = nets.pinsOf(menuNet)[0]
    const owner = first?.slice(0, first.lastIndexOf(":"))
    // The line by hand is always on offer (B11): a name is a guess, and only a part's word goes on top.
    const line = first ? { key: first, label: pinName(docObjects, { object: owner!, pin: first.slice(first.lastIndexOf(":") + 1) }), owner: owner! } : null
    return { watched: null, guesses, line, uart, ports }
  }, [menuNet, buses, nets, docObjects, serialList, busCtx])
  const refOf = (id: string) => {
    const o = docObjects.find((x) => x.id === id)
    return (o && (o.props?.ref || getDef(o.def)?.name)) ?? id
  }
  /** A firmware block's pins without the board's name, which the item already gives: "D14, D15". */
  const pinsText = (g: LineGuess) => LINE_ROLES[g.protocol].flatMap((r) => (g.labels[r] ? [g.labels[r]!.slice(g.labels[r]!.indexOf(".") + 1)] : [])).join(", ")
  const guessText = (g: LineGuess) => LINE_ROLES[g.protocol].flatMap((r) => (g.labels[r] ? [g.labels[r]] : [])).join(" + ")
  // --- the roles by hand (B11): "Watch this line as… › I²C › this is SDA…", a bus's "Signals…" -----
  const [signals, setSignals] = React.useState<{ protocol: BusProtocol; busId?: string; roles: Partial<Record<BusRole, string>>; stack: StackId; picking?: BusRole } | null>(null)
  const signalChoices = React.useMemo(() => (signals ? netChoices(busCtx, nets.nets) : []), [signals, busCtx, nets])
  /** Start a bus by hand from the net right-clicked, in the role chosen; the rest filled from what the parts and the firmware say. */
  const openSignals = useEvent((protocol: BusProtocol, role: BusRole, net: string) => {
    const pre = prefillRoles(protocol, role, net, { ...busCtx, firmware: (object: string) => simNow.current?.mcu(object)?.buses })
    setSignals({ protocol, roles: pre.nets, stack: pre.stack })
  })
  /** A watched bus's "Signals…": its nets as the probes sit now. */
  const openBusSignals = useEvent((id: string) => {
    const bus = buses.find((b) => b.id === id)
    if (!bus) return
    const roles: Partial<Record<BusRole, string>> = {}
    for (const [r, k] of Object.entries(bus.pins) as [BusRole, string][]) {
      const n = k ? nets.netOfPin(k) : undefined
      if (n) roles[r] = n
    }
    setSignals({ protocol: bus.protocol, busId: id, roles, stack: bus.stack })
  })
  const submitSignals = useEvent(() => {
    if (!signals) return
    const pins = pinsFromNets(signals.roles, busCtx)
    if (signals.busId) {
      const id = signals.busId
      sch.setBuses((list) => list.map((b) => (b.id === id ? { ...b, taps: tapsFor(pins, busCtx) } : b)))
    } else watchBus({ protocol: signals.protocol, pins, stack: signals.stack })
    setSignals(null)
  })
  // "Pick on field": the next wire or pin clicked is the role's net; Esc goes back to the list as it was.
  const picking = signals?.picking
  React.useEffect(() => {
    if (!picking) return
    const take = (e: PointerEvent) => {
      const under = targetAt(e.clientX, e.clientY)
      const net = under ? (under.kind === "pin" ? nets.netOfPin(pinKey(under.ref.object, under.ref.pin)) : nets.netOfWire(under.id)) : undefined
      if (!net) return
      e.preventDefault()
      e.stopPropagation()
      setSignals((s) => {
        if (!s) return s
        const roles = { ...s.roles }
        for (const r of Object.keys(roles) as BusRole[]) if (roles[r] === net) delete roles[r]
        roles[picking] = net
        return { ...s, roles, picking: undefined }
      })
    }
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.preventDefault()
      e.stopPropagation()
      setSignals((s) => (s ? { ...s, picking: undefined } : s))
    }
    window.addEventListener("pointerdown", take, true)
    window.addEventListener("keydown", cancel, true)
    return () => {
      window.removeEventListener("pointerdown", take, true)
      window.removeEventListener("keydown", cancel, true)
    }
  }, [picking, nets])
  const signalsDialog = signals && (
    <BusSignalsDialog
      open={!signals.picking}
      onOpenChange={(open) => !open && !signals.picking && setSignals(null)}
      protocol={signals.protocol}
      busName={signals.busId ? buses.find((b) => b.id === signals.busId)?.name : undefined}
      roles={signals.roles}
      onRolesChange={(roles) => setSignals((s) => (s ? { ...s, roles } : s))}
      choices={signalChoices}
      onPick={(role) => setSignals((s) => (s ? { ...s, picking: role } : s))}
      onSubmit={submitSignals}
    />
  )

  /** A board's on-board chips on their buses, offered from the board itself (B11): Discovery's LIS302DL and CS43L22. */
  const boardBuses = React.useMemo(() => {
    const o = menuBoard ? docObjects.find((x) => x.id === menuBoard) : undefined
    const def = o && getDef(o.def)
    return o && def?.onboardBuses?.length ? def.onboardBuses.map((b) => onboardGuess(o, def, b)) : []
  }, [menuBoard, docObjects])
  const boardItems = boardBuses.length > 0 && (
    <>
      <ContextMenuSub>
        <ContextMenuSubTrigger>Watch on-board bus</ContextMenuSubTrigger>
        <ContextMenuSubContent className="w-72">
          {boardBuses.map((g) => {
            const had = buses.find((b) => busNets(b.pins, nets) === busNets(g.pins, nets))
            return (
              <ContextMenuItem key={g.unit} onClick={() => watchBus(g)}>
                <span className="truncate">
                  {had ? `Show ${had.name} in Bus` : g.unit} <span className="text-muted-foreground">{pinsText(g)}</span>
                </span>
              </ContextMenuItem>
            )
          })}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
    </>
  )
  const watchItems = menuBuses && (
    <>
      {menuBuses.watched ? (
        <ContextMenuItem onClick={() => watchBus(menuBuses.watched!)}>Show {menuBuses.watched.name} in Bus</ContextMenuItem>
      ) : null}
      {!menuBuses.watched &&
        menuBuses.guesses
          .filter((g) => g.evidence !== "board")
          .slice(0, 3)
          .map((g) => (
            <ContextMenuItem key={`${g.protocol}/${g.unit ?? g.device}`} onClick={() => watchBus(g)} className={g.evidence === "firmware" ? "flex-col items-start gap-0" : undefined}>
              <span className="max-w-full truncate">
                Watch bus: {PROTOCOL_LABEL[g.protocol]} <span className="text-muted-foreground">{g.unit ? `${refOf(g.device)} ${g.unit} (${pinsText(g)})` : guessText(g)}</span>
              </span>
              {/* The firmware's word, not a part's: said under the item, where a long name cannot cut it off. */}
              {g.evidence === "firmware" && <span className="text-muted-foreground text-xs">set up by firmware</span>}
            </ContextMenuItem>
          ))}
      {menuBuses.ports.map((src) => (
        <ContextMenuItem key={src.id} onClick={() => openSerial(src.id)}>
          Open {src.name} in Computer <span className="text-muted-foreground">{src.ref}</span>
        </ContextMenuItem>
      ))}
      {menuBuses.uart && <ContextMenuItem onClick={() => decodeUartInLogic(menuBuses.uart!)}>Decode in Logic as UART <span className="text-muted-foreground">{guessText(menuBuses.uart)}</span></ContextMenuItem>}
      {!menuBuses.watched && menuBuses.line ? (
        <ContextMenuSub>
          <ContextMenuSubTrigger>Watch this line as…</ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-72">
            {/* What the pins' names allow (a board's alternate functions, a label with no bus behind it): the user's call. */}
            {menuBuses.guesses
              // A bus the firmware runs on the same wires is on top already: the names add nothing.
              .filter((g) => g.evidence === "board" && !menuBuses.guesses.some((f) => f.evidence === "firmware" && f.protocol === g.protocol))
              .map((g) => (
                <ContextMenuItem key={g.protocol} onClick={() => watchBus(g)}>
                  <span className="truncate">
                    {PROTOCOL_LABEL[g.protocol]} <span className="text-muted-foreground">{guessText(g)} · by pin names</span>
                  </span>
                </ContextMenuItem>
              ))}
            {/* The signals by hand: this net in the role picked, the rest filled in a list to check (B11). */}
            {(["i2c", "spi"] as const).map((protocol) => (
              <ContextMenuSub key={protocol}>
                <ContextMenuSubTrigger>{PROTOCOL_LABEL[protocol]}…</ContextMenuSubTrigger>
                <ContextMenuSubContent className="w-44">
                  {BUS_ROLES[protocol].map((role) => (
                    <ContextMenuItem key={role} onClick={() => menuNet && openSignals(protocol, role, menuNet)}>
                      this is {role.toUpperCase()}…
                    </ContextMenuItem>
                  ))}
                </ContextMenuSubContent>
              </ContextMenuSub>
            ))}
            {!menuBuses.guesses.some((g) => g.protocol === "onewire") && <ContextMenuItem onClick={() => watchBus({ protocol: "onewire", pins: { dq: menuBuses.line!.key }, stack: "auto" })}>1-Wire on this line</ContextMenuItem>}
            {!menuBuses.uart && <ContextMenuItem onClick={() => decodeUartInLogic({ pins: { rx: menuBuses.line!.key } })}>UART on this line, decoded in Logic</ContextMenuItem>}
          </ContextMenuSubContent>
        </ContextMenuSub>
      ) : null}
      <ContextMenuSeparator />
    </>
  )
  /**
   * A UART line's frames: channels held on its lines and Logic's decoder on them, at the rate of the
   * PC port on the line if there is one (the PC's side is set; a part's is the firmware's). The tab
   * comes up: asked for.
   */
  const decodeUartInLogic = useEvent((g: Pick<UartGuess, "pins">) => {
    const roles = LINE_ROLES.uart.filter((r) => g.pins[r as "rx" | "tx"]) as ("rx" | "tx")[]
    const points = roles.map((r) => {
      const key = g.pins[r]!
      const cut = key.lastIndexOf(":")
      return probeAtPin({ object: key.slice(0, cut), pin: key.slice(cut + 1) })
    })
    if (points.some((p) => !p)) return
    const ids = measure.holdAt(points as ProbePoint[])
    if (ids.length < roles.length) {
      toast.error("No free channel for the UART's lines", { description: "Remove a held channel in Logic (its ×) and try again." })
      return
    }
    const onLine = new Set(Object.values(g.pins).map((k) => nets.netOfPin(k!)))
    const port = serialList.find((src) => nets.pinsOf([...onLine][0] ?? "").some((k) => k.startsWith(`${src.object}:`)))
    const first = { baud: port?.baud ?? 115200, frame: port?.frame ?? "8N1", invert: port?.inverted ?? false }
    setDecoder({ ...DEFAULT_DECODER, protocol: "uart", roles: Object.fromEntries(roles.map((r, i) => [r, ids[i]])), ...first })
    // The port's format is a first guess: the USART on the line, once the model reports the new probes, says what is sent.
    uartFromModel.current = { ids, first, until: performance.now() + 2000 }
    showTab("logic")
  })
  /**
   * A UART decode asked for from the field, waiting for the model (B5): the rate, frame and
   * inversion of the USART that owns the line replace the port's, unless the decoder was changed
   * by hand meanwhile. A line no USART drives keeps the port's (or the default) rate.
   */
  const uartFromModel = React.useRef<{ ids: string[]; first: { baud: number; frame: string; invert: boolean }; until: number } | null>(null)
  React.useEffect(() => {
    const want = uartFromModel.current
    if (!want || !sim) return
    const u = usartOnLine(
      want.ids.flatMap((id) => sim.probeLines[id] ?? []),
      sim.mcu,
    )
    if (u) {
      uartFromModel.current = null
      setDecoder((d) => (d.protocol === "uart" && d.baud === want.first.baud && d.frame === want.first.frame && d.invert === want.first.invert ? { ...d, baud: u.baud, frame: u.frame, invert: u.invert } : d))
    } else if (performance.now() > want.until) uartFromModel.current = null
  }, [sim])
  /** A bus's name, decoder or options changed in the Bus tab: the saved setup, not its pins (those are the wires'). */
  const changeBus = useEvent((bus: BusWatch) =>
    sch.setBuses((list) => list.map((b) => (b.id === bus.id ? { ...b, name: bus.name, stack: bus.stack, options: bus.options, color: bus.color } : b))),
  )
  /** Stop watching a bus (its ×): the only way one goes; a part removed only moves its probes (B10). */
  const removeBus = useEvent((id: string) => {
    sch.setBuses((list) => list.filter((b) => b.id !== id))
    // Its rows stay, marked: the log says whose they were until Clear.
    busSession.sync(
      logic,
      buses.filter((b) => b.id !== id),
    )
    setBusVersion(busSession.version)
  })
  const partName = useEvent((object: string) => {
    const o = sch.doc.objects.find((x) => x.id === object)
    return o ? o.props?.ref || getDef(o.def)?.name || object : undefined
  })
  const onBusLocate = useEvent((id: string) => {
    const bus = buses.find((b) => b.id === id)
    if (bus) onSerialLocate(bus.device)
  })
  /** A Bus row picked: the Logic waveform goes there (brought up only when asked), if the capture still holds it. */
  const revealBusRow = useEvent((row: BusRow, open: boolean): RevealResult => {
    const bus = buses.find((b) => b.id === row.bus)
    const role = bus && BUS_ROLES[bus.protocol].find((r) => bus.pins[r])
    const held = !!role && row.run === busSession.run && logic.has(busProbeId(bus.id, role)) && logic.firstTime(busProbeId(bus.id, role)) <= row.packet.start
    if (!held || !bus) return "outside"
    // Nowhere to show it: the Logic tab is not on screen and was not asked for. Nothing is left pending.
    if (!open && !isVisible(dock, "logic")) return "elsewhere"
    // The waveform goes there and lights the bus's own frames; the analyser's decoder is not touched.
    logicSession.reveal({ start: row.packet.start, end: row.packet.end, key: row.key })
    // Asked for: Logic comes up beside the Bus tab (split on request, kept), not over it; below in a narrow dock.
    if (open) setDock((l) => revealBeside(l, "logic", "bus", window.innerWidth < 840 ? "down" : "right"))
    else setLogicVersion((v) => v + 1)
    return "shown"
  })
  // The buses' bubbles on the Logic waveform, and the way from one back to its row.
  const busFramesIn = React.useCallback((from: number, to: number) => busSession.framesIn(from, to), [busSession])
  const pickBusRow = useEvent((key: string) => {
    busSession.focus(key)
    setBusVersion(busSession.version)
  })
  const busDecoders = React.useMemo(() => buses.map((b) => ({ name: b.name, decoder: busDecoder(b) })), [buses])
  const busShown = isVisible(dock, "bus")
  // Faults logged while the Bus tab was out of sight: its badge. Looking at the tab reads them.
  const [busSeen, setBusSeen] = React.useState(0)
  if (busShown && busSeen !== busSession.errorsTotal) setBusSeen(busSession.errorsTotal)
  const busUnseen = busShown ? 0 : busSession.errorsTotal - busSeen

  const dockBadges = React.useMemo<Partial<Record<DockTab, DockBadge>>>(() => {
    const out: Partial<Record<DockTab, DockBadge>> = {}
    if (busUnseen > 0) out.bus = { count: busUnseen, error: true, title: `${busUnseen} faulty transactions` }
    if (computerShown) return out
    const u = serial.unread()
    const count = u.rows + u.faults
    if (count) out.computer = { count, error: u.faults > 0, title: u.faults ? `${u.faults} line errors, ${u.rows} new lines` : `${u.rows} new lines` }
    return out
    // serialVersion: the store changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serial, serialVersion, computerShown, busUnseen])
  const renderTab = (tab: DockTab) => {
    switch (tab) {
      case "computer":
        return (
          <ComputerPanel
            sources={serialList}
            store={serial}
            version={serialVersion}
            live={sim.live}
            selected={serialSelected}
            onPick={setSerialSelected}
            onSend={onSerialSend}
            onBreak={sendBreak}
            onLine={onSerialLine}
            onLines={setPortLines}
            onResetBoard={resetPort}
            onLocate={onSerialLocate}
            diagnose={diagnoseSerial}
            hidStore={hidStore}
            hidVersion={hidVersion}
            onHidLocks={setHidLocks}
            onHidOutput={hidOutput}
            usbLog={usbLog}
            usbLogVersion={usbLogVersion}
          />
        )
      case "scope":
        return (
          <Scope
            store={trace}
            version={traceVersion}
            channels={scopeChannels}
            window={scopeWindow}
            onWindowChange={setScopeWindow}
            mode={scopeMode}
            onModeChange={setScopeMode}
            canHold={measure.held.length < MAX_HELD}
            onHold={measure.hold}
            onRelease={measure.release}
          />
        )
      case "bus":
        return (
          <BusPanel
            session={busSession}
            version={busVersion}
            buses={buses}
            onBusChange={changeBus}
            onRemove={removeBus}
            onLocate={onBusLocate}
            partName={partName}
            onReveal={revealBusRow}
            onSignals={openBusSignals}
            send={{ adapters: sendAdapters, stateOf: (id) => sim.digital(id) as Ch341State | undefined, onSend: sendFromPc }}
          />
        )
      case "logic":
        return (
          <LogicAnalyser
            store={logic}
            session={logicSession}
            version={logicVersion}
            channels={logicChannels}
            busFrames={busFramesIn}
            onBusFramePick={pickBusRow}
            busDecoders={busDecoders}
            span={logicSpan}
            onSpanChange={setLogicSpan}
            decoder={decoder}
            onDecoderChange={setDecoder}
            canHold={measure.held.length < MAX_HELD}
            onHold={measure.hold}
            onRelease={measure.release}
          />
        )
    }
  }

  const fieldDocked = fieldShown && !isPhone
  const markRect = hoverObject ? rectOf({ object: hoverObject }) : null
  const pinRect = markedPin ? rectOf(markedPin) : null

  const selectedWireList = React.useMemo(
    () => [...selectedWires].map((id) => wireById.get(id)).filter((w) => w !== undefined),
    [selectedWires, wireById],
  )
  const activeColors = React.useMemo(() => new Set(selectedWireList.flatMap((w) => (w.color ? [w.color] : []))), [selectedWireList])
  const anyOverridden = selectedWireList.some((w) => w.color !== undefined)
  const anyWireColored = React.useMemo(() => docWires.some((w) => w.color !== undefined), [docWires])
  const objectViews = React.useMemo(
    () =>
      visibleObjects.map((o) => (
        <div key={o.id} data-body={o.id} className="absolute top-0 left-0 transition-opacity duration-150 motion-reduce:transition-none" style={lit && !lit.has(o.id) ? { opacity: 0.22 } : undefined}>
          <ComponentView
            object={o}
            grid={grid}
            detail={detail}
            sheeted={labelsOnCanvas && sheeted(o)}
            selected={selectedObjects.has(o.id)}
            parts={schDoc.parts}
            sim={simStore}
            onBodyPointerDown={onBodyPointerDown}
            onBodyPointerMove={onBodyPointerMove}
            onBodyPointerUp={onBodyPointerUp}
            onBodyContextMenu={onBodyContextMenu}
            onPartChange={setPart}
          />
        </div>
      )),
    [visibleObjects, grid, detail, labelsOnCanvas, sheeted, selectedObjects, schDoc.parts, simStore, onBodyPointerDown, onBodyPointerMove, onBodyPointerUp, onBodyContextMenu, setPart, lit],
  )
  const across = (a: ProbePoint, b: ProbePoint | null) => `${a.label} → ${b ? b.label : "ground"}`
  const scopeChannels = [
    ...measure.held.map((c) => ({
      id: c.id,
      label: across(c.tips.a, c.tips.b),
      color: c.color,
      value: sim.probe(c.id)?.live ? sim.probe(c.id)?.v : undefined,
    })),
    ...(measure.tips.a
      ? [
          {
            id: PROBE_ID,
            label: across(measure.tips.a, measure.tips.b),
            color: "#ef4444",
            value: probeReading?.live ? probeReading.v : undefined,
            live: true,
          },
        ]
      : []),
  ]

  // Each watched bus's probes where they sit, following their pins around the field.
  const busTaps = React.useMemo(
    () =>
      buses.flatMap((b) =>
        BUS_ROLES[b.protocol].flatMap((r) => {
          const key = b.pins[r]
          if (!key) return []
          const cut = key.lastIndexOf(":")
          const found = resolvePin(docObjects, { object: key.slice(0, cut), pin: key.slice(cut + 1) }, grid)
          // The label goes out along the pin, away from the part: its own pin names stay readable.
          return found ? [{ key: `${b.id}:${r}`, at: found.point, out: DIR[found.pin.side as keyof typeof DIR] ?? { x: -1, y: 0 }, color: b.color, label: `${b.name} ${r.toUpperCase()}` }] : []
        }),
      ),
    [buses, docObjects, grid],
  )

  // Logic reads the held probes and every watched bus's lines, each in its bus's colour.
  const analyserRows = analysers.map((c) => ({ id: c.id, label: c.label, color: c.color }))
  const logicChannels = buses.length || analyserRows.length
    ? [...scopeChannels, ...analyserRows, ...buses.flatMap((b) => BUS_ROLES[b.protocol].flatMap((r) => (b.pins[r] ? [{ id: busProbeId(b.id, r), label: `${b.name} ${r.toUpperCase()} · ${b.labels[r] ?? ""}`, color: b.color, bus: b.name }] : [])))]
    : scopeChannels

  // Docked under the explorer while it is open; floating over the field otherwise (and on a phone, across its top, at most half the field high).
  // Floating, it may take the field's right edge down to the bottom, as a properties panel does; the zoom
  // controls step aside only while it actually reaches their strip (folded, or short, it leaves them be).
  const stageRef = React.useRef<HTMLDivElement>(null)
  const [inspectorReach, setInspectorReach] = React.useState(0)
  const stageHeight = useElementSize(stageRef).height
  const inspectorFloats = !fieldDocked && selectedObjectList.length > 0 && inspectorReach > stageHeight - CONTROLS_STRIP_PX
  const inspector = (
  <Inspector
    onReach={fieldDocked ? undefined : setInspectorReach}
    className={fieldDocked ? "max-h-none w-full gap-3 rounded-none border-0 py-3 shadow-none ring-0" : "absolute top-12 right-3 max-h-[calc(100%-3.75rem)] max-md:top-3 max-md:left-14 max-md:w-auto max-md:max-h-[45%]"}
    selected={selectedObjectList}
    damage={sim.damage}
    sim={sim}
    onChange={sch.setProps}
    onVariant={sch.setVariant}
    onFirmware={onFirmware}
    serialOf={serialOf}
    onOpenSerial={openSerial}
    onCode={(id) => {
      setCodeBoardId(id)
      setCodeOpen(true)
    }}
    onHdl={setHdlId}
    onRotate={(d) => sch.rotate(sch.selectedObjects, d)}
    onFlip={(axis) => sch.flip(sch.selectedObjects, axis)}
    onDelete={sch.removeSelected}
    onPointerDown={(e) => e.stopPropagation()}
    onTouchStart={(e) => e.stopPropagation()}
    onKeyDown={keepKeys}
  />
  )

  return (
    <div className="relative flex h-full w-full overflow-hidden">
    <ContextMenu>
      <ContextMenuTrigger
        data-slot="dot-field"
        className={cn("flex h-full min-w-0 flex-1 flex-col overflow-clip bg-background", className)}
        // Any right-click that opens the field's menu, on the bench or on a card over it (the inspector), sets where "Add here…" puts a part.
        onContextMenuCapture={(e: React.MouseEvent) => {
          menuPoint.current = toWorld(e.clientX, e.clientY)
          menuClient.current = { x: e.clientX, y: e.clientY }
          // A wire or a pin under the click: its net is what "Watch bus…" reads.
          const under = targetAt(e.clientX, e.clientY)
          setMenuNet(under ? ((under.kind === "pin" ? nets.netOfPin(pinKey(under.ref.object, under.ref.pin)) : nets.netOfWire(under.id)) ?? null) : null)
          // A board under the click (not one of its pins): its on-board chips' buses (B11).
          setMenuBoard(under ? null : objectAt(e.clientX, e.clientY))
        }}
        {...props}
      >
        {/* `overflow-clip`, not `hidden`: a hidden overflow is still a scroll box, and focusing something in a
            floating panel (the inspector, the probe's readout) scrolled the whole stage up out of view. */}
        <div ref={stageRef} data-slot="dot-field-stage" className={cn("relative min-h-0 flex-1 overflow-clip", dock.maximized && "h-0 flex-none")} aria-hidden={dock.maximized || undefined}>
          {signals?.picking && (
            <div data-slot="pick-hint" className="absolute bottom-16 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-md border bg-background/95 px-3 py-1 text-xs whitespace-nowrap shadow-sm backdrop-blur-sm">
              <span className="truncate">
                Click the wire or pin for <span className="font-mono font-semibold">{signals.picking.toUpperCase()}</span>
                <span className="text-muted-foreground"> · Esc goes back</span>
              </span>
            </div>
          )}
          {armed && (
            <div
              data-slot="placement-hint"
              className="absolute bottom-16 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-md border bg-background/95 py-1 pr-1 pl-3 text-xs whitespace-nowrap shadow-sm backdrop-blur-sm pointer-coarse:top-3 pointer-coarse:bottom-auto pointer-coarse:rounded-full pointer-coarse:border-foreground pointer-coarse:bg-foreground pointer-coarse:text-background"
            >
              <span className="truncate">
                <span className="pointer-coarse:hidden">Click the field to place </span>
                <span className="hidden pointer-coarse:inline">Placing </span>
                <span className="font-semibold">{getMeta(armed)?.name ?? armed}</span>
                <span className="text-muted-foreground pointer-coarse:hidden"> · Shift+click places more · Esc cancels</span>
                <span className="hidden opacity-75 pointer-coarse:inline"> · tap the bench</span>
              </span>
              <button type="button" onClick={() => onArmedChange?.(null)} className="shrink-0 rounded px-2 py-0.5 font-medium hover:bg-muted pointer-coarse:hover:bg-transparent">
                Cancel
              </button>
            </div>
          )}
          <div
            ref={containerRef}
            data-slot="dot-field-viewport"
            className={cn("absolute inset-0 touch-none select-none", cursor)}
            onPointerDownCapture={(e) => {
              // A long press opens the field menu without a contextmenu event on iOS: add there.
              if (e.pointerType !== "touch") return
              menuPoint.current = toWorld(e.clientX, e.clientY)
              menuClient.current = { x: e.clientX, y: e.clientY }
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => {
              pointerClient.current = null
              setArmedAt(null)
              forgetHover()
              onPointerWorld?.(null)
            }}
            onContextMenu={(e) => {
              if (armed) {
                e.preventDefault()
                onArmedChange?.(null)
                return
              }
              if (pending) {
                e.preventDefault()
                setPending(null)
              }
            }}
          >
            <div
              ref={contentRef}
              data-slot="dot-field-content"
              data-dim={lit ? "" : undefined}
              className="absolute top-0 left-0 origin-top-left"
            >
              <div ref={overlayRef} data-slot="dot-field-overlay" className="contents">
                {children}
              </div>
              {detail.canvas ? (
                <>
                  <FieldCanvas objects={staticObjects} routes={staticRoutes} view={view} grid={grid} scale={scale} colorOf={colorOf} raster={symbolRaster} selectedObjects={selectedObjects} selectedWires={selectedWires} lit={lit} />
                  <div ref={dragLayerRef} data-slot="field-drag-layer" className="pointer-events-none absolute top-0 left-0">
                    {lifted.size > 0 && <FieldCanvas objects={liftedObjects} routes={liftedRoutes} view={view} grid={grid} scale={scale} colorOf={colorOf} raster={symbolRaster} selectedObjects={selectedObjects} selectedWires={selectedWires} />}
                  </div>
                </>
              ) : (
                <>
                  {objectViews}
                  <div ref={dragLayerRef} data-slot="field-drag-layer" className="pointer-events-none absolute top-0 left-0">
                    {liftedArea && <TextCanvas objects={liftedLabels} view={liftedArea} grid={grid} scale={scale} text={sheetText} raster={textRaster} />}
                  </div>
                </>
              )}
              {!detail.canvas && <SelectionLayer objects={visibleObjects} routes={visibleRoutes} selectedObjects={selectedObjects} selectedWires={selectedWires} grid={grid} />}
              {!detail.canvas && (
              <WireLayer
                routes={visibleRoutes}
                grid={grid}
                scale={scale}
                selected={sch.selectedWires}
                hoveredNet={hoveredNet}
                colorOf={colorOf}
                netOfWire={nets.netOfWire}
                bendsOf={bendsOf}
                flow={flow}
                onWirePointerDown={onWirePointerDown}
                onWirePointerEnter={onWirePointerEnter}
                onWirePointerLeave={onWirePointerLeave}
                onInsertBend={onInsertBend}
                onRemoveBend={onRemoveBend}
                onBendPointerDown={onBendPointerDown}
                onBendPointerMove={onBendPointerMove}
                onBendPointerUp={onBendPointerUp}
              />
              )}
              {labelsOnCanvas && <TextCanvas objects={labelledObjects} view={view} grid={grid} scale={scale} text={sheetText} raster={textRaster} />}
              <PendingWireLayer objects={docObjects} index={index} pending={pending} grid={grid} scale={scale} part="route" />
              {/* Above the wires: a pin on a wire has to stay visible and clickable. */}
              <PinLayer
                objects={visibleObjects}
                grid={grid}
                detail={detail}
                connected={nets.connected}
                contacts={nets.contacts}
                selected={sch.selectedObjects}
                sheeted={onSheet}
                routes={visibleRoutes}
                netColor={pinNetColor}
                onPinPointerDown={onPinPointerDown}
                onPinPointerMove={onPinPointerMove}
                onPinPointerUp={onPinPointerUp}
              />
              <PendingWireLayer objects={docObjects} index={index} pending={pending} grid={grid} scale={scale} part="marks" />
              <PortBadges sources={serialList} objects={docObjects} grid={grid} scale={scale} unread={serialUnread} onOpen={openSerial} />
              {armed && armedAt && <PlacementGhost defId={armed} at={armedAt} grid={grid} scale={scale} detail={detail} sim={simStore} colorOf={colorOf} raster={symbolRaster} />}
              {quick && quickPreview && <PlacementGhost defId={quickPreview} at={quick.world} grid={grid} scale={scale} detail={detail} sim={simStore} colorOf={colorOf} raster={symbolRaster} />}
              {markRect && (
                <div data-slot="field-hover-mark" className="pointer-events-none absolute rounded-md ring-2 ring-sky-500/70" style={{ left: markRect.x - 4 / scale, top: markRect.y - 4 / scale, width: markRect.w + 8 / scale, height: markRect.h + 8 / scale, ["--tw-ring-width" as string]: `${2 / scale}px` }} />
              )}
              {pinRect && (
                <div data-slot="field-pin-mark" className="pointer-events-none absolute rounded-full border-amber-500 motion-safe:animate-pulse" style={{ left: pinRect.x + pinRect.w / 2 - 10 / scale, top: pinRect.y + pinRect.h / 2 - 10 / scale, width: 20 / scale, height: 20 / scale, borderWidth: 3 / scale }} />
              )}
              {ghosts && ghosts.length > 0 && (
                <GhostLayer ghosts={ghosts} objects={docObjects} grid={grid} scale={scale} colorOf={colorOf} raster={symbolRaster} />
              )}
              <MeasureLayer tips={tips} held={heldTips} grid={grid} taps={busTaps} />
              <div
                ref={marqueeRef}
                data-slot="dot-field-selection"
                className="pointer-events-none absolute top-0 left-0 border border-selection bg-selection/10"
                style={{ display: "none" }}
              />
            </div>
          </div>

          <ProbeReadout
            className="absolute bottom-16 left-4 max-md:bottom-24"
            tips={tips}
            reading={probeReading}
            sim={sim}
            onClear={measure.clear}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
          />
          <SimControls
            className="absolute bottom-4 left-4"
            sim={sim}
            speed={speed}
            started={started}
            probing={measure.active}
            onProbeToggle={measure.toggle}
            onToggle={() => setSimRunning((r) => !r)}
            onRestart={restartBench}
            onSpeedChange={setSpeed}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
          />
          {selectedWireList.length > 0 && selectedObjectList.length === 0 && (
            <WirePalette
              className="absolute top-3 right-3"
              active={activeColors}
              overridden={anyOverridden}
              onPick={paintSelected}
              onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            />
          )}
          {!isPhone && !fieldShown && <FieldToggle problems={problems} onOpen={() => showField(true)} className="absolute top-3 right-3 z-10" />}
          {!fieldDocked && inspector}
          {/* A phone has no Escape: a wire left hanging in click mode needs a way out. */}
          {pending?.mode === "click" && (
            <Button
              size="sm"
              variant="secondary"
              className="absolute bottom-16 left-1/2 -translate-x-1/2 shadow-md md:hidden"
              onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
              onClick={() => setPending(null)}
            >
              Cancel wire
            </Button>
          )}
          <ScaleBar className={cn("absolute right-4 bottom-14", inspectorFloats && "md:right-[19.5rem]")} scale={scale} grid={grid} />
          <ZoomControls className={cn("absolute right-4 bottom-4", inspectorFloats && "md:right-[19.5rem]")} scale={scale} onZoomIn={zoomIn} onZoomOut={zoomOut} onReset={reset} />
          {hover && <FieldReadout target={hover.target} x={hover.x} y={hover.y} objects={sch.doc.objects} wires={sch.doc.wires} sim={sim} />}
        </div>
        <Dock
          layout={dock}
          onLayout={setDock}
          badges={dockBadges}
          render={renderTab}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onKeyDown={keepKeys}
        />
      </ContextMenuTrigger>

      <ContextMenuContent className="w-64">
        {watchItems}
        {!menuBuses && boardItems}
        <ContextMenuItem onClick={() => openQuick(menuClient.current)}>
          Add here…
          <ContextMenuShortcut>{labelFor(KEYMAP.addHere[1])}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={!sch.canUndo} onClick={sch.undo}>
          Undo
          <ContextMenuShortcut>{labelFor(KEYMAP.undo)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!sch.canRedo} onClick={sch.redo}>
          Redo
          <ContextMenuShortcut>{labelFor(KEYMAP.redo)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={!hasObjects} onClick={cut}>
          Cut
          <ContextMenuShortcut>{labelFor(KEYMAP.cut)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasObjects} onClick={copy}>
          Copy
          <ContextMenuShortcut>{labelFor(KEYMAP.copy)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!clip} onClick={() => paste()}>
          Paste
          <ContextMenuShortcut>{labelFor(KEYMAP.paste)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasObjects} onClick={duplicate}>
          Duplicate
          <ContextMenuShortcut>{labelFor(KEYMAP.duplicate)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={!hasObjects} onClick={() => sch.rotate(sch.selectedObjects, 45)}>
          Rotate 45° clockwise
          <ContextMenuShortcut>{labelFor(KEYMAP.rotate)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasObjects} onClick={() => sch.rotate(sch.selectedObjects, -45)}>
          Rotate 45° counter-clockwise
          <ContextMenuShortcut>{labelFor(KEYMAP.rotateBack)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasObjects} onClick={() => sch.flip(sch.selectedObjects, "horizontal")}>
          Mirror horizontally
          <ContextMenuShortcut>{labelFor(KEYMAP.flipHorizontal)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasObjects} onClick={() => sch.flip(sch.selectedObjects, "vertical")}>
          Mirror vertically
          <ContextMenuShortcut>{labelFor(KEYMAP.flipVertical)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasSelection} onClick={sch.removeSelected}>
          Delete
          <ContextMenuShortcut>{labelFor(KEYMAP.remove)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={!selectedBoard} onClick={() => setCodeOpen(true)}>
          Source code
          <ContextMenuShortcut>{labelFor(KEYMAP.code)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={zoomIn}>
          Zoom in
          <ContextMenuShortcut>{labelFor(KEYMAP.zoomIn)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onClick={zoomOut}>
          Zoom out
          <ContextMenuShortcut>{labelFor(KEYMAP.zoomOut)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onClick={reset}>
          Reset view
          <ContextMenuShortcut>{labelFor(KEYMAP.zoomReset)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={sch.doc.wires.length === 0} onClick={autoColorAllNets}>
          Colour every net
        </ContextMenuItem>
        <ContextMenuItem disabled={!anyWireColored} onClick={clearWireColors}>
          Reset wire colours
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={isEmpty} onClick={sch.selectAll}>
          Select all
          <ContextMenuShortcut>{labelFor(KEYMAP.selectAll)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!hasSelection}
          onClick={() => {
            sch.deselectAll()
            marquee.clear()
          }}
        >
          Deselect
          <ContextMenuShortcut>{labelFor(KEYMAP.deselect)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem variant="destructive" disabled={isEmpty} onClick={sch.clear}>
          Clear field
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
      {signalsDialog}
      {isPhone &&
        fieldSlot &&
        createPortal(
          <FieldPanel
            sheet
            open
            onOpenChange={() => {}}
            objects={docObjects}
            problems={problems}
            activeProblem={activeProblem}
            onProblem={(key) => (goToProblem(key), onFieldPicked?.())}
            selected={selectedObjects}
            sim={sim}
            peers={peerSelections}
            query={fieldQuery}
            onQueryChange={onFieldQuery}
            hits={hits}
            hitIndex={hitIndex}
            onStep={stepHit}
            onHit={(i) => (goToHit(i), onFieldPicked?.())}
            onPick={(target, add) => (goTo(target, add), onFieldPicked?.())}
            onHover={setHoverObject}
            onLeave={() => (document.activeElement as HTMLElement | null)?.blur()}
            searchRef={fieldSearch}
          />,
          fieldSlot,
        )}
      {!isPhone && (
        <FieldPanel
          open={fieldShown}
          onOpenChange={showField}
          objects={docObjects}
          problems={problems}
          activeProblem={activeProblem}
          onProblem={goToProblem}
          selected={selectedObjects}
          sim={sim}
          peers={peerSelections}
          query={fieldQuery}
          onQueryChange={onFieldQuery}
          hits={hits}
          hitIndex={hitIndex}
          onStep={stepHit}
          onHit={goToHit}
          onPick={(target, add) => goTo(target, add)}
          onHover={setHoverObject}
          onLeave={() => (document.activeElement as HTMLElement | null)?.blur()}
          searchRef={fieldSearch}
          inspector={fieldDocked && selectedObjectList.length ? inspector : null}
        />
      )}
      {quick && (
        <QuickInsert
          at={quick.client}
          bounds={quick.bounds}
          onPlace={(def, more) => {
            insertAt(def.id, quick.world)
            if (!more) closeQuick()
          }}
          onTake={(def) => {
            onArmedChange?.(def?.id ?? null)
            if (def) closeQuick()
          }}
          onPreview={setQuickPreview}
          onClose={closeQuick}
          onHdlNew={newHdl}
          onHdlImport={onHdlImport}
        />
      )}
      {codeOpen && (
        <React.Suspense fallback={<PanelLoading className="w-160" />}>
          <CodePanel
            ref={codeEditor}
            board={codeBoard}
            boards={boards}
            onPick={(id) => sch.selectObject(id)}
            onFiles={sch.setProject}
            onFirmware={onFirmware}
            onBuild={sch.setBuild}
            onDebug={sch.setDebug}
            debug={debug}
            onClose={() => setCodeOpen(false)}
            projectName={projectName}
          />
        </React.Suspense>
      )}
      {hdlOpen && (
        <React.Suspense fallback={<PanelLoading className="w-155" explorer={false} />}>
          <HdlPanel
            module={hdlOpen}
            placed={sch.doc.objects.filter((o) => o.def === hdlOpen.id).length}
            onChange={sch.setModule}
            onDelete={(id) => {
              sch.removeModule(id)
              setHdlId(null)
            }}
            onClose={() => setHdlId(null)}
          />
        </React.Suspense>
      )}
    </div>
  )
}
