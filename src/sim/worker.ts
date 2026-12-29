/// <reference lib="webworker" />
import type { PartState } from "@/schematic/types"
import type { Circuit, FlowGraph } from "@/schematic/circuit"
import type { Failure } from "./engine"
import { loadEsp8266, type CoreTransport, type FromCore } from "./core-host"
import { espChipById } from "@/mcu/esp8266/chip"
import { LoadProfile, type SimLoad } from "./load-profile"
import { SimLoop, type HeldPins, type Probe, type Snapshot } from "./loop"
import { defIds, defsQueue, getMeta } from "@/schematic/registry"
import type { SoundMessage } from "./sound-stream"
import type { TimingSettings } from "./timing"
import type { CoreDebugCommand, DebugStop, InspectReply, InspectRequest } from "@/debug/protocol"

/** How often the worker reports back to the UI. */
const REPORT_MS = 50
const SECOND_MS = 1000
/** Tick period while running; the loop catches up by wall clock, so this only sets the grain. */
const TICK_MS = 4

export type ToWorker =
  | { t: "circuit"; circuit: Circuit }
  | { t: "flow"; flow: FlowGraph }
  | { t: "parts"; parts: Record<string, PartState> }
  | { t: "probes"; probes: Probe[] }
  | { t: "trace"; bucket: number }
  | { t: "logic"; on: boolean }
  | { t: "running"; running: boolean }
  | { t: "speed"; speed: number }
  /** Open the boards' ports as a run starts, with DTR and RTS or without; null leaves them closed. */
  | { t: "opensPorts"; lines: { dtr: boolean } | null }
  /** Fixed 20 µs steps or adaptive ones at a precision (src/sim/timing.ts). */
  | { t: "timing"; timing: TimingSettings }
  | { t: "restart" }
  | { t: "air"; name: string }
  /** Text typed into a serial terminal. */
  | { t: "serial"; object: string; text: string }
  | { t: "serialBytes"; object: string; bytes: number[] }
  | { t: "serialBreak"; object: string }
  /** What the PC asks of a part over its USB (a CH341A's transfer). */
  | { t: "partCommand"; object: string; cmd: unknown }
  | { t: "portLines"; id: string; open?: boolean; dtr?: boolean; rts?: boolean }
  | { t: "portReset"; id: string }
  | { t: "portFormat"; id: string; baud: number; frame: string }
  /** An output report the PC sends a board's HID function (the lock keys' LEDs). */
  | { t: "hidOutput"; id: string; report: number[] }
  /** The PC's lock keys, as if pressed on another keyboard: every board keyboard's LEDs follow. */
  | { t: "hidLocks"; num?: boolean; caps?: boolean; scroll?: boolean }
  /** A debugger command for a board's core (breakpoints, vector catch, resume, a step). */
  | { t: "debug"; object: string; cmd: CoreDebugCommand }
  /** Registers and memory of a board's core; answered with `inspected` and the same id. */
  | { t: "inspect"; id: number; object: string; req: InspectRequest }
  /** What a DC analysis of this bench holds as it is; answered with `held` and the same id. */
  | { t: "held"; id: number }
  /** Reset one board's core (the debugger's restart). */
  | { t: "reset-core"; object: string }
  | { t: "audio"; port: MessagePort | null }

export type FromWorker =
  | { t: "snapshot"; snapshot: Snapshot | null }
  | { t: "failure"; failure: Failure }
  | { t: "started" }
  /** Cores stopped for the debugger; the bench is paused. */
  | { t: "debug-stop"; stops: { object: string; stop: DebugStop }[] }
  /** The bench started or stopped on its own account (a stop, a step): the UI's Run/Pause follows. */
  | { t: "running"; running: boolean }
  | { t: "inspected"; id: number; reply: InspectReply | null }
  | { t: "held"; id: number; held: HeldPins | null }
  | { t: "second"; second: SimSecond }
  /** A core's own worker broke. */
  | { t: "core-error"; message: string }

/** A second of running: the speed reached, the one asked for, and where the time went. */
export type SimSecond = { rate: number | null; speed: number; load: SimLoad }

const loop = new SimLoop()
const profile = new LoadProfile()
loop.profile = profile
// Each core in a worker of its own, when the page is cross-origin isolated (SharedArrayBuffer);
// otherwise every core runs in this thread.
if (typeof SharedArrayBuffer !== "undefined" && (self as { crossOriginIsolated?: boolean }).crossOriginIsolated)
  loop.spawnCore = (): CoreTransport => {
    const w = new Worker(new URL("../mcu/core-worker.ts", import.meta.url), { type: "module" })
    w.onerror = (e) => {
      e.preventDefault()
      post({ t: "core-error", message: e.message || "did not load" })
    }
    return {
      post: (msg, transfer) => w.postMessage(msg, transfer ?? []),
      onMessage: (cb) => (w.onmessage = (e) => cb(e.data as FromCore)),
      terminate: () => w.terminate(),
    }
  }
const post = (msg: FromWorker) => {
  // Display frames are megabytes each: hand them over instead of copying.
  const transfer: Transferable[] = []
  if (msg.t === "snapshot" && msg.snapshot) for (const d of Object.values(msg.snapshot.displays)) if (d.frame) transfer.push(d.frame)
  ;(self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer)
}

loop.onFailure = (failure) => post({ t: "failure", failure })

