const radio = (value: string, ...options: string[]) => ({ type: "radio", value, options })
const select = (value: string, ...options: string[]) => ({ type: "select-one", value, options })
const number = (value: number, min: number | null, max: number | null, step: number) => ({ type: "number", value, min, max, step })
const range = (value: number, min: number, max: number, step = 1) => ({ ...number(value, min, max, step), type: "range" })
const angle = range(0, -180, 180)
const rotation = radio("0", "0", "90", "180", "270")
const detail = radio("auto", "auto", "full", "simple", "silhouette")
const edge = radio("left", "left", "right", "top", "bottom")
const print = { dx: range(0, -22, 22, .1), dy: range(0, -9, 9, .1), angle, size: range(100, 25, 250, 5), zoom: range(125, 10, 200) }
const cable = { side: edge, zoom: range(100, 10, 200) }
const label = {
  showLabel: true, side: radio("bottom", "top", "right", "bottom", "left"), gap: number(.45, 0, 10, .05),
  offset: number(0, -30, 30, .1), labelAngle: angle, labelSize: number(1.1, .25, 5, .05),
}

const size = (width: number, height: number) => ({ width: number(width, .3, 60, .01), height: number(height, .3, 60, .01) })
const zero = { showZero: true, printScale: range(100, 25, 100), printAngle: angle }
const links = { ...label, zoom: range(300, 10, 400), detail }

const mounted = (width: number, height: number | undefined, turn: number, zoom: number, caption: string, labelSize: number, first = "", second = "") => ({
  width: number(width, .3, 60, .01), ...(height == null ? {} : { height: number(height, .3, 60, .01) }),
  angle: range(turn, -360, 360), mirror: false, color: select("Auto", "Auto", "Ink", "Silver", "Ivory"),
  showPrint: !!first, first, second, printX: range(0, -100, 100), printY: range(0, -100, 100),
  printScale: range(100, 25, 100), printAngle: range((360 - turn) % 360, -360, 360),
  ...label, showLabel: false, caption, labelSize: number(labelSize, .25, 5, .05), zoom: range(zoom, 10, 1600), tier: detail,
})

