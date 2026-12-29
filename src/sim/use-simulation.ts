import * as React from "react"
import { pinKey, type Damage, type PartState, type Schematic } from "@/schematic/types"
import { FlowGate, TopologyGate } from "./topology"
import type { Circuit } from "@/schematic/circuit"
import { benchAudio } from "./audio"
import { useTimingSettings } from "./timing-settings"
import { getDef } from "@/schematic/registry"
import type { Failure, ProbeReading, Reading, TraceChunk } from "./engine"
import type { BenchMark, HeldPins, LinePad, LogicChunk, McuStatus, PortStatus, Probe, Snapshot, UsbLogLine } from "./loop"
import { reportError, stage } from "@/lib/telemetry/report"
import type { FromWorker, SimSecond, ToWorker } from "./worker"
import type { SerialDelta } from "./serial-log"
import type { HidDelta, HidStatus } from "./hid-log"
import type { DebugStop, InspectReply } from "@/debug/protocol"
import type { DebugBridge } from "@/debug/session"

/** A display panel's picture: the last frame received, its size, and what the panel makes of the signal. */
export type DisplayFrame = { width: number; height: number; frame: Uint8ClampedArray | null; seq: number; status: string }

export type SimReadout = {
  /** Solver advancing. `live` also covers a paused simulation still showing its last state. */
  running: boolean
  /** The voltages and currents are the DC operating point's (use-operating-point.ts), NaN where they never come to rest. */
  atRest?: boolean
  live: boolean
  paused: boolean
  time: number
  /** Simulated seconds per real second actually achieved; null before the first step. */
  rate: number | null
  converged: boolean
  /** True when a source in the circuit has an AC component; RMS values are then available. */
  ac: boolean
  /** Voltage of a pin; undefined when the pin is not part of a solved net. */
  pinVoltage: (object: string, pin: string) => number | undefined
  /** RMS voltage of a pin over the last few cycles; undefined when not solved or not an AC circuit. */
  pinVoltageRms: (object: string, pin: string) => number | undefined
  /** Parts whose state the simulation determines (LEDs), keyed by partKey. */
  parts: Record<string, PartState & { level: number; amps?: number }>
  /** Mean amps per wire id since the previous snapshot, positive from `wire.from` to `wire.to`. */
  wireCurrent: Map<string, number>
  /** Mean |amps| per wire: how much flows regardless of direction. */
  wireCurrentAbs: Map<string, number>
  /** Flow marker position per wire, world px, integrated from the real current by the solver. */
  wirePhase: Map<string, number>
  /** Current into a component pin; undefined when no solved element terminates there. */
  pinCurrent: (object: string, pin: string) => number | undefined
  /** What a probe reads, by the id it was registered under. */
  probe: (id: string) => (ProbeReading & { live: boolean }) | undefined
  /** Burnt components by object id. Cleared on every run. */
  damage: Record<string, Damage>
  /** Operating points of an object's model elements, in model order. */
  readings: (object: string) => Reading[]
  /** State of the emulated MCU on a board object, when it has firmware. */
  mcu: (object: string) => McuStatus | undefined
  /** What a serial terminal has received. */
  terminal: (object: string) => { text: string; framingErrors: number; parityErrors: number; breaks: number } | undefined
  /** The PC's serial ports (board USB bridges), by port id. */
  ports: Record<string, PortStatus>
  /** The HID functions of the boards' own USB, by id. */
  hids: Record<string, HidStatus>
  /** The MCU pads on each analyser probe's net, by probe id. */
  probeLines: Record<string, LinePad[]>
  /** A digital part's own state (an EEPROM's bytes). */
  digital: (object: string) => unknown
  /** What a display panel object shows. */
  display: (object: string) => DisplayFrame | undefined
}

