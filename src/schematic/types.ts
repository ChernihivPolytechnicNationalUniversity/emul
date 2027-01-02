import type { RmiiPads } from "@/mcu/periph/eth"
import type { PhyModel } from "@/mcu/periph/lan8742a"
import type { EthernetSocket } from "./ethernet-connector"
import type { Characteristic } from "./characteristics"
import type { OptLevel, Rp2350Arch, SourceFile } from "emul-shared/source"
import type { HdlNetlist } from "emul-shared/hdl"
import type { BreakpointSpec } from "@/debug/protocol"
import type { MemoryRegion } from "@/mcu/chip"
import type { ClockSource } from "@/mcu/periph/rcc"
import type { Category } from "./categories"
import type { Icon } from "./icons"
import type { WireColorKey } from "./wire-colors"
import type { WireSegment } from "./wires/segment"
import type { NetDoc } from "@/net/doc"
import type { RadioKind } from "@/net/radio"
import type { BjtModel, DiodeModel, MosModel } from "@/sim/devices"
import type { CardKind } from "@/sim/model-card"

/** Direction pointing outward from the component; wires leave the pin this way. */
export type Side = "left" | "right" | "top" | "bottom"

export type PinKind = "power" | "gnd" | "digital" | "analog" | "node" | "nc"

/** A connection point. Coordinates are in grid cells relative to the component's top-left corner. */
export type PinDef = {
  id: string
  /** Short label drawn next to the pin (D13, A0, GND). */
  label: string
  secondaryLabel?: string
  x: number
  y: number
  side: Side
  /** Where the label sits relative to the pin. */
  labelAt: Side
  kind: PinKind
  /** MCU pin name, e.g. PA5. */
  mcu?: string
  /** Board signal name, e.g. SPI_A_SCK. */
  signal?: string
  /** MCU function, e.g. SPI1_SCK. */
  fn?: string
  /**
   * The bus this pin of a part speaks on, as its model does (B11, emul-kb protocols/research): a
   * part's word, offered at the top of "Watch bus…". A name alone (a label "CLK", a board pin
   * whose alternate function is SCK) is only a guess for the manual path: KY-040's CLK and a
   * TP4056's CE are no bus. "dc" is SSD1306's data/command line beside SPI, not a bus signal.
   */
  bus?: { protocol: BusProtocol | "uart"; role: BusRole | "rx" | "tx" | "dc" }
  /** Physical connector and pin number. */
  connector?: string
  connectorPin?: number
  inverted?: boolean
  note?: string
  printed?: boolean
  /** The pin works on the real part and not here yet. One that goes nowhere on the real part is `nc`. */
  soon?: true
  /**
   * The PC's end of a board's USB-serial bridge (an FT232RL, a CP2102): a terminal wired here is
   * the PC, which reaches the bridge over USB and so loads no line. "out": the bridge's TXD, a
   * GPIO element of the board on this pin that sends what the terminal types and idles high;
   * "in": the bridge's RXD, which the terminal listens to.
   */
  hostSerial?: "in" | "out"
  /** The bridge chip behind a `hostSerial` pin (FT232RL, ATmega16U2, CP2102, ST-LINK): how the PC names the port. */
  hostChip?: string
  /** The node of the bridge's TXD driver when it is not the pin itself (behind the bridge's power switch). */
  hostDriver?: string
  /** On the "out" pin: the jumper with which the chip is a serial port, and the way it then stands. */
  hostJumper?: { part: string; on: boolean }
  /** On the "out" pin: the board's node the bridge's DTR# drives (a GPIO element the PC's DTR sets), when it is wired to anything. */
  hostDtr?: string
  /** The same for RTS#. */
  hostRts?: string
  /**
   * On the "out" pin: whether asserting DTR resets the board through its own parts (an Uno's or a
   * Nano's capacitor from DTR# to RESET). Default: yes when `hostDtr` is set. A USB-UART adapter
   * brings DTR# out to a pin and says no: what it resets depends on what the user wires to it.
   */
  hostDtrResets?: boolean
  /** On the "out" pin: the baud a port opens at before anyone sets one, as the board's own IDE opens its monitor (Arduino: 9600). Default 115200. */
  hostBaud?: number
}

/** `grip` paints nothing but catches the pointer: a handle to drag a symbol that has no body of its own. */
export type Fill = "board" | "zone" | "chip" | "connector" | "foreground" | "none" | "grip"

export type BodyShape =
  | { type: "rect"; x: number; y: number; w: number; h: number; rx?: number; fill?: Fill }
  | { type: "circle"; cx: number; cy: number; r: number; fill?: Fill }
  | {
      /** SVG path; coordinates in cells. Stroke is 2 world px, fill none unless set. */
      type: "path"
      d: string
      pressed?: { part: string; d: string }
      fill?: Fill
      muted?: boolean
    }
  | {
      type: "text"
      x: number
      y: number
      /** May reference object props: "{ref}", "{value}". */
      text: string
      /** Font size in cells (default 0.4). */
      size?: number
      anchor?: "start" | "middle" | "end"
      muted?: boolean
      /** Text drawn on a dark chip. */
      inverse?: boolean
      rotate?: number
      mono?: boolean
      printed?: boolean
      group?: number
      growsFrom?: Point
    }
  | { type: "art"; d: string; fill?: Fill; muted?: boolean }
  | { type: "soon"; x: number; y: number; w: number; h: number; label: string; body: BodyShape[] }

