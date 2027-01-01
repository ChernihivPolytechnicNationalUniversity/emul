import { reportError } from "@/lib/telemetry/report"
import { FieldState as FieldCommit } from "@/schematic/field-state"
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
import { DIR, GRID as FIELD_GRID, objectPins, objectRect, resolvePin, snap, unionOf, type FlipAxis, type Point, type Turn } from "@/schematic/geometry"
import type { PinCorner } from "@/schematic/wire-look"
import type { FieldKey } from "@/schematic/fields"
import { veilsOverNames } from "@/components/field/board/board-names"
import { contactLabelsShown } from "@/schematic/detail"
import { fieldDetail } from "./detail"
import { labelsOnTheirWires, wiresAtPins } from "./pin-label"
import { monoAdvanceEm, namesUnderDocked } from "./printed-names"
import { savedTextScale, saveTextScale } from "./text-scale"
import { autoNetColor, semanticNetColor, wireColorVar, AUTO_COLOR_ORDER, DEFAULT_SIGNAL_COLOR, wireColorFor, type WireColorKey } from "@/schematic/wire-colors"
import { MAX_BUSES, partKey, pinKey, type PinRef, type PlacedObject, type Schematic } from "@/schematic/types"
import { defIds, defsQueue, ensureDefs, getDef, getMeta, notifyLibrary, partInitial, pinName, setLibrary } from "@/schematic/registry"
import { newModuleId, TEMPLATES } from "@/schematic/hdl"
import type { HdlLanguage } from "emul-shared/hdl"
import { languageOf } from "emul-shared/hdl"
import type { SourceFile } from "emul-shared/source"
import { bytesToBase64 } from "@/lib/bytes"
import { composing, dispatch, keepsPageInPlace, matches, matchesAny, matchesDigitPlace, ownsKeys, typesAhead } from "@/lib/keys"
import { KEYMAP, historyKey, labelFor, stopUnlessAppCommand } from "@/lib/keymap"
import { addsToSelection, primaryClick } from "@/lib/pointer"
import { useBuilds } from "@/hooks/use-builds"
import { useDebugImages } from "@/hooks/use-debug-images"
import { useEvent } from "@/hooks/use-event"
import { clipboardDefIds, clipboardText, clipFromClipboard, clipboardIsNewer, pasteLanding, useSchematic, type Clip, type FollowedDoc } from "@/schematic/use-schematic"
import { pressedOn, travellingWires } from "@/schematic/wire-edits"
import { CONTACT_OPENED, DRAG_REFUSED, PartDrag, SegmentDrag, TURN_CROWDED, TURN_REFUSED, UNLAID, WIRE_MOVE_REFUSED, WIRES_REFUSED, type Landed } from "@/schematic/rubber-band"
import { DEFAULT_LINE_MODE, DRAW_REFUSED, PASTE_REFUSED, backAlong, cutBack, laysClear, drawEndAt, flipPosture, isRefusal, lineModeTag, nextLineMode, pointerAt, previewOf, startDrawing, withCorner, withLineMode, withoutCorner, type CutBack, type DrawEnd, type Drawing, type DrawRefusal, type LineMode, type MovedRun } from "@/schematic/wire-draw"
import type { Slice } from "@/schematic/history"
import { crossingNear, JUNCTION_REFUSED, NOT_ON_THE_LATTICE } from "@/schematic/junction-tool"
import { dragConflictMarks, refusedStretches } from "@/schematic/conflict-marks"
import { segmentNearest } from "@/schematic/wire-select"
import type { DragFrame, DragPiece } from "@/schematic/wires/drag"
import { pointKey, samePoint } from "@/schematic/wires/segment"
import { announceUpgrade } from "@/hooks/use-projects"
import { contactCheck, designatorRects, footprint, freeSpot, landingOffset, placementCheck, placementClashes, type PlacementScene } from "@/schematic/placement"
import { toast } from "sonner"
import { REROUTE_REFUSED } from "@/schematic/wires/router"
import { DT } from "@/sim/speeds"
import { SimStore } from "@/sim/sim-store"
import { useSimulation } from "@/sim/use-simulation"
import type { BenchMark, UsbLogLine } from "@/sim/loop"
import { analyserChannels } from "@/components/logic/analyser-parts"
import type { Ch341State, MasterOp } from "@/sim/ch341"

/** The USB-I²C/SPI adapter the Bus tab's Send… drives. */
const CH341A_DEF = "usb-i2c-spi-ch341a"
import { boardFromObject, DebugController } from "@/debug/session"
import type { BuildRecord } from "@/debug/sources"
import { graphChannels as channelsOf } from "@/components/graph/channels"
import { clampRound, isOnWire, readTheSame, type ClampOn } from "@/components/graph/clamp"
import { Graph } from "@/components/graph/Graph"
import { useGraph } from "@/components/graph/use-graph"
import { Scope, type ScopeMode } from "@/components/scope/Scope"
import { SCOPE_COLUMNS, TIMEBASES } from "@/components/scope/timebase"
import { TraceStore } from "@/components/scope/trace-store"
import { DEFAULT_SCOPE } from "@/components/scope/scope-options"
import { LogicAnalyser } from "@/components/logic/LogicAnalyser"
import { LOGIC_SPANS, DEFAULT_DECODER, type DecoderConfig } from "@/components/logic/decoder-config"
import { usartOnLine } from "@/sim/usart-line"
import { LogicStore } from "@/components/logic/logic-store"
import { LogicSession } from "@/components/logic/logic-session"
import { Dock, type DockBadge } from "@/components/dock/Dock"
import { useDockLayout } from "@/components/dock/use-dock-layout"
import { DEFAULT_LAYOUT, isVisible, revealBeside, show as showDockTab, toggle, toggleMaximized, type DockTab } from "@/components/dock/dock-layout"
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
import { espChipById } from "@/mcu/esp8266/chip"
import { cabledBoards, DEFAULT_NETWORK, onField, placedApart, provided, type NetDoc } from "@/net/doc"
import { applianceProblems, bluetoothProblems, networkProblems, wifiKey } from "@/components/network/problems"
import type { NetBoard } from "@/components/network/NetworkPanel"
import type { Page } from "@/components/network/page"
import { useNetwork } from "@/net/use-network"
import { withCables } from "@/schematic/ethernet-connector"
import { useComputerPrefs } from "@/components/computer/computer-prefs"
import { PortNamer, serialSources, sourceOnNet, unopenedPorts, type PortFormat, type SerialSource } from "@/components/computer/sources"
import { PanelLoading } from "@/components/code/PanelLoading"
import { Button } from "@/components/ui/button"


/** Monaco is a few megabytes; it loads the first time the code panel opens, not with the page. */
const CodePanel = React.lazy(() => import("@/components/code/CodePanel").then((m) => ({ default: m.CodePanel })))
const BrowserTab = React.lazy(() => import("@/components/network/BrowserTab"))
const MqttTab = React.lazy(() => import("@/components/network/MqttTab"))
const NetworkPanel = React.lazy(() => import("@/components/network/NetworkPanel"))
const HdlPanel = React.lazy(() => import("@/components/hdl/HdlPanel").then((m) => ({ default: m.HdlPanel })))
import { ComponentView } from "./ComponentView"
import { useCanvasPress } from "./canvas-press"
import type { LeadCut } from "./part-frame"
import { turnedLeads } from "./wire-paths"
import { SelectionLayer } from "./SelectionLayer"
import { wirePlates as platesOf, type Axis as PlateAxis } from "./wire-plate"
import { BodyMask } from "./BodyMask"
import { MeasureLayer, type ClampMark } from "./MeasureLayer"
import { NetVoltageLayer } from "./NetVoltageLayer"
import { netVoltages, placeLabels } from "./net-voltages"
import { OperatingPointCard } from "./OperatingPointCard"
import { useOperatingPoint } from "./use-operating-point"
import { DEFAULT_PIN_NUMBERS } from "./package-number"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { PinLayer } from "./PinLayer"
import { FieldReadout, type RunEnds, ProbeReadout, type HoverTarget } from "./Readout"
import { useElementSize } from "@/hooks/use-element-size"
import { ScaleBar } from "./ScaleBar"
import { SimControls } from "./SimControls"
import { FieldCanvas } from "./FieldCanvas"
import { marksBesideTheBand, wireMarks } from "./wire-marks"
import { dotRadius, OPEN_END_CELLS, openEndReach, WIRE_HIT_PX, WIRE_PX, wireCornerRadius } from "./wire-style"
import { exportPng } from "./export-image"
import { BoardPinPlane, lampsNow } from "./board/live-board"
import { useThemeName } from "./field-palette"
import { TextCanvas } from "./TextCanvas"
import { labelArea, labelCanvasFits, SymbolRaster, TextRaster } from "./symbol-raster"
import { OpenEndCue, PendingWireLayer, PinTurnLayer, WireLayer, type ContinueCue, type PendingLook } from "./WireLayer"
import { RubberBandLayer, type RubberLook } from "./rubber-band-layer"
import { GhostLayer, LoadingGhost, PlacementGhost, type Ghost } from "./GhostLayer"
import { MoveDrag, planMove } from "./move-drag"
import { ContactPreview } from "./contact-preview"
import { contactsAfterMove } from "@/schematic/contacts"
import type { Patch } from "@/schematic/boards/controls"
import { capsFit, coveredPins, POST_COVERED, POST_TAKEN, type EditRefusal } from "@/schematic/covered-posts"
import { WireFlow } from "./wire-flow"
import { ZoomControls } from "./ZoomControls"
import { useMeasure, PROBE_ID, type Picking, type ProbePoint } from "./use-measure"
import { useSelection, type Rect } from "./use-selection"
import { useViewport } from "./use-viewport"
import { FieldPanel, FieldToggle, type FieldTarget, type PeerSelection } from "@/components/explorer/FieldPanel"
import { fieldEntries, searchField, type FieldHit } from "@/components/explorer/field-index"
import { checkProblems, runtimeProblems, sortProblems, staticProblems, type ProblemAction } from "@/components/explorer/problems"
import { useIsMobile } from "@/hooks/use-mobile"
import { paletteModeOf, useSizeClass } from "@/hooks/use-size-class"
import { useSampled } from "@/hooks/use-sampled"
import { pressesKey, toolSpec, type ToolId } from "@/lib/tools"
import { FieldToolbar, ToolHint } from "./FieldToolbar"
import { TOOLBAR_CLEARANCE } from "./use-viewport"
import { ShortcutsDialog } from "./ShortcutsDialog"
import { track } from "@/lib/analytics"
import { useBenchTelemetry } from "@/lib/telemetry/use-bench-telemetry"

type FieldTool = Exclude<ToolId, "part" | "probe">

/** How long the bench waits for a tab opened for it to take its room, before it stops watching for it. */
const OPEN_SETTLES_MS = 3000

/** While a click on the field adds a curve to the graph. */
const PICK_HINT = {
  voltage: "Click pins and wires to add their voltages to the graph · Esc stops",
  current: "Click a pin for the current into its part, a wire for the current along it · Esc stops",
}

/** 1 cell = 2.54 mm (0.1"), the standard header pitch, so pins land on grid nodes. */
const GRID = FIELD_GRID
/** Everything the app menu drives on the field. */
export type DotFieldHandle = {
  /** Place a component of the given definition id at the center of the current view. */
  addAtCenter: (defId: string) => void
  /** Replace the schematic and bring it into view. */
  load: (doc: Schematic) => void
  settled: () => Promise<void>
  follow: (take: (now: FollowedDoc) => FollowedDoc) => void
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
  rotate: (turn: Turn) => void
  flip: (axis: FlipAxis) => void
  zoomIn: () => void
  zoomOut: () => void
  resetView: () => void
  toggleRun: () => void
  /** `auto` when no one pressed anything: an example that starts by itself. */
  restart: (how?: { auto: boolean }) => void
  /** Where the bench came from, for telemetry: an example's id, or "project". */
  cameFrom: (from: string) => void
  setSpeed: (speed: number) => void
  setTextScale: (scale: number) => void
  togglePinNumbers: () => void
  toggleProbe: () => void
  toggleScope: () => void
  toggleLogic: () => void
  /** The Graph tab: the circuit calculated from power-on, or at rest over one of its settings. */
  toggleGraph: () => void
  /** The DC operating point over the field: every net's voltage with the circuit at rest. */
  toggleOperatingPoint: () => void
  openTab: (tab: DockTab) => void
  /** The Computer tab: the PC's serial ports. */
  toggleComputer: () => void
  /** The Bus tab: the watched buses' transactions. */
  toggleBus: () => void
  /** The dock's tabs, split, height and ratio back to how they started. */
  resetDock: () => void
  toggleCode: () => void
  showShortcuts: () => void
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
  showPinNumbers: boolean
  probing: boolean
  benchHidden: boolean
  dockMaximized: boolean
  dockOpen: boolean
  scope: boolean
  logic: boolean
  bus: boolean
  graph: boolean
  operatingPoint: boolean
  computer: boolean
  code: boolean
}

type DotFieldProps = Omit<React.ComponentProps<typeof ContextMenuTrigger>, "ref" | "onChange"> & {
  ref?: React.Ref<DotFieldHandle>
  grid?: number
  onSelectionChange?: (rect: Rect | null) => void
  /** Called whenever the schematic document changes. */
  onChange?: (doc: Schematic, origin: object | null) => void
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
  projectId?: string
  live?: boolean
  projectName?: string
  belowBanner?: boolean
  paletteToggle?: boolean
  toolSlot?: HTMLElement | null
}

/** A point on screen, px from the window's corner: an event's clientX and clientY. */
type ScreenPoint = { x: number; y: number }

const EMPTY_IDS: ReadonlySet<string> = new Set()
const OPEN_END_SHARE = 3
const NO_CORNERS: readonly PinCorner[] = []
const NO_MOVED: readonly MovedRun[] = []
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
const DOUBLE_CLICK_MS = 500
/** Round a bench just opened on a phone held upright, whose width is the first to run out. */
const PHONE_MARGIN_PX = 16
const CANVAS_PRESS_REACH_CELLS = 24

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

const keyRef = (key: string): PinRef => ({ object: key.slice(0, key.indexOf(":")), pin: key.slice(key.indexOf(":") + 1) })

type Pending = { d: Drawing; mode: "drag" | "click"; target: DrawEnd | null; moved: boolean }

const steppedBack = (held: Pending): Pending | null => (held.d.corners.length ? { ...held, d: withoutCorner(held.d) } : null)


