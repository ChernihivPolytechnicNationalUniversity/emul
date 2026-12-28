# Circuits in code

Every circuit εmul ships is written in TypeScript through [`circuit()`](../src/schematic/code/circuit.ts): the examples in the File menu, the headless benches behind them and the schematic made for an imported CubeMX project. The circuit is checked first and drawn second. A pin nobody thought about, a shorted rail or a wire that touches a foreign pin stops the build with the name of the pin.

| File | What it holds |
|---|---|
| [`code/circuit.ts`](../src/schematic/code/circuit.ts) | What an author writes with: parts, wires, modules, buses |
| [`code/design.ts`](../src/schematic/code/design.ts) | The circuit as plain data |
| [`code/rules.ts`](../src/schematic/code/rules.ts) | The rules, and `readDesign`, the only maker of a `CheckedDesign` |
| [`code/draw.ts`](../src/schematic/code/draw.ts) | The drawing, and its comparison with the circuit |
| [`code/part-pins.gen.ts`](../src/schematic/code/part-pins.gen.ts) | The pin names of each part, as types only. `pnpm catalogue` writes it |
| [`example.ts`](../src/schematic/example.ts) | An example: a description and a circuit |
| [`examples/blocks.ts`](../src/schematic/examples/blocks.ts) | Modules several examples share |

## Write a circuit

```ts
export const blink = example({
  id: "nucleo-blink",
  name: "Nucleo blink",
  description: "PB0 drives an LED through 330 Ω.",
  icon: CpuIcon,
  circuit(c) {
    const board = c.part("nucleo-f429zi", { at: [0, 0] })
    const r = c.part("resistor", { at: [39, 24], props: { value: "330 Ω" } })
    const led = c.part("led", { at: [45, 24] })
    c.wire(board.pin("D33"), r.pin("1"), [{ x: 36 }])
    c.wire(r.pin("2"), led.pin("A"))
    c.wire(led.pin("K"), c.ground(52, 28), [{ x: 52 }])
  },
})
```

Positions are whole cells. `at` is the part's top left corner, as in the saved document.

| Call | Use |
|---|---|
| `c.part(id, { at, … })` | Places a part. `ref` names it, otherwise it takes the next free designator, passing over every name given in the circuit, before it or after. `rotation`, `mirror`, `props`, `states` and `labels` are those of the document |
| `part.ref` | The name of the part. Readable during the build only if it was given, for a part in a module only if the module's was given too |
| `part.pin(name)` | A pin by its id, its printed name or its MCU pin. A name printed on several pins is refused, with the ids to choose from |
| `part.numbered(prefix, count)` | The pins `prefix1` to `prefixN` |
| `c.ground(x, y)`, `c.supply(x, y, volts)` | The symbol whose pin stands at the cell |
| `c.node(x, y)` | A junction |
| `c.wire(from, to, bends)` | A wire. A bend is a cell, or `{ x }` or `{ y }` to go straight to that column or row |
| `c.chain(a, b, …)` | Wires from each end to the next |
| `c.straight(from, to)` | A diagonal wire |
| `c.touch(a, b)` | Two pins that meet on the drawing without a wire |
| `c.join(uart(…), uart(…))` | A bus, line by line. `uart` crosses TX and RX. `i2c` and `spi` join like to like |
| `c.net(name, …ends)` | States that these ends are one net, and names it |
| `c.free(…pins)` | Pins left open on purpose |
| `c.cell(end)` | Where a pin or a node stands |

Leave a board pin with `{ x }` or `{ y }` rather than a cell. The wire then starts in line with its pin, wherever the board's layout puts it. Dock a part onto a connector through `c.cell`, as `standWithScreen` does.

`circuit()` runs its function once and hands out the automatic names afterwards, in the order the parts, nodes and modules were placed. No automatic name repeats another name in the circuit, one given inside a module included. Until then an automatic name is not known, and reading it is an error that says which part to name. A pin or a node goes to `c.wire`, `c.net`, `c.free` and `c.cell` as it was returned, never as a copy. `c.cell` takes only what the circuit returned.

Parts load on demand, so `circuit()` runs inside a function, never while a module loads. `example()` does this. `withDefs` starts that function over when a part it needs has still to load, so take no input from outside that can be read only once.

## Write a module

A module is a block used more than once. Its cells count from its own corner.

```ts
const ledWithResistor = module({
  name: "indicator",
  settings: { resistance: "220 Ω", colour: "red" },
  ports: { anode: port.signal, cathode: port.signal },
  build(c, { resistance, colour }) {
    const r = c.part("resistor", { at: [0, 0], props: { value: resistance } })
    const led = c.part("led", { at: [6, 0], props: { value: colour } })
    c.wire(r.pin("2"), led.pin("A"))
    return { anode: r.pin("1"), cathode: led.pin("K") }
  },
})

const lamp = c.use(ledWithResistor, { at: [39, 24], settings: { colour: "green" } })
c.wire(board.pin("D33"), lamp.anode)
```