/** Interactive element on a component. State lives in the schematic, not in the definition. */
export type PartDef =
  | {
      type: "trimmer"
      id: string
      label: string
      x: number
      y: number
      property: string
      position: (value: string) => number
      setting: (position: number) => string
    }
  | {
      type: "led"
      id: string
      label: string
      x: number
      y: number
      color: string
      /**
       * "glow" draws only the halo (for schematic symbols); "segment" fills the outline `d` (a
       * seven-segment display's bar or point) in the colour as it lights; default draws an SMD package.
       */
      style?: "package" | "glow" | "segment"
      smd?: { lengthMm: number; widthMm: number; angle: number }
      /** The lit area's outline for `style: "segment"`, an SVG path in cells. */
      d?: string
      mix?: string[]
      /** Pin id on this component the LED is tied to, if it is exposed. */
      pin?: string
      mcu?: string
      printed?: boolean
    }
  | {
      type: "button"
      id: string
      label: string
      x: number
      y: number
      /** Cap size in cells (default 1.6). */
      size?: number
      /** Legend printed on the cap itself (a keypad's "1", "A", "#"). */
      face?: string
      pin?: string
      mcu?: string
      printed?: boolean
    }
  | {
      /** Toggle switch drawn as a lever between two contacts `span` cells apart. */
      type: "switch"
      id: string
      label: string
      x: number
      y: number
      span: number
      pin?: string
      mcu?: string
      /** Position the switch ships in (default off). */
      initial?: PartState
      vertical?: boolean
      throws?: { on: Point; off: Point }
      positions?: readonly string[]
    }
  | {
      /** Logic level indicator/toggle: a box reading 1 or 0, clicked to flip `on`. */
      type: "logic"
      id: string
      label: string
      x: number
      y: number
    }
  | {
      /**
       * A display panel: a canvas of `width × height` pixels drawn over the cells at (x, y)
       * of size w × h, fed by the simulation; pressing it is a touch with coordinates.
       * `backlight` names an LED part whose level scales the picture.
       */
      type: "display"
      id: string
      label: string
      x: number
      y: number
      w: number
      h: number
      width: number
      height: number
      backlight?: string
    }
  | {
      /**
       * An addressable LED (a WS2812B's 5050 package, one pixel of a strip): lit in the colour
       * the component's digital model latched for chip `index` of its chain.
       */
      type: "pixel"
      id: string
      label: string
      x: number
      y: number
      index: number
      /** Package edge in cells (default 0.8). */
      size?: number
    }
  | {
      /** A USB cable into a connector: plugged while `on`. Click to plug/unplug. */
      type: "usb"
      id: string
      label: string
      x: number
      y: number
      /** Cable comes from this side of the connector. */
      side: Side
      connector: UsbConnectorKind
      mouth?: number
      reach?: number
      /** State before the user touches it (a board ships plugged in). */
      initial?: PartState
    }
  | {
      type: "dc"
      id: string
      label: string
      x: number
      y: number
      side: Side
      connector: DcConnectorKind
      mouth?: number
      socket?: { w: number; d: number }
      initial?: PartState
    }
  | {
      /**
       * An Ethernet socket. Its cable is in the network (`NetDoc.cables`), never in the board's own
       * parts, so the field only draws it (`withCables`) and nothing on the board plugs it.
       */
      type: "ethernet"
      id: string
      label: string
      x: number
      y: number
      side: Side
      connector: EthernetSocket
    }
  | {
      /**
       * A shaft turned by hand in detents (a rotary encoder): the wheel over it, or the arrows
       * beside it, turn it one detent at a time; its state's `turns` counts detents clockwise.
       */
      type: "knob"
      id: string
      label: string
      x: number
      y: number
      /** Radius in cells. */
      r: number
      /**
       * The two contacts the shaft works (switch part ids for `SW` elements), in the order they
       * close turning clockwise: the first leads by a quarter of a cycle.
       */
      contacts: [string, string]
      /** Quarter-cycles of the contacts' code per detent: 4 when every detent is a full cycle, 2 when it is half. */
      phases: number | ((props: Record<string, string>) => number)
      /** Seconds between two quarter-cycles as the shaft is turned. */
      quarter: number | ((props: Record<string, string>) => number)
    }
  | {
      /** A servo's output horn: drawn at the angle the component's digital model reports. */
      type: "horn"
      id: string
      label: string
      x: number
      y: number
      /** Arm length from the spline, in cells. */
      r: number
    }
  | {
      /**
       * A passive LCD or OLED glass drawn from the screen its digital model reports (a character
       * LCD's dots, an OLED's pixels): w × h cells at (x, y).
       */
      type: "screen"
      id: string
      label: string
      x: number
      y: number
      w: number
      h: number
      /** An LED part whose level lights the glass (the screen's `unlit` colours at 0). */
      backlight?: string
    }
  | {
      type: "sound"
      id: string
      label: string
      x: number
      y: number
    }
  | {
      type: "link"
      id: string
      label: string
      x: number
      y: number
      w: number
      h: number
    }
  | {
      /**
       * A read-only tag the digital model fills (`PartStatus` in its snapshot): a sensor's value and
       * what it is doing. Centred on (x, y), never wider than `w` cells, so sensors side by side keep
       * apart. Before a run it shows `idle(props)` muted — what is set, not what is read.
       */
      type: "status"
      id: string
      label: string
      x: number
      y: number
      w: number
      idle?: (props: Record<string, string>, state: PartState) => string
    }

