/**
 * The "Nucleo serial console" example: USART3 at 115200 through the VCP pins into the serial
 * terminal, which speaks more than ASCII. The plain port, both ways, is in board-serial.test.ts.
 */
import { describe, expect, it, onTestFinished } from "vitest"
import { GRID } from "@/schematic/geometry"
import { nucleoSerial } from "@/schematic/examples"
import { partKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { ticking } from "../lib/run-bench"
import { variableOn } from "../lib/core-on"
import { exampleBase64 } from "../lib/firmware"

/** The example 0.35 s after power-on. */
function powered() {
  const doc = nucleoSerial.build(GRID)
  const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
  const term = doc.objects.find((o) => o.def === "serial-terminal")!
  u.props = { ...u.props, firmware: "nucleo-uart.elf", firmwareData: exampleBase64("nucleo-uart.elf") }
  const loop = new SimLoop()
  onTestFinished(() => loop.dispose())
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  const run = ticking(loop)
  run(0.35)
  const text = () => loop.snapshot()!.terminals[term.id].text
  return {
    loop, run, text,
    send: (line: string) => loop.sendSerial(term.id, line),
    setTerminal: (props: Record<string, string>) => {
      term.props = { ...term.props, ...props }
      loop.setDoc(doc)
    },
    links: (on: boolean) => loop.setParts({ ...doc.parts, [partKey(u.id, "SB5")]: { on }, [partKey(u.id, "SB6")]: { on } }),
    echoed: () => text().replace(/tick \d+\r\n/g, ""),
    rxCount: () => variableOn(loop, u.id, "rxCount"),
  }
}

describe("nucleo-serial", () => {
  it("sends six Cyrillic letters as 12 bytes in UTF-8 and gets them back readable", () => {
    const { run, send, echoed, rxCount } = powered()
    const before = rxCount()
    send("Привет")
    run(0.03)
    expect(rxCount() - before).toBe(12)
    expect(echoed().slice(-6)).toBe("Привет")
  })

  it("decodes the firmware's own UTF-8 line", () => {
    const { run, text } = powered()
    run(0.75)
    expect(text()).toMatch(/Крок 9\r\n/)
  })

  it("sends six Cyrillic letters as 6 bytes in CP1251", () => {
    const { run, send, setTerminal, rxCount } = powered()
    setTerminal({ charset: "windows-1251" })
    const before = rxCount()
    send("Привет")
    run(0.03)
    expect(rxCount() - before).toBe(6)
  })

  it("goes silent both ways while SB5 and SB6 are open, and comes back when they are closed", () => {
    const { run, send, text, links, echoed, rxCount } = powered()
    links(false)
    run(0.2)
    const [shown, received] = [text(), rxCount()]
    send("hi")
    run(0.4)
    expect.soft(text(), "nothing reaches the terminal").toBe(shown)
    expect.soft(rxCount(), "nothing reaches the firmware").toBe(received)
    links(true)
    run(0.2)
    send("\n")
    run(0.1)
    send("ok")
    run(0.1)
    expect(echoed()).toMatch(/OK/)
  })

  it("reads a baud mismatch as garbage, not silence", () => {
    const { run, text, setTerminal } = powered()
    const before = text().length
    setTerminal({ baud: "9600" })
    run(0.25)
    expect(text().length, "something arrives").toBeGreaterThan(before)
    expect(text().slice(before)).not.toMatch(/tick \d+\r\n/)
  })
})
