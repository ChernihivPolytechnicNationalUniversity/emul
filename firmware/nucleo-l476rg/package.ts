/** Run from the repository root after cargo build --release. */
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { projectFile } from "@/project/project-store"
import { circuit, uart, type Circuit, type Part } from "@/schematic/code/circuit"
import { draw } from "@/schematic/code/draw"
import { ledWithResistor } from "@/schematic/examples/blocks"
import { GRID } from "@/schematic/grid"
import { withDefs } from "@/schematic/registry"

type Board = Part<"nucleo-l476rg">

function ledOnD6(c: Circuit, board: Board) {
  const led = c.use(ledWithResistor, { at: [36, 24], settings: { resistance: "330 Ω" } })
  c.wire(board.pin("CN10-25"), led.anode)
  c.wire(led.cathode, board.pin("CN10-20"), [{ y: 22 }])
}

function terminalOnStLink(c: Circuit, board: Board) {
  const terminal = c.part("serial-terminal", { ref: "TERM1", at: [28, -10], props: { baud: "38400" } })
  c.join(uart(board.pin("VCP-TX"), board.pin("VCP-RX")), uart(terminal.pin("TX"), terminal.pin("RX")), { tx: [{ y: -9 }], rx: [{ y: -7 }] })
}

function groundOnCn7(c: Circuit, board: Board) {
  c.wire(board.pin("CN7-19"), c.ground(-5, 23), [{ x: -4 }])
}

function potOnA0(c: Circuit, board: Board) {
  const pot = c.part("potentiometer", { ref: "RV1", at: [-9, 25], rotation: 90, props: { value: "10 kΩ", pos: "0.3", power: "0.25" } })
  c.wire(board.pin("CN7-16"), pot.pin("1"), [{ x: -7 }])
  c.wire(board.pin("CN7-28"), pot.pin("W"))
  c.wire(pot.pin("2"), c.ground(-7, 30))
}

function voltmeterOnA2(c: Circuit, board: Board) {
  const meter = c.part("voltmeter", { ref: "PV1", at: [-9, 34], mirror: true })
  c.wire(board.pin("CN7-32"), meter.pin("+"), [{ x: -3 }, { y: 35 }])
  c.wire(meter.pin("-"), c.ground(-9, 37))
}

function eepromOnI2c1(c: Circuit, board: Board) {
  const pullUp = { rotation: 90, props: { value: "4.7 kΩ", power: "0.25" } } as const
  const memory = c.part("eeprom-24c", { ref: "U2", at: [44, 13], props: { value: "24C02" } })
  const onScl = c.part("resistor", { ref: "R1", at: [36, 9], ...pullUp })
  const onSda = c.part("resistor", { ref: "R2", at: [39, 9], ...pullUp })
  const [scl, sda, rail, overSda, low, a1, a2] = [c.node(38, 14), c.node(41, 15), c.node(38, 7), c.node(41, 7), c.node(47, 20), c.node(51, 15), c.node(51, 16)]
  c.chain(board.pin("CN10-3"), scl, memory.pin("SCL"))
  c.chain(board.pin("CN10-5"), sda, memory.pin("SDA"))
  c.wire(onScl.pin("2"), scl)
  c.wire(onSda.pin("2"), sda)
  c.wire(board.pin("CN7-16"), rail, [{ x: -2 }, { y: -12 }, { x: 38 }])
  c.chain(onScl.pin("1"), rail, overSda, onSda.pin("1"))
  c.wire(overSda, memory.pin("VCC"), [{ x: 47 }])
  c.wire(memory.pin("A0"), a1, [{ x: 51 }])
  c.chain(memory.pin("A1"), a1, a2, memory.pin("A2"))
  c.wire(a2, low, [{ y: 20 }])
  c.wire(memory.pin("WP"), low, [{ x: 43 }, { y: 20 }])
  c.wire(memory.pin("GND"), low)
  c.wire(low, board.pin("CN10-20"), [{ y: 22 }])
}

const mosiToMiso = (c: Circuit, board: Board) => c.wire(board.pin("CN10-15"), board.pin("CN10-13"))

const labs = {
  blink: [],
  button: [],
  d6: [ledOnD6],
  analog: [ledOnD6, groundOnCn7, potOnA0, voltmeterOnA2, terminalOnStLink],
  serial: [terminalOnStLink],
  buses: [eepromOnI2c1, mosiToMiso, terminalOnStLink],
}

function drawn(lab: string, wiring: readonly ((c: Circuit, board: Board) => void)[]) {
  return draw(circuit(`nucleo-l476rg-${lab}`, (c) => {
    const board = c.part("nucleo-l476rg", { ref: "U1", at: [0, 0] })
    for (const connect of wiring) connect(c, board)
  }), GRID)
}

const dir = import.meta.dirname
for (const [lab, wiring] of Object.entries(labs)) {
  const image = await readFile(join(dir, "build", "thumbv7em-none-eabihf", "release", lab))
  const firmware = `${lab}.elf`
  await writeFile(join(dir, firmware), image)
  const doc = structuredClone({ ...(await withDefs(() => drawn(lab, wiring))) })
  doc.objects.forEach((object, i) => { object.id = object.props?.ref ?? `${object.def}${i}` })
  Object.assign(doc.objects[0].props!, { firmware, firmwareData: image.toString("base64") })
  const project = await projectFile(`Nucleo-L476RG ${lab}`, doc)
  await writeFile(join(dir, `${lab}.emul`), new Uint8Array(await project.arrayBuffer()))
}