// --- electrical model ---------------------------------------------------------

/** A pin id, or an internal node named "$name" that is not exposed as a pin. */
export type NodeRef = string

/** Numeric value, an SI string ("4.7 kΩ", "{value}"), or a function of the object's props. */
export type Value = number | string | ((props: Record<string, string>) => number)

/** Parameters of a semiconductor's SPICE model, by SPICE's names, from the object's props. */
export type Spice<T> = (props: Record<string, string>) => Partial<T>

/**
 * Absolute maximum ratings. Exceeding `voltage` breaks the element at once; exceeding
 * `current` or `power` heats it and breaks it after a short overload. `fail` says what is
 * left: an open circuit (default) or a short between the element's terminals.
 */
/**
 * Ratings a solved element is checked against. `voltage` is the magnitude across it (reverse
 * only for a diode); `reverse` a separate reverse-polarity limit for parts that mind the sign
 * (an electrolytic). `fail` is what the broken element becomes. A failure is `fatal` (the
 * default) when it takes the whole component with it — one die, one winding — and not when
 * the rest of the part keeps working on its own (the other half of a potentiometer).
 */
/** `slow`: fails only by heating, never at once past 20 × its rating (a supply whose protection rides out a µs inrush). */
export type Limits = { power?: Value; current?: Value; voltage?: Value; reverse?: Value; surge?: Value; tau?: Value; fail?: "open" | "short"; fatal?: boolean; aboveSupply?: Value; slow?: boolean; overstress?: { seconds: Value; surgeVoltage?: Value; reverseSurge?: Value } }

