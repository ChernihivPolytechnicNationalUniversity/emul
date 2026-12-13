/**
 * The Computer tab's one line on a silent or garbled port, from the firmware's own USART setup
 * (emul-kb protocols/research/bus-decisions-uart-detect.md, B6): the students' cases S1 (printf
 * retargeted to the wrong USART on a Nucleo-144), S1b (the GPIO left out of AF7), S2 (an Uno at
 * 9600 read at 115 200), and the board with no firmware. It speaks only when the port is open and
 * silent for a second, or after a few line faults, and never changes the port itself.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { rewire } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { nucleoSerial } from "@/schematic/examples"
import { SimLoop } from "@/sim/loop"
import { SerialStore } from "@/components/computer/serial-store"
import { exampleBase64 } from "../lib/firmware"
import { diagnosePort, type DiagnosisInput } from "@/components/computer/port-diagnosis"
import { lineFrame, nominalBaud } from "@/sim/usart-line"
import type { UsartLine, UsartPadState } from "@/sim/core-host"
import type { McuStatus } from "@/sim/loop"
import { padName, parsePad } from "@/mcu/pads"

const pad = (name: string) => parsePad(name)!
const padState = (name: string, dir: "tx" | "rx", routed: boolean, mode: string, af?: number): UsartPadState => ({ pad: pad(name), dir, routed, mode, ...(af === undefined ? {} : { af }) })

function usart(name: string, over: Partial<UsartLine> = {}): UsartLine {
  return { name, enabled: false, tx: false, rx: false, baud: 0, dataBits: 8, parity: "none", stopBits: 1, invert: false, pads: [], ...over }
}

/** A Nucleo-F429ZI: USART3 on PD8/PD9 is the ST-LINK's VCP; USART2 on PA2/PA3 is not on it. */
function nucleo(usart3: Partial<UsartLine>, usart2: Partial<UsartLine> = {}): UsartLine[] {
  return [
    usart("USART2", { pads: [padState("PA2", "tx", false, "input", 7), padState("PA3", "rx", false, "input", 7)], ...usart2 }),
    usart("USART3", { pads: [padState("PD8", "tx", false, "input", 7), padState("PD9", "rx", false, "input", 7)], ...usart3 }),
  ]
}

const status = (uarts: UsartLine[], over: Partial<McuStatus> = {}) => ({ running: true, halted: null, powered: true, uarts, ...over }) as unknown as McuStatus

function input(mcu: McuStatus | undefined, over: Partial<DiagnosisInput> = {}): DiagnosisInput {
  return {
    port: { object: "U1", open: true, plugged: true, baud: 115200, frame: "8N1" },
    line: { listen: [{ mcu: "U1", pad: pad("PD8") }], drive: [{ mcu: "U1", pad: pad("PD9") }] },
    openedAt: 0,
    log: { lastRx: null, framing: 0, parity: 0 },
    now: 2,
    mcu: () => mcu,
    runsFirmware: () => true,
    ref: () => "U1",
    pin: (_o, p) => padName(p),
    ...over,
  }
}

describe("a silent or garbled port explained", () => {
  it("S1: printf on USART2 of a Nucleo-144 — PD8 (USART3_TX) is silent, USART2 sends on PA2", () => {
    const d = diagnosePort(input(status(nucleo({}, { enabled: true, tx: true, baud: 115200, pads: [padState("PA2", "tx", true, "AF7", 7)] }))))
    expect(d?.tone).toBe("error")
    expect(d?.text).toBe("Nothing on PD8 (USART3_TX): USART3 is off. U1's USART2 is sending on PA2, which is not on this port.")
    expect(d?.fix).toBeUndefined()
  })

  it("S1b: USART3 set up, PD8 left a GPIO input", () => {
    const d = diagnosePort(input(status(nucleo({ enabled: true, tx: true, rx: true, baud: 115108 }))))
    expect(d?.text).toBe("USART3 is on, but PD8 is a GPIO input, not AF7: the USART sends, the pin does not.")
  })

  it("S2: an Uno at Serial.begin(9600) read at 115 200 — said at once, the fix as a button", () => {
    const uno = [usart("USART0", { enabled: true, tx: true, rx: true, baud: 9615.38, pads: [padState("PD1", "tx", true, "TXD"), padState("PD0", "rx", true, "RXD")] })]
    const at = (framing: number, lastRx: number | null) => diagnosePort(input(status(uno), { line: { listen: [{ mcu: "U1", pad: pad("PD1") }], drive: [] }, log: { lastRx, framing, parity: 0 }, now: 2 }))
    // Plausible garbage and no fault yet: the model knows the rates differ all the same.
    const d = at(0, 1.9)
    expect(d?.text).toBe("U1 USART0 sends 9600 8N1 on PD1 — the port is at 115200 8N1.")
    expect(d?.fix).toEqual({ baud: 9600, frame: "8N1" })
  })

  it("an Uno's 117 647 Bd is the port's 115 200 (+2.1 %): silent and set up right is the firmware not printing", () => {
    const uno = [usart("USART0", { enabled: true, tx: true, baud: 117647, pads: [padState("PD1", "tx", true, "TXD")] })]
    const d = diagnosePort(input(status(uno), { line: { listen: [{ mcu: "U1", pad: pad("PD1") }], drive: [] } }))
    expect(d?.tone).toBe("note")
    expect(d?.text).toMatch(/ready on PD1 at 115200 8N1: the firmware has sent nothing/)
    expect(d?.fix).toBeUndefined()
  })

  it("a board with no firmware, a stopped core, a core in reset", () => {
    expect(diagnosePort(input(undefined, { line: { listen: [], drive: [] } }))?.text).toBe("U1 has no firmware: nothing drives the port's line.")
    expect(diagnosePort(input(status([], { halted: "HardFault" })))?.text).toBe("U1 stopped: HardFault.")
    expect(diagnosePort(input(status([], { running: false })))?.text).toBe("U1 is held in reset.")
  })

  it("says nothing while bytes come, before a second of silence, or on a closed port", () => {
    const off = status(nucleo({}))
    expect(diagnosePort(input(off, { log: { lastRx: 1.8, framing: 0, parity: 0 }, now: 2 }))).toBeNull()
    expect(diagnosePort(input(off, { openedAt: 1.5, now: 2 }))).toBeNull()
    expect(diagnosePort(input(off, { port: { object: "U1", open: false, plugged: true, baud: 115200, frame: "8N1" } }))).toBeNull()
  })

  it("names a frame and a rate as a port offers them", () => {
    expect(lineFrame({ dataBits: 7, parity: "even", stopBits: 2 })).toBe("7E2")
    expect([9615.38, 117647, 31250].map(nominalBaud)).toEqual([9600, 115200, 31250])
  })
})

