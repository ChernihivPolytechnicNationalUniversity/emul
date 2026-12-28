/**
 * The PC's serial ports: a board with a USB-serial bridge shows up as a port with no wires —
 * here the Nucleo's ST-LINK VCP on USART3. The firmware's ticks arrive, text sent through the
 * port comes back echoed (upper-cased), the port takes the line settings a terminal app sets, and with the
 * USB cable out the port hears nothing and sends nothing.
 */
import { describe, expect, it } from "vitest"
import { rewire } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { nucleoSerial } from "@/schematic/examples"
import { partKey } from "@/schematic/types"
import { exampleBase64 } from "../lib/firmware"
import { started } from "../lib/run-bench"

describe("PC serial ports", () => {
  /** A Nucleo of its own, its port open for 0.35 s. */
  function openPort() {
    const doc = nucleoSerial.build(GRID)
    const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
    // No terminal on the field and no wires to the VCP pins: the PC reaches the board over USB.
    const term = doc.objects.find((o) => o.def === "serial-terminal")!
    rewire(doc, (w) => (w.from.object === term.id || w.to.object === term.id ? null : w))
    doc.objects = doc.objects.filter((o) => o.id !== term.id)
    u.props = { ...u.props, firmware: "nucleo-uart.elf", firmwareData: exampleBase64("nucleo-uart.elf") }
    const port = `${u.id}:VCP-RX`
    const { loop, run } = started(doc)
    // The PC opens the port, as a terminal app does (the ST-LINK's DTR reaches nothing).
    loop.setPortLines(port, { open: true, dtr: true, rts: true })
    run(0.35)
    return { doc, u, port, loop, run, status: () => loop.snapshot()!.ports[port] }
  }

  it("lists the board's ST-LINK VCP, cable in", () => {
    const { u, status } = openPort()
    expect(status()).toMatchObject({ board: u.id, chip: "ST-LINK", plugged: true, baud: 115200, frame: "8N1" })
  })

  it("hears the firmware's ticks", () => {
    const { status } = openPort()
    expect(status().text.split("\r\n").slice(0, 3).join("|")).toBe("tick 0|tick 1|tick 2")
    expect(status().framingErrors).toBe(0)
  })

  it("sends what the PC types: the firmware echoes it upper-cased", () => {
    const { port, loop, run, status } = openPort()
    loop.sendSerial(port, "hi")
    run(0.12)
    expect(status().text.replace(/tick \d+\r\n/g, "")).toContain("HI")
  })

  it("reads garbage at the wrong baud, as a terminal app set to 9600 would", () => {
    const { port, loop, run, status } = openPort()
    loop.setPortFormat(port, 9600, "8N1")
    const before = status().text.length
    run(0.25)
    const s = status()
    expect(s.baud).toBe(9600)
    expect(s.text.slice(before)).not.toMatch(/tick \d+/)
  })

  it("counts errors with the wrong parity, and counts afresh with new settings", () => {
    const { port, loop, run, status } = openPort()
    loop.setPortFormat(port, 115200, "8E1")
    run(0.1)
    const wrong = status()
    expect.soft(wrong.framingErrors + wrong.parityErrors, "8N1 read as 8E1").toBeGreaterThan(0)
    loop.setPortFormat(port, 115200, "8N1")
    run(0.1)
    expect.soft(status().framingErrors + status().parityErrors, "back to 8N1: no errors since").toBe(0)
  })

  it("goes quiet with the USB cable out", () => {
    const { doc, u, loop, run, status } = openPort()
    loop.setParts({ ...doc.parts, [partKey(u.id, "USB")]: { on: false } })
    run(0.05)
    const before = status().text.length
    run(0.25)
    expect.soft(status().plugged, "unplugged").toBe(false)
    expect.soft(status().text.length, "nothing more arrives").toBe(before)
  })
})