export type Element =
  /** `live` names a pin-reader key the simulation loop answers with the resistance to use right now (an MCU's supply load by power mode; "$core": the same power on the rail of its core). */
  /**
   * With `ptc`, a resettable fuse: it heats with I² toward `trip` (between Ihold and Itrip) with the
   * time constant that trips it in `within` seconds at `at` amps; tripped, its resistance keeps `pd`
   * watts in it; unpowered, it cools the same way and resets back at Ihold's heat.
   */
  | { kind: "R"; a: NodeRef; b: NodeRef; value: Value; live?: string; limits?: Limits; hidden?: boolean; supply?: boolean; ptc?: { hold: Value; trip: Value; at: Value; within: Value; pd: Value } }
  /** `rs`: a capacitor's ESR, a coil's winding: in series, and none of it when it is not above zero. */
  | { kind: "C"; a: NodeRef; b: NodeRef; value: Value; rs?: Value; limits?: Limits; hidden?: boolean; euler?: boolean }
  | { kind: "L"; a: NodeRef; b: NodeRef; value: Value; rs?: Value; limits?: Limits; hidden?: boolean }
  /**
   * Ideal voltage source, plus relative to minus. `value` is the DC level; with `amplitude`
   * and `frequency` a sine of that peak rides on it: v(t) = value + amplitude·sin(2πft + phase).
   */
  | {
      kind: "V"
      plus: NodeRef
      minus: NodeRef
      value: Value
      amplitude?: Value
      frequency?: Value
      /** Radians. */
      phase?: Value
      /** "pulse" is a square wave from `value` to `value + amplitude`, high for `duty` of each period. */
      shape?: "sine" | "pulse"
      /** 0..1; default 0.5. */
      duty?: Value
      delay?: Value
      limits?: Limits
    }
  /**
   * Electrochemical cell(s): open-circuit voltage from the chemistry's discharge curve at the
   * state of charge, which the solver integrates from the current; internal resistance
   * (default from the chemistry and capacity) that climbs towards empty; Peukert rate loss,
   * self-discharge, overcharge and deep-discharge failure; diffusion (the voltage rests back
   * up after a load), self-heating with the chemistry's vent temperature, ambient `temp` in °C
   * (capacity and resistance follow it), wear from `cycles` and `years`, and a capacity
   * `spread` in per cent between the cells of a pack (the weakest empties first). `chemistry`
   * is a `Chemistry.id` (may reference a prop), `capacity` in Ah, `soc` the starting state of
   * charge in per cent.
   */
  | {
      kind: "BAT"
      plus: NodeRef
      minus: NodeRef
      chemistry: string
      cells: Value
      capacity: Value
      soc: Value
      rint?: Value
      temp?: Value
      cycles?: Value
      years?: Value
      spread?: Value
      limits?: Limits
    }
  /** Ideal transformer: V(s1, s2) = ratio · V(p1, p2), no losses or magnetising current. */
  | { kind: "XFMR"; p1: NodeRef; p2: NodeRef; s1: NodeRef; s2: NodeRef; ratio: Value; limits?: Limits }
  /**
   * Shockley diode. `vf` is the forward drop at 10 mA; `zener` the reverse breakdown voltage.
   *
   * `spice`, here and for the transistors below: what SPICE's model has besides, for the graph's
   * analyses (`src/sim/semiconductor.ts`); the live bench goes without. `card`: a `.model` card
   * pasted into the property `model` stands for all of it there: one of a diode, or of the
   * MOSFET whose body diode this is.
   */
  | { kind: "D"; anode: NodeRef; cathode: NodeRef; vf?: Value; emission?: Value; zener?: Value; rs?: Value; part?: string; hidden?: boolean; limits?: Limits; spice?: Spice<DiodeModel>; card?: "D" | "NMOS" | "PMOS" }
  /**
   * `limits.voltage` is Vce max, `current` Ic max, `power` total dissipation. `rc` is the ohmic
   * collector resistance in series with the junction model, which sets Vce(sat) above the
   * few tens of millivolts an ideal Ebers–Moll transistor saturates at.
   */
  | { kind: "Q"; polarity: "npn" | "pnp"; b: NodeRef; c: NodeRef; e: NodeRef; beta?: Value; rc?: Value; limits?: Limits; spice?: Spice<BjtModel>; card?: true }
  /**
   * Enhancement MOSFET, Shichman–Hodges: `vth` is the threshold magnitude, `k` the
   * transconductance parameter in A/V², `lambda` channel-length modulation in 1/V.
   * `limits.voltage` is Vds max, `current` Id max, `power` total dissipation.
   */
  | { kind: "M"; polarity: "nmos" | "pmos"; g: NodeRef; d: NodeRef; s: NodeRef; vth: Value; k: Value; lambda?: Value; limits?: Limits; spice?: Spice<MosModel>; card?: true }
  /**
   * Switch driven by a part: closed while the part is `on`, `pressed`, (`off`) not on, or at one of its positions, through
   * `ron` of contact resistance. Open, the gap arcs over when the voltage across it reaches
   * `strike` volts (an inductive load let go), unless it is `ideal` (an instrument's switch).
   */
  | { kind: "SW"; a: NodeRef; b: NodeRef; part: string; closed: SwitchContact; ron?: Value; strike?: Value; ideal?: boolean; limits?: Limits }
  | { kind: "GND"; node: NodeRef }
  /**
   * MCU pad: driven by the emulated MCU's GPIO block; high-impedance without firmware.
   * `limits.voltage` is the pad's absolute maximum against ground, `current` the per-pin limit.
   */
  | {
      kind: "GPIO"
      node: NodeRef
      /** Supply the driver and pulls switch to: a rail node (follows the real supply), else a fixed voltage. */
      vddNode?: NodeRef
      ratingNode?: NodeRef
      vdd?: number
      gndNode?: NodeRef
      drive?: CmosDrive
      capacitance?: number
      pull?: Value
      clamp?: PadClamp
      limits?: Limits
    }
  /**
   * Ideal linear regulator: holds `out` at `value` above `gnd` while `in` is at least `dropout`
   * higher, follows `in − dropout` below that, folds back to `imax` into an overload, and
   * blocks when something else holds `out` higher. Draws no quiescent current.
   */
  /**
   * With `en`, the output is on once EN − GND rises past `enOn` and stays on until it falls below `enOff`.
   * `rdrop` adds to the dropout with the load: dropout + rdrop · I.
   * `gq` / `gqOff` are the regulator's own draw from IN to GND, in siemens, while on and while shut down.
   * `discharge`: shut down by `en`, it pulls OUT to GND through `ohms` while IN is above `above`.
   * `thermal`: its junction heads for 25 °C + P · `rja` with time constant `tau`; off at `tsd` °C, back on at `tsdOff`.
   * `buckBoost` makes it a converter: `out` stays at `value` with `in` above or below it, and `in` gives the output's power
   * over `eff`. It starts above `on` and works down to `off`, and its coil's current stays under `ilim`.
   */
  | { kind: "REG"; live?: string; in: NodeRef; out: NodeRef; gnd: NodeRef; value: Value; dropout?: Value; rdrop?: Value; imax?: Value; en?: NodeRef; enOn?: Value; enOff?: Value; gq?: Value; gqOff?: Value; discharge?: { ohms: Value; above: Value }; thermal?: { rja: Value; tsd: Value; tsdOff: Value; tau: Value }; buckBoost?: BuckBoost; limits?: Limits }
  | { kind: "CHG"; in: NodeRef; bat: NodeRef; gnd: NodeRef; prog: NodeRef; chrg?: NodeRef; stdby?: NodeRef; ce?: NodeRef; temp?: NodeRef; value?: Value; limits?: Limits }
  | { kind: "PROT"; vdd: NodeRef; vss: NodeRef; cs: NodeRef; od: NodeRef; oc: NodeRef; chip: ProtChip; limits?: Limits }
  | { kind: "BOOST"; in: NodeRef; out?: NodeRef; gnd: NodeRef; fb: NodeRef; vcc?: NodeRef; en?: NodeRef; vref?: Value; eff?: Value; ilim?: Value; uvlo?: Value; iq?: Value; limits?: Limits }
  | { kind: "TMR"; vcc: NodeRef; gnd: NodeRef; trig: NodeRef; thres: NodeRef; ctrl: NodeRef; lo: NodeRef; reset: NodeRef; out: NodeRef; dis: NodeRef; limits?: Limits }
  /**
   * Operational amplifier, one amplifier of a package with its own supply pins: `part` is a
   * preset id from `OPAMP_PRESETS` (`src/sim/opamp.ts`), whose datasheet figures the values given
   * override — open-loop `gain` (V/V), `gbw` (Hz), `slew` (V/s), `vos` (V), the output's swing
   * short of each `rail` (V) and its current limit `isc` (A). `limits.voltage` rates V+ − V−.
   */
  | { kind: "OPAMP"; inp: NodeRef; inn: NodeRef; out: NodeRef; vcc: NodeRef; vee: NodeRef; part: string; gain?: Value; gbw?: Value; slew?: Value; vos?: Value; rail?: Value; isc?: Value; limits?: Limits }
  /** Nodes that are the same conductor inside the component (a ground rail). */
  | { kind: "SHORT"; nodes: NodeRef[] }

