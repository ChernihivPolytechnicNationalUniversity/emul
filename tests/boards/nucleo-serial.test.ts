/**
 * The "Nucleo serial console" example: USART3 at 115200 through the VCP pins into the serial
 * terminal, which speaks more than ASCII. The plain port, both ways, is in board-serial.test.ts.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { nucleoSerial } from "@/schematic/examples"
import { partKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { ticking } from "../lib/run-bench"
import { variableOn } from "../lib/core-on"
import { exampleBase64 } from "../lib/firmware"

describe("nucleo-serial", () => {
  const doc = nucleoSerial.build(GRID)
  const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
  const term = doc.objects.find((o) => o.def === "serial-terminal")!
  u.props = { ...u.props, firmware: "nucleo-uart.elf", firmwareData: exampleBase64("nucleo-uart.elf") }

  const loop = new SimLoop()
  const run = ticking(loop)
  const text = () => loop.snapshot()!.terminals[term.id].text
  const echoed = () => text().replace(/tick \d+\r\n/g, "")
  const rxCount = () => variableOn(loop, u.id, "rxCount")

  beforeAll(() => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    run(0.35)
  })

  describe("non-ASCII text", () => {
    it("sends six Cyrillic letters as 12 bytes in UTF-8 and gets them back readable", () => {
      const before = rxCount()
      loop.sendSerial(term.id, "Привет")
      run(0.03)
      expect(rxCount() - before).toBe(12)
      expect(echoed().slice(-6)).toBe("Привет")
    })

    it("decodes the firmware's own UTF-8 line", () => {
      run(0.7)
      expect(text()).toMatch(/Крок 9\r\n/)
    })

    it("sends six Cyrillic letters as 6 bytes in CP1251", () => {
      term.props = { ...term.props, charset: "windows-1251" }
      loop.setDoc(doc)
      const before = rxCount()
      loop.sendSerial(term.id, "Привет")
      run(0.03)
      expect(rxCount() - before).toBe(6)
      term.props = { ...term.props, charset: "utf-8" }
      loop.setDoc(doc)
    })
  })

  it("goes silent both ways while SB5 and SB6 are open, and comes back when they are closed", () => {
    const links = (on: boolean) => loop.setParts({ ...doc.parts, [partKey(u.id, "SB5")]: { on }, [partKey(u.id, "SB6")]: { on } })
    links(false)
    run(0.2)
    const [shown, received] = [text(), rxCount()]
    loop.sendSerial(term.id, "hi")
    run(0.4)
    expect.soft(text(), "nothing reaches the terminal").toBe(shown)
    expect.soft(rxCount(), "nothing reaches the firmware").toBe(received)
    links(true)
    run(0.2)
    loop.sendSerial(term.id, "\n")
    run(0.1)
    loop.sendSerial(term.id, "ok")
    run(0.1)
    expect(echoed()).toMatch(/OK/)
  })

  it("reads a baud mismatch as garbage, not silence", () => {
    const { baud } = term.props!
    term.props = { ...term.props, baud: "9600" }
    loop.setDoc(doc)
    run(0.25)
    expect(text().slice(-40)).not.toMatch(/tick \d+\r\n$/)
    term.props = { ...term.props, baud }
    loop.setDoc(doc)
    run(0.15)
  })
})
