import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { circuitOf } from "@/schematic/circuit"
import { circuit, module, port, uart, type Circuit } from "@/schematic/code/circuit"
import type { CheckedDesign, Design, End, PinEnd } from "@/schematic/code/design"
import { bench, draw, drawing } from "@/schematic/code/draw"
import { DesignError, designFaults, designRules, readDesign, type DesignRule } from "@/schematic/code/rules"
import { GRID } from "@/schematic/grid"
import { hdlDef } from "@/schematic/hdl"
import { need } from "@/schematic/registry"
import type { HdlModule, Schematic } from "@/schematic/types"
import type { HdlNetlist } from "emul-shared/hdl"
import { PART_PINS_PATH, partPinsSource } from "../../scripts/lib/part-pins"
import shreg from "../data/hdl/shreg.json"

type Mutable<T> = T extends readonly (infer V)[] ? Mutable<V>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T
type Draft = Mutable<Design>

function lamp(c: Circuit) {
  const rail = c.part("supply", { ref: "VCC", at: [5, 0] })
  const r = c.part("resistor", { at: [10, 5] })
  const led = c.part("led", { at: [18, 5] })
  const gnd = c.part("ground", { ref: "GND", at: [25, 10] })
  c.chain(rail.pin("V"), r.pin("1"))
  c.chain(r.pin("2"), led.pin("A"))
  c.chain(led.pin("K"), gnd.pin("GND"))
  c.net("anode", led.pin("A"))
}

const design = (): Draft => structuredClone(circuit("lamp", lamp)) as unknown as Draft
const pin = (part: string, name: string) => ({ part, pin: name })
const portOf = (kind: "signal" | "power" | "ground", end: End) => [{ ref: "M", module: "m", ports: { p: { kind, end } } }]

const broken: Record<DesignRule, (d: Draft) => void> = {
  "shape": (d) => Object.assign(d.parts[0], { colour: "pink" }),
  "unknown-part": (d) => d.parts.push({ ref: "X1", def: "hand-drawn-chip", at: [40, 40] }),
  "duplicate-name": (d) => {
    d.nodes.push({ id: "R1", at: [30, 30] })
    d.links.push({ kind: "wire", from: { node: "R1" }, to: pin("GND", "GND") }, { kind: "wire", from: { node: "R1" }, to: pin("LED1", "2") })
  },
  "off-grid": (d) => { d.parts[1].at = [10.5, 5] },
  "unknown-setting": (d) => { d.parts[2].props = { value: "octarine" } },
  "unknown-control": (d) => { d.parts[1].states = { SW: {} } },
  "unknown-pin": (d) => { d.free.push(pin("R1", "3")) },
  "self-link": (d) => { d.links.push({ kind: "wire", from: pin("R1", "1"), to: pin("R1", "1") }) },
  "loose-node": (d) => {
    d.nodes.push({ id: "N1", at: [30, 30] })
    d.links.push({ kind: "wire", from: { node: "N1" }, to: pin("GND", "GND") })
  },
  "wired-nc": (d) => {
    d.parts.push({ ref: "U1", def: "arduino-uno", at: [60, 60] })
    const nc = need("arduino-uno").pins.find((p) => p.kind === "nc")!
    d.links.push({ kind: "wire", from: pin("U1", nc.id), to: pin("GND", "GND") })
  },
  "free-in-use": (d) => { d.free.push(pin("R1", "1")) },
  "open-pin": (d) => { d.parts.push({ ref: "R2", def: "resistor", at: [40, 40] }); d.free.push(pin("R2", "1")) },
  "short": (d) => { d.links.push({ kind: "wire", from: pin("VCC", "V"), to: pin("GND", "GND") }) },
  "net-name": (d) => { d.nets.push({ name: "mixed", ends: [pin("R1", "1"), pin("R1", "2")] }) },
  "open-port": (d) => {
    d.parts[1].ref = "M.R1"
    d.parts[2].ref = "M.LED1"
    for (const end of [...d.links.flatMap((l) => [l.from, l.to]), ...d.nets.flatMap((n) => n.ends)]) if ("part" in end && ["R1", "LED1"].includes(end.part)) end.part = `M.${end.part}`
    d.modules = portOf("signal", pin("M.R1", "2")) as Draft["modules"]
  },
  "port-kind": (d) => {
    d.parts.push({ ref: "U1", def: "arduino-uno", at: [60, 60] })
    const ground = need("arduino-uno").pins.find((p) => p.kind === "gnd")!
    d.links.push({ kind: "wire", from: pin("U1", ground.id), to: pin("GND", "GND") })
    d.modules = portOf("power", pin("GND", "GND")) as Draft["modules"]
  },
}

