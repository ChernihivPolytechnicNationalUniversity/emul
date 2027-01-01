import type { Reasons } from "./parameter-table"

export const covered: Record<string, readonly string[]> = {
  angle: ["angle", "rotation"],
  color: ["color", "capColor"],
  label: ["showLabel", "caption", "labelSize", "side", "gap", "offset", "labelAngle"],
  print: ["showPrint", "showZero", "first", "second", "logo", "printX", "printY", "printScale", "printAngle"],
  links: ["fitted"],
  width: ["package"],
  length: ["package", "lengthMm", "widthMm"],
  haloRadius: ["zoom"],
  cable: ["cableMm"],
  package: ["package", "width", "height", "leads", "form", "capWidth", "capHeight", "positions"],
  labelSide: ["labelAt"],
  side: ["labelSide"],
  size: ["textSize"],
  scale: ["symbolHeight"],
  table: ["labels", "tableFrame"],
  showName: ["name"],
  caption: ["name"],
  gap: ["textGap"],
  shift: ["textShift"],
  corner: ["radius"],
  a: ["onA", "currentA", "vfA", "colorA"],
  b: ["onB", "currentB", "vfB", "colorB"],
  labels: ["showLabels", "upLabel", "rightLabel", "downLabel", "leftLabel"],
  capDiameter: ["capDiameterMm"],
  centerRadius: ["centerRadiusMm"],
}

const given = "the board or the field supplies it"
const view = "changes the view of the page, not the part"
const example = "chooses what the page demonstrates, a board takes it from its circuit"
const circuit = "the circuit of the board keeps the state of the link"
const toggle = "a layout leaves the print out instead"
const catalogue = "a board takes the pinout and its print from the header catalogue"
const shape = "the socket type of the circuit fixes it"
const still = "a module places this part upright and turns as a whole"
const shared = "every placement of this family accepts it"

export const reasons: Reasons = {
  "field without a control": {
    bind: "names the circuit pin",
    "PushEncoder.push": "names the push switch of the circuit",
    "Jumper.posts": "names the circuit pins under the cap",
    "Soon.name": "accessible name of the area",
    "BoardText.block": "joins the lines of one name, the page shows one line",
  },
  "field no board uses": {
    angle: shared, color: shared, label: shared, mirror: shared, print: shared,
    "PinHeader.caption": "library option for a header with a printed name of its own",
  },
  "control no layout can set": {
    zoom: view, tier: view, viewRotation: view, rotation: view, "PinHeader.mirror": view,
    hold: example, position: example, contact: example, contactPost: example, kind: example, state: example,
    active: example, current: example, vf: example, "Pin.color": example, "UsbConnector.initial": example, "DcConnector.initial": example, "EthernetConnector.initial": example,
    "SolderBridge.initial": circuit, "ZeroOhmLink.initial": circuit, "ZeroOhmSelector.initial": circuit,
    "DisplayPanel.showScreen": example, "DisplayPanel.upper": example, "DisplayPanel.lower": example,
    "AddressableLed.showCorner": "boards always show the corner mark",
    "AddressableLed.red": example, "AddressableLed.green": example, "AddressableLed.blue": example,
    "PushEncoder.turns": example,
    "Trimmer.value": "the trimmer follows a property of the module",
    showText: toggle, showLine: toggle, showBracket: toggle, symbol: toggle,
    dx: "a layout gives x and y instead", dy: "a layout gives x and y instead",
    "PCB.shape": "a board has one of the outlines of its profile",
    files: "tries a logo before it is stored",
    example: catalogue, bracketStart: catalogue, bracketEnd: catalogue, captionOffset: catalogue, depths: catalogue, sharedPositions: catalogue,
    rowNames: catalogue, rowNamesAt: catalogue, rowPitch: catalogue, shroud: catalogue, stagger: catalogue, "PinHeader.branches": catalogue, markFirst: catalogue,
    connector: shape, serial: shape, "UsbConnector.side": shape, "DcConnector.side": shape, "EthernetConnector.side": shape, "UsbConnector.showLabel": shape,
    "Pin.mount": example, "Pin.label": example, "UsbConnector.label": shape,
    "DisplayPanel.angle": still, "FfcTail.angle": still, "InstrumentCase.angle": still, "Membrane.angle": still, "MembraneKey.angle": still, "SealedProbe.angle": still,
    "Soon.color": "every board keeps the grey shade", secondaryLabel: example,
    "PushButton.mount": "shows the pads, boards leave them out",
    "Jumper.pitch": "boards use the 2.54 mm grid",
  },
  "property without a control": {
    name: "accessible name, the page takes it from the label",
    onChange: "reports a change", onSelect: "reports a choice", selected: "follows the selection", value: "follows a click",
    minHitSize: given, g: given, grid: given, x: given, y: given, id: given, pinId: given, pxPerMm: given, type: given,
    "EthernetConnector.activity": "flashes on a frame in Packet exchange",
    "EthernetConnector.link": "both cable ends must be connected in Packet exchange",
    "PCB.full": given, "Soon.full": given,
    contacts: given, connections: given, connected: given, definition: given, header: given, profile: given, contactLabels: given,
    printing: given, turn: given, touching: given, junction: given, hitArea: given, partText: given, resolveLeads: given, assembly: given,
    centered: given, visualPads: given, labelOnly: given, switchContact: given, inverted: given, textScale: given, keyboard: given,
    names: given, viewRotation: given, viewMirror: given, growth: given, level: given, lamps: given, mcu: given, pin: given, d: given,
    mix: given, style: given, printed: given, smd: given, mouth: given, reach: given, socket: given, ref: given, sockets: given, children: given,
    shapes: "drawn in the shape editor",
    mirror: "both ends are alike, a whole board may still be mirrored",
    "Pin.labelSize": given, "TemporaryRibbon.pins": given, "Transformer.pins": "every drawn transformer has sixteen leads",
    "UsbConnector.tier": given, "DcConnector.tier": given, "PrintedAntenna.tier": given,
    "AddressableLed.index": given, "AddressableLed.feed": given,
    "AddressableLed.rgb": "set by the red, green and blue sliders",
    "DisplayPanel.glass": "set by the package",
    "DisplayPanel.picture": given, "DisplayPanel.feed": given, "DisplayPanel.onTouch": "reports a finger on the glass",
    "Membrane.height": "set by the keys",
  },
}

