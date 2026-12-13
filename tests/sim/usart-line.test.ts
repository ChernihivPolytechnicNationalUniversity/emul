/**
 * A UART line's rate from the firmware's USART, not the edges (emul-kb protocols/research,
 * B5): the loop says which MCU pads sit on each analyser probe's net, and the USART that owns one
 * of them gives the decoder its rate, frame and inversion. On a Nucleo-F429ZI the ST-LINK's VCP
 * lines are PD8 (USART3_TX) and PD9 (USART3_RX); nucleo-uart.elf runs USART3 at 115 200 8N1.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { nucleoSerial } from "@/schematic/examples"
import { SimLoop, type LinePad, type McuStatus } from "@/sim/loop"
import { pinKey } from "@/schematic/types"
import { exampleBase64 } from "../lib/firmware"
import { usartOnLine } from "@/sim/usart-line"
import type { UsartLine } from "@/sim/core-host"
import { padName, parsePad } from "@/mcu/pads"

const pad = (name: string) => parsePad(name)!
const usart = (over: Partial<UsartLine>): UsartLine => ({ name: "USART1", enabled: true, tx: true, rx: true, baud: 9615.38, dataBits: 8, parity: "none", stopBits: 1, invert: false, pads: [], ...over })
const running = (uarts: UsartLine[]) => ({ running: true, uarts }) as unknown as McuStatus

describe("the USART on a line", () => {
  const uno = running([usart({ name: "USART0", pads: [{ pad: pad("PD1"), dir: "tx", routed: true, mode: "TXD" }, { pad: pad("PD0"), dir: "rx", routed: true, mode: "RXD" }] })])
  const on = (...names: string[]): LinePad[] => names.map((n) => ({ mcu: "U1", pad: pad(n) }))

  it("its transmitter's pad: the rate as a port offers it, the actual one, the frame", () => {
    expect(usartOnLine(on("PD1"), () => uno)).toEqual({ mcu: "U1", name: "USART0", baud: 9600, actual: 9615.38, frame: "8N1", invert: false, dir: "tx" })
  })

  it("a line it only listens on says the same rate; a sending pad wins when both are there", () => {
    expect(usartOnLine(on("PD0"), () => uno)?.dir).toBe("rx")
    expect(usartOnLine(on("PD0", "PD1"), () => uno)?.dir).toBe("tx")
  })

  it("nothing for a pin the USART has not taken, a USART off or with no rate, a core not running", () => {
    const pinLeft = running([usart({ pads: [{ pad: pad("PD1"), dir: "tx", routed: false, mode: "input" }] })])
    expect(usartOnLine(on("PD1"), () => pinLeft)).toBeNull()
    expect(usartOnLine(on("PD1"), () => running([usart({ enabled: false, pads: [{ pad: pad("PD1"), dir: "tx", routed: true, mode: "TXD" }] })]))).toBeNull()
    expect(usartOnLine(on("PD1"), () => running([usart({ baud: 0, pads: [{ pad: pad("PD1"), dir: "tx", routed: true, mode: "TXD" }] })]))).toBeNull()
    expect(usartOnLine(on("PD1"), () => ({ ...uno, running: false }))).toBeNull()
    expect(usartOnLine(on("PB5"), () => uno)).toBeNull()
  })
})

describe("analyser probes on a real Nucleo-F429ZI's VCP", () => {
  const doc = nucleoSerial.build(GRID)
  const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
  u.props = { ...u.props, firmware: "nucleo-uart.elf", firmwareData: exampleBase64("nucleo-uart.elf") }
  const loop = new SimLoop()
  let snap: ReturnType<SimLoop["snapshot"]> = null

  beforeAll(() => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setProbes([
      { id: "tx", a: pinKey(u.id, "VCP-RX"), b: null },
      { id: "rx", a: pinKey(u.id, "VCP-TX"), b: null },
    ])
    loop.setLogic(true)
    loop.setRunning(true)
    for (let clock = 0; clock <= 300; clock += 30) {
      loop.advance(clock)
      snap = loop.snapshot() ?? snap
    }
  })

  it("each probe knows the MCU pad on its net, and the decoder gets USART3's 115 200 8N1", () => {
    const lines = snap!.probeLines
    const names = (id: string) => (lines[id] ?? []).map((p) => padName(p.pad))
    expect([...names("tx"), ...names("rx")].sort()).toEqual(["PD8", "PD9"])
    const u3 = usartOnLine([...(lines.tx ?? []), ...(lines.rx ?? [])], (o) => snap!.mcus[o])
    expect(u3).toMatchObject({ mcu: u.id, name: "USART3", baud: 115200, frame: "8N1", invert: false, dir: "tx" })
  })
})
