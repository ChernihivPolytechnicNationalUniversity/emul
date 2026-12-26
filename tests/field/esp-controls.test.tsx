import { afterEach, expect, it } from "vitest"
import { getDef } from "@/schematic/registry"
import { showBoard, unmountAll } from "./board"

afterEach(unmountAll)

it.each(["nodemcu-devkit", "nodemcu-v3", "d1-mini", "d1-r1", "d1-r2", "esp-12e", "esp-01", "esp-01s"])("%s exposes its sockets and live LEDs", (id) => {
  const changes: string[] = []
  const board = showBoard(id, 24, { onPart: (part) => changes.push(part) })
  const parts = getDef(id)!.parts
  const ports = parts.filter((p) => p.type === "usb" || p.type === "dc")
  for (const port of ports) {
    const socket = board.host.querySelector(`[data-${port.type}]`)!
    socket.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  }
  expect(changes).toEqual(ports.map((p) => p.id))
  const leds = parts.filter((p) => p.type === "led")
  expect(leds.length).toBeGreaterThan(0)
  board.report({ levels: Object.fromEntries(leds.map((p) => [p.id, 1])) })
  expect(board.host.querySelectorAll("[data-led][data-lit]")).toHaveLength(leds.length)
  board.stop()
  expect(board.host.querySelectorAll("[data-led][data-lit]")).toHaveLength(0)
})