describe("the gate of a circuit written in code", () => {
  it("lets a correct circuit through", () => {
    expect(designFaults(design())).toEqual([])
  })

  it.each(designRules)("refuses a circuit that breaks only the rule %s", (rule) => {
    const d = design()
    broken[rule](d)
    expect([...new Set(designFaults(d).map((f) => f.rule))]).toEqual([rule])
    expect(() => readDesign(d)).toThrow(DesignError)
  })

  it.each([
    ["nothing", undefined], ["a list", []], ["another version", { ...design(), version: 2 }], ["a function as a part", { ...design(), parts: [() => null] }],
    ["a drawing beside the parts", { ...design(), body: [{ type: "path", d: "M0 0" }] }], ["a node declared free", { ...design(), free: [{ node: "N1" }] }],
    ["an infinite position", { ...design(), nodes: [{ id: "N1", at: [Infinity, 0] }] }],
  ])("refuses %s before looking at the circuit", (_, input) => {
    expect(designFaults(input).map((f) => f.rule)).toContain("shape")
  })

  it("names the design, the place and the rule in its error", () => {
    const d = design()
    d.links.pop()
    expect(() => readDesign(d)).toThrow(/^lamp: .*LED1:2: is neither connected nor declared free \[open-pin\]/)
  })

  it("takes any power pin of a board joined to a ground for a short", () => {
    for (const id of ["nucleo-f429zi", "nucleo-l476rg", "open746i-c", "arduino-uno", "arduino-nano", "stm32f4-discovery", "weact-blackpill-f411", "netduino-plus-2", "olimex-stm32-h405"]) {
      const powers = need(id).pins.filter((p) => p.kind === "power")
      expect(powers.length, id).toBeGreaterThan(0)
      for (const power of powers) {
        const d = design()
        d.parts.push({ ref: "U1", def: id, at: [60, 60] })
        d.links.push({ kind: "wire", from: pin("U1", power.id), to: pin("GND", "GND") })
        expect.soft(designFaults(d).map((f) => f.rule), `${id} ${power.id}`).toEqual(["short"])
      }
    }
  })

  it("an op-amp on a single supply has its negative supply pin on the ground", () => {
    const d = design()
    d.parts.push({ ref: "U1", def: "opamp-generic", at: [60, 60] })
    d.links.push({ kind: "wire", from: pin("U1", "V-"), to: pin("GND", "GND") })
    expect(designFaults(d).map((f) => f.rule)).not.toContain("short")
  })

  it("hands out a frozen copy that later changes cannot reach", () => {
    const d = design()
    const checked = readDesign(d)
    d.parts[0].ref = "changed"
    expect(checked.parts[0].ref).toBe("VCC")
    expect(() => { (checked.parts as unknown as unknown[]).push({}) }).toThrow(TypeError)
    expect(() => { (checked.parts[0].at as unknown as number[])[0] = 9 }).toThrow(TypeError)
  })

  it("survives being saved as JSON", () => {
    const checked = circuit("lamp", lamp)
    expect(readDesign(JSON.parse(JSON.stringify(checked)))).toEqual(checked)
  })
})