export function DotField({ ref, className, grid = GRID, onSelectionChange, onChange, onStateChange, onPointerWorld, onMovePreview, onWirePreview, ghosts, armed = null, onArmedChange, onPlaced, onHdlImport, peerSelections = NO_PEERS, onSelectionShare, fieldSlot = null, onFieldPicked, onProblemCount, projectName, projectId, live: isLiveRoom = false, belowBanner = false, paletteToggle = false, toolSlot = null, children, ...props }: DotFieldProps) {
  const { live, containerRef, contentRef, overlayRef, scale, view, worldPerPixel, panning, spaceHeld, zoomIn, zoomOut, reset, fitTo, reveal, show, toWorld, isPanStart, startPan, movePan, endPan, setOnPinchStart } = useViewport(grid, undefined, toolSlot ? 0 : TOOLBAR_CLEARANCE)
  const marquee = useSelection(toWorld, worldPerPixel)
  const { boxRef: marqueeRef } = marquee
  const sch = useSchematic(grid)
  setLibrary(sch.doc.library)
  React.useEffect(() => notifyLibrary(), [sch.doc.library])
  const [hdlId, setHdlId] = React.useState<string | null>(null)
  const hdlOpen = sch.doc.library?.find((m) => m.id === hdlId) ?? null
  const measure = useMeasure()
  /** A click on a pin or a wire reads it, for the probe or for the graph. */
  const probing = measure.active || measure.picking !== null
  const [simRunning, setSimRunning] = React.useState(false)
  // Simulated seconds per real second; 1 is real time.
  const [speed, setSpeed] = React.useState(1)
  const [showPinNumbers, setShowPinNumbers] = React.useState(DEFAULT_PIN_NUMBERS)
  const [textScale, setTextScale] = React.useState(savedTextScale)
  React.useEffect(() => void saveTextScale(textScale), [textScale])

  const isPhone = useIsMobile()
  const sizeClass = useSizeClass()
  /** The explorer is a tab of the palette's sheet; on any other screen, a phone on its side too, a panel of its own. */
  const fieldInSheet = paletteModeOf(sizeClass) === "bottom-sheet"
  // --- the dock: Computer, Logic, Scope as tabs, one pane or two ---------------
  const [dock, setDock] = useDockLayout()
  const [visited, setVisited] = React.useState("")
  const [keptPage, setKeptPage] = React.useState<Page | null>(null)
  const visit = React.useCallback((page: Page) => {
    setVisited(page.url)
    setKeptPage(page)
  }, [])
  const [browseFrom, setBrowseFrom] = React.useState<string | null>(null)
  const benchHidden = dock.maximized && isVisible(dock, "network")
  const toggleTab = React.useCallback((tab: DockTab) => setDock((l) => toggle(l, tab)), [setDock])
  const showTab = React.useCallback((tab: DockTab) => setDock((l) => showDockTab(l, tab)), [setDock])
  const browse = React.useCallback(
    (from: string, address: string) => {
      setBrowseFrom(from)
      setVisited(address && `http://${address}/`)
      setKeptPage(null)
      showTab("browser")
    },
    [showTab],
  )

  // --- oscilloscope -----------------------------------------------------------
  // Samples are collected only while the scope is on screen.
  const scopeOpen = isVisible(dock, "scope")
  const [scopeWindow, setScopeWindow] = React.useState<number>(TIMEBASES[4])
  const [scopeMode, setScopeMode] = React.useState<ScopeMode>("sweep")
  const [scopeOptions, setScopeOptions] = React.useState(DEFAULT_SCOPE)
  const [trace] = React.useState(() => new TraceStore())
  const onTrace = React.useCallback<NonNullable<Parameters<typeof useSimulation>[3]>["onTrace"] & object>(
    (chunk, probes) => {
      trace.push(chunk, probes)
    },
    [trace],
  )
  // Samples are only collected while the scope is open; the bucket follows the timebase.
  const traceBucket = scopeOpen ? Math.max(DT, scopeWindow / SCOPE_COLUMNS) : 0

  // --- logic analyser ----------------------------------------------------------
  const logicOpen = isVisible(dock, "logic")
  const [tool, setTool] = React.useState<FieldTool>("select")
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false)
  const toggleProbe = useEvent(() => {
    setTool("select")
    measure.toggle()
  })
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
  const { wiring } = sch
  const nets = wiring.nets
  const [fieldState] = React.useState(() => new FieldCommit())
  const committedField = React.useMemo(() => fieldState.commit(sch.doc, wiring), [fieldState, sch.doc, wiring])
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
  const onLogic = React.useCallback<NonNullable<Parameters<typeof useSimulation>[3]>["onLogic"] & object>(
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
  const onSerial = React.useCallback<NonNullable<Parameters<typeof useSimulation>[3]>["onSerial"] & object>(
    (delta) => {
      serial.push(delta)
      setSerialVersion(serial.version)
    },
    [serial],
  )
  const [hidStore] = React.useState(() => new HidStore())
  const [hidVersion, setHidVersion] = React.useState(0)
  const onHid = React.useCallback<NonNullable<Parameters<typeof useSimulation>[3]>["onHid"] & object>(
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
  const [pending, setPending] = React.useState<Pending | null>(null)
  const canUndo = pending !== null || sch.canUndo
  const canRedo = pending === null && sch.canRedo
  /** The board whose code the panel shows: the last one selected, kept while other things are picked. */
  const [codeBoardId, setCodeBoardId] = React.useState<string | null>(null)
  const boards = React.useMemo(() => sch.doc.objects.filter((o) => getDef(o.def)?.chip), [sch.doc.objects])
  const selectedBoard = boards.findLast((o) => sch.selectedObjects.has(o.id))
  if (selectedBoard && selectedBoard.id !== codeBoardId) setCodeBoardId(selectedBoard.id)
  // The one board on the schematic needs no picking.
  const codeBoard = boards.find((o) => o.id === codeBoardId) ?? (boards.length === 1 ? boards[0]! : null)
  // An image goes onto the board with what it was built from, which the debugger reads (nothing
  // for one from elsewhere, whose sources the debugger then asks for).
  const onFirmware = useEvent((id: string, name: string, bytes: Uint8Array, build?: BuildRecord, debugFrom: string = "") => {
    const obj = sch.doc.objects.find((o) => o.id === id)
    const def = obj && getDef(obj.def)
    const boot = def?.mcuProgramBoot
    if (!bytes.length) {
      toast.error(`${obj?.props?.ref || def?.name} not programmed`, { description: `${name} is empty. The board keeps the program it had.` })
      return false
    }
    if (def && boot && !(sch.doc.parts[partKey(id, boot)] ?? partInitial(def, boot)).on) {
      toast.error(`${obj.props?.ref || getDef(obj.def)?.name} not programmed`, {
        description: "Flashing goes through the ST bootloader. Set BOOT to SYSTEM and compile again.",
      })
      return false
    }
    sch.setProps(id, { firmware: name, firmwareData: bytesToBase64(bytes), firmwareBuild: build ? JSON.stringify(build) : "", firmwareDebug: debugFrom })
    if (!build) track("firmware-load", { ext: name.split(".").pop()?.toLowerCase() ?? "", chip: def?.chip ?? "" })
    return true
  })

  const builds = useBuilds(projectId, isLiveRoom, boards, onFirmware)
  const debugImages = useDebugImages(boards, codeOpen, builds.ours, sch.attachImage)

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
  const startedByItself = React.useRef(false)
  const benchFrom = React.useRef("project")
  const wasRunning = React.useRef(false)
  React.useEffect(() => {
    if (simRunning && !wasRunning.current) {
      const chips = [...new Set(boards.map((o) => getDef(o.def)?.chip).filter(Boolean))].sort().join(",")
      track("sim-start", { chips: chips || "none", auto: startedByItself.current })
    }
    wasRunning.current = simRunning
  }, [simRunning, boards])

  // A logic analyser on the bench (B-analyser): plugged in, its wired channels are the PC's Logic channels.
  const schParts = sch.doc.parts
  const analysers = React.useMemo(
    () => analyserChannels({ objects: docObjects, nets, defOf: (o) => getDef(o.def), partState: (o, part) => schParts[partKey(o.id, part)] ?? partInitial(getDef(o.def)!, part) }),
    [docObjects, nets, schParts],
  )
  // The scope's probes, each watched bus's on its lines and each analyser channel (read against ground, recorded exactly).
  const simProbes = React.useMemo(() => (buses.length || analysers.length ? [...measure.probes, ...analysers.map((c) => c.probe), ...busProbes(buses)] : measure.probes), [measure.probes, buses, analysers])
  const onSecond = useBenchTelemetry(
    simRunning,
    {
      from: () => benchFrom.current,
      chips: [...new Set(boards.map((o) => getDef(o.def)?.chip).filter(Boolean))].sort().join(","),
      parts: docObjects.length,
      wires: sch.doc.wires.length,
      speed,
      scope: scopeOpen,
      logic: logicOpen,
      code: codeOpen,
      defOf: (object) => docObjects.find((o) => o.id === object)?.def,
    },
    () => {
      const auto = startedByItself.current
      startedByItself.current = false
      return auto
    },
  )
  const netBoards = React.useMemo<NetBoard[]>(
    () =>
      docObjects.flatMap((o) => {
        const def = getDef(o.def)
        const chip = espChipById(def?.chip ?? "")
        const wired = !!def?.ethernet
        return def?.radios || wired ? [{ id: o.id, ref: o.props?.ref, name: [o.props?.ref, def?.name].filter(Boolean).join(" · "), flash: chip?.flash, wired, radios: def?.radios ?? [] }] : []
      }),
    [docObjects],
  )
  const wirelessBoards = React.useMemo(() => netBoards.filter((b) => !b.wired), [netBoards])
  const objectIds = React.useMemo(() => new Set(docObjects.map((o) => o.id)), [docObjects])
  const netDoc = React.useMemo(() => onField(sch.doc.network ?? DEFAULT_NETWORK, objectIds), [sch.doc.network, objectIds])
  const setNetwork = useEvent((fn: (net: NetDoc) => NetDoc, merge?: string) => sch.setNetwork((net) => fn(onField(net, objectIds)), merge))
  const drawnParts = React.useMemo(() => withCables(schParts, docObjects, cabledBoards(netDoc), getDef), [schParts, docObjects, netDoc])
  const needsNetwork = !!sch.doc.network || netBoards.length > 0 || isVisible(dock, "network") || isVisible(dock, "browser") || isVisible(dock, "mqtt")
  const { network, bluetooth, pan, appliances, air, version: networkVersion, resetNetwork } = useNetwork(netDoc, needsNetwork, simRunning)
  const [networkBench, setNetworkBench] = React.useState(sch.bench)
  if (networkBench !== sch.bench) {
    setNetworkBench(sch.bench)
    resetNetwork()
    setVisited("")
    setKeptPage(null)
    setBrowseFrom(null)
  }
  const [computerPrefs, setComputerPrefs] = useComputerPrefs()
  const { sim, heldPins, restart, started, sendSerial, sendSerialBytes, sendBreak, partCommand, setPortFormat, setPortLines, resetPort, hidOutput, setHidLocks, debug: debugApi } = useSimulation(sch.doc, committedField.circuit, simRunning && (!netBoards.length || !!network), {
    speed,
    autoOpen: computerPrefs.autoOpen,
    dtrOnOpen: computerPrefs.dtrOnOpen,
    air,
    probes: simProbes,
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
    onSecond,
  })
  React.useLayoutEffect(() => debug.attach(debugApi), [debug, debugApi])
  const graph = useGraph({ circuit: committedField.circuit, parts: schParts }, heldPins)
  const atRest = useOperatingPoint(graph.bench, sim, simProbes, heldPins)
  /** The bench as the field shows it: as it runs or was paused, or at its operating point. */
  const { shown } = atRest
  const [simStore] = React.useState(() => new SimStore())
  React.useLayoutEffect(() => simStore.push(shown), [simStore, shown])
  const { show: showAtRest, hide: hideAtRest } = atRest
  React.useEffect(() => {
    if (simRunning) hideAtRest()
  }, [simRunning, hideAtRest])
  const toggleAtRest = useEvent(() => {
    if (atRest.open) return hideAtRest()
    if (!docObjects.length) return
    setSimRunning(false)
    showAtRest()
  })
  React.useEffect(() => {
    if (!sim.live) network?.unplugBoards()
  }, [sim.live, network])
  const provideNetwork = useEvent((board: string) => {
    if (!network) return
    const wanted = network.wantedBy(board)
    if (wanted) setNetwork((net) => (wanted.board ? placedApart(net, board, wanted.board) : provided(net, wanted, network.busyRouters(), crypto.randomUUID())))
  })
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
  const coveredKeys = React.useMemo(() => coveredPins(sch.doc).join("\n"), [sch.doc])
  const covered = React.useMemo<ReadonlySet<string>>(() => new Set(coveredKeys ? coveredKeys.split("\n") : []), [coveredKeys])
  const index = committedField.index
  const wireById = wiring.segmentsById
  const runById = wiring.runById
  const selectedRuns = React.useMemo(() => {
    const ids = new Set<string>()
    for (const id of sch.selectedWires) {
      const run = wiring.runBySegment.get(id)
      if (run) ids.add(run.id)
    }
    return ids
  }, [sch.selectedWires, wiring.runBySegment])

  const visible = React.useMemo(() => view.w > 0 ? committedField.visible(view) : { objects: docObjects, routes: wiring.routes }, [committedField, view, docObjects, wiring])
  const visibleObjects: readonly PlacedObject[] = visible.objects
  const visibleRoutes = visible.routes
  const detail = React.useMemo(() => fieldDetail(grid, scale, visibleObjects.length, textScale), [grid, scale, visibleObjects, textScale])
  const sheetText = React.useMemo(() => ({ boost: detail.textBoost, pinSize: detail.pinLabelSize }), [detail.textBoost, detail.pinLabelSize])
  const bareLabels = React.useMemo(() => {
    const wiresAt = wiresAtPins(wiring.routes)
    const wired = new Set<PlacedObject>()
    for (const { pts } of wiring.routes)
      for (const end of [pts[0], pts[pts.length - 1]])
        for (const pin of wiring.index.at(end)) {
          const object = wiring.index.objects.get(pin.key.slice(0, pin.key.indexOf(":")))
          if (object) wired.add(object)
        }
    const bare = new Map([...wired].map((object) => [object, labelsOnTheirWires(object, detail.pinLabelSize, monoAdvanceEm(), grid, wiresAt)]))
    return (object: PlacedObject) => bare.get(object) ?? EMPTY_IDS
  }, [wiring, detail.pinLabelSize, grid])

  const boardNamesShown = contactLabelsShown(detail.cellPx)
  const nameVeils = React.useMemo(() => (boardNamesShown ? veilsOverNames(visibleObjects, visibleRoutes, grid) : undefined), [boardNamesShown, visibleObjects, visibleRoutes, grid])

  const dragLayerRef = React.useRef<HTMLDivElement>(null)
  const [lifted, setLifted] = React.useState<ReadonlySet<string>>(() => new Set())
  const [banded, setBanded] = React.useState<ReadonlySet<string>>(() => new Set())
  const liftedObjects = React.useMemo(() => (lifted.size ? visibleObjects.filter((o) => lifted.has(o.id)) : []), [visibleObjects, lifted])
  const staticObjects = React.useMemo(() => (lifted.size ? visibleObjects.filter((o) => !lifted.has(o.id)) : visibleObjects), [visibleObjects, lifted])
  const liftedWires = React.useMemo(() => {
    if (!lifted.size) return new Set<string>()
    const ids = new Set<string>()
    for (const id of travellingWires(sch.doc, lifted, wiring)) {
      const run = wiring.runBySegment.get(id)
      if (run) ids.add(run.id)
    }
    return ids
  }, [sch.doc, wiring, lifted])
  const liftedRoutes = React.useMemo(() => (liftedWires.size ? visibleRoutes.filter((r) => liftedWires.has(r.id)) : []), [visibleRoutes, liftedWires])
  const bandRuns = React.useMemo(() => {
    const ids = new Set<string>()
    for (const id of banded) {
      const run = wiring.runBySegment.get(id)
      if (run) ids.add(run.id)
    }
    return ids
  }, [banded, wiring])
  const staticRoutes = React.useMemo(() => (liftedWires.size || bandRuns.size ? visibleRoutes.filter((r) => !liftedWires.has(r.id) && !bandRuns.has(r.id)) : visibleRoutes), [visibleRoutes, liftedWires, bandRuns])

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
  const autoColor = committedField.autoColor
  const colorOf = React.useCallback(
    (runId: string): WireColorKey => {
      const chosen = runById.get(runId)?.segments[0].color
      if (chosen) return chosen
      const net = nets.netOfWire(runId)
      return (net === undefined ? undefined : autoColor.get(net)) ?? DEFAULT_SIGNAL_COLOR
    },
    [runById, nets, autoColor],
  )
  const bandPoints = React.useMemo(() => {
    const points = new Set<string>()
    for (const id of bandRuns) for (const p of runById.get(id)?.points ?? []) points.add(`${p.x},${p.y}`)
    return points
  }, [bandRuns, runById])
  const staticMarks = React.useMemo(() => marksBesideTheBand(wireMarks(staticRoutes, wiring.dots, wiring.dangling, wiring.corners, colorOf, true), bandPoints), [staticRoutes, wiring.dots, wiring.dangling, wiring.corners, colorOf, bandPoints])
  const liftedMarks = React.useMemo(() => wireMarks(liftedRoutes, wiring.dots, wiring.dangling, wiring.corners, colorOf, false), [liftedRoutes, wiring.dots, wiring.dangling, wiring.corners, colorOf])
  const pinNetColor = React.useCallback(
    (key: string) => {
      const net = nets.netOfPin(key)
      const wire = net && nets.wiresOf(net)[0]
      return wire ? wireColorVar(colorOf(wire)) : undefined
    },
    [nets, colorOf],
  )
  const [hovered, setHovered] = React.useState<{ readonly wire: string; readonly on: Schematic } | null>(null)
  const hoveredWire = hovered?.on === sch.doc ? hovered.wire : null
  const setHoveredWire = (wire: string | null) => setHovered(wire === null ? null : { wire, on: sch.doc })
  const hoveredNet = hoveredWire === null ? null : (nets.netOfWire(hoveredWire) ?? null)
  const [flow] = React.useState(() => new WireFlow())
  React.useEffect(() => () => flow.dispose(), [flow])
  React.useEffect(() => {
    flow.push(shown.wireCurrentAbs, shown.wirePhase, shown.live, shown.paused)
  }, [flow, shown])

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
  const scene = useEvent((): PlacementScene => ({ objects: docObjects, routes: wiring.routes, grid }))
  const revealPlaced = (objects: readonly PlacedObject[], dx: number, dy: number) => {
    const landed = objects.map((o) => ({ ...o, x: o.x + dx, y: o.y + dy }))
    if (landed.length) reveal(unionOf(landed.flatMap((o) => [objectRect(o, grid), ...designatorRects(o, grid)])), CLEAR_OF_CONTROLS_PX)
  }
  /** A part's file failed to load (the network dropped): say so, nothing is placed. */
  const cannotLoad = useEvent((e: unknown) => {
    reportError("part-load", e)
    toast.error("Cannot load the part", { description: `${(e as Error)?.message ?? e}. Check the connection and try again.` })
  })
  /** Documents, merges and pastes go in in the order they came, each once its parts have loaded. */
  const queued = React.useRef(0)
  const inTurn = React.useMemo(() => defsQueue((e) => cannotLoad(e)), [cannotLoad])
  const inOrder = React.useCallback(
    (ids: Iterable<string>, run: () => void) => {
      queued.current++
      inTurn(ids, run)
    },
    [inTurn],
  )
  const [onceShown, setOnceShown] = React.useState<(() => void)[]>([])
  const everythingShown = React.useCallback(
    () => new Promise<void>((resolve) => inTurn([], () => setOnceShown((waiting) => [...waiting, resolve]))),
    [inTurn],
  )
  const settled = React.useCallback(async () => {
    for (let last = -1; last !== queued.current; ) {
      last = queued.current
      await everythingShown()
    }
  }, [everythingShown])
  const refuseEdit = ({ refused }: EditRefusal, otherwise: typeof POST_COVERED) => {
    const text = refused === "covered" ? POST_COVERED : otherwise
    toast.error(text.title, { description: text.why })
  }
  const pasteFree = useEvent((saved: Clip, dx: number, dy: number) =>
    inOrder(defIds(saved), () => {
      const shifted = (clip: Clip, at: Point) => clip.wires.map((s) => ({ a: { x: s.a.x + at.x, y: s.a.y + at.y }, b: { x: s.b.x + at.x, y: s.b.y + at.y } }))
      const { clip: c, at, clear } = pasteLanding(scene(), saved, { x: dx, y: dy }, (clip, at) => laysClear(wiring, shifted(clip, at), sch.doc))
      if (!clear) {
        toast.error(PASTE_REFUSED.title, { description: PASTE_REFUSED.why })
        return
      }
      if (!pasteClip(c, at.x, at.y, (refusal) => refuseEdit(refusal, PASTE_REFUSED))) return
      revealPlaced(c.objects, snap(at.x, grid), snap(at.y, grid))
    }),
  )
  const addFree = useEvent((defId: string, center: Point) => {
    const def = getDef(defId)
    if (!def) return sch.add(defId, center)
    const probe: PlacedObject = { id: "placing", def: defId, x: snap(center.x - (def.width * grid) / 2, grid), y: snap(center.y - (def.height * grid) / 2, grid) }
    const at = freeSpot(scene(), [probe])
    const added = sch.add(defId, { x: center.x + at.x, y: center.y + at.y }, { onRefused: (refusal) => refuseEdit(refusal, DRAG_REFUSED) })
    if (added) revealPlaced([added], 0, 0)
    return added
  })
  const [arriving, setArriving] = React.useState<readonly { key: string; defId: string; at: Point }[]>([])
  const whenLoaded = useEvent((defId: string, at: Point, run: () => void) => {
    if (getDef(defId)) return inOrder([defId], run)
    const key = crypto.randomUUID()
    setArriving((list) => [...list, { key, defId, at }])
    inOrder([defId], run)
    inTurn([], () => setArriving((list) => list.filter((a) => a.key !== key)))
  })
  /** Place a part in the first free spot near a point, once its file has loaded. */
  const addFreeLoaded = useEvent((defId: string, center: Point, then?: () => void) =>
    whenLoaded(defId, center, () => {
      if (addFree(defId, center)) then?.()
    }),
  )
  // Stable for the menu's handle, which is built once.
  const placed = useEvent((defId: string) => onPlaced?.(defId))
  /** The armed part where the pointer is: the spot is the student's, nothing is nudged. */
  const placeArmed = useEvent((e: React.PointerEvent, defId: string) => {
    const at = toWorld(e.clientX, e.clientY)
    const more = e.shiftKey
    const suppressSplice = e.altKey
    if (!more) onArmedChange?.(null)
    lastPress.current = null
    whenLoaded(defId, at, () => {
      const added = sch.add(defId, at, { suppressSplice, onRefused: (refusal) => refuseEdit(refusal, DRAG_REFUSED) })
      if (!added) return
      sch.selectObject(added.id)
      placed(defId)
    })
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
    const text = clipboardText(c)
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
    if (sch.doc !== initialDoc.current) onChange?.(sch.doc, sch.origin)
  }, [sch.doc, sch.origin, onChange])
  React.useEffect(() => {
    if (!onceShown.length) return
    for (const resolve of onceShown) resolve()
    setOnceShown((waiting) => waiting.filter((resolve) => !onceShown.includes(resolve)))
  }, [onceShown])
  React.useEffect(
    () =>
      onStateChange?.({
        hasSelection,
        hasObjects,
        isEmpty,
        canUndo,
        canRedo,
        canPaste: clip !== null,
        running: simRunning,
        started,
        speed,
        textScale,
        showPinNumbers,
        probing: measure.active,
        benchHidden,
        dockMaximized: dock.maximized,
        dockOpen: dock.open,
        scope: scopeOpen,
        logic: logicOpen,
        bus: isVisible(dock, "bus"),
        graph: isVisible(dock, "graph"),
        operatingPoint: atRest.open,
        computer: isVisible(dock, "computer"),
        code: codeOpen,
      }),
    [onStateChange, hasSelection, hasObjects, isEmpty, canUndo, canRedo, clip, simRunning, started, speed, textScale, showPinNumbers, measure.active, benchHidden, scopeOpen, logicOpen, dock, codeOpen, atRest.open],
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
    whenLoaded(defId, at, () => {
      const added = addFree(defId, at)
      if (!added) return
      sch.selectObject(added.id)
      placed(defId)
    }),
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
    return exportPng({ host, theme, terminals: { connected: nets.connected, contacts: nets.contacts, covered, netColor: pinNetColor }, objects: docObjects, routes: wiring.routes, grid, colorOf, symbols: symbolRaster, texts: textRaster, textScale, showPinNumbers, marks: wireMarks(wiring.routes, wiring.dots, wiring.dangling, wiring.corners, colorOf, true), live: { parts: drawnParts, lampsOf: (id) => lampsNow(simStore, id) } })
  })

  const [unlaid, setUnlaid] = React.useState<{ at: readonly Point[]; edits: number } | null>(null)
  const reportLanding = useEvent((landed: Landed, gesture: "drop" | "turn" | "wire" = "drop") => {
    if (landed.refused) {
      const text = landed.crowded ? TURN_CROWDED : landed.refused.some((c) => c.reason === "covered") ? POST_COVERED : landed.refused.length ? { drop: DRAG_REFUSED, turn: TURN_REFUSED, wire: WIRE_MOVE_REFUSED }[gesture] : WIRES_REFUSED
      toast.error(text.title, { description: text.why })
    }
    if (!landed.unlaid.length) return
    for (const kept of [true, false]) {
      const some = landed.unlaid.filter((u) => u.kept === kept)
      if (!some.length) continue
      const names = some.map((u) => (u.pin ? pinName(landed.doc.objects, keyRef(u.pin)) : "a wire"))
      const text = kept ? UNLAID : CONTACT_OPENED
      toast.warning(`${names.join(", ")}: ${text.title}`, { description: text.why })
    }
    setUnlaid({ at: landed.unlaid.map((u) => u.at), edits: sch.edits + 1 })
  })

  const turn = useEvent((direction: Turn, alone = false) => {
    const landed = alone ? sch.rotateAlone(sch.selectedObjects, direction) : sch.rotate(sch.selectedObjects, direction, index, sch.selectedWires)
    if (landed) reportLanding(landed, "turn")
  })
  const mirror = useEvent((axis: FlipAxis, alone = false) => {
    const landed = alone ? sch.flipAlone(sch.selectedObjects, axis) : sch.flip(sch.selectedObjects, axis, index, sch.selectedWires)
    if (landed) reportLanding(landed, "turn")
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

  const unseen = (slice: Slice): string | null => {
    if (slice === "network") return isVisible(dock, "network") || isVisible(dock, "mqtt") ? null : "the network"
    if (slice === "buses") return isVisible(dock, "bus") ? null : "the watched buses"
    if (slice === "project" || slice === "build" || slice === "debug") return codeOpen ? null : "the code"
    if (slice === "library") return hdlOpen ? null : "the HDL modules"
    return benchHidden ? "the bench" : null
  }
  const stepped = (way: "Undone" | "Redone", slice: Slice | null, step: () => void) => {
    if (!slice) return
    step()
    const where = unseen(slice)
    if (where) toast(`${way}: a change in ${where}`, { id: "history" })
  }
  const undo = useEvent(() => pending ? setPending(steppedBack(pending)) : stepped("Undone", sch.undoes, sch.undo))
  const redo = useEvent(() => !pending && stepped("Redone", sch.redoes, sch.redo))
  const onHistoryKey = useEvent((e: KeyboardEvent) => {
    const way = composing(e) ? null : historyKey(e)
    if (!way) return
    e.preventDefault()
    e.stopImmediatePropagation()
    if (way === "undo") undo()
    else redo()
  })
  React.useEffect(() => {
    window.addEventListener("keydown", onHistoryKey, true)
    return () => window.removeEventListener("keydown", onHistoryKey, true)
  }, [onHistoryKey])

  /** The explorer's commands, made further down: the menu reaches them through here. */
  const explorerKeys = React.useRef<(Pick<DotFieldHandle, "fitAll" | "zoomToSelection" | "find" | "nextProblem"> & { previousProblem: () => void }) | null>(null)
  const { load } = sch
  const { clear: clearGraph } = graph
  /** The same bench come back from another tab keeps its probes and clamps; on another one a wire could lie where one of them was. */
  const dropProbes = useEvent((next: Schematic) => {
    const here = new Set(sch.doc.objects.map((o) => o.id))
    if (!next.objects.some((o) => here.has(o.id))) measure.releaseAll()
  })
  const dropBenchLogs = useEvent(() => {
    busSession.reset()
    serial.clear()
    hidStore.clearAll()
    usbLog.clear()
    setBusVersion(busSession.version)
    setSerialVersion(serial.version)
    setHidVersion(hidStore.version)
    setUsbLogVersion(usbLog.version)
  })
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
          clearGraph()
          hideAtRest()
          // Another bench: its buses come with it (B1), and the logs of this one mean nothing there.
          dropBenchLogs()
          dropProbes(next)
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
          }, fieldInSheet ? PHONE_MARGIN_PX : undefined)
        }),
      follow: (take) => inTurn([], () => sch.follow(take)),
      settled,
      doc: () => sch.doc,
      exportPng: exportImage,
      clear: () => {
        setSimRunning(false)
        restart()
        trace.clear()
        logic.clear()
        clearGraph()
        hideAtRest()
        dropBenchLogs()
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
      rotate: (direction) => turn(direction),
      flip: (axis) => mirror(axis),
      zoomIn,
      zoomOut,
      resetView: reset,
      toggleRun: () => setSimRunning((r) => !r),
      restart: (how) => {
        startedByItself.current = how?.auto === true && !wasRunning.current
        restartBench()
      },
      cameFrom: (from) => (benchFrom.current = from),
      setSpeed,
      setTextScale,
      togglePinNumbers: () => setShowPinNumbers(on => !on),
      toggleProbe,
      toggleScope: () => toggleTab("scope"),
      toggleLogic: () => toggleTab("logic"),
      openTab: (tab) => {
        const el = containerRef.current
        showTab(tab)
        if (!el) return
        const before = el.clientHeight
        const seen = new ResizeObserver(() => {
          if (el.clientHeight === before) return
          seen.disconnect()
          requestAnimationFrame(() => explorerKeys.current?.fitAll())
        })
        seen.observe(el)
        setTimeout(() => seen.disconnect(), OPEN_SETTLES_MS)
      },
      toggleBus: () => toggleTab("bus"),
      toggleGraph: () => toggleTab("graph"),
      toggleOperatingPoint: toggleAtRest,
      toggleComputer: () => toggleTab("computer"),
      resetDock: () => setDock((l) => ({ ...DEFAULT_LAYOUT, open: l.open, active: [l.active[0], null] })),
      toggleCode: () => setCodeOpen((o) => !o),
      showShortcuts: () => setShortcutsOpen(true),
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
    [addFreeLoaded, inOrder, inTurn, settled, placed, load, viewCenter, fitTo, fieldInSheet, grid, sch, undo, redo, cut, copy, paste, duplicate, zoomIn, zoomOut, reset, restart, restartBench, trace, logic, clearGraph, hideAtRest, toggleAtRest, toggleProbe, exportImage, newHdl, dropBenchLogs, dropProbes, toggleTab, setDock, turn, mirror],
  )

  // --- moving objects -------------------------------------------------------
  const [drag] = React.useState(() => new MoveDrag())
  React.useEffect(() => () => void drag.clearAndFinish(), [drag])

  const liftedRunsOf = (moving: ReadonlySet<string>) => {
    const ids = new Set<string>()
    for (const id of travellingWires(sch.doc, moving, wiring)) {
      const run = wiring.runBySegment.get(id)
      if (run) ids.add(run.id)
    }
    return ids
  }
  const bandDotRadius = useEvent(() => dotRadius(grid, WIRE_PX))
  const bandPixel = useEvent(() => 1 / scale)
  const rubberLook = useEvent((): RubberLook => ({
    runOf: (segment) => wiring.runBySegment.get(segment),
    colorOfRun: colorOf,
    colorOfNet: (net) => {
      const run = nets.wiresOf(net)[0]
      return run ? colorOf(run) : DEFAULT_SIGNAL_COLOR
    },
    sheet: wiring.sheet,
    grid,
    ringRadius: OPEN_END_CELLS * grid,
    dotRadius: bandDotRadius,
    pixel: bandPixel,
  }))
  const dragging = React.useRef<{ kind: "parts"; drag: PartDrag; base: Schematic; detach: boolean; bodies: (dx: number, dy: number) => boolean } | { kind: "segment"; drag: SegmentDrag; base: Schematic } | null>(null)
  const rubberNow = React.useRef<RubberBandLayer | null>(null)
  const rubberFor = (content: ParentNode, frameAt: (dx: number, dy: number) => DragFrame, always: ReadonlySet<string> = EMPTY_IDS) => {
    const layer = new RubberBandLayer(content, rubberLook(), always)
    rubberNow.current = layer
    const still = frameAt(0, 0)
    return {
      show: (dx: number, dy: number) => {
        const frame = frameAt(dx, dy)
        layer.show(frame)
      },
      clear: () => {
        if (always.size) layer.show(still)
        else layer.clear()
      },
    }
  }
  const endRubber = () => {
    rubberNow.current?.clear()
    rubberNow.current = null
  }
  const toggledOffOnClick = React.useRef<{ id: string; x: number; y: number } | null>(null)
  const pressTravelled = (e: React.PointerEvent) => {
    const press = toggledOffOnClick.current
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= TAP_SLOP) toggledOffOnClick.current = null
  }
  const beginMove = useEvent((e: { readonly clientX: number; readonly clientY: number; readonly altKey: boolean }, id: string, toggle: boolean) => {
    const wasSelected = sch.selectedObjects.has(id)
    toggledOffOnClick.current = toggle && wasSelected ? { id, x: e.clientX, y: e.clientY } : null
    if (!wasSelected) flushSync(() => sch.selectObject(id, toggle))
    marquee.clear()
    const content = contentRef.current
    if (!content) return
    const moving = toggle ? new Set([...sch.selectedObjects, id]) : wasSelected ? sch.selectedObjects : new Set([id])
    if (detail.canvas || labelsOnCanvas) setLifted(moving)
    const pinsDrawn = detail.pins && !detail.canvas
    const detach = e.altKey
    const carriedWires = wasSelected && !toggle && !detach ? sch.selectedWires : EMPTY_IDS
    const partDrag = new PartDrag(sch.doc, wiring, { objects: moving, ...(carriedWires.size > 0 && { wires: carriedWires }) }, { detach, index })
    const carried = docObjects.filter((o) => moving.has(o.id))
    const bodies = placementCheck(scene(), carried)
    const clashes = placementClashes(scene(), carried)
    dragging.current = { kind: "parts", drag: partDrag, base: sch.doc, detach, bodies }
    const band = detail.canvas && !detach ? partDrag.touched : EMPTY_IDS
    if (band.size) setBanded(band)
    drag.begin({
      ...planMove(content, docObjects, !detach && moving.size === docObjects.length ? liftedRunsOf(moving) : EMPTY_IDS, moving, toWorld(e.clientX, e.clientY), grid, {
        element: detail.canvas || labelsOnCanvas ? dragLayerRef.current : null,
        whole: detail.canvas,
      }),
      blocked: (dx, dy) => clashes(dx, dy).size > 0 || partDrag.blocked(dx, dy),
      conflicting: (dx, dy) => dragConflictMarks(partDrag.frame(dx, dy), clashes(dx, dy), grid).parts,
      pixel: bandPixel,
      contacts: pinsDrawn ? new ContactPreview(content, contactsAfterMove(docObjects, moving, grid, (area) => index.query(area)), { grid, wired: (key: string) => nets.connected(key), netColor: pinNetColor }) : undefined,
      rubber: detach ? undefined : rubberFor(content, (dx, dy) => partDrag.frame(dx, dy), band),
    })
  })

  const beginSegmentDrag = useEvent((press: { readonly x: number; readonly y: number; readonly segment: string; readonly run: readonly string[]; readonly detach: boolean }, selection: ReadonlySet<string>) => {
    const content = contentRef.current
    if (!content) return
    const asOneBody = !press.detach && selection.has(press.segment) && [...selection].some((id) => !press.run.includes(id))
    const segmentDrag = new SegmentDrag(sch.doc, wiring, press.segment, index, { detach: press.detach, ...(asOneBody && { selection }) })
    dragging.current = { kind: "segment", drag: segmentDrag, base: sch.doc }
    const band = detail.canvas ? segmentDrag.touched : EMPTY_IDS
    if (band.size) setBanded(band)
    drag.begin({
      ...planMove(content, docObjects, EMPTY_IDS, EMPTY_IDS, toWorld(press.x, press.y), grid),
      rubber: rubberFor(content, (dx, dy) => segmentDrag.shown(dx, dy), band),
    })
  })

  const trackMove = useEvent((at: Point) => {
    drag.track(at)
    const move = drag.preview()
    if (move) onMovePreview?.(move)
  })

  const abandonDrag = useEvent(() => {
    toggledOffOnClick.current = null
    if (!dragging.current) return
    dragging.current = null
    drag.clearAndFinish()
    endRubber()
    onMovePreview?.(null)
    if (lifted.size) setLifted(EMPTY_IDS)
    if (banded.size) setBanded(EMPTY_IDS)
  })
  React.useLayoutEffect(() => {
    if (dragging.current && dragging.current.base !== sch.doc) abandonDrag()
  }, [sch.doc, abandonDrag])

  const endMove = useEvent(() => {
    onMovePreview?.(null)
    if (lifted.size) setLifted(EMPTY_IDS)
    if (banded.size) setBanded(EMPTY_IDS)
    const done = drag.clearAndFinish()
    endRubber()
    const kind = dragging.current
    dragging.current = null
    const clicked = toggledOffOnClick.current
    toggledOffOnClick.current = null
    if (clicked) return sch.selectObject(clicked.id, true)
    if (!done || (!done.dx && !done.dy)) return
    if (kind?.kind === "segment") {
      const landed = kind.drag.landed(done.dx, done.dy)
      reportLanding(landed, "wire")
      sch.land(kind.base, landed)
      return
    }
    const blocked = kind?.kind === "parts" && !kind.detach ? kind.bodies : done.plan.blocked
    const landNearest = (refuse: (dx: number, dy: number) => boolean) =>
      landingOffset([refuse, contactCheck(scene(), docObjects.filter((o) => done.plan.startPositions.has(o.id)))], done.dx, done.dy, grid)
    const at = blocked?.(done.dx, done.dy) ? landNearest(blocked) : { x: done.dx, y: done.dy }
    if (!at.x && !at.y) return
    if (!kind) {
      sch.moveTo(done.plan.startPositions, at.x, at.y)
      return
    }
    const landed = kind.drag.landed(at.x, at.y)
    reportLanding(landed)
    sch.land(kind.base, landed)
  })

  const onBodyPointerDown = useEvent((e: React.PointerEvent<SVGSVGElement>, id: string) => {
    if (armed || pending) return
    if (!primaryClick(e) || spaceHeld) return
    e.stopPropagation()
    beginMove(e, id, addsToSelection(e))
    e.currentTarget.setPointerCapture(e.pointerId)
  })
  const onBodyPointerMove = useEvent((e: React.PointerEvent<SVGSVGElement>) => {
    pressTravelled(e)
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
      const r = footprint(o, grid)?.box ?? objectRect(o, grid)
      if (at.x >= r.x && at.x <= r.x + r.w && at.y >= r.y && at.y <= r.y + r.h) found = o.id
    }
    return found
  })
  const pressOnCanvas = (e: React.PointerEvent) => {
    const at = toWorld(e.clientX, e.clientY)
    const reach = CANVAS_PRESS_REACH_CELLS * grid
    const near = new Set(index.query({ x: at.x - reach, y: at.y - reach, w: 2 * reach, h: 2 * reach }))
    return canvasPress.press(e, at, docObjects.filter((object) => near.has(object)))
  }
  const onBodyContextMenu = useEvent((id: string) => sch.selectObject(id))

  const onFieldPointerDown = useEvent((e: React.PointerEvent<SVGTextElement>, id: string, key: FieldKey) => {
    if (armed || pending) return
    if (!primaryClick(e) || spaceHeld) return
    e.stopPropagation()
    const text = e.currentTarget
    const start = toWorld(e.clientX, e.clientY)
    let offset = { x: 0, y: 0 }
    text.setPointerCapture(e.pointerId)
    const moveTo = (ev: PointerEvent) => {
      const at = toWorld(ev.clientX, ev.clientY)
      offset = { x: at.x - start.x, y: at.y - start.y }
      text.setAttribute("transform", `translate(${offset.x} ${offset.y})`)
    }
    const finish = (commit: boolean) => {
      text.removeEventListener("pointermove", moveTo)
      text.removeEventListener("pointerup", release)
      text.removeEventListener("pointercancel", cancel)
      text.removeAttribute("transform")
      if (!commit) return
      if (offset.x || offset.y) sch.moveField(id, key, offset.x, offset.y)
      else sch.selectObject(id)
    }
    const release = (ev: PointerEvent) => {
      moveTo(ev)
      finish(true)
    }
    const cancel = () => finish(false)
    text.addEventListener("pointermove", moveTo)
    text.addEventListener("pointerup", release)
    text.addEventListener("pointercancel", cancel)
  })

  // --- measuring: readout under the cursor, probe tips on click ---------------
  const [hover, setHover] = React.useState<{
    target: HoverTarget
    x: number
    y: number
  } | null>(null)

  const hoverAt = React.useRef<{ x: number; y: number } | null>(null)
  const hoverFrame = React.useRef(0)
  const [continueCue, setContinueCue] = React.useState<ContinueCue | null>(null)
  const cueAt = React.useRef<{ x: number; y: number } | null>(null)
  const cueFrame = React.useRef(0)
  React.useEffect(() => () => void (cueFrame.current && cancelAnimationFrame(cueFrame.current)), [])
  const showContinueCue = (cue: ContinueCue | null) =>
    setContinueCue((prev) => (prev === cue || (prev && cue && samePoint(prev.at, cue.at) && prev.color === cue.color) ? prev : cue))
  const voltages = React.useMemo(() => (atRest.point ? netVoltages(nets, atRest.point) : []), [nets, atRest.point])
  // By the names of the nets alone: a label stays where it is while its value changes.
  const labelled = voltages.map((v) => v.net).join("\n")
  const voltagePlaces = React.useMemo(() => placeLabels(labelled ? labelled.split("\n") : [], wiring, docObjects, grid, textScale), [labelled, wiring, docObjects, grid, textScale])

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
    cueAt.current = null
    showContinueCue(null)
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
  const runEnds = (runId: string): RunEnds | null => {
    const run = runById.get(runId)
    if (!run) return null
    const pinAtPoint = (p: Point) => wiring.pins.find((q) => q.at.x === p.x && q.at.y === p.y)
    const label = (p: Point) => {
      const pin = pinAtPoint(p)
      if (pin) return pinName(sch.doc.objects, { object: pin.key.slice(0, pin.key.indexOf(":")), pin: pin.key.slice(pin.key.indexOf(":") + 1) })
      return wiring.dangling.some((q) => q.x === p.x && q.y === p.y) ? "open end" : "branch"
    }
    const net = nets.netOfWire(runId)
    const key = net === undefined ? undefined : nets.pinsOf(net)[0]
    const ref = key ? { object: key.slice(0, key.indexOf(":")), pin: key.slice(key.indexOf(":") + 1) } : null
    return { from: label(run.points[0]), to: label(run.points[run.points.length - 1]), ref }
  }
  const probeOnWire = (runId: string, clientX: number, clientY: number): ProbePoint | null => {
    const net = nets.netOfWire(runId)
    const key = net === undefined ? undefined : nets.pinsOf(net)[0]
    if (!key) return null
    const ref = { object: key.slice(0, key.indexOf(":")), pin: key.slice(key.indexOf(":") + 1) }
    return { ref, at: toWorld(clientX, clientY), label: pinName(sch.doc.objects, ref), onWire: true }
  }

  /** A tip for the probe, or while the graph waits for a voltage a channel of its own. */
  const pickTip = (tip: ProbePoint | null) => {
    if (!tip) return
    if (measure.picking !== "voltage") return measure.pick(tip)
    const key = pinKey(tip.ref.object, tip.ref.pin)
    if (!measure.probes.some((p) => p.id !== PROBE_ID && p.a === key && !p.b)) measure.holdAt([tip])
  }
  /** A current for the graph, unless it has it: a double click adds one. */
  const clampOn = (on: ClampOn) => {
    if (!measure.clamps.some((c) => readTheSame(c.on, on, wiring.runBySegment))) measure.clamp(on)
  }
  const clampOnWire = (runId: string, at: Point) => {
    const run = runById.get(runId)
    const segment = run && wireById.get(segmentNearest(run, at))
    if (segment) clampOn(clampRound(run, segment, at))
  }

  /** Arm the field to add curves to the graph, or stand it down. */
  const pickForGraph = useEvent((what: Picking) => {
    if (what) {
      if (armed) onArmedChange?.(null)
      setTool("select")
      setPending(null)
      setWireArmed(null)
      // Under a maximised dock there is no field to click.
      if (dock.maximized) setDock(toggleMaximized)
    }
    measure.pickFor(what)
  })
  const graphChannels = React.useMemo(
    () => channelsOf({ held: measure.held, tips: measure.tips, clamps: measure.clamps }, sch.doc.objects, { runBySegment: wiring.runBySegment, ends: runEnds }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `runEnds` reads the objects and the wiring
    [measure.held, measure.tips, measure.clamps, sch.doc.objects, wiring],
  )

  // A probe on a pin follows it around the field; one put down on a wire stays where it was
  // clicked, since that point is the net rather than any one terminal.
  const { drop: dropTips, follow: followWires } = measure
  React.useEffect(() => followWires(wiring), [wiring, followWires])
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
  const clampMarks = measure.clamps.flatMap(({ id, on, color }): ClampMark[] => {
    if (isOnWire(on)) return [{ id, at: on.at, toward: on.toward, color }]
    const found = resolvePin(sch.doc.objects, on.pin, grid)
    if (!found) return []
    // Into the part, against the way its pin points; beside the pin, where a probe may sit.
    const out = DIR[found.pin.side]
    const way = on.turned ? 1 : -1
    return [{ id, at: { x: found.point.x + 0.8 * grid * out.x, y: found.point.y + 0.8 * grid * out.y }, toward: { x: way * out.x, y: way * out.y }, color }]
  })

  // --- wiring: drag from pin to pin, or click bend by bend ------------------
  const [wireArmed, setWireArmed] = React.useState<Point | null>(null)
  const [lineMode, setLineMode] = React.useState<LineMode>(DEFAULT_LINE_MODE)
  const preview = React.useMemo(() => (pending ? previewOf(sch.doc, wiring, pending.d, pending.target ?? undefined, (area) => index.query(area)) : null), [pending, sch.doc, wiring, index])
  React.useEffect(() => {
    onWirePreview?.(preview ? [...preview.points] : null)
  }, [preview, onWirePreview])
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
  const colorOfEnd = (end: DrawEnd | null): WireColorKey | undefined => {
    if (!end) return undefined
    if (end.kind === "pin") return autoColorFor(keyRef(end.key))
    if (end.kind === "wire") {
      const run = wiring.runBySegment.get(end.segment)
      return run && colorOf(run.id)
    }
    if (end.kind === "end") {
      const s = wiring.sheet.endsAt(end.at)[0]
      const run = s && wiring.runBySegment.get(s.id)
      return run && colorOf(run.id)
    }
    return undefined
  }
  const pendingLook: PendingLook | null =
    pending && preview
      ? {
          points: preview.points,
          corners: pending.d.corners,
          color: pending.d.color ?? colorOfEnd(pending.d.from) ?? colorOfEnd(pending.target) ?? DEFAULT_SIGNAL_COLOR,
          refused: !!preview.refused,
          landing: !!pending.target && pending.target.kind !== "field",
          conflict: refusedStretches(preview.points, preview.refused, grid),
        }
      : null

  const heldBand = React.useRef<{ layer: RubberBandLayer; banded: boolean; at: string; runs: string } | null>(null)
  const heldFrame = (cut: CutBack | null, moved: readonly MovedRun[]): DragFrame => {
    const pieces: DragPiece[] = cut?.kept ? [{ id: cut.kept.id, a: cut.kept.a, b: cut.kept.b, kind: "stretched", net: nets.netOfWire(cut.run) ?? cut.run, source: cut.removed[cut.removed.length - 1].id, ...(cut.kept.color && { color: cut.kept.color }) }] : []
    const replaced = new Set(cut?.removed.map((s) => s.id) ?? [])
    for (const { run: id, points } of moved) {
      const run = runById.get(id)
      if (!run) continue
      for (const s of run.segments) replaced.add(s.id)
      const source = run.segments[0]
      for (let i = 1; i < points.length; i++) pieces.push({ id: `${id}:${i}`, a: points[i - 1], b: points[i], kind: "moved", net: nets.netOfWire(id) ?? id, source: source.id, ...(source.color && { color: source.color }) })
    }
    return { pieces, replaced, pins: new Map(), blocked: false, conflicts: [], reroutes: [], joins: [] }
  }
  const showHeld = useEvent((d: Drawing | null, moved: readonly MovedRun[]) => {
    const back = d?.back
    const cutAt = d && back && !samePoint(back.at, d.from.at) ? `${back.at.x},${back.at.y}` : ""
    const at = `${cutAt}|${moved.map((m) => `${m.run}:${m.points.map((p) => `${p.x},${p.y}`).join(" ")}`).join("|")}`
    if ((heldBand.current?.at ?? "|") === at) return
    const cut = d && cutAt ? cutBack(wiring, d) : null
    const content = contentRef.current
    const runs = [...(cut ? [cut.run] : []), ...moved.map((m) => m.run)]
    const runsKey = runs.join(" ")
    if (heldBand.current && (heldBand.current.runs !== runsKey || !content)) {
      heldBand.current.layer.clear()
      if (heldBand.current.banded) setBanded(EMPTY_IDS)
      heldBand.current = null
    }
    if (!runs.length || !content) return
    if (!heldBand.current) {
      const band: ReadonlySet<string> = detail.canvas ? new Set(runs.flatMap((id) => runById.get(id)?.segments.map((s) => s.id) ?? [])) : EMPTY_IDS
      if (band.size) setBanded(band)
      heldBand.current = { layer: new RubberBandLayer(content, rubberLook(), band), banded: band.size > 0, at, runs: runsKey }
    }
    heldBand.current.at = at
    heldBand.current.layer.show(heldFrame(cut, moved))
  })
  React.useLayoutEffect(() => showHeld(pending?.d ?? null, pending && preview && !preview.refused ? preview.moved : NO_MOVED), [pending, preview, showHeld])

  const pressOnWire = (runId: string, world: Point): Point | null => {
    const run = runById.get(runId)
    if (!run) return null
    const id = segmentNearest(run, world)
    return pressedOn(run.segments.find((segment) => segment.id === id)!, world, backReach())
  }

  const endUnder = (clientX: number, clientY: number): DrawEnd => {
    const under = targetAt(clientX, clientY)
    const world = toWorld(clientX, clientY)
    if (under?.kind === "pin") {
      const key = pinKey(under.ref.object, under.ref.pin)
      const pin = wiring.sheet.pin(key)
      if (pin) return { kind: "pin", key, at: pin.at }
    }
    const on = under?.kind === "wire" ? pressOnWire(under.id, world) : null
    return drawEndAt(wiring, on ?? snapPoint(world), covered)
  }

  const reachOfEnd = (end: Point) => {
    const segment = wiring.sheet.endsAt(end)[0]
    const length = segment ? Math.hypot(segment.b.x - segment.a.x, segment.b.y - segment.a.y) : Infinity
    return Math.min(openEndReach(grid, scale), Math.max(OPEN_END_CELLS * grid, length / OPEN_END_SHARE))
  }

  const openEndNear = (clientX: number, clientY: number): DrawEnd | null => {
    const world = toWorld(clientX, clientY)
    let nearest: Point | null = null
    let distance = Infinity
    for (const q of wiring.dangling) {
      const d = Math.hypot(q.x - world.x, q.y - world.y)
      if (d > distance || d > reachOfEnd(q)) continue
      nearest = q
      distance = d
    }
    return nearest ? drawEndAt(wiring, nearest) : null
  }

  const pressReachesOpenEnds = (clientX: number, clientY: number) => {
    const under = document.elementFromPoint(clientX, clientY)
    if (under !== containerRef.current && !under?.closest("[data-slot=wires]")) return false
    return !(detail.canvas && objectAt(clientX, clientY))
  }

  const continuesFrom = (clientX: number, clientY: number): ContinueCue | null => {
    if (armed || probing || wireArmed || pending || !pressReachesOpenEnds(clientX, clientY)) return null
    const end = openEndNear(clientX, clientY)
    const segment = end && wiring.sheet.endsAt(end.at)[0]
    const run = segment && wiring.runBySegment.get(segment.id)
    if (!end || !run) return null
    const inward = samePoint(run.points[0], end.at) ? run.points[1] : run.points[run.points.length - 2]
    const length = Math.hypot(end.at.x - inward.x, end.at.y - inward.y)
    return { at: end.at, along: length ? { x: (end.at.x - inward.x) / length, y: (end.at.y - inward.y) / length } : null, color: colorOf(run.id), reach: reachOfEnd(end.at) }
  }

  const probeCue = useEvent(() => {
    cueFrame.current = 0
    const at = cueAt.current
    if (at) showContinueCue(continuesFrom(at.x, at.y))
  })
  const updateCue = (e: React.PointerEvent) => {
    if (!hoverAt.current) return
    cueAt.current = { x: e.clientX, y: e.clientY }
    if (!cueFrame.current) cueFrame.current = requestAnimationFrame(probeCue)
  }

  const backReach = () => Math.max(WIRE_HIT_PX / 2 / scale, grid / 2)
  const backUnder = (clientX: number, clientY: number): Point | null => (pending ? backAlong(pending.d, toWorld(clientX, clientY), backReach(), grid) : null)
  const drawTargetUnder = (clientX: number, clientY: number): DrawEnd => {
    const back = backUnder(clientX, clientY)
    return back ? drawEndAt(wiring, back, covered) : endUnder(clientX, clientY)
  }

  const refuse = (refusal: DrawRefusal) => {
    if (refusal.refused === "nothing") return
    const text = DRAW_REFUSED[refusal.refused]
    toast.error(text.title, { description: text.why })
  }

  const startAt = (from: DrawEnd, mode: Pending["mode"]): boolean => {
    const started = startDrawing(wiring, from)
    if (isRefusal(started)) {
      refuse(started)
      return false
    }
    setPending({ d: withLineMode(started, lineMode), mode, target: null, moved: false })
    showContinueCue(null)
    sch.deselectAll()
    return true
  }

  const finish = (target: DrawEnd): boolean => {
    if (!pending) return false
    if (target.kind === "pin" && pending.d.from.kind === "pin" && pending.d.from.key === target.key && !pending.d.corners.length) return false
    const refusal = sch.draw(pending.d, target, (area) => index.query(area))
    if (refusal) {
      refuse(refusal)
      setPending({ ...pending, mode: "click", target: null })
      return false
    }
    setPending(null)
    return true
  }

  const crossingUnder = (clientX: number, clientY: number) => crossingNear(wiring, toWorld(clientX, clientY), backReach())

  const joinOrStartAt = (clientX: number, clientY: number) => {
    marquee.clear()
    const crossing = crossingUnder(clientX, clientY)
    if (crossing) {
      const refusal = sch.junction(crossing.at)
      if (refusal?.refused === "off-lattice") toast.error(NOT_ON_THE_LATTICE.title, { description: NOT_ON_THE_LATTICE.why })
      if (!refusal || refusal.refused === "off-lattice") return
    }
    const pressed = targetAt(clientX, clientY)
    if (pressed?.kind === "wire" && !pressOnWire(pressed.id, toWorld(clientX, clientY))) return
    const under = endUnder(clientX, clientY)
    if (!sch.junction(under.at)) return
    startAt(under, "click")
  }

  const finishAtLastPoint = (): boolean => {
    if (!pending) return false
    const last = pending.d.corners.at(-1)
    return finish(last ? { kind: "field", at: last } : (pending.target ?? { kind: "field", at: snapPoint(pending.d.cursor) }))
  }

  const follow = (clientX: number, clientY: number) => {
    if (!pending) return
    const back = backUnder(clientX, clientY)
    if (back) {
      setPending({ ...pending, d: pointerAt(pending.d, back), target: null, moved: true })
      return
    }
    const under = endUnder(clientX, clientY)
    setPending({ ...pending, d: pointerAt(pending.d, under.at), target: under.kind === "field" ? null : under, moved: true })
  }

  const releaseDrawing = (clientX: number, clientY: number) => {
    if (pending?.mode !== "drag") return
    const under = drawTargetUnder(clientX, clientY)
    const own = samePoint(under.at, pending.d.from.at) || (under.kind === "pin" && pending.d.from.kind === "pin" && under.key === pending.d.from.key)
    if (under.kind !== "field" && !own && finish(under)) return
    if (!pending.moved || own || samePoint(under.at, pending.d.from.at)) {
      setPending({ ...pending, mode: "click", target: null })
      return
    }
    const cornered = withCorner(sch.doc, wiring, pointerAt(pending.d, under.at), under.at)
    if (isRefusal(cornered)) {
      refuse(cornered)
      setPending({ ...pending, mode: "click", target: null })
      return
    }
    setPending({ d: cornered, mode: "click", target: null, moved: true })
  }

  const onPinPointerDown = useEvent((e: React.PointerEvent<SVGElement>, object: string, pin: string) => {
    if (armed) return
    if (!primaryClick(e)) return
    e.stopPropagation()
    if (measure.picking === "current") return clampOn({ pin: { object, pin }, turned: false })
    if (probing) return pickTip(probeAtPin({ object, pin }))
    const key = pinKey(object, pin)
    const at = wiring.sheet.pin(key)?.at
    if (!at) return
    if (pending?.mode === "click") {
      finish({ kind: "pin", key, at })
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    startAt({ kind: "pin", key, at }, "drag")
  })
  const onPinPointerMove = useEvent((e: React.PointerEvent<SVGElement>) => {
    if (pending?.mode === "drag") follow(e.clientX, e.clientY)
  })
  const onPinPointerUp = useEvent((e: React.PointerEvent<SVGElement>) => {
    if (pending?.mode !== "drag") return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    releaseDrawing(e.clientX, e.clientY)
  })

  const lastPress = React.useRef<{ time: number; x: number; y: number; count: number } | null>(null)
  const countPress = useEvent((e: React.PointerEvent) => {
    if (!primaryClick(e)) return
    const last = lastPress.current
    const again = !!last && e.timeStamp - last.time <= DOUBLE_CLICK_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) < TAP_SLOP
    lastPress.current = { time: e.timeStamp, x: e.clientX, y: e.clientY, count: again ? last.count + 1 : 1 }
  })
  const pressedTwice = () => (lastPress.current?.count ?? 1) >= 2
  const wirePress = React.useRef<{ segment: string; run: readonly string[]; x: number; y: number; detach: boolean; toggle: boolean; narrow: boolean } | null>(null)
  const onWirePointerDown = useEvent((e: React.PointerEvent<SVGPathElement>, id: string) => {
    if (armed) return
    if (!primaryClick(e)) return
    e.stopPropagation()
    if (measure.picking === "current") return clampOnWire(id, toWorld(e.clientX, e.clientY))
    if (probing) return pickTip(probeOnWire(id, e.clientX, e.clientY))
    if (pending?.mode === "click") {
      finish(drawTargetUnder(e.clientX, e.clientY))
      return
    }
    const openEnd = openEndNear(e.clientX, e.clientY)
    if (openEnd) {
      e.currentTarget.setPointerCapture(e.pointerId)
      startAt(openEnd, "drag")
      return
    }
    const run = runById.get(id)
    if (!run) return
    const toggle = addsToSelection(e)
    if (pressedTwice()) {
      joinOrStartAt(e.clientX, e.clientY)
      return
    }
    const segment = segmentNearest(run, toWorld(e.clientX, e.clientY))
    const runIds = run.segments.map((s) => s.id)
    const keepsSelection = !toggle && runIds.every((s) => sch.selectedWires.has(s)) && (sch.selectedObjects.size > 0 || sch.selectedWires.size > runIds.length)
    if (!toggle && !keepsSelection) sch.selectWires(runIds)
    marquee.clear()
    e.currentTarget.setPointerCapture(e.pointerId)
    wirePress.current = { segment, run: runIds, x: e.clientX, y: e.clientY, detach: e.altKey, toggle, narrow: keepsSelection }
  })
  const onWirePointerEnter = useEvent((id: string) => {
    if (armed || paletteDrag.active || pending || drag.active || marquee.isDragging()) return
    setHoveredWire(id)
  })
  const onWirePointerLeave = useEvent(() => setHoveredWire(null))

  const paintSelected = useEvent((color: WireColorKey | undefined, segmentOnly = false) => {
    const ids = new Set<string>()
    for (const id of sch.selectedWires) {
      const net = segmentOnly ? undefined : wiring.view.netOfSegment(id)
      if (net) for (const w of wiring.view.segmentsOf(net)) ids.add(w)
      else ids.add(id)
    }
    sch.setWireColors([...ids].map((id) => [id, color] as const))
  })

  const rerouteSelected = useEvent(() => {
    const refused = sch.reroute()
    if (refused) toast.error(REROUTE_REFUSED[refused.refused].title, { description: REROUTE_REFUSED[refused.refused].why })
  })

  const autoColorAllNets = useEvent(() => {
    const entries: [string, WireColorKey | undefined][] = []
    let next = 0
    for (const net of nets.nets) {
      const color = semanticNetColor(nets.kindsOf(net)) ?? AUTO_COLOR_ORDER[next++ % AUTO_COLOR_ORDER.length]
      for (const id of wiring.view.segmentsOf(net)) entries.push([id, color])
    }
    sch.setWireColors(entries)
  })

  const clearWireColors = useEvent(() => sch.setWireColors(sch.doc.wires.map((w) => [w.id, undefined] as const)))

  /** Where a finger came down on bare field: lifted there without travelling, it was a tap. */
  const tap = React.useRef<Point | null>(null)
  // A second finger turns whatever the first one started into a pinch: nothing it began lands.
  const mayTurn = useEvent((object: string, patches: readonly Patch[]) => {
    const fits = capsFit(sch.doc, object, patches)
    if (!fits) toast.error(POST_TAKEN.title, { description: POST_TAKEN.why })
    return fits
  })
  const canvasPress = useCanvasPress({ grid, detail, parts: sch.doc.parts, sim: simStore, onPartChange: sch.setPart, mayTurn })
  const cancelGesture = useEvent(() => {
    canvasPress.dropClick()
    toggledOffOnClick.current = null
    if (drag.active) abandonDrag()
    dragging.current = null
    wirePress.current = null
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
    else if (probing) return
    else if (primaryClick(e) && pending?.mode === "click") {
      if (pressedTwice()) {
        finishAtLastPoint()
        return
      }
      const under = drawTargetUnder(e.clientX, e.clientY)
      if (under.kind !== "field") {
        finish(under)
        return
      }
      const cornered = withCorner(sch.doc, wiring, pointerAt(pending.d, under.at), under.at)
      if (isRefusal(cornered)) refuse(cornered)
      else setPending({ ...pending, d: cornered, target: null })
    } else if (primaryClick(e)) {
      const pressed = detail.canvas ? pressOnCanvas(e) : undefined
      if (pressed?.by === "control") return
      const onCanvas = pressed?.object ?? (detail.canvas ? objectAt(e.clientX, e.clientY) : null)
      if (onCanvas) {
        e.currentTarget.setPointerCapture(e.pointerId)
        beginMove(e, onCanvas, addsToSelection(e))
        return
      }
      const end = openEndNear(e.clientX, e.clientY)
      if (end) {
        e.currentTarget.setPointerCapture(e.pointerId)
        startAt(end, "drag")
        return
      }
      if (pressedTwice() && e.pointerType !== "touch") {
        joinOrStartAt(e.clientX, e.clientY)
        return
      }
      // A finger on bare field pans, the way every map does; a tap clears the selection.
      if (e.pointerType === "touch") {
        tap.current = { x: e.clientX, y: e.clientY }
        startPan(e)
        return
      }
      sch.deselectAll()
      setHoveredWire(null)
      marquee.start(e)
    }
  }
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerClient.current = { x: e.clientX, y: e.clientY }
    onPointerWorld?.(toWorld(e.clientX, e.clientY))
    if (armed && e.pointerType !== "touch") setArmedAt(toWorld(e.clientX, e.clientY))
    if (movePan(e)) return
    pressTravelled(e)
    if (tool === "hand") return
    const press = wirePress.current
    if (press && !drag.active && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= TAP_SLOP) {
      wirePress.current = null
      const adds = press.toggle && !press.run.every((id) => sch.selectedWires.has(id))
      if (adds) sch.selectWires(press.run, true)
      const selection = adds ? new Set([...sch.selectedWires, ...press.run]) : sch.selectedWires
      const carrier = press.narrow ? [...sch.selectedObjects][0] : undefined
      if (carrier) beginMove({ clientX: press.x, clientY: press.y, altKey: press.detach }, carrier, false)
      else beginSegmentDrag(press, selection)
    }
    if (drag.active) {
      trackMove(toWorld(e.clientX, e.clientY))
      return
    }
    if (pending) {
      follow(e.clientX, e.clientY)
      return
    }
    if (!probing && (wireArmed || (tool === "wire" && !armed))) {
      setWireArmed(endUnder(e.clientX, e.clientY).at)
      return
    }
    updateHover(e)
    updateCue(e)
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
    const clickedWire = wirePress.current
    wirePress.current = null
    if (clickedWire?.toggle && e.type === "pointerup") sch.selectWires(clickedWire.run, true)
    if (clickedWire?.narrow && e.type === "pointerup" && !drag.active) sch.selectWires(clickedWire.run)
    if (drag.active) {
      endMove()
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
      return
    }
    if (pending?.mode === "drag") {
      releaseDrawing(e.clientX, e.clientY)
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
  const takeKeys = (e: React.PointerEvent) => {
    const holder = document.activeElement
    if (holder instanceof HTMLElement && ownsKeys(holder) && !holder.contains(e.target as Node)) holder.blur()
  }
  /** Where a key was typed: the code editor and a dialog keep every key; a text field keeps its letters. */
  const keyTarget = (e: KeyboardEvent): KeyTarget => {
    const t = e.target as HTMLElement | null
    if (t?.closest?.('[data-slot="code-panel"], .monaco-editor, [role="dialog"], [role="alertdialog"]')) return "code"
    return ownsKeys(e.target) || benchHidden ? "text" : "field"
  }
  const joinUnderPointer = useEvent((client: ScreenPoint) => {
    const refusal = sch.junction(crossingUnder(client.x, client.y)?.at ?? snapPoint(toWorld(client.x, client.y)))
    if (refusal) toast.error(JUNCTION_REFUSED[refusal.refused].title, { description: JUNCTION_REFUSED[refusal.refused].why })
  })
  const wireOnce = React.useRef(false)
  const chooseTool = useEvent((next: ToolId, once?: boolean) => {
    wireOnce.current = once === true && next === "wire"
    if (next === "part") return void openQuick()
    if (next === "probe") {
      setWireArmed(null)
      setPending(null)
      if (!measure.active) toggleProbe()
      return
    }
    if (probing) measure.stop()
    setPending(null)
    setTool(next)
    const pointer = pointerClient.current
    setWireArmed(next === "wire" && pointer ? endUnder(pointer.x, pointer.y).at : null)
  })
  const wasDrawing = React.useRef(false)
  React.useEffect(() => {
    const drawing = pending !== null
    if (wasDrawing.current && !drawing && wireOnce.current) chooseTool("select")
    wasDrawing.current = drawing
  }, [pending, chooseTool])
  const chooseLineMode = useEvent((mode: LineMode) => {
    setLineMode(mode)
    if (pending) setPending({ ...pending, d: withLineMode(pending.d, mode) })
  })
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
      if (pending || probing || drag.active || paletteDrag.active) return
      e.preventDefault()
      return openQuick()
    }
    if (where !== "field") return
    // ⌘F finds on the field from the bench or the explorer; in its own box (a text field) it is the browser's.
    if (matches(e, KEYMAP.find) && !e.defaultPrevented) {
      e.preventDefault()
      return explorerKeys.current?.find()
    }
    if ((pending || wireArmed) && matchesAny(e, KEYMAP.lineMode)) {
      e.preventDefault()
      if (e.repeat) return
      return chooseLineMode(nextLineMode(lineMode))
    }
    if (pending && e.key === "Backspace") {
      e.preventDefault()
      return setPending({ ...pending, d: withoutCorner(pending.d) })
    }
    if (pending && e.key === "Enter") {
      e.preventDefault()
      return finishAtLastPoint()
    }
    if (pending && !e.ctrlKey && !e.metaKey && (e.key === "/" || e.code === "Slash")) {
      e.preventDefault()
      return setPending({ ...pending, d: flipPosture(pending.d) })
    }
    if (matchesAny(e, KEYMAP.remove) && (!e.defaultPrevented || keepsPageInPlace(e))) {
      sch.removeSelected()
      return
    }
    if (matches(e, KEYMAP.deselect) && e.isTrusted && !e.defaultPrevented) {
      // A part in hand is put down first; the selection stays.
      if (armed) return void onArmedChange?.(null)
      if (pending && tool === "wire") return setPending(null)
      if (tool !== "select") return chooseTool("select")
      if (probing) measure.stop()
      sch.deselectAll()
      setPending(null)
      setWireArmed(null)
      setHoveredWire(null)
      return
    }
    const commands = [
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
      if (pending) setPending({ ...pending, d: { ...pending.d, color } })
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
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey
    if (!pending && plain && !e.repeat) {
      const picked = [
        { keys: KEYMAP.toolSelect, run: () => chooseTool("select") },
        { keys: KEYMAP.toolHand, run: () => chooseTool("hand") },
        { keys: KEYMAP.toolWire, run: () => chooseTool("wire", true) },
        { keys: KEYMAP.joinHere, run: () => pointerClient.current && joinUnderPointer(pointerClient.current) },
      ].find(({ keys }) => pressesKey(e, keys))
      if (picked) {
        e.preventDefault()
        return void picked.run()
      }
    }
    if (!pending && !e.repeat && matchesAny(e, KEYMAP.shortcuts)) {
      e.preventDefault()
      return setShortcutsOpen(true)
    }
    const selected = () => sch.selectedObjects.size > 0
    const turnable = () => selected() || sch.selectedWires.size > 0
    dispatch(e, [
      { keys: KEYMAP.measure, run: () => (measure.active ? toggleProbe() : chooseTool("probe")) },
      { keys: KEYMAP.scope, run: () => toggleTab("scope") },
      { keys: KEYMAP.logic, run: () => toggleTab("logic") },
      { keys: KEYMAP.computer, run: () => toggleTab("computer") },
      { keys: KEYMAP.bus, run: () => toggleTab("bus") },
      { keys: KEYMAP.graph, run: () => toggleTab("graph") },
      { keys: KEYMAP.operatingPoint, run: toggleAtRest },
      { keys: KEYMAP.rotate, when: turnable, run: () => turn(1) },
      { keys: KEYMAP.rotateBack, when: turnable, run: () => turn(-1) },
      { keys: KEYMAP.flipHorizontal, when: turnable, run: () => mirror("horizontal") },
      { keys: KEYMAP.flipVertical, when: turnable, run: () => mirror("vertical") },
      { keys: KEYMAP.rotateAlone, when: selected, run: () => turn(1, true) },
      { keys: KEYMAP.rotateBackAlone, when: selected, run: () => turn(-1, true) },
      { keys: KEYMAP.flipHorizontalAlone, when: selected, run: () => mirror("horizontal", true) },
      { keys: KEYMAP.flipVerticalAlone, when: selected, run: () => mirror("vertical", true) },
      { keys: KEYMAP.reroute, when: () => sch.selectedWires.size > 0, run: rerouteSelected },
      { keys: KEYMAP.zoomToSelection, run: () => explorerKeys.current?.zoomToSelection() },
      { keys: KEYMAP.nextProblem, run: () => explorerKeys.current?.nextProblem() },
      { keys: KEYMAP.previousProblem, run: () => explorerKeys.current?.previousProblem() },
    ])
  })
  // Cut/copy/paste ride the native events so the system clipboard sees them too.
  const onCopy = useEvent((e: ClipboardEvent) => {
    if (ownsKeys(e.target) || benchHidden || (!sch.selectedObjects.size && !sch.selectedWires.size)) return
    e.preventDefault()
    const text = copy()
    if (text) e.clipboardData?.setData("text/plain", text)
  })
  const onCut = useEvent((e: ClipboardEvent) => {
    if (ownsKeys(e.target) || benchHidden || (!sch.selectedObjects.size && !sch.selectedWires.size)) return
    e.preventDefault()
    const text = cut()
    if (text) e.clipboardData?.setData("text/plain", text)
  })
  const onPaste = useEvent((e: ClipboardEvent) => {
    if (ownsKeys(e.target) || benchHidden) return
    e.preventDefault()
    const text = e.clipboardData?.getData("text/plain")
    if (clipboardIsNewer(text)) return void toast.error("That was copied from a newer εmul", { description: "Reload the page to paste it here." })
    inOrder(clipboardDefIds(text), () => {
      try {
        const external = clipFromClipboard(text)
        if (external) announceUpgrade(external)
        paste(external?.clip)
      } catch (e) {
        toast.error("That could not be brought up to this version of εmul", { description: `${(e as Error)?.message ?? e}. Nothing was pasted.` })
      }
    })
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

  const shownCue = continueCue && !pending && wiring.dangling.some((p) => samePoint(p, continueCue.at)) ? continueCue : null
  const lineModeAt = pending?.d.cursor ?? (probing ? null : wireArmed)
  const activeTool: ToolId = probing ? "probe" : quick || armed ? "part" : pending || wireArmed ? "wire" : tool
  const hintOf = (id: ToolId) => `${toolSpec(id).hint} · Esc stops`
  const wireHint = `${toolSpec("wire").hint} · / which leg first · Backspace takes a corner back · Enter finishes · 0–9, C, M colour · Esc stops`
  const toolHint = armed ? null : tool === "wire" || pending || wireArmed ? wireHint : measure.picking ? PICK_HINT[measure.picking] : measure.active ? hintOf("probe") : tool === "hand" ? hintOf("hand") : null
  const cursor = panning ? "cursor-grabbing" : spaceHeld || tool === "hand" ? "cursor-grab" : armed ? "cursor-copy" : "cursor-precise"
  const probeReading = shown.probe(PROBE_ID)
  const { selectedObjects, selectedWires, setPart } = sch
  const selectedObjectList = React.useMemo(
    () => docObjects.filter((o) => selectedObjects.has(o.id)),
    [docObjects, selectedObjects],
  )
  const wirePlates = React.useMemo(() => {
    const routeOf = new Map(visibleRoutes.map((r) => [r.id, r]))
    const runs = [...selectedRuns].flatMap((id) => runById.get(id) ?? [])
    const open = new Set(wiring.dangling.map(pointKey))
    const meets = (at: Point): PlateAxis | null => {
      const axes = new Set<PlateAxis>()
      for (const s of wiring.sheet.through(at)) if (s.a.y === s.b.y) axes.add("x")
      else if (s.a.x === s.b.x) axes.add("y")
      for (const pin of wiring.sheet.pinsAt(at)) if (pin.out && pin.out.y === 0 && pin.out.x !== 0) axes.add("x")
      else if (pin.out && pin.out.x === 0 && pin.out.y !== 0) axes.add("y")
      return axes.size === 1 ? [...axes][0] : null
    }
    return platesOf(runs, (id) => routeOf.get(id), selectedWires, wireCornerRadius(grid), (at) => open.has(pointKey(at)), meets)
  }, [selectedRuns, selectedWires, runById, visibleRoutes, grid, wiring.dangling, wiring.sheet])
  // --- field explorer --------------------------------------------------------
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
  const { width: widthClass } = sizeClass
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
  const groundless = React.useMemo(() => new Set(staticFound.flatMap((p) => (p.key.endsWith(":no-ground") && p.object ? [p.object] : []))), [staticFound])
  const findings = committedField.findings
  const checkFound = React.useMemo(() => checkProblems(findings), [findings])
  // The solver reports many times a second; the list follows a few times a second.
  const runtimeSim = useSampled(sim, 250)
  const networkFound = React.useMemo(
    () => (network && (wirelessBoards.length || sch.doc.network) ? [...networkProblems(netDoc, network, wirelessBoards, sim.live), ...(bluetooth ? bluetoothProblems(bluetooth.phones, wirelessBoards) : []), ...(appliances && pan && sim.live ? applianceProblems(netDoc, appliances, pan) : [])] : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [netDoc, network, bluetooth, appliances, pan, networkVersion, wirelessBoards, sim.live],
  )
  const problems = React.useMemo(() => sortProblems([...staticFound, ...checkFound, ...networkFound, ...runtimeProblems(docObjects, runtimeSim, groundless)], docObjects), [staticFound, checkFound, networkFound, docObjects, runtimeSim, groundless])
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
    if (p.tab) showTab(p.tab)
    if (p.object) goTo({ object: p.object, pin: p.pin })
    else if (p.at) show({ x: p.at.x - 2 * grid, y: p.at.y - 2 * grid, w: 4 * grid, h: 4 * grid }, { minPx: 24 })
  })
  const onProblemAction = useEvent((action: ProblemAction) => provideNetwork(action.board))
  const showNetworkProblem = useEvent((key: string) => {
    showField(true)
    goToProblem(key)
  })
  const showWifiProblem = useEvent((board: string) => showNetworkProblem(wifiKey(board)))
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
  const portsToOpen = sim.live && computerPrefs.autoOpen ? unopenedPorts(serialList, serial.closedByUser).join("\n") : ""
  const openPorts = useEvent((ids: string) => {
    for (const id of ids.split("\n")) setPortLines(id, { open: true, dtr: computerPrefs.dtrOnOpen, rts: computerPrefs.dtrOnOpen })
  })
  React.useEffect(() => {
    if (portsToOpen) openPorts(portsToOpen)
  }, [portsToOpen, openPorts])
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
      pin: (object, pad) => {
        const def = getDef(byId.get(object)?.def ?? "")
        return padLabel((name) => def?.pins.find((p) => p.mcu === name)?.label, espChipById(def?.chip ?? "")?.family)(object, pad)
      },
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
  /** The analyser's own decoder picked or changed: UART picked on channels a USART drives takes that USART's line settings too (B5). */
  const changeDecoder = useEvent((next: DecoderConfig) => {
    if (next.protocol === "uart" && decoderNow.current.protocol !== "uart") {
      const ids = Object.values(next.roles).filter((id): id is string => !!id)
      if (ids.length) uartFromModel.current = { ids, first: { baud: next.baud, frame: next.frame, invert: next.invert }, until: performance.now() + 2000 }
    }
    setDecoder(next)
  })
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

  const browserShown = isVisible(dock, "browser")
  const onlineNames = netBoards.filter((b) => network?.addressOfBoard(b.id) || network?.hotspotOf(b.id)?.ip).map((b) => b.name).join("\n")
  const onlineBoards = React.useMemo(() => (onlineNames ? onlineNames.split("\n") : []), [onlineNames])
  const servedIps = netBoards.flatMap((b) => [network?.addressOfBoard(b.id), network?.hotspotOf(b.id)?.ip]).filter(Boolean).join(" ")
  const [servedBefore, setServedBefore] = React.useState(servedIps)
  if (servedBefore !== servedIps) {
    setServedBefore(servedIps)
    const now = servedIps.split(" ")
    if (servedBefore.split(" ").some((ip) => ip && !now.includes(ip) && visited.startsWith(`http://${ip}/`))) {
      setVisited("")
      setKeptPage(null)
    }
  }
  const dockBadges = React.useMemo<Partial<Record<DockTab, DockBadge>>>(() => {
    const out: Partial<Record<DockTab, DockBadge>> = {}
    if (busUnseen > 0) out.bus = { count: busUnseen, error: true, title: `${busUnseen} faulty transactions` }
    if (onlineBoards.length && !visited && !browserShown) out.browser = { count: onlineBoards.length, title: `${onlineBoards.join(", ")} is on the network: open its page` }
    if (computerShown) return out
    const u = serial.unread()
    const count = u.rows + u.faults
    if (count) out.computer = { count, error: u.faults > 0, title: u.faults ? `${u.faults} line errors, ${u.rows} new lines` : `${u.rows} new lines` }
    return out
    // serialVersion: the store changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serial, serialVersion, computerShown, busUnseen, onlineBoards, visited, browserShown])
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
            prefs={computerPrefs}
            onPrefs={setComputerPrefs}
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
      case "graph":
        return (
          <Graph
            store={graph.store}
            onAnalysis={graph.setAnalysis}
            options={graph.options}
            inputs={graph.inputs}
            celsius={graph.celsius}
            onCelsius={graph.setCelsius}
            channels={graphChannels}
            objects={docObjects}
            stale={graph.stale}
            picking={measure.picking}
            onPick={pickForGraph}
            canAdd={measure.free > 0}
            onRun={() => graph.run(graphChannels)}
            onStop={graph.stop}
            onHold={measure.hold}
            onRelease={measure.release}
            onTurn={(id) => {
              measure.turnClamp(id)
              graph.turn(id)
            }}
          />
        )
      case "scope":
        return (
          <Scope
            store={trace}
            channels={scopeChannels}
            window={scopeWindow}
            onWindowChange={setScopeWindow}
            mode={scopeMode}
            onModeChange={setScopeMode}
            running={simRunning}
            options={scopeOptions}
            onOptionsChange={setScopeOptions}
            canHold={measure.free > 0}
            onHold={measure.hold}
            onRelease={measure.release}
          />
        )
      case "browser":
        if (!network) return null
        return (
          <React.Suspense fallback={null}>
            <BrowserTab doc={netDoc} network={network} boards={netBoards} running={simRunning} onRun={() => setSimRunning(true)} onProblem={showWifiProblem} visited={visited} kept={keptPage} onVisit={visit} from={browseFrom} onFrom={setBrowseFrom} />
          </React.Suspense>
        )
      case "mqtt":
        if (!network) return null
        return (
          <React.Suspense fallback={null}>
            <MqttTab doc={netDoc} network={network} onChange={setNetwork} />
          </React.Suspense>
        )
      case "network":
        if (!network) return null
        return (
          <React.Suspense fallback={null}>
            <NetworkPanel doc={netDoc} network={network} bluetooth={bluetooth} pan={pan} appliances={appliances} version={networkVersion} boards={netBoards} running={simRunning} onRun={setSimRunning} onChange={setNetwork} history={{ undo, redo, canUndo, canRedo }} onProblem={showNetworkProblem} onBrowse={browse} fullScreen={benchHidden} />
          </React.Suspense>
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
            onDecoderChange={changeDecoder}
            canHold={measure.free > 0}
            onHold={measure.hold}
            onRelease={measure.release}
          />
        )
    }
  }

  const fieldDocked = fieldShown && !fieldInSheet
  const markRect = hoverObject ? rectOf({ object: hoverObject }) : null
  const pinRect = markedPin ? rectOf(markedPin) : null

  const selectedWireList = React.useMemo(
    () => [...selectedWires].map((id) => wireById.get(id)).filter((w) => w !== undefined),
    [selectedWires, wireById],
  )
  const activeColors = React.useMemo(() => new Set(selectedWireList.flatMap((w) => (w.color ? [w.color] : []))), [selectedWireList])
  const anyOverridden = selectedWireList.some((w) => w.color !== undefined)
  const anyWireColored = React.useMemo(() => docWires.some((w) => w.color !== undefined), [docWires])
  const leadCuts = React.useMemo(() => {
    const byObject = new Map<string, LeadCut[]>()
    const cuts = turnedLeads(visibleRoutes, wiring.corners)
    if (!cuts.length) return byObject
    const wanted = new Set(cuts.map((c) => pointKey(c.pin)))
    const owners = new Map<string, string[]>()
    for (const o of visibleObjects)
      for (const pin of objectPins(o, grid)) {
        const key = pointKey(pin.point)
        if (wanted.has(key)) owners.set(key, [...(owners.get(key) ?? []), o.id])
      }
    for (const cut of cuts)
      for (const id of owners.get(pointKey(cut.pin)) ?? []) byObject.set(id, [...(byObject.get(id) ?? []), [cut.from, cut.to, cut.pin]])
    return byObject
  }, [visibleRoutes, wiring.corners, visibleObjects, grid])
  const [boardPins, setBoardPins] = React.useState<HTMLDivElement | null>(null)
  const symbols = React.useMemo(() => visibleObjects.filter(o => {
    const def = getDef(o.def)
    return !def || !boardLayoutOf(def)
  }), [visibleObjects])
  const wiresAt = React.useMemo(() => wiresAtPins(visibleRoutes), [visibleRoutes])
  const underDocked = React.useMemo(() => namesUnderDocked(visibleObjects, nets.contacts, { grid, boost: detail.textBoost, advanceEm: monoAdvanceEm() }), [visibleObjects, nets.contacts, grid, detail.textBoost])
  const wirePreview = showPinNumbers && detail.labels ? preview?.points : undefined
  const terminals = React.useMemo(() => ({
    showPinNumbers, wirePreview, connected: nets.connected, contacts: nets.contacts, covered, selected: selectedObjects,
    sheeted: onSheet, routes: visibleRoutes, wiresAt, underDocked, netColor: pinNetColor, onPinPointerDown, onPinPointerMove, onPinPointerUp,
  }), [showPinNumbers, wirePreview, nets, covered, selectedObjects, onSheet, visibleRoutes, wiresAt, underDocked, pinNetColor, onPinPointerDown, onPinPointerMove, onPinPointerUp])
  const pinPlane = React.useMemo(() => ({ target: boardPins, terminals }), [boardPins, terminals])
  const objectViews = React.useMemo(
    () =>
      visibleObjects.map((o) => (
        <div key={o.id} data-body={o.id} className="absolute top-0 left-0 transition-opacity duration-150 motion-reduce:transition-none" style={lit && !lit.has(o.id) ? { opacity: 0.22 } : undefined}>
          <ComponentView
            object={o}
            grid={grid}
            detail={detail}
            live={live}
            sheeted={labelsOnCanvas && sheeted(o)}
            selected={selectedObjects.has(o.id)}
            parts={drawnParts}
            sim={simStore}
            onBodyPointerDown={onBodyPointerDown}
            onBodyPointerMove={onBodyPointerMove}
            onBodyPointerUp={onBodyPointerUp}
            onBodyContextMenu={onBodyContextMenu}
            onPartChange={setPart}
            mayTurn={mayTurn}
            onFieldPointerDown={onFieldPointerDown}
            leadCuts={leadCuts.get(o.id)}
          />
        </div>
      )),
    [leadCuts, visibleObjects, grid, detail, live, labelsOnCanvas, sheeted, selectedObjects, drawnParts, simStore, onBodyPointerDown, onBodyPointerMove, onBodyPointerUp, onBodyContextMenu, setPart, mayTurn, onFieldPointerDown, lit],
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
    className={fieldDocked ? "max-h-none w-full gap-3 rounded-none border-0 py-3 shadow-none ring-0" : cn("absolute top-12 right-3 max-h-[calc(100%-3.75rem)] max-md:top-3 max-md:left-[4.75rem] max-md:[@media(max-height:460px)]:left-[13.5rem] max-md:w-auto max-md:max-h-[max(45%,min(17rem,calc(100%-6.5rem)))]", !fieldInSheet && "max-md:right-12")}
    selected={selectedObjectList}
    damage={shown.damage}
    sim={shown}
    onChange={sch.setProps}
    parts={sch.doc.parts}
    onPart={sch.setPart}
    onVariant={sch.setVariant}
    wiredPinsOf={sch.wiredPinsOf}
    onFirmware={(id, name, bytes) => {
      builds.cancel(id)
      return onFirmware(id, name, bytes)
    }}
    serialOf={serialOf}
    onOpenSerial={openSerial}
    onCode={(id) => {
      setCodeBoardId(id)
      setCodeOpen(true)
    }}
    onHdl={setHdlId}
    onRotate={(d) => turn(d)}
    onFlip={(axis) => mirror(axis)}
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
        <div ref={stageRef} data-slot="dot-field-stage" onPointerDownCapture={takeKeys} className={cn("relative min-h-0 flex-1 overflow-clip", dock.maximized && "h-0 flex-none")} aria-hidden={dock.maximized || undefined}>
          {signals?.picking && (
            <div data-slot="pick-hint" className="absolute bottom-16 left-1/2 z-20 pointer-events-none flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-md border bg-background/95 px-3 py-1 text-xs whitespace-nowrap shadow-sm backdrop-blur-sm">
              <span className="truncate">
                Click the wire or pin for <span className="font-mono font-semibold">{signals.picking.toUpperCase()}</span>
                <span className="text-muted-foreground"> · Esc goes back</span>
              </span>
            </div>
          )}
          {armed && (
            <div
              data-slot="placement-hint"
              className="absolute bottom-16 left-1/2 z-20 pointer-events-none flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-md border bg-background/95 py-1 pr-1 pl-3 text-xs whitespace-nowrap shadow-sm backdrop-blur-sm pointer-coarse:top-3 pointer-coarse:bottom-auto pointer-coarse:rounded-full pointer-coarse:border-foreground pointer-coarse:bg-foreground pointer-coarse:text-background"
            >
              <span className="truncate">
                <span className="pointer-coarse:hidden">Click the field to place </span>
                <span className="hidden pointer-coarse:inline">Placing </span>
                <span className="font-semibold">{getMeta(armed)?.name ?? armed}</span>
                <span className="text-muted-foreground pointer-coarse:hidden"> · Shift+click places more · Esc cancels</span>
                <span className="hidden opacity-75 pointer-coarse:inline"> · tap the bench</span>
              </span>
              <button type="button" onClick={() => onArmedChange?.(null)} className="pointer-events-auto shrink-0 rounded px-2 py-0.5 font-medium hover:bg-muted pointer-coarse:hover:bg-transparent">
                Cancel
              </button>
            </div>
          )}
          <div
            ref={containerRef}
            data-slot="dot-field-viewport"
            className={cn("absolute inset-0 touch-none select-none", cursor)}
            style={{ ["--wire-cursor" as string]: shownCue ? "var(--cursor-precise)" : "move" }}
            onPointerDownCapture={(e) => {
              if (canvasPress.isPassing()) return
              countPress(e)
              // A long press opens the field menu without a contextmenu event on iOS: add there.
              if (e.pointerType === "touch") {
                menuPoint.current = toWorld(e.clientX, e.clientY)
                menuClient.current = { x: e.clientX, y: e.clientY }
              }
              wirePress.current = null
              if (tool === "hand" && e.button === 0 && !armed) {
                e.stopPropagation()
                return startPan(e)
              }
              if (!primaryClick(e)) return
              if (drag.active) {
                e.stopPropagation()
                endMove()
              } else if (pending?.mode === "drag") {
                e.stopPropagation()
                releaseDrawing(e.clientX, e.clientY)
              } else if (!pending && !armed && !probing && !spaceHeld && (wireArmed || tool === "wire")) {
                const under = endUnder(e.clientX, e.clientY)
                if (wiring.sheet.pinsAt(under.at).some((pin) => covered.has(pin.key))) return
                e.stopPropagation()
                setWireArmed(null)
                startAt(under, "click")
              }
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
              <svg data-slot="conflict-glow" className="pointer-events-none absolute top-0 left-0 overflow-visible" width={1} height={1}>
                <g data-band="" />
                <PendingWireLayer pending={pendingLook} grid={grid} scale={scale} part="glow" />
              </svg>
              {detail.canvas ? (
                <>
                  <FieldCanvas parts={drawnParts} objects={staticObjects} routes={staticRoutes} view={view} grid={grid} scale={scale} colorOf={colorOf} netOf={nets.netOfWire} raster={symbolRaster} covered={covered} selectedObjects={selectedObjects} selectedWires={selectedRuns} plates={wirePlates} marks={staticMarks} lit={lit} />
                  <div ref={dragLayerRef} data-slot="field-drag-layer" className="pointer-events-none absolute top-0 left-0">
                    {lifted.size > 0 && <FieldCanvas parts={drawnParts} objects={liftedObjects} routes={liftedRoutes} view={view} grid={grid} scale={scale} colorOf={colorOf} netOf={nets.netOfWire} raster={symbolRaster} covered={covered} selectedObjects={selectedObjects} selectedWires={selectedRuns} plates={wirePlates} marks={liftedMarks} />}
                  </div>
                </>
              ) : (
                <>
                  <BoardPinPlane value={pinPlane}>{objectViews}</BoardPinPlane>
                  <div ref={dragLayerRef} data-slot="field-drag-layer" className="pointer-events-none absolute top-0 left-0">
                    {liftedArea && <TextCanvas objects={liftedLabels} view={liftedArea} grid={grid} scale={scale} text={sheetText} raster={textRaster} bare={bareLabels} />}
                  </div>
                </>
              )}
              {canvasPress.layer}
              <PinTurnLayer corners={detail.canvas ? NO_CORNERS : wiring.corners} scale={scale} grid={grid} conflict={pendingLook?.conflict} />
              {!detail.canvas && <SelectionLayer objects={visibleObjects} wires={wirePlates} selectedObjects={selectedObjects} grid={grid} />}
              {!detail.canvas && (
              <WireLayer
                routes={visibleRoutes}
                grid={grid}
                scale={scale}
                selected={selectedRuns}
                hoveredNet={hoveredNet}
                colorOf={colorOf}
                netOfWire={nets.netOfWire}
                dots={wiring.dots}
                dangling={wiring.dangling}
                corners={wiring.corners}
                flow={flow}
                veils={nameVeils}
                lifted={!!pendingLook}
                onWirePointerDown={onWirePointerDown}
                onWirePointerEnter={onWirePointerEnter}
                onWirePointerLeave={onWirePointerLeave}
              />
              )}
              {labelsOnCanvas && <TextCanvas objects={labelledObjects} view={view} grid={grid} scale={scale} text={sheetText} raster={textRaster} bare={bareLabels} />}
              <svg data-slot="rubber-band" className="pointer-events-none absolute top-0 left-0 overflow-visible" width={1} height={1}>
                <g />
              </svg>
              {unlaid && unlaid.edits === sch.edits && (
                <svg data-slot="unlaid" className="pointer-events-none absolute top-0 left-0 overflow-visible" width={1} height={1}>
                  {unlaid.at.map((p) => (
                    <circle key={`${p.x},${p.y}`} data-unlaid={`${p.x},${p.y}`} cx={p.x} cy={p.y} r={0.45 * grid} fill="none" stroke="var(--destructive)" strokeWidth={2} strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />
                  ))}
                </svg>
              )}
              <PendingWireLayer pending={pendingLook} grid={grid} scale={scale} part="route" />
              {/* Above the wires: a pin on a wire has to stay visible and clickable. */}
              <div ref={setBoardPins} className="contents" />
              {symbols.length > 0 && <PinLayer {...terminals} objects={symbols} grid={grid} detail={detail} />}
              <OpenEndCue cue={shownCue} grid={grid} scale={scale} />
              <PendingWireLayer pending={pendingLook} grid={grid} scale={scale} part="marks" />
              {lineModeAt && (
                <div
                  data-slot="line-mode"
                  className="pointer-events-none absolute rounded-sm border border-border bg-popover px-1 leading-none text-popover-foreground tabular-nums shadow-sm"
                  style={{ left: lineModeAt.x + 12 / scale, top: lineModeAt.y + 12 / scale, fontSize: 11 / scale, paddingTop: 2 / scale, paddingBottom: 2 / scale, borderWidth: 1 / scale }}
                >
                  {lineModeTag(pending?.d.mode ?? lineMode)}
                </div>
              )}
              <PortBadges sources={serialList} objects={docObjects} grid={grid} scale={scale} unread={serialUnread} onOpen={openSerial} />
              {arriving.map((a) => <LoadingGhost key={a.key} defId={a.defId} at={a.at} grid={grid} scale={scale} placed />)}
              {armed && armedAt && <PlacementGhost showPinNumbers={showPinNumbers} defId={armed} at={armedAt} grid={grid} scale={scale} detail={detail} sim={simStore} colorOf={colorOf} raster={symbolRaster} />}
              {quick && quickPreview && <PlacementGhost showPinNumbers={showPinNumbers} defId={quickPreview} at={quick.world} grid={grid} scale={scale} detail={detail} sim={simStore} colorOf={colorOf} raster={symbolRaster} />}
              {markRect && (
                <div data-slot="field-hover-mark" className="pointer-events-none absolute rounded-md ring-2 ring-selection/70" style={{ left: markRect.x - 4 / scale, top: markRect.y - 4 / scale, width: markRect.w + 8 / scale, height: markRect.h + 8 / scale, ["--tw-ring-width" as string]: `${2 / scale}px` }} />
              )}
              {pinRect && (
                <div data-slot="field-pin-mark" className="pointer-events-none absolute rounded-full border-warning motion-safe:animate-pulse" style={{ left: pinRect.x + pinRect.w / 2 - 10 / scale, top: pinRect.y + pinRect.h / 2 - 10 / scale, width: 20 / scale, height: 20 / scale, borderWidth: 3 / scale }} />
              )}
              {wireArmed && <PendingWireLayer pending={{ points: [wireArmed], corners: [], color: DEFAULT_SIGNAL_COLOR, refused: false, landing: false }} grid={grid} scale={scale} part="marks" />}
              {ghosts && ghosts.length > 0 && (
                <GhostLayer ghosts={ghosts} objects={docObjects} parts={drawnParts} grid={grid} scale={scale} colorOf={colorOf} raster={symbolRaster} />
              )}
              {voltages.length > 0 && detail.labels && <NetVoltageLayer voltages={voltages} places={voltagePlaces} grid={grid} textScale={textScale} />}
              <MeasureLayer tips={tips} held={heldTips} clamps={clampMarks} grid={grid} taps={busTaps} />
              <BodyMask objects={visibleObjects} grid={grid} />
              <div
                ref={marqueeRef}
                data-slot="dot-field-selection"
                className="pointer-events-none absolute top-0 left-0 border border-selection bg-selection/10"
                style={{ display: "none" }}
              />
            </div>
            {tool === "hand" && <div data-slot="hand-overlay" aria-hidden className={cn("absolute inset-0 z-[5]", panning ? "cursor-grabbing" : "cursor-grab")} />}
          </div>

          <div className="pointer-events-none absolute bottom-16 left-4 flex flex-col items-start gap-2 *:pointer-events-auto max-md:bottom-24">
            {atRest.open && <OperatingPointCard answer={atRest.answer} objects={docObjects} onClose={hideAtRest} onPointerDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()} />}
            <ProbeReadout tips={tips} reading={probeReading} sim={shown} onClear={measure.clear} onPointerDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()} />
          </div>
          <SimControls
            className="absolute bottom-4 left-4"
            sim={sim}
            speed={speed}
            started={started}
            onToggle={() => setSimRunning((r) => !r)}
            onRestart={restartBench}
            onSpeedChange={setSpeed}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
          />
          {selectedWireList.length > 0 && selectedObjectList.length === 0 && (
            <WirePalette
              className={cn("absolute top-12 right-3 max-md:top-3", !fieldInSheet && "max-md:right-12")}
              active={activeColors}
              overridden={anyOverridden}
              onPick={paintSelected}
              onReroute={rerouteSelected}
              onDelete={sch.removeSelected}
              onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            />
          )}
          {!fieldInSheet && !fieldShown && <FieldToggle problems={problems} onOpen={() => showField(true)} className="absolute top-3 right-3 z-10" />}
          {!fieldDocked && !(armed && (isPhone || sizeClass.shortHeight)) && inspector}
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
          {(() => {
            const bar = <FieldToolbar docked={!!toolSlot} active={activeTool} onTool={chooseTool} wireMode={pending?.d.mode ?? lineMode} onWireMode={chooseLineMode} showAngles={!armed && !probing && (tool === "wire" || !!pending)} />
            return toolSlot ? createPortal(bar, toolSlot) : bar
          })()}
          {toolHint && <ToolHint text={toolHint} className={belowBanner ? "top-14" : undefined} />}
          <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
          <ScaleBar className={cn("absolute right-4 bottom-14 pointer-coarse:bottom-16", inspectorFloats && "md:right-[19.5rem]")} scale={scale} grid={grid} />
          <ZoomControls className={cn("absolute right-4 bottom-4", inspectorFloats && "md:right-[19.5rem]")} scale={scale} onZoomIn={zoomIn} onZoomOut={zoomOut} onReset={reset} />
          {hover && !pending && <FieldReadout target={hover.target} x={hover.x} y={hover.y} objects={sch.doc.objects} runEnds={runEnds} sim={shown} />}
        </div>
        <Dock
          layout={dock}
          onLayout={setDock}
          badges={dockBadges}
          render={renderTab}
          cornerFree={benchHidden || !paletteToggle}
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
        <ContextMenuItem data-action="join-here" onClick={() => menuClient.current && joinUnderPointer(menuClient.current)}>
          Join wires here
          <ContextMenuShortcut>{labelFor(KEYMAP.joinHere)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={!canUndo} onClick={undo}>
          Undo
          <ContextMenuShortcut>{labelFor(KEYMAP.undo)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!canRedo} onClick={redo}>
          Redo
          <ContextMenuShortcut>{labelFor(KEYMAP.redo)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={!hasSelection} onClick={cut}>
          Cut
          <ContextMenuShortcut>{labelFor(KEYMAP.cut)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasSelection} onClick={copy}>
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
        <ContextMenuItem disabled={!hasObjects} onClick={() => turn(1)}>
          Rotate clockwise
          <ContextMenuShortcut>{labelFor(KEYMAP.rotate)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasObjects} onClick={() => turn(-1)}>
          Rotate counter-clockwise
          <ContextMenuShortcut>{labelFor(KEYMAP.rotateBack)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasObjects} onClick={() => mirror("horizontal")}>
          Mirror horizontally
          <ContextMenuShortcut>{labelFor(KEYMAP.flipHorizontal)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasObjects} onClick={() => mirror("vertical")}>
          Mirror vertically
          <ContextMenuShortcut>{labelFor(KEYMAP.flipVertical)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasSelection} onClick={sch.removeSelected}>
          Delete
          <ContextMenuShortcut>{labelFor(KEYMAP.remove)}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={sch.selectedWires.size === 0} onClick={rerouteSelected}>
          Re-route wire
          <ContextMenuShortcut>{labelFor(KEYMAP.reroute)}</ContextMenuShortcut>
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
      {fieldInSheet &&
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
            onProblemAction={onProblemAction}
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
      {!fieldInSheet && (
        <FieldPanel
          open={fieldShown}
          onOpenChange={showField}
          objects={docObjects}
          problems={problems}
          activeProblem={activeProblem}
          onProblem={goToProblem}
          onProblemAction={onProblemAction}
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
            board={codeBoard}
            boards={boards}
            onPick={(id) => sch.selectObject(id)}
            onFiles={sch.setProject}
            onCode={sch.setCode}
            progress={codeBoard ? builds.progress.get(codeBoard.id) : undefined}
            onBuildJob={builds.run}
            onBuildCancel={builds.cancel}
            onBuild={sch.setBuild}
            onDebug={sch.setDebug}
            debug={debug}
            debugImage={codeBoard ? debugImages.get(codeBoard.id) : undefined}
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