export type BuckBoost = { eff: number; on: number; off: number; ilim: number }

export type ProtChip = "dw01a" | "dw03"

/** `byStrength`: the output's resistance to each rail at each setting of the pad's drive strength, in place of `ohms`. */
export type CmosDrive = { ohms: Value; at?: Value; byStrength?: readonly { high: number; low: number }[] }

export type PadClamp = { injection: Value; rail?: NodeRef }

/** An editable per-instance property shown in the inspector. */
export type PropField =
  | { key: string; label: string; type: "text"; placeholder?: string }
  /**
   * A number with an SI prefix in a fixed unit, stored as "4.7 kΩ". One with a `placeholder` may be
   * empty, and that says what stands for it then: a value ("8 ns", which may depend on the part's
   * other settings), or words. `graph`, here and below: only the graph's analyses use it, and the
   * inspector keeps it apart.
   */
  | { key: string; label: string; type: "quantity"; unit: string; placeholder?: string | ((props: Record<string, string>) => string); graph?: true }
  /** A SPICE `.model` card of the kind it takes (`src/sim/model-card.ts`), pasted as text. */
  | { key: string; label: string; type: "model"; card: CardKind; graph: true }
  | { key: string; label: string; type: "select"; options: { value: string; label: string }[] }
  | {
      key: string
      label: string
      type: "range"
      min: number
      max: number
      step: number
      /** Shown after the value. */
      unit?: string
      /** A number box beside the slider: any value in min…max, not only the slider's steps (a temperature typed exactly). */
      entry?: boolean
      /** Values marked under the slider (85 °C, a DS18B20's power-on reading). */
      marks?: number[]
    }

export type ModelElement = Element & { label?: string }

/** Where in a document a statement is: a page (the PDF's page, which url#page=N opens), and or a section, table or figure. */
export type Cite = { /** A DocRecord key; the record's first document when absent. */ doc?: string; page?: number; at?: string }

/** A number the card and the Part tab show, with where the datasheet gives it. */
export type Spec = { label: string; value: string; cite: Cite }

/**
 * Something the model does or leaves out, in one sentence of at most five words (CLAIM_WORDS);
 * `part`: the chip on a board it is about. A modelled claim names the test that holds it to the datasheet.
 */
export type Claim = { what: string; part?: string; cite?: Cite; test?: string }

/**
 * A document parts cite (src/schematic/datasheets/docs.ts): the maker's copy, never ours (makers'
 * terms, TI's non-commercial ones), an archived copy beside it, and the day the link was seen to
 * serve it. `rev` is the revision that URL serves, which may be newer than the one first read.
 */
/** What a document is: the card links a part's datasheet (a board's user manual); a test holds each category to the kinds it needs. */
export type DocKind = "datasheet" | "catalogue" | "referenceManual" | "coreManual" | "errata" | "programmingSpec" | "userManual" | "schematic" | "pinout" | "appNote" | "productPage"

export type DocRecord = { key: string; kind: DocKind; maker: string; id: string; title: string; rev?: string; url: string; archive?: string; checked: string; note?: string }

/** A part with a datasheet: its maker, the documents (first the one the numbers come from), the numbers, what is modelled and what is not. */
export type Datasheet = {
  maker: string
  package?: string
  docs: [DocRecord, ...DocRecord[]]
  /** The free-text numbers of before: replaced, part by part, by `characteristics` (a test ratchets the rest down). */
  specs: Spec[]
  /** The key numbers as typed characteristics (src/schematic/characteristics.ts): no text, one row each. */
  characteristics?: Characteristic[]
  modelled: Claim[]
  notModelled: Claim[]
}

/** A part that is not one product (an ideal source, a ground, a generic resistor): why there is no datasheet, and still what is modelled. */
export type NoDatasheet = {
  /** Why there is no one datasheet: an ideal element, a measuring tool, or a generic part drawn from real ones (its `sources`). */
  basis: "ideal" | "tool" | "generic"
  none: string
  modelled: Claim[]
  notModelled: Claim[]
  /** Datasheets of real parts the model's defaults and behaviour were taken from (a resistor's overload from Vishay's and Yageo's). */
  sources?: DocRecord[]
}

/** A part as the generated catalogue lists it (catalogue.gen.ts): the icon by name, the file its definition loads from. */
export type CatalogueEntry = Pick<ComponentDef, "id" | "name" | "description" | "category" | "keywords" | "width" | "height" | "prefix" | "chip" | "retired"> & {
  board?: BoardCard
  icon: string
  file: string
}

