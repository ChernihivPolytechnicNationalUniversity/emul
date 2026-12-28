import { afterEach, describe, expect, it } from "vitest"
import { getDef } from "@/schematic/registry"
import { showBoard, unmountAll } from "./board"

describe("ESP board", () => {
  afterEach(unmountAll)

  it.each(["nodemcu-devkit", "nodemcu-v3", "d1-mini", "d1-r1", "d1-r2", "esp-12e", "esp-01", "esp-01s"])("%s exposes its sockets and live LEDs", (id) => {
    const changes: string[] = []
    const board = showBoard(id, 24, { onPart: (part) => changes.push(part) })
    const { parts, assembly } = getDef(id)!
    const ports = parts.filter((p) => p.type === "usb" || p.type === "dc")
    for (const port of ports) {
      const socket = board.host.querySelector(`[data-${port.type}]`)!
      socket.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    }
    expect(changes).toEqual(ports.map((p) => p.id))
    const leds = parts.filter((p) => p.type === "led")
    expect(leds.length).toBeGreaterThan(0)
    const lit = () => [...board.host.querySelectorAll(assembly ? "[data-lamp][data-lit]" : "[data-led][data-lit]")]
      .map(node => node.getAttribute(assembly ? "data-lamp" : "data-led")).sort()
    expect(lit()).toEqual([])
    for (const selected of leds) {
      board.report({ levels: Object.fromEntries(leds.map(p => [p.id, Number(p === selected)])) })
      expect(lit(), `${selected.id}`).toEqual([selected.id])
    }
    board.report({ levels: Object.fromEntries(leds.map(p => [p.id, 1])) })
    expect(lit()).toEqual(leds.map(p => p.id).sort())
    board.stop()
    expect(lit()).toEqual([])
  })
})