export const profiles = {
  "boards-pcb": {
    shape: select("Rounded", "Rectangle", "Rounded", "Chamfer", "Disc", "Ring", "Capsule", "L board", "Fork", "Shield", "Castellated", "Freeform"),
    width: number(64, Number.MIN_VALUE, null, .1), height: number(42, Number.MIN_VALUE, null, .1), radius: number(3, 0, null, .1),
  },
  "boards-boardline": { showLine: true, length: range(12, 0, 30, .1), stroke: range(.24, .05, 1, .01), ...print },
  "boards-boardlogo": { symbol: true, files: { type: "file", accept: ".svg,image/svg+xml" }, symbolHeight: range(4, 1, 12, .1), ...print },
  "boards-boardtext": { showText: true, text: "DIGITAL", textSize: range(2, .25, 5, .05), inverse: true, ...print },
  "boards-soon": { ...size(16.3, 15.4), angle: rotation, color: select("Grey", "Black", "Dark grey", "Grey", "Light grey"), label: "Ethernet", zoom: range(100, 10, 300), tier: detail },
  "contacts-jumper": {
    pattern: select("Three posts", "Pair", "Three posts", "Inline", "Double", "Dual selector", "Power block"),
    pitch: range(2.54, .4, 5.08, .01), angle, mirror: false, initial: true, caption: "JP1", ...label,
    labelSize: number(1.3, .25, 5, .05), gap: number(.55, 0, 10, .05), zoom: range(100, 10, 200), detail,
  },
  "contacts-pin": {
    kind: select("NC", "Digital", "Analog", "Power", "Ground", "NC", "Node"),
    state: select("Free", "Free", "1 wire", "2 wires", "3 wires", "Contact"),
    mount: radio("Socket", "Socket", "Package", "Lead"), label: "", secondaryLabel: "", labelAt: radio("right", "left", "right", "top", "bottom"),
    color: select("Auto", "Auto", "black", "brown", "red", "orange", "yellow", "green", "blue", "violet", "grey", "white", "cyan", "magenta"),
    zoom: range(400, 5, 400, 5),
  },
  "contacts-pinheader": {
    example: select("POWER", "POWER", "JTAG", "EXT2", "I2C", "ETH", "SAI1", "SWD", "1-Wire", "PWM", "UART", "Netduino power", "Netduino analog"),
    name: "", placement: radio("Bracket", "Bracket", "Side", "Start", "End"), bracketStart: number(4, 1, null, 1), bracketEnd: number(8, 1, null, 1),
    labels: radio("Inline", "Inline", "Table"), stagger: false, labelSide: radio("Right", "Left", "Right"),
    rowNames: "", rowNamesAt: select("End", "Start", "End", "Both"), numbers: false, markFirst: true, rowPitch: range(1, 1, 2, .25),
    rotation: radio("0°", "0°", "90°", "180°", "270°"), mirror: false, zoom: range(100, 75, 250, 5),
  },
  "contacts-solderbridge": {
    ...size(3.81, 1.52), angle, mirror: false, pads: radio("3", "2", "3"), initial: true, caption: "BOOT0", ...links,
  },
  "contacts-zeroohmlink": { ...size(2.4, 1.2), angle: range(90, -180, 180), initial: true, ...zero, caption: "SB7", ...links },
  "contacts-zeroohmselector": { ...size(3.5, 1.2), angle, mirror: false, initial: false, ...zero, caption: "H9", ...links },
  "connectors-dcconnector": { initial: false, connector: select("dc5521", "dc5521", "dc5525", "dc35135"), ...cable },
  "connectors-temporaryribbon": { rotation: radio("0°", "0°", "90°", "180°", "270°"), zoom: range(150, 5, 600, 5) },
  "connectors-usbconnector": {
    initial: true, connector: select("usb-c", "usb-c", "usb-b", "mini-b", "micro-b", "micro-ab", "usb-a-plug"),
    serial: false, label: "USB-C", showLabel: true, ...cable,
  },
  "controls-joystick": {
    direction: select("Neutral", "Neutral", "Up", "Right", "Left", "Down", "Centre"), capDiameterMm: number(3.2, 2, 4, .1),
    centerRadiusMm: number(2, 1, 3, .1), rotation, arrows: true, showLabels: true, labelSizeMm: number(2.32, 1.2, 3.2, .01),
    upLabel: "A", rightLabel: "B", leftLabel: "C", downLabel: "D", labelGap: number(0, 0, 10, .05),
    zoom: range(100, 10, 140), detail,
  },
  "controls-pushbutton": {
    width: number(6, .3, 12, .01), height: number(6, .3, 12, .01), mount: radio("SMD", "SMD", "Through-hole"),
    leads: radio("4", "2", "4", "5"), angle: range(0, -360, 360), form: radio("round", "round", "rectangular", "slotted"),
    capWidth: number(3.6, .1, 12, .01), capHeight: number(3.6, .1, 12, .01), hold: false,
    capColor: select("Ink", "Ink", "Blue", "Ivory"), showPrint: true, first: "A", second: "", printX: range(0, -100, 100), printY: range(0, -100, 100), printScale: range(85, 25, 100),
    printAngle: range(0, -360, 360), caption: "SW1", ...label, labelAngle: range(0, -360, 360), zoom: range(100, 10, 220), tier: detail,
  },
  "controls-slideswitch": {
    ...size(13.3, 5), pins: radio("8", "6", "8"), angle: range(270, -360, 360), mirror: false, initial: true,
    caption: "SW1", ...label, zoom: range(100, 10, 400), detail,
  },
  "indicators-bicolourled": {
    onA: true, onB: false, currentA: range(5, 0, 20, .01), currentB: range(5, 0, 20, .01),
    vfA: number(1.9, 1.6, 3.6, .01), vfB: number(2.1, 1.6, 3.6, .01),
    colorA: select("red", "red", "orange", "amber", "yellow", "yellow-green", "green", "cyan", "blue", "violet", "warm-white", "white"),
    colorB: select("green", "red", "orange", "amber", "yellow", "yellow-green", "green", "cyan", "blue", "violet", "warm-white", "white"),
    width: number(2.6, .5, 4, .01), height: number(3.5, .5, 4, .01), angle: number(0, null, null, .01),
    label: "COM", ...label, zoom: range(300, 10, 300), tier: detail,
  },
  "indicators-smdled": {
    current: range(5, 0, 20, .01), vf: number(2.1, 1.6, 3.6, .01), active: true,
    color: select("green", "red", "orange", "amber", "yellow", "yellow-green", "green", "cyan", "blue", "violet", "warm-white", "white"),
    lengthMm: number(41 * 2.54 / 75, .5, 4, .01), angle: number(0, null, null, .01), label: "PWR", ...label,
    zoom: range(300, 10, 300), tier: detail,
  },
  "packages-icpackage": {
    layout: select("Leadless", "Two sides", "Four sides", "Leadless", "DIP socket", "SOT-223", "DPAK"),
    ...size(7.6, 7.6), pins: number(48, 2, 208, 1), angle: range(135, -360, 360), mirror: false, color: select("Ink", "Ink", "Silver", "Ivory"),
    showPrint: true, first: "STM32F411CEU6", second: "", printX: range(0, -100, 100), printY: range(0, -100, 100),
    printScale: range(100, 25, 100), printAngle: range(-90, -360, 360), caption: "U1", ...label, zoom: range(100, 10, 400), tier: detail,
  },
  "passives-chipcapacitor": mounted(1.6, .9, 0, 800, "C1", .4),
  "passives-chipresistor": mounted(1.6, .9, 0, 800, "R1", .4, "472"),
  "passives-electrolyticcan": mounted(6.3, undefined, 270, 200, "PC1", 1.5, "47", "25V"),
  "passives-ferritebead": mounted(1, .5, 180, 1300, "L2", .4),
  "passives-inductor": mounted(3.3, 3.3, 90, 400, "L1", 1.2),
  "passives-polarisedcapacitor": mounted(4, 1.9, 90, 330, "C22", .7),
  "passives-resistorarray": { ...mounted(1.6, 1.75, 90, 750, "R4", .6), pins: radio("8", "4", "8") },
  "passives-tantalumcapacitor": mounted(7.2, 3.4, 0, 180, "C25", 1.2, "100R10"),
  "passives-transformer": { ...mounted(12.7, 9.5, 270, 100, "T1", 1.5, "Pulse", "HX1198NL"), mirror: true },
  "protection-esdsuppressor": mounted(1, .5, 270, 1300, "D4", .4),
  "protection-fuse": { ...mounted(3.2, 1.6, 0, 400, "F1", .6, "F"), color: select("Ink", "Auto", "Ink", "Silver", "Ivory") },
  "protection-varistor": mounted(1.6, .8, 180, 800, "Z1", .4),
  "semiconductors-chipdiode": mounted(5.21, 2.59, 180, 250, "D1", .95, "MCC", "SS15"),
  "semiconductors-transistor": { ...mounted(1.6, 1.7, 270, 750, "Q1", .6), pins: radio("3", "3", "6"), mirror: true },
  "sensors-accelerometer": mounted(3, 5, 0, 260, "U5", 1.1),
  "timing-crystal": { ...mounted(6, 3.5, 180, 220, "Y1", 1.25, "250"), form: select("SMD metal", "Metal", "Ceramic", "SMD metal", "Cylindrical") },
}