export type ComponentDef = {
  /** Shared package layout. Electrical properties remain on the pins and model. */
  ic?: import("./ic-symbol").IcLayout
  id: string
  name: string
  retired?: boolean
  description?: string
  /** Palette group: one of the closed list in categories.ts. */
  category: Category
  /** More names the palette search finds the component by (the part numbers it can be). */
  keywords?: string[]
  icon: Icon
  /** Size in grid cells. */
  width: number
  height: number
  /** Reference designator prefix (R, C, D, U). Objects get "{prefix}{n}" as props.ref. */
  prefix?: string
  /** Default props (value, color…); overridable per placed object. */
  defaults?: Record<string, string>
  /** Props a copy does not take: what makes the part itself (a 1-Wire sensor's serial, so the copy gets its own ROM code). */
  noCopy?: readonly string[]
  /** Extra "{key}" substitutions for the body text computed from the props (a label that combines several). */
  derive?: (props: Record<string, string>) => Record<string, string>
  /** Editable props. `ref` is added automatically for components with a prefix. */
  fields?: PropField[]
  body: BodyShape[]
  pins: PinDef[]
  parts: PartDef[]
  bounces?: string[]
  /** Electrical model; components without one are drawn but do not conduct. */
  model?: ModelElement[]
  /** Inspector hides internal elements that carry no current: boards have dozens of them. */
  hideIdle?: boolean
  pinsAreSockets?: boolean
  /** Emulated MCU on this component: a chip profile id from `src/mcu/chip.ts`. */
  chip?: string
  /**
   * Buses to chips soldered on the board (Discovery's accelerometer on SPI1, its codec on I2C1):
   * the board's word that those pins are a bus, as a part's `PinDef.bus` is (B11, T1). The chips'
   * lines are shorted to the header pins named here, so a probe on the pin reads the chip's line.
   */
  onboardBuses?: OnboardBus[]
  virtual?: boolean
  /** What clocks a bare MCU: a crystal `across` its oscillator pins, or a module that feeds its clock from `out`. */
  clock?: { across: readonly [string, string]; startup: (hz: number) => number; out?: undefined } | { across?: undefined; out: string; supply: string; ground: string }
  /** A serial terminal's lines: what it hears and what it sends. */
  terminal?: { rx: string; tx: string }
  /**
   * A USB logic analyser: plugged in (its `usb` part on), each of its `channels` that is wired is a
   * channel of the PC's Logic tab, in its lead's colour — no probe held on the field.
   */
  analyser?: { channels: string[]; usb: string; colors: string[] }
  /**
   * The MCU's own USB (an STM32's OTG FS on PA11/PA12) behind the board's connector `part`: with the
   * cable in, the PC powers VBUS and sees what the firmware makes of the port — a CDC serial port in
   * the Computer tab, a HID device, or an "Unknown USB Device" and why — with no wire on the field.
   */
  nativeUsb?: { part: string }
  /**
   * The board has a modelled Ethernet controller behind its socket `part`, and the Network panel
   * gives it a port. The controller is the board's digital part (`DigitalPart.ethernet`), or, with
   * `pads`, the MCU's own MAC with a LAN8742A on those RMII pads.
   */
  ethernet?: { part: string; pads?: RmiiPads; phy?: PhyModel; phySupply?: { node: NodeRef; min: number } }
  /** The radios it carries, in its MCU or beside it. */
  radios?: readonly RadioKind[]
  /** The chips on a module that has no MCU. */
  carries?: readonly string[]
  /** Pin whose voltage powers the on-board MCU; the core holds in reset while it is low. */
  mcuPower?: string
  /** Pin that is the MCU's NRST; the core holds in reset while it is low. */
  mcuReset?: string
  /** Pin that enables the MCU (an ESP8266's CHIP_EN): low holds it off as reset does. */
  mcuEnable?: string
  /** Pin whose level at reset selects the boot memory (BOOT0); absent: always boots from flash. */
  mcuBoot0?: string
  mcuProgramBoot?: string
  /**
   * Pin of the backup-domain supply (VBAT). Above 1.65 V while VDD is down, the RTC keeps its
   * calendar and backup registers and counts on through the outage on the LSE; absent or low,
   * losing VDD is a power-on reset that clears them.
   */
  mcuVbat?: string
  /** The pin that turns the chip's internal reset off while low. */
  mcuPdrOn?: string
  mcuVref?: string
  mcuVdda?: string
  /**
   * Clock sources a board carries for its MCU (null: the pins are free). A bare chip omits this
   * and gets its HSE/LSE from crystals or oscillators wired to its OSC pins on the field.
   */
  mcuClocks?: { hse: ClockSource | null; hsePower?: NodeRef; lse: ClockSource | null }
  /** What a bare MCU needs on the field around it, looked for in its nets. */
  mcuCircuit?: McuCircuit
  /** A serial flash an MCU can run its program from. */
  flashChip?: FlashChip
  /**
   * Memory a board hangs on the MCU's external bus (an SDRAM on the FMC): mapped into the
   * core's address space, reachable once the firmware has set the controller up.
   */
  mcuMemory?: MemoryRegion[]
  /** A live meter readout drawn on the component (a voltmeter, ammeter): what to show and where. */
  meter?: MeterSpec
  /** An RGB panel fed by an MCU's LCD controller: which pins carry which signal, and what it accepts. */
  panel?: PanelSpec
  /** Reference data the inspector's Part tab lists under Details: what a board carries, where its LEDs sit. */
  info?: Record<string, string>
  /** Where the part's numbers come from and what the model leaves out: the hover card and the Part tab read it (src/schematic/datasheets.ts). */
  datasheet?: Datasheet | NoDatasheet
  /** A ready-to-run board's palette tile; every part in the "boards" group has one. */
  board?: PlacedBoard
  assembly?: PlacedAssembly
}