describe("pins by name", () => {
  it("the generated names are current", async () => {
    expect(readFileSync(PART_PINS_PATH, "utf8"), "run pnpm catalogue").toBe(await partPinsSource())
  })

  it("a printed name finds its pin, an ambiguous one lists the candidates", () => {
    const grounds = need("arduino-uno").pins.filter((p) => p.label === "GND").map((p) => p.id)
    expect(grounds.length).toBeGreaterThan(1)
    circuit("names", (c) => {
      const uno = c.part("arduino-uno", { ref: "U1", at: [0, 0] })
      expect(uno.pin(grounds[0] as never)).toEqual({ part: uno.ref, pin: grounds[0] })
      expect(() => uno.pin("GND" as never)).toThrow(`name one of ${grounds.join(", ")}`)
      expect(() => uno.pin("D99" as never)).toThrow('has no pin "D99"')
    })
  })

  it("a wrong name does not compile", () => {
    circuit("types", (c) => {
      const r = c.part("resistor", { at: [0, 0] })
      c.free(r.pin("1"), r.pin("2"))
      // @ts-expect-error a resistor has no third pin
      expect(() => r.pin("3")).toThrow('has no pin "3"')
    })
  })
})

const divider = module({
  name: "divider",
  settings: { top: "10 kΩ", bottom: "10 kΩ" },
  ports: { high: port.power, tap: port.signal, low: port.ground },
  build(c, { top, bottom }) {
    const a = c.part("resistor", { at: [0, 0], rotation: 90, props: { value: top } })
    const b = c.part("resistor", { at: [0, 8], rotation: 90, props: { value: bottom } })
    const tap = c.node(1, 7)
    c.chain(a.pin("2"), tap, b.pin("1"))
    return { high: a.pin("1"), tap, low: b.pin("2") }
  },
})

const twoDividers = () => circuit("two dividers", (c) => {
  const rail = c.part("supply", { ref: "VCC", at: [10, 0] })
  const gnd = c.part("ground", { ref: "GND", at: [10, 40] })
  const load = c.part("resistor", { at: [20, 17] })
  const [left, right] = [c.use(divider, { ref: "left", at: [10, 10] }), c.use(divider, { at: [30, 10], settings: { top: "1 kΩ" } })]
  for (const side of [left, right]) {
    c.wire(rail.pin("V"), side.high)
    c.wire(side.low, gnd.pin("GND"))
  }
  c.wire(left.tap, load.pin("1"))
  c.wire(load.pin("2"), right.tap)
})