/** The running state the UI was last told, or told us. */
let reported = false
/** The bench runs or not as the loop now has it: the timer follows, and the UI hears of a change it did not ask for. */
function syncRunning() {
  setTimer(loop.running)
  if (!loop.running) sound({ t: "pause" })
  if (loop.running === reported) return
  reported = loop.running
  post({ t: "running", running: loop.running })
}
loop.onDebugStop = (stops) => {
  // The picture at the stop, then the stop: the UI shows the bench as it was at that instant.
  post({ t: "snapshot", snapshot: loop.snapshot(true) })
  post({ t: "debug-stop", stops })
  syncRunning()
}

let audio: MessagePort | null = null
const sound = (message: SoundMessage, transfer: Transferable[] = []) => audio?.postMessage(message, transfer)

let timer: ReturnType<typeof setInterval> | null = null
let lastReport = 0
let announced = false
let secondFrom = 0

function tick() {
  const now = performance.now()
  const steps = loop.advance(now)
  const chunk = audio && loop.drainAudio()
  if (chunk) sound({ t: "samples", ...chunk }, [chunk.samples.buffer])
  if (steps > 0 && !announced) {
    announced = true
    post({ t: "started" })
  }
  const stepped = performance.now()
  // A debugger stop in this tick has sent its own picture; a paused bench sends none (null means a restart).
  if (loop.running && now - lastReport >= REPORT_MS) {
    lastReport = now
    post({ t: "snapshot", snapshot: loop.snapshot() })
  }
  const done = performance.now()
  profile.worked(stepped - now, done - stepped)
  if (!loop.running || done - secondFrom < SECOND_MS) return
  post({ t: "second", second: { rate: loop.achievedRate, speed: loop.speed, load: profile.take(done - secondFrom) } })
  secondFrom = done
}

function setTimer(on: boolean) {
  if (on === (timer !== null)) return
  if (on) {
    secondFrom = performance.now()
    profile.reset()
    timer = setInterval(tick, TICK_MS)
  } else {
    clearInterval(timer!)
    timer = null
  }
}

// The worker loads part files of its own, as the page does: a document goes in once its parts are
// here, and every message after it waits its turn, so nothing reaches a bench that is not there yet.
const inOrder = defsQueue()

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data
  const ids = msg.t === "circuit" ? defIds(msg.circuit) : []
  const esp = ids.some((id) => espChipById(getMeta(id)?.chip ?? ""))
  inOrder(ids, () => handle(msg), esp ? loadEsp8266() : undefined)
}

function handle(msg: ToWorker) {
  switch (msg.t) {
    case "circuit":
      loop.setDoc(msg.circuit)
      break
    case "air":
      loop.air = msg.name
      break
    case "flow":
      loop.setFlow(msg.flow)
      break
    case "parts":
      loop.setParts(msg.parts)
      break
    case "probes":
      loop.setProbes(msg.probes)
      break
    case "trace":
      loop.setTraceBucket(msg.bucket)
      break
    case "logic":
      loop.setLogic(msg.on)
      break
    case "running":
      loop.setRunning(msg.running)
      if (!msg.running) sound({ t: "pause" })
      reported = msg.running
      // Pausing keeps the last snapshot on screen; only a restart clears it.
      setTimer(msg.running)
      break
    case "debug":
      loop.debug(msg.object, msg.cmd)
      syncRunning()
      break
    case "reset-core":
      loop.resetCore(msg.object)
      break
    case "inspect":
      void loop.inspect(msg.object, msg.req).then((reply) => {
        const transfer = reply ? reply.memory.map((c) => c.bytes.buffer as ArrayBuffer) : []
        ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ t: "inspected", id: msg.id, reply } satisfies FromWorker, transfer)
      })
      break
    case "held":
      post({ t: "held", id: msg.id, held: loop.heldPins() })
      break
    case "opensPorts":
      loop.opensPorts = msg.lines
      break
    case "speed":
      loop.speed = msg.speed
      break
    case "timing":
      loop.setTiming(msg.timing)
      break
    case "serial":
      loop.sendSerial(msg.object, msg.text)
      break
    case "serialBytes":
      loop.sendSerialBytes(msg.object, msg.bytes)
      break
    case "partCommand":
      loop.partCommand(msg.object, msg.cmd)
      break
    case "serialBreak":
      loop.sendBreak(msg.object)
      break
    case "portLines":
      loop.setPortLines(msg.id, { open: msg.open, dtr: msg.dtr, rts: msg.rts })
      break
    case "portReset":
      loop.pulseDtr(msg.id)
      break
    case "portFormat":
      loop.setPortFormat(msg.id, msg.baud, msg.frame)
      break
    case "hidOutput":
      loop.hidOutput(msg.id, msg.report)
      break
    case "hidLocks":
      loop.setHidLocks({ ...(msg.num !== undefined && { num: msg.num }), ...(msg.caps !== undefined && { caps: msg.caps }), ...(msg.scroll !== undefined && { scroll: msg.scroll }) })
      break
    case "audio":
      audio?.close()
      audio = msg.port
      loop.setAudio(audio !== null)
      break
    case "restart":
      loop.restart()
      loop.setAudio(audio !== null)
      sound({ t: "reset" })
      announced = false
      post({ t: "snapshot", snapshot: null })
      break
  }
}