/** One supply of a bare MCU: below `least` (`falls` once it is up) the chip stays in reset, below `min` its datasheet promises nothing. */
export type McuSupply = { pin: string; least?: number; falls?: number; min: number }
/** Where a bare MCU reads its program: a flash chip on its memory pins, or one of `inside` bytes in its own package. */
export type McuFlash = { supply: string; least: number } & ({ inside: number } | { select: string; clock: string; data: readonly [string, string, string, string] })
export type McuCircuit = {
  supplies: readonly McuSupply[]
  /** The converter whose coil stands outside: from its switching pin to the rail it makes. */
  /** `feeds`: the core's rail, when a regulator inside makes it of the converter's. */
  coil?: { from: string; to: string; feedback?: string; feeds?: string }
  /** `needed`: nothing starts without it. */
  crystal?: { in: string; out: string; hz: readonly number[]; needed?: true }
  flash?: McuFlash
  /** Low at reset, the chip stays in its boot ROM. */
  bootLow?: string
}
export type FlashChip = { bytes: number; supply: string; ground: string; least: number; select: string; clock: string; data: readonly [string, string, string, string] }

export type PlacedAssembly = { readonly headers: Readonly<Record<string, readonly string[]>>; readonly numbers?: Readonly<Record<string, string>> }

/** What a board's palette tile says about it, so that a student knows which board it is. */
declare const placed: unique symbol
export type PlacedBoard = BoardCard & { readonly [placed]: true }

export type BoardCard = {
  /** Who makes it. */
  vendor: string
  /** The MCU as its datasheet names it: also one of the part's keywords. */
  mcu: string
  /** The MCU's top clock on this board. */
  mhz: number
  /** I/O logic level. */
  volts: 3.3 | 5
  /** What sets it apart, a word or two each. */
  tags: string[]
  /** A photo of the real board in `public/boards/`: landscape, main USB on the left, background cut away, 192 × 128 WebP. */
  photo: string
  /** The MCU's core, as its datasheet names it: "Cortex-M4F", "AVR". */
  core: string
  /** Flash / RAM of the MCU on the board, as "2 MB / 256 KB". */
  memory: string
  /** What the board carries besides the MCU, a word or two each (its notes in `info` say where). */
  onBoard: string[]
  /** The other name students know it by ("Nucleo-144"). */
  alias?: string
  /** The board's own ID printed on it ("MB1137"). */
  printed?: string
}

/** LTDC output lines a parallel RGB panel takes. */
export type PanelSignal = `R${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}` | `G${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}` | `B${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}` | "CLK" | "HS" | "VS" | "DE"

export type PanelSpec = {
  /** The display part that shows the picture. */
  part: string
  width: number
  height: number
  /** Pin id → the signal the panel expects on it. */
  signals: Record<string, PanelSignal>
  /** Pixel clock the panel locks to, Hz. */
  pixelHz: [number, number]
  /** The logic supply pin: below ~2.7 V the panel is dark and mute. */
  power?: string
}

/**
 * A live value drawn on a meter component from one of its model elements' operating point:
 * the voltage across it, the current through it, or its power. RMS is shown in an AC circuit.
 */
export type MeterSpec = {
  read: "voltage" | "current" | "power"
  /** Model element index to read (default 0). */
  element?: number
  /** Unit for the SI formatter ("V", "A", "W"). */
  unit: string
  /** Where to draw the value, in grid cells. */
  x: number
  y: number
  /** Font size in cells (default 0.4). */
  size?: number
}

// --- schematic state ---------------------------------------------------------

export type PinRef = { object: string; pin: string }

/** Clockwise rotation in degrees, in 45° steps so components can sit on a diagonal. */
export type Rotation = 0 | 45 | 90 | 135 | 180 | 225 | 270 | 315

export type FieldAnchorInDefinitionCells = { x: number; y: number; anchor?: "start" | "middle" | "end" }

export type PlacedObject = {
  id: string
  /** ComponentDef id. */
  def: string
  /** Top-left corner of the (rotated) bounding box in world px, snapped to the grid. */
  x: number
  y: number
  /** Clockwise rotation in degrees. */
  rotation?: Rotation
  mirror?: boolean
  /** ref, value and other per-instance props. */
  props?: Record<string, string>
  fieldAt?: Partial<Record<"ref" | "value", FieldAnchorInDefinitionCells>>
  /**
   * Firmware sources of a board or chip (a def with `chip`), as the build service takes them.
   * Edited outside the undo history, like part state: ⌘Z on the field never touches the code.
   */
  project?: SourceFile[]
  drafts?: Drafts
  /** How the project is compiled. Outside the undo history, like the project. */
  build?: { opt?: OptLevel; arch?: Rp2350Arch }
  /** What the debugger keeps for the board. Outside the undo history, like the project. */
  debug?: BoardDebug
}

