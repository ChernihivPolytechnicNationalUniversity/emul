/**
 * USB-UART adapters (CH340G, CP2102, FT232RL breakouts): a part on the bench whose USB cable goes
 * to the PC, so the PC gets one more serial port, listed with the boards' own. Wired to a Nano's
 * D0/D1 it hears the sketch and types into it: its TXD drives D0 straight, so it wins over the
 * Nano's own FT232RL, which reaches D0 through 1 kΩ (RP1A) — the reason a second adapter works on
 * a real Nano. The PC's DTR comes out on the CP2102's and FT232RL's DTR pin and resets nothing by itself;
 * the I/O level follows the adapter's chip and, on the CH340G and FT232RL boards, the VCC jumper.
 * Firmware: firmware/avr/examples/blink.c ("tick n" a second at 9600 baud, echoes what it gets).
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { serialSources, PortNamer, unopenedPorts } from "@/components/computer/sources"
import { grounded } from "../lib/supply-bench"
import { ticking } from "../lib/run-bench"
import { exampleBase64 } from "../lib/firmware"

const ADAPTERS = ["usb-uart-ch340g", "usb-uart-cp2102", "usb-uart-ft232rl"] as const

function bench(def: string, parts: Record<string, { on: boolean }> = {}, wired = true) {
  const { doc, place, wire } = builder(GRID)
  const nano = place("arduino-nano", 10, 10, { firmware: "avr-blink.elf", firmwareData: exampleBase64("avr-blink.elf") })
  const adapter = place(def, 40, 10)
  grounded({ place, wire }, adapter)
  if (wired) {
    wire(adapter, "GND", nano, "J1-4")
    wire(adapter, "RXD", nano, "J1-1")
    wire(adapter, "TXD", nano, "J1-2")
  }
  for (const [part, state] of Object.entries(parts)) doc.parts[partKey(adapter.id, part)] = state
  // A meter's 1 MΩ on each pin that is read, as a probe would load it: a pin with nothing on it is no net.
  const pins = new Set(getDef(def)!.pins.map((p) => p.id))
  ;["TXD", "DTR", "5V", "3V3"].forEach((pin, i) => {
    if ((wired && pin === "TXD") || !pins.has(pin)) return
    const r = place("resistor", 60, 4 + i * 4, { value: "1 MΩ" })
    wire(adapter, pin, r, "1")
    wire(r, "2", adapter, "GND")
  })
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  const run = ticking(loop, 20)
  const port = `${adapter.id}:TXD`
  const nanoPort = `${nano.id}:VCP-RX`
  const volts = (pin: string) => loop.snapshot()!.pinVoltage[pinKey(adapter.id, pin)]
  return { doc, loop, run, port, nanoPort, adapter, nano, volts, status: () => loop.snapshot()!.ports[port] }
}

describe("a CH341A module with its mode jumper", () => {
  it("is a serial port on UART, both ways, and none on I2C/SPI (H. Paluch, LC CH341A, UART Setup)", () => {
    const heard = (uart: boolean) => {
      const b = bench("usb-i2c-spi-ch341a", { MODE: { on: !uart } })
      b.loop.setPortLines(b.port, { open: true })
      b.loop.setPortFormat(b.port, 9600, "8N1")
      b.run(1.5)
      const printed = b.status().text
      b.loop.sendSerial(b.port, "hello")
      b.run(0.5)
      const listed = serialSources(b.doc, b.loop.snapshot()!.ports, new Map(), new PortNamer()).some((s) => s.id === b.port)
      return { listed, printed, echoed: b.status().text.slice(printed.length) }
    }
    const [uart, bus] = [heard(true), heard(false)]
    expect.soft(uart.listed).toBe(true)
    expect.soft(uart.printed).toContain("tick")
    expect.soft(uart.echoed).toContain("HELLO")
    expect.soft(bus).toEqual({ listed: false, printed: "", echoed: "" })
  })
})

describe("the ports a run opens by itself", () => {
  const closed = (parts: Record<string, { on: boolean }> = {}) => {
    const b = bench("usb-uart-cp2102", parts)
    return { ...b, waiting: (byUser: string[] = []) => unopenedPorts(serialSources(b.doc, b.loop.snapshot()!.ports, new Map(), new PortNamer()), new Set(byUser)) }
  }

  it("are all that are plugged in, until they are open, but not one closed by hand", () => {
    const { loop, port, nanoPort, run, waiting } = closed()
    expect(new Set(waiting())).toEqual(new Set([port, nanoPort]))
    expect(waiting([port])).toEqual([nanoPort])
    loop.setPortLines(nanoPort, { open: true })
    run(0.02)
    expect(waiting()).toEqual([port])
  })

  it("leave out an adapter whose cable is out", () => {
    const { nanoPort, waiting } = closed({ USB: { on: false } })
    expect(waiting()).toEqual([nanoPort])
  })
})

describe("ports opened as a run starts", () => {
  const start = (opensPorts: { dtr: boolean } | null) => {
    const { doc, place } = builder(GRID)
    const nano = place("arduino-nano", 10, 10, { firmware: "avr-blink.elf", firmwareData: exampleBase64("avr-blink.elf") })
    const loop = new SimLoop()
    loop.opensPorts = opensPorts
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    ticking(loop, 20)(0.02)
    const port = () => loop.snapshot()!.ports[`${nano.id}:VCP-RX`]
    return { loop, port }
  }

  it("are open from time zero, on the first run and after a restart", () => {
    const { loop, port } = start({ dtr: true })
    expect(port()).toMatchObject({ open: true, dtr: true, openedAt: 0 })
    loop.restart()
    loop.advance(1000)
    ticking(loop, 20)(0.02)
    expect(port()).toMatchObject({ open: true, openedAt: 0 })
  })

  it("are open from its first instant for a board put on a bench that has already run", () => {
    const loop = new SimLoop()
    loop.opensPorts = { dtr: true }
    const bench = (def: string, firmware: string) => {
      const { doc, place } = builder(GRID)
      const board = place(def, 10, 10, { firmware, firmwareData: exampleBase64(firmware) })
      loop.setDoc(doc)
      loop.setParts(doc.parts)
      return () => loop.snapshot()!.ports[`${board.id}:VCP-RX`]!
    }
    bench("arduino-uno", "avr-blink.elf")
    loop.setRunning(true)
    loop.advance(0)
    const run = ticking(loop, 20)
    run(0.1)
    loop.setRunning(false)
    const port = bench("arduino-nano", "avr-blink.elf")
    loop.setRunning(true)
    run(0.1)
    const { open, openedAt } = port()
    expect({ open, openedAt }).toEqual({ open: true, openedAt: expect.closeTo(0.1, 1) as number })
    loop.setPortLines(port().board + ":VCP-RX", { open: false })
    loop.setRunning(false)
    loop.setRunning(true)
    run(0.1)
    expect(port().open).toBe(false)
  })

  it("stay closed when a person opens them", () => {
    expect(start(null).port().open).toBe(false)
  })
})

describe("usb-uart parts", () => {
  // The header of each board as photographed (2026-11-05), first pin to last.
  it.each<[string, string[]]>([
    ["usb-uart-ch340g", ["5V", "VCC", "3V3", "TXD", "RXD", "GND"]],
    ["usb-uart-cp2102", ["DTR", "RXD", "TXD", "+5V", "GND", "3V3"]],
    ["usb-uart-ft232rl", ["DTR", "RX", "TX", "VCC", "CTS", "GND"]],
  ])("%s: the real board's header, the bridge's lines on it", (id, labels) => {
    const def = getDef(id)!
    expect.soft(def.pins.map((p) => p.label)).toEqual(labels)
    const tx = def.pins.find((p) => p.hostSerial === "out")!
    expect.soft(tx.id).toBe("TXD")
    expect.soft(def.pins.find((p) => p.hostSerial === "in")?.id).toBe("RXD")
    expect.soft(tx.hostDtr, "DTR# on a pin where the board has one").toBe(labels.includes("DTR") ? "DTR" : undefined)
    expect.soft(tx.hostDtrResets, "resets nothing by itself").toBe(false)
    expect.soft(def.parts.some((p) => p.type === "usb" && p.id === "USB")).toBe(true)
  })

  it("ships the CH340G's jumper on 3V3 and the FT232RL's on 5V, as the boards come", () => {
    const vio = (id: string) => getDef(id)!.parts.find((p) => p.id === "VIO")
    expect.soft(vio("usb-uart-ch340g")).toMatchObject({ type: "switch", initial: { on: false } })
    expect.soft(vio("usb-uart-ft232rl")).toMatchObject({ type: "switch", initial: { on: true } })
    expect.soft(vio("usb-uart-cp2102"), "no jumper on the CP2102").toBeUndefined()
  })

  it("is a port in the Computer list, beside the board's own", () => {
    const { doc } = bench("usb-uart-ch340g")
    const list = serialSources(doc, {}, new Map(), new PortNamer())
    expect(list.map((s) => [s.kind, s.detail, s.resets])).toEqual([
      ["port", "Arduino Nano · FT232RL", true],
      ["port", "CH340G USB-UART adapter", false],
    ])
  })
})

describe.each(ADAPTERS)("%s on a Nano's D0/D1", (def) => {
  it("hears the sketch, and the sketch hears it over the Nano's own bridge", () => {
    const { loop, run, port, nanoPort, status } = bench(def)
    loop.setPortFormat(port, 9600, "8N1")
    loop.setPortLines(port, { open: true, dtr: true, rts: true })
    run(1.2)
    expect.soft(status().text).toMatch(/tick 0\r?\n/)
    expect.soft(status().framingErrors, "no framing errors").toBe(0)
    // The adapter's TXD drives D0 straight; the Nano's FT232RL reaches it only through 1 kΩ.
    loop.setPortFormat(nanoPort, 9600, "8N1")
    loop.setPortLines(nanoPort, { open: true, dtr: false })
    loop.sendSerial(port, "Q")
    run(0.1)
    expect.soft(status().text.replace(/tick \d+\r?\n/g, ""), "echoed back to the adapter").toContain("Q")
    expect.soft(loop.snapshot()!.ports[nanoPort].text, "the Nano's own port hears the echo too").toContain("Q")
  })

  it("goes quiet with its USB cable out", () => {
    const { loop, run, port, status, adapter, doc } = bench(def)
    loop.setPortFormat(port, 9600, "8N1")
    loop.setPortLines(port, { open: true })
    run(0.3)
    loop.setParts({ ...doc.parts, [partKey(adapter.id, "USB")]: { on: false } })
    run(0.05)
    const before = status().text.length
    run(1.1)
    expect.soft(status().plugged).toBe(false)
    expect.soft(status().text.length, "nothing more arrives").toBe(before)
  })
})

describe("usb-uart lines and levels", () => {
  it.each(ADAPTERS.filter((id) => id !== "usb-uart-ch340g"))("%s puts the PC's DTR on its pin, active low", (def) => {
    const { loop, run, port, status, volts } = bench(def)
    run(0.05)
    const io = volts("TXD")
    expect.soft(volts("DTR"), "closed port: DTR# high").toBeGreaterThan(io - 0.5)
    loop.setPortLines(port, { open: true, dtr: true })
    run(0.02)
    expect.soft(volts("DTR"), "DTR asserted").toBeLessThan(0.5)
    expect.soft(status().resets, "DTR resets nothing wired to nothing").toBe(false)
    loop.setPortLines(port, { open: false })
    run(0.02)
    expect.soft(volts("DTR"), "closing drops DTR").toBeGreaterThan(io - 0.5)
  })

  const idle = (def: string, parts: Record<string, { on: boolean }> = {}) => {
    const b = bench(def, parts, false)
    b.run(0.02)
    return { txd: b.volts("TXD"), v5: b.volts("5V"), v3: b.volts("3V3") }
  }

  it("CP2102: 3.3 V I/O from its own regulator", () => {
    const { txd, v5, v3 } = idle("usb-uart-cp2102")
    expect.soft(txd).toBeCloseTo(3.3, 1)
    expect.soft(v5).toBeGreaterThan(4.7)
    expect.soft(v3).toBeCloseTo(3.3, 1)
  })

  it.each(["usb-uart-ch340g", "usb-uart-ft232rl"])("%s: the VCC jumper picks 5 V or 3.3 V I/O", (def) => {
    expect.soft(idle(def, { VIO: { on: true } }).txd, "jumper on 5V").toBeGreaterThan(4.5)
    expect.soft(idle(def, { VIO: { on: false } }).txd, "jumper on 3V3").toBeCloseTo(3.3, 1)
  })

  it("nothing on the pins with the cable out", () => {
    const { txd, v5, v3 } = idle("usb-uart-ch340g", { USB: { on: false } })
    expect.soft(txd).toBeLessThan(0.5)
    expect.soft(v5).toBeLessThan(0.5)
    expect.soft(v3).toBeLessThan(0.5)
  })
})
