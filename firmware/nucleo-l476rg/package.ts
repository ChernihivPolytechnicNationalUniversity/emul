/** Run from the repository root after cargo build --release. */
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { projectFile } from "@/project/project-store"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { ensureDefs } from "@/schematic/registry"

const dir = import.meta.dirname
const board = "nucleo-l476rg"
await ensureDefs([board, "resistor", "led", "serial-terminal", "potentiometer", "ground", "voltmeter", "eeprom-24c", "supply"])
for (const lab of ["blink", "button", "d6", "analog", "serial", "buses"]) {
  const bytes = await readFile(join(dir, "build", "thumbv7em-none-eabihf", "release", lab))
  const firmware = lab + ".elf"
  await writeFile(join(dir, firmware), bytes)
  const { doc, place, wire } = builder(GRID)
  const object = place(board, 0, 0, { firmware, firmwareData: bytes.toString("base64") })
  object.id = "U1" // Repeatable project exports.
  if (lab === "d6" || lab === "analog") {
    const resistor = place("resistor", 36, 29, { value: "330 Ω", power: "0.25" })
    const led = place("led", 43, 29, { value: "red", imax: "20 mA" })
    resistor.id = "R1"
    led.id = "LED1"
    wire(object, "CN9-7", resistor, "1")
    wire(resistor, "2", led, "1")
    wire(led, "2", object, "CN10-20", [[50, 30], [50, 27]])
  }
  if (lab === "analog") {
    const pot = place("potentiometer", -10, 27, { value: "10 kΩ", pos: "0.3", power: "0.25" })
    const ground = place("ground", -5, 29)
    pot.id = "RV1"
    ground.id = "GND1"
    wire(pot, "1", object, "CN6-4", [[-12, 28], [-12, 25]])
    wire(pot, "W", object, "CN8-1", [[-8, 26], [-2, 26], [-2, 31]])
    wire(pot, "2", ground, "GND", [[-4, 28]])
    const meter = place("voltmeter", -10, 31, { vmax: "600 V" }, 180)
    const meterGround = place("ground", -13, 35)
    meter.id = "PV1"
    meterGround.id = "GND2"
    wire(meter, "+", object, "CN8-3")
    wire(meter, "-", meterGround, "GND", [[-12, 33]])
  }
  if (lab === "buses") {
    const mem = place("eeprom-24c", 44, 17, { value: "24C02" })
    const rail = place("supply", 41, 8, { value: "+3V3", voltage: "3.3 V" })
    const scl = place("resistor", 39, 12, { value: "4.7 kΩ", power: "0.25" }, 90)
    const sda = place("resistor", 42, 12, { value: "4.7 kΩ", power: "0.25" }, 90)
    const gnd = place("ground", 46, 27)
    mem.id = "U2"
    rail.id = "V1"
    scl.id = "R1"
    sda.id = "R2"
    gnd.id = "GND1"
    wire(object, "CN5-10", mem, "SCL")
    wire(object, "CN5-9", mem, "SDA")
    wire(rail, "V", scl, "1", [[42, 11], [40, 11]])
    wire(rail, "V", sda, "1", [[42, 11], [43, 11]])
    wire(scl, "2", mem, "SCL", [[40, 18]])
    wire(sda, "2", mem, "SDA", [[43, 19]])
    wire(rail, "V", mem, "VCC", [[42, 11], [47, 11]])
    wire(mem, "GND", gnd, "GND")
    wire(mem, "A0", gnd, "GND", [[52, 18], [52, 26]])
    wire(mem, "A1", gnd, "GND", [[52, 19]])
    wire(mem, "A2", gnd, "GND", [[52, 20]])
    wire(mem, "WP", gnd, "GND", [[43, 21], [43, 25], [47, 25]])
    wire(object, "CN5-4", object, "CN5-5", [[36, 24], [36, 23]])
  }
  if (lab === "analog" || lab === "serial" || lab === "buses") {
    const terminal = place("serial-terminal", 38, 4, { baud: "38400" })
    terminal.id = "TERM1"
    wire(object, "VCP-TX", terminal, "RX", [[20, -2], [36, -2], [36, 5]])
    wire(object, "VCP-RX", terminal, "TX", [[24, -1], [34, -1], [34, 7]])
  }
  const project = await projectFile("Nucleo-L476RG · " + lab, doc)
  await writeFile(join(dir, lab + ".emul"), new Uint8Array(await project.arrayBuffer()))
}