describe("a part without a name takes the next free designator", () => {
  const refs = (write: (c: Circuit) => void) => circuit("names", write).parts.map((p) => p.ref)
  const loose = (c: Circuit, at: number, ref?: string) => {
    const r = c.part("resistor", { at: [0, at * 4], ...(ref && { ref }) })
    c.free(r.pin("1"), r.pin("2"))
    return r
  }

  it("past a name given before it", () => {
    expect(refs((c) => { loose(c, 0, "R1"); loose(c, 1); loose(c, 2, "R3"); loose(c, 3) })).toEqual(["R1", "R2", "R3", "R4"])
  })

  it("past a name given after it, with its wires and nets following", () => {
    const design = circuit("names", (c) => {
      const [a, b, named] = [c.part("resistor", { at: [0, 0] }), c.part("resistor", { at: [8, 0] }), c.part("led", { ref: "R1", at: [16, 0] })]
      c.chain(a.pin("2"), b.pin("1"))
      c.wire(b.pin("2"), named.pin("A"), [{ x: c.cell(named.pin("A"))[0] - 1 }])
      c.net("middle", a.pin("2"))
      c.free(a.pin("1"), named.pin("K"))
    })
    expect(design.parts.map((p) => `${p.ref} ${p.def}`)).toEqual(["R2 resistor", "R3 resistor", "R1 led"])
    expect(design.links.map(({ from }) => from)).toEqual([pin("R2", "2"), pin("R3", "2")])
    expect(design.nets).toEqual([{ name: "middle", ends: [pin("R2", "2")] }])
    expect(draw(design, GRID).objects.map((o) => o.props?.ref)).toEqual(["R2", "R3", "R1"])
  })

  it("past the names of nodes, modules and parts inside a module alike", () => {
    const pair = module({
      name: "pair", settings: {}, ports: { end: port.optional(port.signal) },
      build(c) {
        loose(c, 0)
        loose(c, 1, "R1")
        const node = c.node(9, 9)
        const [p, q] = [c.part("resistor", { at: [10, 0] }), c.part("resistor", { at: [10, 4] })]
        c.wire(p.pin("1"), node)
        c.wire(node, q.pin("1"))
        c.free(p.pin("2"), q.pin("2"))
        return { end: p.pin("1") }
      },
    })
    const design = circuit("names", (c) => {
      c.use(pair, { at: [0, 0] })
      loose(c, 10, "pair1")
      loose(c, 11, "pair2.N1")
    })
    expect(design.modules.map((m) => m.ref)).toEqual(["pair2"])
    expect(design.nodes.map((n) => n.id)).toEqual(["pair2.N2"])
    expect(design.parts.map((p) => p.ref)).toEqual(["pair2.R2", "pair2.R1", "pair2.R3", "pair2.R4", "pair1", "pair2.N1"])
  })

  it("while a name given twice is still refused", () => {
    expect(() => refs((c) => { loose(c, 0, "R1"); loose(c, 1, "R1") })).toThrow("R1: is used twice [duplicate-name]")
  })

  const holding = (name: string, inside: (c: Circuit) => void) => module({
    name, settings: {}, ports: { end: port.optional(port.signal) },
    build(c) {
      inside(c)
      const r = c.part("resistor", { ref: "own", at: [20, 0] })
      c.free(r.pin("2"))
      return { end: r.pin("1") }
    },
  })
  const linked = (c: Circuit, used: ReturnType<typeof holding>, at: number, ref?: string) => {
    const { end } = c.use(used, { at: [40, at * 8], ...(ref && { ref }) })
    const r = c.part("resistor", { ref: `to ${at}`, at: [70, at * 8] })
    c.wire(end, r.pin("1"))
    c.free(r.pin("2"))
  }
  const names = ({ parts, modules }: Design) => [...modules, ...parts].map((p) => p.ref)

  it("past a module whose own name reads the same", () => {
    const design = circuit("names", (c) => {
      linked(c, holding("R1", () => {}), 0)
      for (let i = 0; i < 12; i++) loose(c, i)
    })
    expect(design.modules.map((m) => m.ref)).toEqual(["R11"])
    expect(design.parts.filter((p) => /^R\d+$/.test(p.ref)).map((p) => p.ref)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9", "R10", "R12", "R13"])
  })

  it("running the function that describes the circuit once, so a list it uses up is used once", () => {
    const wanted = [undefined, "R1", "R9"].values()
    let runs = 0
    expect(refs((c) => {
      runs++
      let at = 0
      for (const ref of wanted) loose(c, at++, ref)
    })).toEqual(["R2", "R1", "R9"])
    expect(runs).toBe(1)
  })

  it("in as many modules as there are, building each once", () => {
    let built = 0
    const pair = holding("pair", (c) => {
      built++
      loose(c, 0)
      loose(c, 1, "R1")
    })
    const design = circuit("names", (c) => { for (let i = 0; i < 300; i++) linked(c, pair, i) })
    expect(built).toBe(300)
    expect(names(design)).toEqual(expect.arrayContaining(["pair300", "pair300.R1", "pair300.R2"]))
  })

  it("without passing over a name that nothing in the finished circuit has", () => {
    const design = circuit("names", (c) => {
      linked(c, holding("X1.R", () => {}), 0)
      linked(c, holding("X", (c) => { loose(c, 0, "R1") }), 1)
      loose(c, 30, "X1")
    })
    expect(design.modules.map((m) => m.ref)).toEqual(["X1.R1", "X2"])
    expect(names(design)).toContain("X2.R1")
  })

  it("for a module, so that no name given inside it is taken already", () => {
    const design = circuit("names", (c) => {
      linked(c, holding("X1.R", () => {}), 0)
      linked(c, holding("X", (c) => { loose(c, 0, "R1") }), 1)
    })
    expect(design.modules.map((m) => m.ref)).toEqual(["X1.R1", "X2"])
  })

  it("which is known once the circuit is finished, and never before", () => {
    const later = (what: string) => `the ${what} gets its name when the circuit is finished: give it a ref to use the name before that`
    let kept!: { ref: string }
    circuit("names", (c) => {
      kept = loose(c, 0)
      expect(() => kept.ref).toThrow(later("resistor at (0, 0)"))
      expect(loose(c, 1, "R1").ref).toBe("R1")
      const [a, b] = [c.part("resistor", { at: [10, 0] }), c.part("resistor", { at: [10, 4] })]
      const node = c.node(8, 3)
      expect(() => node.node).toThrow("the node at (8, 3) gets its name when the circuit is finished")
      expect(() => a.pin("1").part).toThrow(later("resistor at (10, 0)"))
      expect(() => a.pin("3" as never)).toThrow('the resistor at (10, 0) has no pin "3"')
      c.chain(a.pin("1"), node, b.pin("1"))
      c.free(a.pin("2"), b.pin("2"))
      linked(c, holding("block", (c) => {
        const inside = loose(c, 0, "R7")
        expect(() => inside.ref).toThrow(later("module block at (40, 16)"))
      }), 2)
      linked(c, holding("block", (c) => { expect(loose(c, 0, "R7").ref).toBe("known.R7") }), 3, "known")
    })
    expect(kept.ref).toBe("R2")
  })
})

describe("a module is a function that returns its ports", () => {
  it("gives every part a name with its path, so two copies never meet", () => {
    const refs = twoDividers().parts.map((p) => p.ref)
    expect(refs).toEqual(["VCC", "GND", "R1", "left.R1", "left.R2", "divider1.R1", "divider1.R2"])
  })

  it("moves with its place and takes its settings, the others staying at their defaults", () => {
    const at = Object.fromEntries(twoDividers().parts.map((p) => [p.ref, p]))
    expect(at["left.R2"].at).toEqual([10, 18])
    expect(at["divider1.R2"].at).toEqual([30, 18])
    expect(at["divider1.R1"].props).toEqual({ value: "1 kΩ" })
    expect(at["divider1.R2"].props).toEqual({ value: "10 kΩ" })
  })

  it("is refused while a port it needs is left open, and accepted once that port is optional", () => {
    const alone = (used: typeof divider) => () => circuit("alone", (c) => {
      const rail = c.part("supply", { ref: "VCC", at: [0, -8] })
      const gnd = c.part("ground", { ref: "GND", at: [0, 30] })
      const { high, low } = c.use(used, { at: [0, 0] })
      c.wire(rail.pin("V"), high)
      c.wire(low, gnd.pin("GND"))
    })
    expect(alone(divider)).toThrow("divider1.tap: is not connected outside the module [open-port]")
    expect(alone({ ...divider, ports: { ...divider.ports, tap: port.optional(port.signal) } })).not.toThrow()
  })

  it("crosses transmit and receive when two serial ports join", () => {
    const joined: End[][] = []
    circuit("serial", (c) => {
      const nano = c.part("arduino-nano", { at: [0, 0] })
      const term = c.part("serial-terminal", { at: [10, -8] })
      c.join(uart(nano.pin("VCP-TX"), nano.pin("VCP-RX")), uart(term.pin("TX"), term.pin("RX")))
    }).links.forEach(({ from, to }) => joined.push([from, to]))
    expect(joined.map((ends) => ends.map((end) => ("pin" in end ? end.pin : "")))).toEqual([["VCP-TX", "RX"], ["VCP-RX", "TX"]])
  })

  it("carries its own HDL parts and draws with them", () => {
    const hdl = { id: "hdl:shreg", name: "shreg", files: [], netlist: shreg as unknown as HdlNetlist } satisfies HdlModule
    const checked = circuit("hdl", (c) => {
      const chip = c.part(hdl.id, { ref: "U1", at: [0, 0] })
      c.free(...hdlDef(hdl)!.pins.map((p) => chip.pin(p.id)))
    }, [hdl])
    expect(draw(checked, GRID).library).toEqual([hdl])
  })
})

function expectedNets({ links }: Design): string[] {
  const key = (end: End) => ("node" in end ? `node ${end.node}` : `${end.part}:${end.pin}`)
  const near = new Map<string, Set<string>>()
  for (const { from, to } of links) for (const [a, b] of [[from, to], [to, from]]) near.set(key(a), (near.get(key(a)) ?? new Set()).add(key(b)))
  const seen = new Set<string>()
  return [...near.keys()].flatMap((start) => {
    if (seen.has(start)) return []
    const net: string[] = [], queue = [start]
    while (queue.length) {
      const at = queue.pop()!
      if (seen.has(at)) continue
      seen.add(at)
      if (!at.startsWith("node ")) net.push(at)
      queue.push(...near.get(at)!)
    }
    return [net.sort().join(" ")]
  }).sort()
}

function drawnNets(doc: Schematic): string[] {
  const refs = new Map(doc.objects.map((o) => [o.id, o.props?.ref]))
  return circuitOf(doc).nets.map((net) => net.map((p) => `${refs.get(p.slice(0, p.indexOf(":")))}${p.slice(p.indexOf(":"))}`).filter((p) => !p.startsWith("undefined")).sort().join(" ")).filter((net) => net.includes(" ")).sort()
}

function random(seed: number) {
  let state = seed
  return (below: number) => {
    state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) | 0
    return ((state ^ (state >>> 13)) >>> 0) % below
  }
}