export const namedApart: Readonly<Record<string, string>> = {
  Label: "older pages store the text as label",
  "Label size (mm)": "a header sizes its pin names, other parts their caption",
  "Label side": "a pin and a header store their own sides",
  color: "the name says what is coloured",
  side: "the edge of a board or of a part",
  width: "the name says what is measured",
  height: "the name says what is measured",
  length: "the name says what is measured",
  form: "the housing of a crystal or the cap of a button",
  initial: "each link starts in its own state",
}

export const translated: Readonly<Record<string, string>> = {
  "Pin.labelSide": "a layout writes Left, the page left",
  "PinHeader.table": "true stands for the Table choice",
  "Jumper.links": "a layout names the circuit path of each cap, the page counts the caps",
  "BoardLogo.scale": "scales stored artwork, the page sets a height",
}

export const unplaced: Readonly<Record<string, string>> = {
  BicolourLed: "made for Discovery LD1 and Nucleo LD4, both reserved as Soon until ST-LINK is modelled",
}

const left = "a board leaves the field out for this choice"
const palette = "library option, a colour of the shared palette"
const finish = "library option, a finish of the shared set"
const maker = "library option, a version of the EC11E or its shaft"

export const offeredOnly: Readonly<Record<string, string>> = {
  "PrintedAntenna.trace: ESP-12E": "inside RadioModule", "PrintedAntenna.trace: D1 R2": "inside RadioModule",
  "BoardLogo.logo: wifi": "radio shield", "BoardLogo.logo: espressif": "radio shield", "BoardLogo.logo: bouffaloLab": "case of a chip", "BoardLogo.logo: ce": "can of a radio module", "BoardLogo.logo: fcc": "radio shield",
  "BoardText.anchor: middle": left, "PinHeader.nameSize: 0": left, "PushButton.capColor: Ink": left,
  "Crystal.color: Auto": finish, "Crystal.color: Silver": finish, "Crystal.color: Ivory": finish,
  "Fuse.color: Auto": finish, "Fuse.color: Silver": finish, "Fuse.color: Ivory": finish, "IcPackage.color: Ink": finish, "IcPackage.color: Ivory": finish,
  "TantalumCapacitor.color: Auto": finish, "TantalumCapacitor.color: Silver": finish, "TantalumCapacitor.color: Ivory": finish,
  "SmdLed.color: amber": palette, "SmdLed.color: yellow-green": palette, "SmdLed.color: cyan": palette, "SmdLed.color: violet": palette, "SmdLed.color: warm-white": palette,
  "PushEncoder.shaft: Flat": maker, "PushEncoder.shaft: Serrated": maker, "PushEncoder.detents: 18": maker, "PushEncoder.detents: 30": maker, "PushEncoder.detents: 36": maker,
  "BoardLogo.logo: epsilon": "the sample logo of the page",
  "Jumper.pattern: Inline": "library option, a pattern of the approved page", "Jumper.pattern: Power block": "library option, a pattern of the approved page",
}

const together = "depends on the other fields of the part"

export const readerApart: Readonly<Record<string, string>> = {
  "BoardLogo.logo: a board refuses epsilon": "the sample logo of the page",
  "BoardBracket.stroke: a board refuses 1": together, "BoardBracket.shift: a board refuses -10": together, "BoardBracket.shift: a board refuses 10": together,
  "GasSensor.package: a board refuses Ø 9.4": together, "GasSensor.package: a board refuses Ø 16": together, "GasSensor.package: a board refuses Ø 19": together,
  "IcPackage.pins: a board refuses 2": together, "IcPackage.pins: a board refuses 208": together,
  "IcPackage.layout: a board refuses SOT-223": together, "IcPackage.layout: a board refuses DPAK": together,
  "Jumper.pattern: a board refuses Pair": together, "Jumper.pattern: a board refuses Three posts": together, "Jumper.pattern: a board refuses Inline": together,
  "Jumper.pattern: a board refuses Double": together, "Jumper.pattern: a board refuses Power block": together,
  "Jumper.postLabelSize: a board refuses 5": "a board has the 2.54 mm pitch, the page also tries wider ones",
  "PinHeader.nameSize: a board refuses 0": "0 is the automatic size, a board leaves the field out",
  "FfcTail.cable: a board goes above 200": "a real cable is longer than the page can show",
  "SealedProbe.cable: a board goes above 200": "a real cable is longer than the page can show",
  "MembraneKey.width: a board goes below 3": "the legend sets the smallest key, the page starts at 3 mm",
  "MembraneKey.height: a board goes below 3": "the legend sets the smallest key, the page starts at 3 mm",
  "Membrane.cable: a board goes below 5": "the names of the strip end at 4.67 mm",
}