const idle: SimReadout = {
  running: false,
  live: false,
  paused: false,
  time: 0,
  rate: null,
  converged: true,
  ac: false,
  pinVoltage: () => undefined,
  pinVoltageRms: () => undefined,
  parts: {},
  wireCurrent: new Map(),
  wireCurrentAbs: new Map(),
  wirePhase: new Map(),
  pinCurrent: () => undefined,
  probe: () => undefined,
  damage: {},
  readings: () => [],
  mcu: () => undefined,
  terminal: () => undefined,
  ports: {},
  hids: {},
  probeLines: {},
  digital: () => undefined,
  display: () => undefined,
}

/** The readings by the object they are of, in model order. */
export function readingsByObject(readings: readonly Reading[]): SimReadout["readings"] {
  const byObject = new Map<string, Reading[]>()
  for (const r of readings) {
    const list = byObject.get(r.object)
    if (list) list.push(r)
    else byObject.set(r.object, [r])
  }
  for (const list of byObject.values()) list.sort((a, b) => a.element - b.element)
  return (object) => byObject.get(object) ?? []
}

/** Turn the worker's plain data into the lookup shape the components expect. */
function toReadout(s: Snapshot, displays: Map<string, DisplayFrame>): SimReadout {
  return {
    running: true,
    live: true,
    paused: false,
    time: s.time,
    rate: s.rate,
    converged: s.converged,
    ac: s.ac,
    parts: s.parts,
    damage: s.damage,
    wireCurrent: new Map(Object.entries(s.wireCurrent)),
    wireCurrentAbs: new Map(Object.entries(s.wireCurrentAbs)),
    wirePhase: new Map(Object.entries(s.wirePhase)),
    readings: readingsByObject(s.readings),
    pinVoltage: (object, pin) => s.pinVoltage[pinKey(object, pin)],
    pinVoltageRms: (object, pin) => s.pinVoltageRms[pinKey(object, pin)],
    pinCurrent: (object, pin) => s.pinCurrent[pinKey(object, pin)],
    probe: (id) => s.probes[id],
    mcu: (object) => s.mcus[object],
    terminal: (object) => s.terminals[object],
    ports: s.ports ?? {},
    hids: s.hids ?? {},
    probeLines: s.probeLines ?? {},
    digital: (object) => s.digital[object],
    display: (object) => displays.get(object),
  }
}

export type SimOptions = {
  /** Simulated seconds per real second; 1 is real time. */
  speed?: number
  /** Open the boards' ports as a run starts. */
  autoOpen?: boolean
  /** With DTR and RTS asserted. */
  dtrOnOpen?: boolean
  air?: string
  /** Voltages to track across every solver step; the array identity drives the update. */
  probes?: Probe[]
  onFailure?: (f: Failure) => void
  /** Oscilloscope resolution, seconds per sample; 0 collects nothing. */
  traceBucket?: number
  /** Called with every run of oscilloscope samples the worker sends, with the probe ids in order. */
  onTrace?: (chunk: TraceChunk, probes: string[]) => void
  /** Logic analyser on: probed nets are recorded as exact-time edges. */
  logic?: boolean
  onLogic?: (chunk: LogicChunk, probes: string[]) => void
  /** What happened to the boards since the last snapshot (resets, power, a new image); called before `onLogic`, so a log sees a mark before the edges after it. */
  onMarks?: (marks: BenchMark[]) => void
  /** What crossed each serial line since the last snapshot (terminals and the PC's ports). */
  onSerial?: (delta: SerialDelta) => void
  /** Reports each board's HID function sent or was sent since the last snapshot. */
  onHid?: (delta: HidDelta, hids: Record<string, HidStatus>) => void
  /** New lines of each board's USB log (the PC's kernel and its control transfers). */
  onUsbLog?: (delta: Record<string, UsbLogLine[]>) => void
  /** Cores stopped for the debugger; the bench has paused. */
  onDebugStop?: (stops: { object: string; stop: DebugStop }[]) => void
  /** The bench started or stopped on its own (a debugger stop, a step): what `running` should now be. */
  onRunning?: (running: boolean) => void
  /** Once a second while running: the speed reached and what took the time. */
  onSecond?: (second: SimSecond) => void
}