function randomLadder(seed: number): CheckedDesign {
  const pick = random(seed)
  return circuit(`ladder ${seed}`, (c) => {
    const parts = Array.from({ length: 2 + pick(5) }, (_, i) => c.part("resistor", { at: [i * 12, pick(4) * 3] }))
    parts.slice(1).forEach((part, i) => {
      if (pick(5)) c.wire(parts[i].pin("2"), part.pin("1"))
      else c.free(parts[i].pin("2"), part.pin("1"))
    })
    c.free(parts[0].pin("1"), parts.at(-1)!.pin("2"))
  })
}

describe("the drawing is the circuit", () => {
  it("draws the nets that were declared, whatever the arrangement", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const checked = randomLadder(seed)
      expect.soft(drawnNets(draw(checked, GRID)), checked.name).toEqual(expectedNets(checked))
    }
  })

  it("draws a module's nets through its ports", () => {
    const checked = twoDividers()
    expect(expectedNets(checked)).toContain("R1:1 left.R1:2 left.R2:1")
    expect(() => draw(checked, GRID)).not.toThrow()
  })

  it("refuses to draw a touch between pins that stand apart", () => {
    const apart = circuit("apart", (c) => {
      const [a, b] = [c.part("resistor", { at: [0, 0] }), c.part("resistor", { at: [20, 0] })]
      c.touch(a.pin("2"), b.pin("1"))
      c.free(a.pin("1"), b.pin("2"))
    })
    expect(() => draw(apart, GRID)).toThrow("the drawing does not match the circuit: split R1:2, R2:1")
  })

  it("refuses to draw parts whose pins meet unannounced", () => {
    const span = need("resistor").pins[1].x - need("resistor").pins[0].x
    const meeting = circuit("meeting", (c) => {
      const [a, b] = [c.part("resistor", { at: [0, 0] }), c.part("resistor", { at: [span, 0] })]
      c.free(a.pin("1"), a.pin("2"), b.pin("1"), b.pin("2"))
    })
    expect(() => draw(meeting, GRID)).toThrow("merged R1:2, R2:1")
  })
})