export type Drafts = Record<string, { at: number; files: SourceFile[] }>

/** A board's debugger settings, saved with the schematic. */
export type BoardDebug = {
  breakpoints?: BreakpointSpec[]
  /**
   * Source files added for the debugger to show (an image built elsewhere, a library's code):
   * read-only, never compiled; `path` is the path the image names the file by.
   */
  sources?: SourceFile[]
  watches?: string[]
  /** Stop when a fault exception is entered; on unless turned off. */
  catchFaults?: boolean
}

export type Point = { x: number; y: number }

export type LegacyWire = {
  id: string
  from: PinRef
  to: PinRef
  points?: Point[]
  color?: WireColorKey
}

/** `x`/`y`: where a panel was pressed, in its own pixels. `turns`: detents a knob has been turned clockwise. */
/** What a model shows on its part's `status` tag: a short text, how it reads, a progress bar, the whole story on hover. */
export type PartStatus = {
  text: string
  tone: "idle" | "busy" | "warn" | "error" | "off"
  /** 0–1: how far a timed operation has come (a conversion). */
  progress?: number
  title: string
}

export type SwitchContact = "on" | "pressed" | "off" | { at: number; of: number }
export type PartState = { on?: boolean; position?: number; pressed?: boolean; x?: number; y?: number; turns?: number; value?: number }

/** A component destroyed by the simulation. Lives in the simulation, not the document. */
export type PadDiode = "to ground" | "to supply"
/** One broken model element: what it became and why. */
export type DamageEntry = { reason: string; padDiode?: PadDiode; /** What the broken element became. */ fail: "open" | "short"; /** Model element index. */ element: number }
/**
 * What is broken on a component: the first failure, whether it killed the whole part
 * (`fatal`), and any further elements that broke on their own afterwards.
 */
export type Damage = DamageEntry & { fatal: boolean; also?: DamageEntry[] }

export type HdlModule = {
  id: string
  name: string
  files: SourceFile[]
  top?: string
  generics?: Record<string, string>
  netlist?: HdlNetlist
  built?: string
  builtFrom?: string
}

/**
 * An on-board chip's bus: its name on the MCU ("SPI1"), the chip, its address on I²C, and the
 * board pins (ids) carrying each signal. `deviceBy` names the chip from a prop when the board
 * shipped with more than one (MB997 A/B LIS302DL, C–E LIS3DSH).
 */
export type OnboardBus = {
  name: string
  protocol: BusProtocol
  device: string
  deviceBy?: { prop: string; values: Record<string, string> }
  addr?: number
  pins: Partial<Record<BusRole, string>>
}

export type BusProtocol = "i2c" | "spi" | "onewire"
export type BusRole = "sda" | "scl" | "sck" | "mosi" | "miso" | "cs" | "dq"

/**
 * A watched bus, saved with the schematic (emul-kb protocols/research/bus-decisions-lifecycle.md,
 * B1, B10): what it is, how it is decoded, and where its probes may sit. The monitor is tied to the
 * bus's nets, not to a part: per signal, the pins of that net in order, the one the user picked
 * first; the probe sits on the first one still on the field and wired, so a part removed moves it
 * along the wire and Undo brings it back. Outside the undo history, like `debug`: a setting of the
 * bench, not an edit. The log is never saved (Export CSV is the way out).
 */
export type SavedBus = {
  /** Unique across the peers of a live session. */
  id: string
  /** "I2C1": what the Bus tab and the probes print. */
  name: string
  protocol: BusProtocol
  /** Per signal, the pins its probe may sit on, the user's pick first. */
  taps: Partial<Record<BusRole, string[]>>
  /** The device decoder over it (a `StackId`). */
  stack: string
  /** SPI's options (I²C and 1-Wire have none). */
  options: { cpol: 0 | 1; cpha: 0 | 1; spiBits: number; lsbFirst: boolean; csActiveHigh: boolean }
  color: string
}

/** Buses per schematic and pins per signal a document may bring (a file, a share link, a peer): more is a payload, not a bench. */
export const MAX_BUSES = 16
export const MAX_TAPS = 16

export type Schematic = {
  objects: PlacedObject[]
  wires: WireSegment[]
  /** Keyed by partKey(objectId, partId). */
  parts: Record<string, PartState>
  library?: HdlModule[]
  /** Watched buses (the Bus tab's setup). */
  buses?: SavedBus[]
  network?: NetDoc
}

export const partKey = (object: string, part: string) => `${object}:${part}`
export const pinKey = (object: string, pin: string) => `${object}:${pin}`

export type LegacySchematic = Omit<Schematic, "wires"> & { wires: LegacyWire[] }

export const emptySchematic = (): Schematic => ({ objects: [], wires: [], parts: {} })

export const holdsNothing = ({ objects, wires, parts, library, buses, network }: Omit<Schematic, "wires"> & { wires: readonly unknown[] }) =>
  !objects.length && !wires.length && !Object.keys(parts ?? {}).length && !library?.length && !buses?.length && !network

export type UsbConnectorKind = "usb-c" | "usb-b" | "mini-b" | "micro-b" | "micro-ab" | "usb-a-plug"

export type DcConnectorKind = "dc5521" | "dc5525" | "dc35135"