/** The debugger's line to the cores: commands, and reads of registers and memory. */
export type { DebugBridge } from "@/debug/session"

const NO_PROBES: Probe[] = []

/**
 * Runs the electrical simulation on a worker thread, at `speed` × real time.
 * The solver never touches the main thread, so panning, zooming and typing stay smooth
 * however heavy the circuit is. `restart` throws the state away and starts from t = 0.
 */
export function useSimulation(
  doc: Schematic,
  circuit: Circuit,
  running: boolean,
  { speed = 1, autoOpen = false, dtrOnOpen = true, air, probes = NO_PROBES, onFailure, traceBucket = 0, onTrace, logic = false, onLogic, onMarks, onSerial, onHid, onUsbLog, onDebugStop, onRunning, onSecond }: SimOptions = {},
) {
  const [readout, setReadout] = React.useState<SimReadout>(idle)
  /** True once the worker has taken a step: there is then state a restart would throw away. */
  const [started, setStarted] = React.useState(false)
  const workerRef = React.useRef<Worker | null>(null)
  /** Last frame per display object: the worker sends a frame only when it changed. */
  const displaysRef = React.useRef(new Map<string, DisplayFrame>())
  const onFailureRef = React.useRef(onFailure)
  const onTraceRef = React.useRef(onTrace)
  const onLogicRef = React.useRef(onLogic)
  const onMarksRef = React.useRef(onMarks)
  const onSerialRef = React.useRef(onSerial)
  const onHidRef = React.useRef(onHid)
  const onUsbLogRef = React.useRef(onUsbLog)
  const onDebugStopRef = React.useRef(onDebugStop)
  const onRunningRef = React.useRef(onRunning)
  const onSecondRef = React.useRef(onSecond)
  React.useEffect(() => {
    onFailureRef.current = onFailure
    onTraceRef.current = onTrace
    onLogicRef.current = onLogic
    onMarksRef.current = onMarks
    onSerialRef.current = onSerial
    onHidRef.current = onHid
    onUsbLogRef.current = onUsbLog
    onDebugStopRef.current = onDebugStop
    onRunningRef.current = onRunning
    onSecondRef.current = onSecond
  }, [onFailure, onTrace, onLogic, onMarks, onSerial, onHid, onUsbLog, onDebugStop, onRunning, onSecond])
  /**
   * What the worker last said about running (or was last told): the `running` prop is sent
   * only when it differs, so a state the worker reached by itself (a stop, a step) is not
   * sent back to it late — a step that has already finished must not be restarted.
   */
  const workerRunning = React.useRef(false)
  const inspecting = React.useRef(new Map<number, (reply: InspectReply | null) => void>())
  const inspectSeq = React.useRef(0)
  const holding = React.useRef(new Map<number, (held: HeldPins | null) => void>())
  /**
   * A restart sent and not yet acknowledged: snapshots the worker posted before it read the
   * message belong to the run thrown away. Taken, they would land in captures and logs already
   * cleared for the new run, at times past where it starts (an analyser's edges going back in
   * time, a bus log's run counted twice). The worker's acknowledgement is its null snapshot.
   */
  const restarting = React.useRef(false)

  React.useEffect(() => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
    workerRef.current = worker
    worker.onerror = (e) => {
      // Reported here with its place; the page's own handler would report it once more.
      e.preventDefault()
      console.error("Simulation worker:", e.message)
      reportError("sim-worker", e.message || "did not load")
    }
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const msg = e.data
      if (msg.t === "snapshot") {
        if (msg.snapshot && restarting.current) return
        if (!msg.snapshot) restarting.current = false
        if (msg.snapshot && msg.snapshot.trace.count > 0) onTraceRef.current?.(msg.snapshot.trace, msg.snapshot.traceProbes)
        if (msg.snapshot?.marks.length) onMarksRef.current?.(msg.snapshot.marks)
        if (msg.snapshot?.logic) onLogicRef.current?.(msg.snapshot.logic, msg.snapshot.traceProbes)
        if (msg.snapshot && Object.keys(msg.snapshot.serial).length) onSerialRef.current?.(msg.snapshot.serial)
        if (msg.snapshot && Object.keys(msg.snapshot.hid).length) onHidRef.current?.(msg.snapshot.hid, msg.snapshot.hids)
        if (msg.snapshot && Object.keys(msg.snapshot.usbLog).length) onUsbLogRef.current?.(msg.snapshot.usbLog)
        if (msg.snapshot) {
          const displays = displaysRef.current
          for (const [id, d] of Object.entries(msg.snapshot.displays)) {
            const prev = displays.get(id)
            const frame = d.frame ? new Uint8ClampedArray(d.frame) : (prev?.frame ?? null)
            displays.set(id, { width: d.width, height: d.height, frame, seq: d.frame ? (prev?.seq ?? 0) + 1 : (prev?.seq ?? 0), status: d.status })
          }
          for (const id of [...displays.keys()]) if (!(id in msg.snapshot.displays)) displays.delete(id)
        } else displaysRef.current = new Map()
        setReadout(msg.snapshot ? toReadout(msg.snapshot, new Map(displaysRef.current)) : idle)
        // A null snapshot is the worker acknowledging a restart: nothing left to start over from.
        if (!msg.snapshot) setStarted(false)
      } else if (msg.t === "core-error") reportError("core-worker", msg.message)
      else if (msg.t === "second") onSecondRef.current?.(msg.second)
      else if (msg.t === "started") {
        stage("first-step")
        setStarted(true)
      }
      else if (msg.t === "debug-stop") onDebugStopRef.current?.(msg.stops)
      else if (msg.t === "running") {
        workerRunning.current = msg.running
        onRunningRef.current?.(msg.running)
      } else if (msg.t === "inspected") {
        const done = inspecting.current.get(msg.id)
        inspecting.current.delete(msg.id)
        done?.(msg.reply)
      } else if (msg.t === "held") {
        const done = holding.current.get(msg.id)
        holding.current.delete(msg.id)
        done?.(msg.held)
      } else onFailureRef.current?.(msg.failure)
    }
    return () => {
      workerRef.current = null
      worker.terminate()
    }
  }, [])

  const send = React.useCallback((msg: ToWorker) => workerRef.current?.postMessage(msg), [])

  // Topology and values: anything that changes the netlist.
  const [topologyGate] = React.useState(() => new TopologyGate())
  const [flowGate] = React.useState(() => new FlowGate())
  const library = React.useMemo(() => circuit.library?.map((m) => ({ ...m, files: [] })), [circuit.library])
  const topology = React.useMemo(() => topologyGate.latest({ ...circuit, library }), [circuit, library, topologyGate])
  const flow = React.useMemo(() => flowGate.latest(circuit.flow), [circuit.flow, flowGate])
  React.useEffect(() => {
    if (air) send({ t: "air", name: air })
    send({ t: "circuit", circuit: topology })
  }, [send, topology, air])
  React.useEffect(() => {
    send({ t: "flow", flow })
  }, [send, flow])

  // Switch and button states are pushed live; they do not rebuild the netlist.
  React.useEffect(() => {
    send({ t: "parts", parts: doc.parts })
  }, [send, doc.parts])

  React.useEffect(() => {
    send({ t: "probes", probes })
  }, [send, probes])

  React.useEffect(() => {
    send({ t: "speed", speed })
  }, [send, speed])

  React.useEffect(() => {
    send({ t: "opensPorts", lines: autoOpen ? { dtr: dtrOnOpen } : null })
  }, [send, autoOpen, dtrOnOpen])

  // Fixed or adaptive steps, as set for this browser (the speed menu); taken live.
  const timing = useTimingSettings()
  React.useEffect(() => {
    send({ t: "timing", timing })
  }, [send, timing])

  React.useEffect(() => {
    send({ t: "trace", bucket: traceBucket })
  }, [send, traceBucket])

  React.useEffect(() => {
    send({ t: "logic", on: logic })
  }, [send, logic])

  React.useEffect(() => {
    if (running === workerRunning.current) return
    workerRunning.current = running
    send({ t: "running", running })
  }, [send, running])

  const sounding = React.useMemo(() => doc.objects.some((o) => getDef(o.def)?.parts.some((p) => p.type === "sound")), [doc.objects])
  const soundLinked = React.useRef(false)
  React.useEffect(() => {
    if (!running || !sounding) return
    benchAudio.wake()
    if (soundLinked.current) return
    soundLinked.current = true
    void benchAudio.connect().then((port) => {
      if (port) workerRef.current?.postMessage({ t: "audio", port } satisfies ToWorker, [port])
    })
  }, [running, sounding])

  const debug = React.useMemo<DebugBridge>(
    () => ({
      command: (object, cmd) => send({ t: "debug", object, cmd }),
      resetCore: (object) => send({ t: "reset-core", object }),
      inspect: (object, req) =>
        new Promise((resolve) => {
          if (!workerRef.current) return resolve(null)
          const id = ++inspectSeq.current
          inspecting.current.set(id, resolve)
          send({ t: "inspect", id, object, req })
        }),
    }),
    [send],
  )

  /** What a DC analysis of the bench holds as it is (`SimLoop.heldPins`). */
  const heldPins = React.useCallback(
    () =>
      new Promise<HeldPins | null>((resolve) => {
        if (!workerRef.current) return resolve(null)
        const id = ++inspectSeq.current
        holding.current.set(id, resolve)
        send({ t: "held", id })
      }),
    [send],
  )

  const restart = React.useCallback(() => {
    // Only with a worker to acknowledge it: without one, nothing would ever end the wait.
    if (workerRef.current) restarting.current = true
    setReadout(idle)
    setStarted(false)
    send({ t: "restart" })
  }, [send])

  /** Type into a serial terminal on the field. */
  const sendSerial = React.useCallback((object: string, text: string) => send({ t: "serial", object, text }), [send])
  const setPortFormat = React.useCallback((id: string, baud: number, frame: string) => send({ t: "portFormat", id, baud, frame }), [send])
  const sendSerialBytes = React.useCallback((object: string, bytes: number[]) => send({ t: "serialBytes", object, bytes }), [send])
  const sendBreak = React.useCallback((object: string) => send({ t: "serialBreak", object }), [send])
  /** What the PC asks of a part over its USB: a CH341A's transfer. */
  const partCommand = React.useCallback((object: string, cmd: unknown) => send({ t: "partCommand", object, cmd }), [send])
  /** The PC opens or closes a port, or sets DTR/RTS on it. */
  const setPortLines = React.useCallback((id: string, lines: { open?: boolean; dtr?: boolean; rts?: boolean }) => send({ t: "portLines", id, ...lines }), [send])
  /** A DTR pulse: an Uno or a Nano resets. */
  const resetPort = React.useCallback((id: string) => send({ t: "portReset", id }), [send])

  /** The PC sends a board's HID function an output report. */
  const hidOutput = React.useCallback((id: string, report: number[]) => send({ t: "hidOutput", id, report }), [send])
  /** The PC's Num/Caps/Scroll Lock. */
  const setHidLocks = React.useCallback((locks: { num?: boolean; caps?: boolean; scroll?: boolean }) => send({ t: "hidLocks", ...locks }), [send])

  // Pausing freezes the picture: the last state stays on screen, marked paused, until a restart.
  const sim = React.useMemo<SimReadout>(() => {
    if (running) return readout
    if (!readout.live) return { ...idle, damage: readout.damage }
    return { ...readout, running: false, paused: true }
  }, [running, readout])

  return { sim, heldPins, restart, started, sendSerial, sendSerialBytes, sendBreak, partCommand, setPortFormat, setPortLines, resetPort, hidOutput, setHidLocks, debug }
}