describe("on a real Nucleo-F429ZI port", () => {
  const doc = nucleoSerial.build(GRID)
  const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
  const term = doc.objects.find((o) => o.def === "serial-terminal")!
  rewire(doc, (w) => (w.from.object === term.id || w.to.object === term.id ? null : w))
  doc.objects = doc.objects.filter((o) => o.id !== term.id)
  u.props = { ...u.props, firmware: "nucleo-uart.elf", firmwareData: exampleBase64("nucleo-uart.elf") }
  const port = `${u.id}:VCP-RX`
  const loop = new SimLoop()
  const store = new SerialStore()
  let clock = 0
  let snap: ReturnType<SimLoop["snapshot"]> = null
  const run = (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 30)
      loop.advance(clock)
      const s = loop.snapshot()
      if (s) {
        snap = s
        store.push(s.serial)
      }
    }
  }
  const diagnose = () => {
    const st = snap!.ports[port]
    const log = store.peek(port)
    return diagnosePort({
      port: { object: u.id, open: st.open, plugged: st.plugged, baud: st.baud, frame: st.frame },
      line: st.line,
      openedAt: st.openedAt,
      log: { lastRx: log?.lastRx ?? null, framing: log?.framing ?? 0, parity: log?.parity ?? 0 },
      now: snap!.time,
      mcu: (o) => snap!.mcus[o],
      runsFirmware: () => true,
      ref: () => "U1",
      pin: (_o, p) => padName(p),
    })
  }

  beforeAll(() => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(clock)
    loop.setPortLines(port, { open: true, dtr: true, rts: true })
    run(0.35)
  })

  it("knows PD8 is on the line the port hears, and USART3 owns it at the firmware's rate", () => {
    const st = snap!.ports[port]
    expect(st.line.listen.map((p) => padName(p.pad))).toContain("PD8")
    const usart3 = snap!.mcus[u.id].uarts?.find((l) => l.name === "USART3")
    expect(usart3?.enabled && usart3.tx).toBe(true)
    expect(usart3?.pads.find((p) => padName(p.pad) === "PD8")?.routed).toBe(true)
    expect(nominalBaud(usart3!.baud)).toBe(115200)
    // Text arrives: nothing to say.
    expect(diagnose()).toBeNull()
  })

  it("the port set to 9600 reads garbage; the line says what the firmware sends", () => {
    loop.setPortFormat(port, 9600, "8N1")
    run(0.4)
    const d = diagnose()
    expect(d?.fix).toEqual({ baud: 115200, frame: "8N1" })
    expect(d?.text).toMatch(/^U1 USART3 sends 115200 8N1 on PD8 — the port is at 9600 8N1\.$/)
    // Set as the button would: the line is quiet about it again.
    loop.setPortFormat(port, 115200, "8N1")
    run(0.4)
    expect(diagnose()).toBeNull()
  })
})

describe("a port that has talked", () => {
  const uno = [usart("USART0", { enabled: true, tx: true, baud: 117647, pads: [padState("PD1", "tx", true, "TXD")] })]
  const at = (lastRx: number, now: number) => diagnosePort(input(status(uno), { line: { listen: [{ mcu: "U1", pad: pad("PD1") }], drive: [] }, log: { lastRx, framing: 0, parity: 0 }, now }))
  it("a sketch printing every couple of seconds is not a silence (DallasTemperature's Simple prints every ~2.1 s)", () => {
    expect(at(10, 12.1)).toBeNull()
  })
  it("a long pause after traffic is said as one, not as nothing since the port opened", () => {
    expect(at(10, 16)?.text).toMatch(/the firmware has sent nothing for 6 s\.$/)
  })
})