describe("writing a circuit", () => {
  const linkOf = (write: (c: Circuit) => void) => circuit("route", write).links.at(-1)!

  it("gives a run of numbered pins, each checked", () => {
    circuit("row", (c) => {
      const board = c.part("open746i-c", { ref: "U1", at: [0, 0] })
      expect(board.numbered("P15-", 3)).toEqual([1, 2, 3].map((n) => ({ part: "U1", pin: `P15-${n}` })))
      expect(() => board.numbered("P15-", 41)).toThrow('U1 has no pin "P15-41"')
    })
  })

  it("stands a ground and a supply by their pin, a negative rail upside down", () => {
    const { parts } = bench("rails", (c) => {
      const pins = { ground: c.ground(4, 7), high: c.supply(10, 3, 3.3), low: c.supply(20, 3, -9) }
      expect([c.cell(pins.ground), c.cell(pins.high), c.cell(pins.low)]).toEqual([[4, 7], [10, 3], [20, 3]])
      c.free(...Object.values(pins))
      return pins
    }, GRID)
    expect([parts.high.props, parts.low.props].map((p) => [p!.value, p!.voltage])).toEqual([["+3V3", "3.3 V"], ["−9V", "-9 V"]])
    expect([parts.ground.rotation, parts.high.rotation, parts.low.rotation]).toEqual([undefined, undefined, 180])
  })

  it("tells where a pin stands, turned, mirrored and inside a module", () => {
    const cells: unknown[] = []
    const inner = module({
      name: "inner",
      settings: {},
      ports: { a: port.signal },
      build(c) {
        const r = c.part("resistor", { at: [2, 3], rotation: 90 })
        cells.push(c.cell(r.pin("1")), c.cell(c.node(9, 9)))
        c.free(r.pin("2"))
        return { a: r.pin("1") }
      },
    })
    const design = (at: readonly [number, number]) => () => circuit("cells", (c) => {
      const { a } = c.use(inner, { at })
      cells.push(c.cell(a))
      c.wire(a, c.ground(40, 40))
    })
    expect(design([10, 20])).toThrow("loose-node")
    const [inside, node, outside] = cells as [number, number][]
    expect(node).toEqual([9, 9])
    expect(outside).toEqual([inside[0] + 10, inside[1] + 20])
  })

  it("tells it only of its own pins, not of another circuit's", () => {
    let kept: PinEnd | undefined
    circuit("first", (c) => {
      kept = c.part("resistor", { ref: "R1", at: [0, 0] }).pin("1")
      c.free(kept, { part: "R1", pin: "2" })
    })
    circuit("second", (c) => {
      const r = c.part("resistor", { ref: "R1", at: [120, 10] })
      c.free(r.pin("1"), r.pin("2"))
      expect(() => c.cell(kept!)).toThrow("that this circuit returned")
    })
  })

  it("bends a wire relative to the pin it leaves", () => {
    const route = (write: Parameters<Circuit["wire"]>[2]) => linkOf((c) => c.wire(c.ground(4, 7), c.ground(30, 9), write)).via
    expect(route([{ x: 12 }, { y: 2 }, { x: 30 }])).toEqual([[12, 7], [12, 2], [30, 2]])
    expect(route([[5, 5], { x: 8 }])).toEqual([[5, 5], [8, 5]])
    expect(route([])).toBeUndefined()
  })

  const pair = module({
    name: "pair",
    settings: {},
    ports: { end: port.signal },
    build(c) {
      const [a, b] = [c.part("resistor", { at: [0, 0] }), c.part("resistor", { at: [6, 0] })]
      c.wire(a.pin("2"), b.pin("1"))
      c.free(a.pin("1"))
      return { end: b.pin("2") }
    },
  })
  const pairs = circuit("pairs", (c) => {
    const own = c.part("resistor", { ref: "R2", at: [0, 10] })
    const fixed = c.part("resistor", { ref: "load", at: [0, 14], props: { ref: "R5" } })
    c.wire(c.use(pair, { at: [0, 0] }).end, own.pin("1"))
    c.wire(c.use(pair, { at: [0, 5] }).end, fixed.pin("1"))
    c.free(own.pin("2"), fixed.pin("2"))
  })

  it("prints plain designators for the parts of a module, none of them twice", () => {
    expect(pairs.parts.map((p) => p.ref)).toEqual(["R2", "load", "pair1.R1", "pair1.R2", "pair2.R1", "pair2.R2"])
    expect(draw(pairs, GRID).objects.map((o) => o.props?.ref)).toEqual(["R2", "R5", "R1", "R3", "R4", "R6"])
  })

  it("finds the drawn part behind a name, a part or a pin", () => {
    const { doc, objects } = drawing(pairs, GRID)
    expect(objects({ first: "pair1.R1", more: [{ ref: "load" }, pin("R2", "1")] })).toEqual({ first: doc.objects[2], more: [doc.objects[1], doc.objects[0]] })
    expect(() => objects("R9")).toThrow('pairs: nothing is named "R9"')
  })
})