A port is `signal`, `power` or `ground`. Each must be connected outside the module unless it is `port.optional(…)`.

Inside the circuit a module's parts are `indicator1.R1`, `indicator2.R1`. The drawing prints the next free plain designators, R1, R2, so nobody sees the path. Set `props.ref` where the printed name matters.

## The rules

`readDesign` reports every fault at once, each with its place and rule.

| Rule | Refuses |
|---|---|
| `shape` | Data that is not a circuit, or has unknown fields |
| `unknown-part` | A part the library does not have, or a retired one |
| `duplicate-name` | One name for two parts, nodes or modules |
| `off-grid` | A position between cells, or a turn that is not a multiple of 45° |
| `unknown-setting` | A property the part lacks, or a value outside its options or range |
| `unknown-control` | A state for a switch or button the part lacks |
| `unknown-pin` | An end that is no pin or node of this circuit |
| `self-link` | A pin linked to itself |
| `loose-node` | A junction with fewer than two links |
| `wired-nc` | A wire on a pin marked NC |
| `free-in-use` | A pin declared free that is connected |
| `open-pin` | A pin neither connected nor declared free. Boards and bare chips are exempt |
| `short` | A supply or a power pin of any part joined to a ground. Only `V-` of an op-amp may stand there |
| `net-name` | A name on pins that are not connected, two names on one net, or one name on two |
| `open-port` | A module port left open |
| `port-kind` | A power or ground port on the wrong kind of pin |

## The drawing is the circuit

A document has no list of connections. What is connected follows from where wires and pins lie. After drawing, `parity` reads the nets back from the document with the same [`circuitOf`](../src/schematic/circuit.ts) the simulator uses, and compares them with the declared ones. `split` means the drawing lost a connection. `merged` means it made one nobody declared, usually two pins on one cell: move a part, or say `touch`.

## Why the shipped examples look as they do

`projects` holds the source for the boards with those designators, and the student compiles it. Set `opt` only for a program that needs its speed, because the editor's default `-O0` is for stepping through.

| Example | Reason for its layout |
|---|---|
| Encoder, keypad | The VCP pins stand either side of CN1. The terminal sits up and to the right, clear of the USB cable, so its two wires nest |
| Encoder | The module is mirrored to face CN10, which makes SW, DT and CLK three straight wires |
| LCD over I2C | SCL has to cross SDA, because the backpack has the opposite pin order |
| OLED | The module sits above the right header with its pins on top. Its pin order is also opposite, so SDA crosses SCL once |
| Encoder, LCD, OLED, servo | Power leaves from the far side and passes over the top of the board, above the USB cable |
| Servo | GND goes round the servo's right and over its top, so neither supply wire crosses the other |
| Nano dimmer, Nano DS18B20 | TX runs above RX, so the two wires to the terminal never cross |
| Seven-segment displays | The top row takes the rightmost column, and the rightmost driver takes the highest header row, so the wires nest |
| Nucleo with an SPI chip | NSS sits between SCK and MISO on CN9, so the chip select has to cross MISO and MOSI. Each wire takes its own column |
| Logic gates | 5 V turns both transistor types fully on: the N-channel needs 2 V on its gate, the P-channel 3.7 V below its source. Input B passes between the two rail symbols of a NAND and under the two grounds of a NOR |
| TTL decade counter | QA drives CKB as well as input A of the decoder, so its wire goes back over the top of the 74LS90. LT and RBI share one tie to +5 V; BI/RBO is an output here and stays open |
| TTL full adder | The XOR and AND chips stand in one column, so A, B, CIN and the first XOR's output each go down in a column of their own. Every spare gate input goes to a ground bus on the chip's left |
| Open746I-C with the 7" module | The module docks onto P15 with its pins touching, without wires, and the OTG VBUS cap is off |

## What holds it in place

- [`circuit-code.test.ts`](../tests/projects/circuit-code.test.ts) breaks each rule once and covers the calls above.
- [`circuit-source.test.ts`](../tests/standards/circuit-source.test.ts) reads the source of `src/`. Only `draw.ts` may import `builder`. A document, a placed part or an example written as a literal is refused outside a short list of files, each with its reason. It also passes every example through the rules, and checks that neither the examples nor the page as a whole load a part file, a board or a layout at the start.
- [`example-drawings.test.ts`](../tests/projects/example-drawings.test.ts) keeps the wires of every example off the board's connectors, their plugs and the printed pin names. A wire may cross its own header only straight out of its pin.

Tests may still use `builder` for a bench of their own.