export const subjects: Record<keyof typeof profiles, string> = {
  "boards-pcb": "[data-pcb]",
  "boards-boardline": "[data-silk-role=line]",
  "boards-boardlogo": "[data-silk-role=logo]",
  "boards-boardtext": "[data-silk-role=legend]",
  "boards-soon": "[data-soon]",
  "contacts-jumper": "[data-jumper]",
  "contacts-pin": "figure svg",
  "contacts-pinheader": "[data-header]",
  "connectors-dcconnector": "[data-dc]",
  "connectors-temporaryribbon": "[data-ribbon=P15]",
  "connectors-usbconnector": "[data-usb]",
  "controls-joystick": ".joystick",
  "controls-pushbutton": "[data-push-button]",
  "contacts-solderbridge": "[data-solder-bridge]",
  "contacts-zeroohmlink": "[data-zero-ohm-link]",
  "contacts-zeroohmselector": "[data-zero-ohm-selector]",
  "controls-slideswitch": "[data-slide-switch]",
  "indicators-bicolourled": "[data-bicolour]",
  "indicators-smdled": ".smd-led",
  "packages-icpackage": "[data-ic-package]",
  "passives-chipcapacitor": '[data-mounted-part="ChipCapacitor"]',
  "passives-chipresistor": '[data-mounted-part="ChipResistor"]',
  "passives-electrolyticcan": '[data-mounted-part="ElectrolyticCan"]',
  "passives-ferritebead": '[data-mounted-part="FerriteBead"]',
  "passives-inductor": '[data-mounted-part="Inductor"]',
  "passives-polarisedcapacitor": '[data-mounted-part="PolarisedCapacitor"]',
  "passives-resistorarray": '[data-mounted-part="ResistorArray"]',
  "passives-tantalumcapacitor": '[data-mounted-part="TantalumCapacitor"]',
  "passives-transformer": '[data-mounted-part="Transformer"]',
  "protection-esdsuppressor": '[data-mounted-part="EsdSuppressor"]',
  "protection-fuse": '[data-mounted-part="Fuse"]',
  "protection-varistor": '[data-mounted-part="Varistor"]',
  "semiconductors-chipdiode": '[data-mounted-part="ChipDiode"]',
  "semiconductors-transistor": '[data-mounted-part="Transistor"]',
  "sensors-accelerometer": '[data-mounted-part="Accelerometer"]',
  "timing-crystal": '[data-mounted-part="Crystal"]',
}
