type Guide = {
  purpose: string
  rules: Record<string, string>
  controls?: Record<string, string[]>
}

const placement = ["X offset (mm)", "Y offset (mm)", "Angle (°)", "Field zoom (%)"]
const label = ["Show label", "Label", "Label size (mm)", "Label side", "Gap (mm)", "Along edge (mm)", "Label angle (°)"]
const printPlacement = "Move the mark from the board centre. The board edge and holes clip the ink. Parts can cover it."

const footprint = ["Width (mm)", "Height (mm)", "Angle (°)"]
const zero = ["Show zero", "Print scale (%)", "Print angle (°)"]
const view = ["Field zoom (%)", "Detail"]

const size = ["Width (mm)", "Height (mm)"]
const cased = ["Package", ...size]

const mounted = (dimensions: string[], ...direction: "Mirror"[]) => ({
  Package: [...dimensions, "Case colour", "Angle (°)", ...direction],
  Print: ["Show print", "First line", "Second line", "Print X (%)", "Print Y (%)", "Print scale (%)", "Print angle (°)"],
  Label: label, View: view,
})

export const guides: Record<string, Guide> = {
  ModuleAssembly: {
    purpose: "Inspect a breakout module and try its cable, jumper and indicators.",
    rules: {
      Movement: "Click to select. Press Escape to clear. Scroll, use the arrow keys or drag with the middle button or Space held to pan.",
      Zoom: "Use Ctrl or Command with the wheel to zoom at the pointer. Plus and minus zoom at the centre. Press 0 to fit.",
      Rotation: "Press R to turn clockwise or Shift+R to turn back. Fit keeps the current angle.",
      Controls: "Click a jumper, cable or LED to change its preview state. A cap on a three-post selector moves to the other pair.",
      Scope: "These layouts use positions measured on photos. The preview runs without firmware and leaves saved circuits unchanged.",
    },
    controls: { View: ["Module","Rotation (°)","Detail","Field zoom (%)","Horizontal offset (px)","Vertical offset (px)"] },
  },
  BoardAssembly: {
    purpose: "Inspect a board, try its controls and zoom out to check which details remain visible.",
    rules: {
      Movement: "Click to select. Press Escape to clear. Scroll, use the arrow keys or drag with the middle button or Space held to pan.",
      Zoom: "Use Ctrl or Command with the wheel to zoom at the pointer. Plus and minus zoom at the centre. Press 0 to fit.",
      Rotation: "Press R to turn clockwise or Shift+R to turn back. Fit keeps the current angle.",
      Focus: "Focus fades small background parts. All parts keeps them visible. Both follow field zoom for print and detail.",
      Controls: "Hold a button or move the joystick. Click a jumper, switch, cable or LED to change its preview state.",
      Scope: "These layouts use estimated positions. Soon marks reserved areas. The preview runs without firmware and leaves saved circuits unchanged.",
    },
    controls: { View: ["Board","Rotation (°)","Detail","Field zoom (%)","Horizontal offset (px)","Vertical offset (px)"] },
  },
  ChipCapacitor: {
    purpose: "Place a chip capacitor with two metal ends.",
    rules: {
      Terminals: "The two ends have the same shape. Use PolarisedCapacitor for a rectangular package with a positive band and unknown chemistry.",
      Packages: "Compare C1 on Black Pill, Open746I-C and Netduino.",
    },
    controls: mounted(cased),
  },
  ChipResistor: {
    purpose: "Place a fixed chip resistor and set its printed code.",
    rules: {
      Placement: "JMP1 on Open746I-C is a fixed zero-ohm resistor. Use ZeroOhmLink for a removable chip.",
      Markings: "The code is a surface marking. Editing it leaves the circuit resistance unchanged.",
    },
    controls: mounted(cased),
  },
  ElectrolyticCan: {
    purpose: "Place a round electrolytic capacitor on a square base.",
    rules: {
      Polarity: "The stripe identifies the negative terminal. Turning the can moves the stripe and the two printed lines together.",
      Diameter: "One dimension sets both sides of the base. The lid stays circular.",
    },
    controls: mounted(["Package", "Diameter (mm)"], "Mirror"),
  },
  FerriteBead: {
    purpose: "Place a ferrite bead with two metal ends and two bands.",
    rules: {
      Bands: "The bands distinguish the ferrite body from a chip resistor. Both ends have the same shape.",
      Packages: "Compare the sizes used on Netduino, Discovery and Uno.",
    },
    controls: mounted(cased),
  },
  Inductor: {
    purpose: "Place a wound inductor with a round core or a plain moulded block.",
    rules: {
      Core: "Round suits a wound part and stays round in any housing. None suits a moulded block such as L1 on LX-LCBST.",
      Packages: "Compare Netduino L1 with the smaller Uno L2.",
    },
    controls: mounted([...cased, "Core"]),
  },
  PolarisedCapacitor: {
    purpose: "Place a polarised chip capacitor and align its positive end.",
    rules: {
      Polarity: "The band marks the positive end in this drawing. Mirror swaps the ends and keeps the print readable.",
      Package: "Discovery C22 has a positive terminal on the schematic. The drawing leaves the capacitor chemistry open.",
    },
    controls: mounted(cased, "Mirror"),
  },
  ResistorArray: {
    purpose: "Place a resistor network with two rows of terminals.",
    rules: {
      Pins: "Choose four or eight terminals. Each resistor joins two facing terminals, so the body needs no first-pin dot.",
      Packages: "Compare the short Netduino packages with the long marked array on Uno.",
    },
    controls: mounted([...cased, "Pins"]),
  },
  TantalumCapacitor: {
    purpose: "Place a tantalum capacitor with a positive terminal band.",
    rules: {
      Polarity: "The band marks the positive terminal. Mirroring moves the band and keeps the letters readable.",
      Marking: "Netduino C25 carries a code. The H405 example leaves the body blank.",
    },
    controls: mounted(cased, "Mirror"),
  },
  Transformer: {
    purpose: "Place a transformer with two banks of eight leads.",
    rules: {
      Leads: "The dot identifies pin one. At low magnification the two banks appear as strips. Zoom in to separate the leads.",
      Packages: "Compare the two lines on Netduino T1 with the single line on Nucleo U11.",
    },
    controls: mounted(cased, "Mirror"),
  },
  EsdSuppressor: {
    purpose: "Place a bidirectional ESD suppressor with two metal ends.",
    rules: {
      Terminals: "Both ends have the same appearance. Use ChipDiode for a case with a cathode band.",
      Orientation: "Turn the body to line up the contacts with the pads.",
    },
    controls: mounted(cased),
  },
  Fuse: {
    purpose: "Place a fuse or resettable PTC in a two-terminal package.",
    rules: {
      Markings: "Netduino F1 carries a letter and Uno F1 a digit. Without print the case shows a centre strip.",
      Circuit: "Changing the print leaves the trip behaviour of the circuit unchanged.",
    },
    controls: mounted(cased),
  },
  Varistor: {
    purpose: "Place a bidirectional protection device like Z1 or Z2 on Uno.",
    rules: {
      Terminals: "Both ends are equivalent. Rotating the case lines up the terminals with the board pads.",
      Marking: "The centre patch distinguishes an unprinted varistor at full detail. Adding text replaces the patch.",
    },
    controls: mounted(cased),
  },
  ChipDiode: {
    purpose: "Place a chip diode and align its cathode with the board.",
    rules: {
      Polarity: "The band marks the cathode. Mirroring reverses the package while keeping the code readable.",
      Marking: "Netduino D1 has two lines of print. Uno D1 has one.",
    },
    controls: mounted(cased, "Mirror"),
  },
  Transistor: {
    purpose: "Place a transistor package with three or six leads.",
    rules: {
      Pins: "The three-lead body has two leads on one side and one opposite. The six-lead body has three on each side.",
      Index: "A six-lead body has a dot at its first pin. A three-lead body needs none, because the single lead shows which way it lies.",
    },
    controls: mounted([...cased, "Pins"]),
  },
  Accelerometer: {
    purpose: "Place the LIS302DL accelerometer used at U5 on Discovery.",
    rules: {
      Orientation: "The dot identifies pin one. Turn or mirror the case to align it with the board.",
      Contacts: "Six marks on each long side and one on each short side stand for the fourteen pads underneath the case.",
    },
    controls: mounted(size, "Mirror"),
  },
  Crystal: {
    purpose: "Place a crystal or resonator and set its housing and printed code.",
    rules: {
      Housing: "Choose a metal can, a can with a contact at each end, a rectangular lid, a ceramic resonator or a cylinder. The seam and contacts follow the housing.",
      Marking: "The rectangular Netduino Y1 carries a code. The oval Uno Y1 has a plain lid.",
    },
    controls: mounted([...cased, "Housing"], "Mirror"),
  },
  PCB: {
    purpose: "Set the board size and shape. Use the opening editor to place holes and cutouts.",
    rules: {
      Board: "Set width and height in millimetres. Disc and Ring use a single diameter. Rounded also accepts a corner radius, Shield the height of its step.",
      Openings: "Open the opening editor to add, move or remove cuts. Choose from 21 types. Board definitions also accept custom paths. Ring and Castellated include fixed cuts.",
      Placement: "X runs right and Y runs down from the top left. Angles turn clockwise. A cut across an edge makes a notch. Overlapping cuts join.",
      Limits: "Blind and tented vias leave material in place. A cut fully outside the board removes nothing. Changes stay in this preview. It skips clearance and wiring checks.",
    },
    controls: { Board: ["Outline", "Board width (mm)", "Board height (mm)", "Board diameter (mm)", "Corner radius (mm)", "Shield step (mm)"] },
  },
  BoardLine: {
    purpose: "Place a straight line on the board surface.",
    rules: {
      Placement: printPlacement,
      Dimensions: "Length and width are independent.",
    },
    controls: { Print: ["Show line", "Line length (mm)", "Line width (mm)"], Placement: placement },
  },
  BoardBracket: {
    purpose: "Group neighbouring contacts and name the group beside them.",
    rules: {
      Placement: printPlacement,
      Shape: "The line runs unbroken from the first contact to the last. The caption sits outside, so its length never changes the bracket.",
      Zoom: "On a board the bracket and its caption appear together with the pin names. Alone, they need seven pixels of text height.",
    },
    controls: { Print: ["Show bracket", "Text", "Text size (mm)", "Bracket length (mm)", "Line width (mm)", "Arm length (mm)", "Last arm length (mm)", "Text gap (mm)", "Text shift (mm)", "Flip side"], Placement: placement },
  },
  BoardLogo: {
    purpose: "Place a stored logo or a local SVG on the board.",
    rules: {
      Placement: printPlacement,
      File: "Use a static SVG with local shapes and inline attributes. The image stays in this preview. Use Reset controls to return to the εmul mark.",
      Zoom: "The logo keeps its proportions and disappears below 12 pixels in height.",
    },
    controls: { Print: ["Show logo", "Logo", "SVG file", "Logo height (mm)"], Placement: placement },
  },
  BoardText: {
    purpose: "Place a caption with an optional plate on the board.",
    rules: {
      Placement: printPlacement,
      Contacts: "Use Show plate in Ground markings to switch the GND background on or off. Two contacts can share one label and keep separate connections.",
      Zoom: "The caption and plate disappear together below seven pixels of text height.",
    },
    controls: { Print: ["Show text", "Text", "Text size (mm)", "Align text", "Show plate"], Placement: placement },
  },
  PrintedAntenna: {
    purpose: "Compare the antenna on a D1 mini with the lines on a shielded radio.",
    rules: {
      Trace: "The D1 mini has its own antenna. NodeMCU and D1 use a trace inside the module outline.",
      Review: "The routes follow the visible copper. Dimensions between bends are estimates.",
    },
    controls: { Pattern: ["Trace", "Angle (°)"], View: ["Field zoom (%)"] },
  },
  RadioModule: {
    purpose: "Inspect the shield print, antenna and exposed solder lands.",
    rules: {
      Carrier: "NodeMCU antennas face north. Both D1 revisions mount the radio at 90°.",
      Review: "The board places its own SmdLed over the module. The lands carry no field connections.",
      Zoom: "Lines need seven pixels of text height. Marks need twelve pixels.",
    },
    controls: { Module: ["Carrier", "Angle (°)"], View: view },
  },
  IcPackage: {
    purpose: "Place an IC body, its terminals and a readable marking on a board.",
    rules: {
      Package: "The pin count belongs to the package. The board defines the signals.",
      Zoom: "Dense four-sided packages use fewer marks to keep the gaps visible. Auto merges each row into a strip when the marks get too close.",
      Marking: "The pin one dot follows the case. SOT-23, SOT-223 and DPAK have none. Set the orientation of the print separately.",
    },
    controls: {
      Package: ["Package", "Layout", "Width (mm)", "Height (mm)", "Pins", "Angle (°)", "Mirror", "Case colour"],
      Print: ["Show print", "First line", "Second line", "Logo", "Print X (%)", "Print Y (%)", "Print scale (%)", "Print angle (°)"],
      Label: label, View: view,
    },
  },
  SlideSwitch: {
    purpose: "Drag the grip along its travel, or click where it should go. It stays in place after release.",
    rules: {
      Dragging: "The contact changes as the grip passes from one position to the next. Escape returns the grip to where it started.",
      Clicking: "Three positions share the case in equal zones. When a zone would be under 24 pixels, a click moves one position towards it. Two positions change over anywhere on the case.",
      Travel: "Positions run A, B, C from left to right before mirroring and rotation. Each step is 2 mm.",
      Keyboard: "Arrow keys move the grip the way they point. Home and End reach the ends. Space and Enter step through the positions.",
      Leads: "The package fixes the terminals: six for two positions, eight for three.",
      Placement: "Packages shows the three switches on Open746I-C and the signals selected in each position.",
    },
    controls: {
      Package: ["Package", "Width (mm)", "Height (mm)", "Positions", "Start position", "Angle (°)", "Mirror"],
      Label: label, View: view,
    },
  },
  SolderBridge: {
    purpose: "Join or separate solder pads directly on the footprint.",
    rules: {
      Pads: "Two pads can be open or closed. On three pads the middle pad joins one neighbour at a time.",
      Interaction: "Click the bridge or use Space or Enter to change the joint. The pads have no wire sockets.",
    },
    controls: { Footprint: [...footprint, "Pads", "Mirror", "Start closed or right"], Label: label, View: view },
  },
  ZeroOhmLink: {
    purpose: "Fit or remove a zero-ohm resistor across two pads.",
    rules: {
      Interaction: "Click the link or use Space or Enter. Removing the chip uncovers both pads.",
      Marking: "The zero belongs to the chip. The board label stays in place.",
    },
    controls: { Footprint: [...footprint, "Start fitted"], Print: zero, Label: label, View: view },
  },
  ZeroOhmSelector: {
    purpose: "Move a zero-ohm resistor between two adjacent pairs of pads.",
    rules: {
      Interaction: "Click the footprint or use Space or Enter to switch pairs. The centre pad is always covered.",
      Marking: "The zero moves with the chip. The caption belongs to the board.",
    },
    controls: { Footprint: [...footprint, "Mirror", "Start on right"], Print: zero, Label: label, View: view },
  },
  Joystick: {
    purpose: "Tilt the stick or press its centre to close a contact.",
    rules: {
      Interaction: "Use the arrow keys to tilt and Space or Enter to press the centre. Release to return to neutral.",
      Geometry: "The cap and the centre press target have independent sizes.",
      Bounce: "Open Bounce to inspect simulated contact closures and openings.",
    },
    controls: {
      Contact: ["Direction", "Cap diameter (mm)", "Centre radius (mm)", "Rotation (°)"],
      Markings: ["Show arrows", "Show labels", "Label size (mm)", "Label gap (mm)", "Up label", "Right label", "Left label", "Down label"],
      View: ["Field zoom (%)", "Detail"],
    },
  },
  PushButton: {
    purpose: "Set the case and actuator dimensions, then hold the button to press it.",
    rules: {
      Interaction: "Press with the pointer, Space or Enter. Hold down keeps the button pressed after release.",
      Markings: "Print moves with the actuator. The label stays beside the case and has its own size and angle.",
      Limits: "The preview shows motion only. The circuit determines polarity and contact bounce.",
    },
    controls: {
      Package: [...cased, "Mount", "Leads", "Angle (°)"],
      Actuator: ["Shape", "Actuator colour", "Actuator width (mm)", "Actuator height (mm)", "Hold down"],
      Print: ["Show print", "First line", "Second line", "Print X (%)", "Print Y (%)", "Print scale (%)", "Print angle (°)"],
      Label: label,
      View: ["Field zoom (%)", "Detail"],
    },
  },
  Jumper: {
    purpose: "Click a cap to remove it or a free post to fit the cap there.",
    rules: {
      Interaction: "Use Tab to reach a pair and Space or Enter to toggle it.",
      Routing: "The power block accepts one cap. Each column of the dual selector has its own cap.",
      Signals: "Name the posts in order across each row from the top left, before mirroring or rotation.",
      Access: "Use Double for two independent caps. Assign a contact to a post to reveal its pin when uncovered. See Open746I-C POWER JMP.",
    },
    controls: {
      Posts: ["Post layout", "Pitch (mm)", "Angle (°)", "Mirror", "Fitted caps"],
      Contacts: ["Exposed contact", "Contact post"],
      Names: ["Post labels", "Post label size (mm)"],
      Label: label,
      View: ["Field zoom (%)", "Detail", "Board rotation (°)"],
    },
  },
  Pin: {
    purpose: "Choose a contact type, then add wires to compare connection marks.",
    rules: {
      Labels: "The second line describes the actual circuit. Enter it explicitly. Clearing the name hides both lines.",
      Connections: "A discrete lead loses its circle when wired. A socket keeps the rim. NC marks a contact that goes nowhere on the real part. Soon marks one that works there and is not simulated yet.",
    },
    controls: { Contact: ["Contact type", "Connection", "Soon", "Mount", "Label", "Secondary label", "Label side", "Wire colour", "Field zoom (%)"] },
  },
  PinHeader: {
    purpose: "Choose a pin bank, then select a contact to inspect its signal and number.",
    rules: {
      Labels: "Match the name on the board. Leave the group name blank to keep only the contact labels.",
      "Second names": "A pin with two more functions prints both names after a fork, as on the RCWL-1601. Draw the fork here, never with loose lines.",
      Placement: "Bracket positions count from one and include both endpoints. Rotation and mirroring preserve the pinout.",
    },
    controls: {
      Labels: ["Pin bank", "Group name", "Name position", "Name offset (cells)", "Bracket start", "Bracket end", "Pin labels", "Stagger labels", "Labels along the strip", "Label size (mm)", "Branched names", "Label side", "Table lines", "Cell depths (cells)", "Shared positions"],
      Rows: ["Row names", "Row name position", "Pin numbers", "Pin 1 mark", "Row spacing (cells)", "Box side"],
      View: ["Rotation (°)", "Mirror", "Field zoom (%)"],
    },
  },
  Soon: {
    purpose: "Mark the footprint of a component whose drawing is pending.",
    rules: {
      Placement: "Match the area to the board layout. The label stays upright when the area turns.",
      Scale: "At smaller sizes the clock replaces the text. The area has no contacts or actions.",
    },
    controls: { Area: ["Width (mm)", "Height (mm)", "Angle (°)", "Blur colour", "Label"], View: view },
  },
  AddressableLed: {
    purpose: "Place an addressable LED and see the colour its last data word sets.",
    rules: {
      Colour: "Three shares make the colour word. Each channel is a share of time at full current, so the mixed light looks paler than the same numbers on a screen. The lens and halo follow the light of SmdLed.",
      Contacts: "The cut corner is at pin three. Its mark can be hidden. Turn or mirror the body to align it with the board.",
    },
    controls: {
      Colour: ["Red (%)", "Green (%)", "Blue (%)"],
      Package: ["Package", "Angle (°)", "Mirror", "Show corner mark"],
      Label: label, View: view,
    },
  },
  DisplayPanel: {
    purpose: "Place a display and show a live picture in its glass.",
    rules: {
      Picture: "The picture fills the active area and turns with the panel. An empty panel shows where the picture goes.",
      Panels: "Each package fixes the body, window and active area from an outline drawing.",
    },
    controls: {
      Screen: ["Show screen", "Upper line", "Lower line"],
      Package: ["Package", "Angle (°)"],
      Label: label, View: view,
    },
  },
  UltrasonicTransducer: {
    purpose: "Place an open ultrasonic transducer by its can diameter.",
    rules: {
      Pairs: "Place two for a distance sensor. Label the transmitter T and the receiver R.",
      Mesh: "The can is round. Only the mesh shows its angle at full detail.",
    },
    controls: { Package: ["Package", "Angle (°)"], Label: label, View: view },
  },
  GasSensor: {
    purpose: "Place an MQ gas sensor by the case it is sold in.",
    rules: {
      Cases: "Match the case to a photo of the sensor. One model can come in metal or in plastic, so the case does not tell the gas.",
      Label: "Name the model with the label. The drawing does not show the gas or the heater.",
      Orientation: "The case is round. The mesh, the four vents or the tab show its angle.",
    },
    controls: { Package: ["Package", "Plastic", "Angle (°)"], Label: label, View: view },
  },
  FfcTail: {
    purpose: "Place the flat cable of a display with its forty contacts on the field grid.",
    rules: {
      Contacts: "Place a PinHeader with two rows of twenty on the wide plate. The cable itself has no sockets.",
      Scale: "The cable keeps its real width of 20.5 mm. The plate spreads the contacts to the field grid.",
    },
    controls: { Cable: ["Cable length (mm)", "Angle (°)"], Label: label, View: view },
  },
  InstrumentCase: {
    purpose: "Place the closed case of a USB instrument with its label.",
    rules: {
      Ends: "The USB end is on the left and the header sticks out on the right before rotation.",
      Print: "The print stays on the label plate. The second line is smaller.",
      Channels: "Each row of names stands level with its row of contacts.",
    },
    controls: {
      Case: [...size, "Angle (°)", "Mirror"],
      Print: ["Show print", "First line", "Second line", "Print X (%)", "Print Y (%)", "Print scale (%)", "Print angle (°)"],
      Channels: ["Channel names"],
      Label: label, View: view,
    },
  },
  Membrane: {
    purpose: "Place the sheet of a membrane keypad with its flat cable.",
    rules: {
      Keys: "Place MembraneKey on the sheet for every key. See Keypad for the four by four layout.",
      Tail: "The traces stop before the end. Place a PinHeader there. It prints the names on the clean end and holds the eight contacts.",
    },
    controls: { Sheet: ["Package", "Cable length (mm)", "Angle (°)"], Label: label, View: view },
  },
  MembraneKey: {
    purpose: "Hold a membrane key to close its contact.",
    rules: {
      Interaction: "Press with the pointer, Space or Enter. The key opens again on release.",
      Legend: "The legend turns with the key and stays upright when the whole keypad turns. The label stays beside the key.",
    },
    controls: { Key: [...size, "Legend", "Angle (°)", "Hold down"], Label: label, View: view },
  },
  PushEncoder: {
    purpose: "Turn a rotary encoder one detent at a time and press its shaft.",
    rules: {
      Turning: "Drag around the shaft or click beside it. Use the arrow keys for one detent.",
      Pressing: "Hold the centre, Space or Enter. The switch opens on release.",
      Shaft: "Choose a flat or serrated shaft, or the fitted knob that covers the body.",
    },
    controls: { Encoder: ["Shaft", "Detents", "Start detent", "Hold down", "Angle (°)"], Label: label, View: view },
  },
  SealedProbe: {
    purpose: "Place a waterproof ultrasonic probe with the visible part of its cable.",
    rules: {
      Cable: "Draw only the length that leaves the flange. The real cable is 2.5 m long.",
      Connector: "Socket adds the two-pin socket under the plug and draws the probe head at 40% size, as on the JSN-SR04T module.",
    },
    controls: { Probe: ["Cable length (mm)", "Socket", "Angle (°)"], Label: label, View: view },
  },
  Trimmer: {
    purpose: "Turn an open SMD trimmer to set its wiper position.",
    rules: {
      Turning: "Drag the slot around the centre. Click on the right or left half to move five percent.",
      Keyboard: "Arrow keys move one percent, Page Up and Page Down ten. Home and End reach the stops.",
      Scale: "The package fixes the travel. TC33X turns 270° and PVZ3A 230°.",
    },
    controls: { Trimmer: ["Package", "Position (%)", "Angle (°)"], Label: label, View: view },
  },
  BicolourLed: {
    purpose: "Drive two emitters independently and see their combined light through one lens.",
    rules: {
      Channels: "Switch either emitter off to isolate the other. Both keep their own current, voltage and colour settings.",
      Output: "The lens shows an approximate mix. Use Manual brightness to set each light level directly.",
      Polarity: "Pin one, the cathode of emitter A, is at the lower left at 0°.",
    },
    controls: {
      "Channel A": ["A on", "A current (mA)", "A forward voltage (V)", "A colour"],
      "Channel B": ["B on", "B current (mA)", "B forward voltage (V)", "B colour"],
      Package: ["Package", "Width (mm)", "Height (mm)", "Angle (°)"],
      Label: label, View: view,
    },
  },
  SmdLed: {
    purpose: "Set the current to see the brightness of a surface-mounted LED.",
    rules: {
      Brightness: "Current drives the main preview. Use Manual brightness to compare the artwork at a fixed light level.",
      Scale: "Auto changes the package detail with field zoom. The off state keeps the body visible.",
      Polarity: "The cathode is at the top at 0°.",
    },
    controls: {
      Light: ["On", "Current (mA)", "Forward voltage (V)", "Emission colour"],
      Package: ["Package", "Body length (mm)", "Body width (mm)", "Angle (°)"],
      Label: label,
      View: ["Field zoom (%)", "Detail"],
    },
  },
  IcSymbol: {
    purpose: "Choose a model to inspect its package, pin numbers and wire exits.",
    rules: {
      Orientation: "Rotate the symbol or mirror it without changing the signal assigned to a pin.",
      Pixels: "The LED examples use a sample frame. Live firmware is outside this preview.",
    },
    controls: {
      Model: ["Model", "Pin numbers", "Wires", "Rotation (°)", "Mirror", "Zoom", "Text scale"],
      Display: ["Sample frame"],
    },
  },
  TemporaryRibbon: {
    purpose: "Inspect the P15 ribbon connector for the 7-inch LCD and touch panel on Open746I-C.",
    rules: {
      Pinout: "This temporary drawing uses the two rows of 20 contacts from the simulator. The board fixes the signal order.",
      Selection: "Select a contact to read its signal. Select it again to clear the readout. Enter and Space work on a focused contact.",
    },
    controls: { View: ["Rotation (°)", "Field zoom (%)"] },
  },
  UsbConnector: {
    purpose: "Select the USB socket to plug or unplug the cable.",
    rules: {
      Placement: "Point the socket mouth outwards. Allow space beyond the board edge for the cable.",
      Signals: "Serial pins show where TX and RX connect. Plugging in the cable here changes the drawing only.",
    },
    controls: { Cable: ["Connector", "Board edge", "Plugged in at start", "Serial pins", "Show label", "Label", "Field zoom (%)"] },
  },
  EthernetConnector: {
    purpose: "Select the socket or plug to connect or disconnect an RJ cable.",
    rules: {
      Placement: "Point the opening towards the board edge. Leave room for the detached plug and its boot.",
      Standards: "Open RJ standards to compare three telephone plugs with the RJ45 Ethernet plug. In 6P2C, P counts positions and C counts fitted contacts.",
      Indicators: "The shielded preview uses green for link and amber for activity. The plastic socket has no built-in lights.",
      Traffic: "Open Packet exchange and select Play to follow frames on a local network. The examples use simulated hosts and slowed playback.",
      Scope: "Socket sizes follow the estimated CN14 and J9 footprints in εmul. The examples do not run board firmware or change a saved circuit.",
    },
    controls: {
      Cable: ["Connector", "Board edge", "Plugged in at start"],
      View: ["Field zoom (%)", "Detail"],
    },
  },
  DcConnector: {
    purpose: "Select the barrel jack to plug or unplug the DC cable.",
    rules: {
      Placement: "Place the mouth on a board edge with room for the plug outside the outline.",
      Polarity: "This example connects the centre to VIN and the sleeve to GND. The preview shows the plug state only.",
    },
    controls: { Cable: ["Connector", "Board edge", "Plugged in at start", "Field zoom (%)"] },
  },
  Button: {
    purpose: "Use a button for a single action such as starting a simulation.",
    rules: {
      Label: "Use a verb that names the action. Give an icon-only button an accessible name.",
      Keyboard: "Press Enter or Space to activate a focused button. Disabled buttons ignore activation.",
    },
    controls: { Button: ["Label", "Variant", "Size", "Disabled"] },
  },
  Popover: {
    purpose: "Open Pin details to inspect a signal without leaving the field.",
    rules: {
      Dismissal: "Press Escape to close the popover and return focus to the trigger.",
    },
  },
}

export function controlsFor(name: string) {
  const groups = guides[name].controls
  return groups ? { include: Object.values(groups).flat() } : { disable: true }
}
