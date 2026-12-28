# Pin headers

[Field / Contacts / PinHeader](http://localhost:6006/?path=/docs/field-contacts-pinheader--docs) shows the approved design for a reusable group of [Pin](pin.md) contacts. Variant B was approved on 2026-12-20. The [HC-SR04P](../src/schematic/boards/modules/hc-sr04p.ts) uses the same four-pin strip as the HC-SR04. Both keep VCC, TRIG, ECHO and GND at [the saved positions](../tests/data/module-contacts.json) in columns 8–11 of row 8.

## Reading a header

- A single soft grey body bounds the occupied rows of one connector. Housing type, assembly population and net colour do not choose the background. Adjacent strips keep separate outlines. The gaps in the illustration never move their contacts.
- Use the front silkscreen for visible group captions on boards. The connector ID and accessible name still identify a group without a printed title. The contact labels remain visible.
- In Playground the Group name field controls the caption. Choose the source under Pin bank. [Scale comparison](http://localhost:6006/?path=/story/field-contacts-pinheader--comparison) adds a fixed 175% view. An empty field hides the caption and its bracket. Row and signal labels remain visible. Selecting a pin shows its assignment until it is deselected.
- With Bracket selected, set Bracket start and Bracket end to the first and last included positions. Count from the top at 0° across all parallel strips. One position on P4 covers both I2C banks. Turning or mirroring a header keeps the same contacts inside the bracket. Selecting a different example loads its range. Choose Start or End to place the caption beyond the corresponding end. Side places it along the strip without a bracket. Name offset moves a side caption along the strip.
- Each contact has a stable ID and a readable label. Repeating GND, TX or SDA is legal. The physical pin number, net name, MCU pad and printed legend can differ. A shared caption does not connect two nets.
- Power, ground, analog, digital, NC and passive nodes follow the individual Pin rules in both themes. The second line is explicit. H405 JTAG-17 is a passive node labelled NC with a 10 kΩ pull-down. Uno POWER-1 is an NC contact with a circled cross. A keyed position has no contact or wire target. The [10-position Cortex Debug connector](https://www.keil.com/support/man/docs/jlink/jlink_connectors.asp) omits position 7 and keeps the numbering through 10.
- Box side puts a keyed box around a two-row header, as on the H405 JTAG connector. The key faces the chosen side at 0° and turns with the pins.
- A small triangle can mark the first pin. Numbers follow the source pinout through rotation and mirroring. The numbering generator in Storybook applies only to newly constructed examples.

## Layout contract

The [header model](../src/schematic/pin-header.ts) describes a **row** as a strip of successive positions. A vertical drawing of two parallel strips therefore has two rows in the model. Each list follows its physical order. The standalone [PinHeader](../src/components/field/PinHeader.tsx) draws its own contacts. In an [assembly](board-assembly.md), it draws the housing and lettering. [BoardView](../src/components/field/BoardView.tsx) draws exposed markers once in the [pin layer](../src/components/field/PinLayer.tsx) above the wires.

| Parameter | Rule |
| --- | --- |
| `rows` | A rectangular grid of explicit pins. Every ID occurs once. Use a key for a missing position. A repeated pin name is never a lookup key. |
| `layout: individual` | One or two strips. Unique functions go beside their own row, facing outward on opposite sides. |
| `layout: shared` | Two or more named rows can share a signal legend only if the whole sequence of names, secondary labels and marker kinds agrees. Each row retains its own routing and MCU assignments. |
| `layout: matrix` | Label both axes. A position and row select one specific contact. Both axes must have distinct, nonempty names. |
| `layout: strips` | A set of independent uniform strips. Name each strip at one end. A distinct rail label also appears at the other end. |
| `labelSide`, `stagger` | A single list can stand on either side of the header. Alternating labels can be placed farther out, with the same set of contacts offset after rotation. Two separate lists face outwards. |
| `branches` | Two more names for one pin, printed after a small fork beyond its label. The arms slant outward, as on the [Adafruit photo of the RCWL-1601](https://cdn-shop.adafruit.com/1200x900/4007-07.jpg). RCWL-1601 prints SCL and Rx after Trig, Tx and SDA after Echo. The first name stands on the side of the first pin. Only separate names can branch. In Playground write `2: SCL/Rx` in Branched names. |
| `numbers` | Off by default. Prints the connector pin numbers. In a board layout it hands them to View › Show package pin numbers, which prints them past the header body. |
| `rowNames`, `rowNamesAt`, `rowNamesAcross` | One distinct name per strip, placed at the first position, last position or both ends. Short axis numbers can read across the row ends. |
| `ranges` | Each additional group has a caption, a side and a one-based inclusive interval. Adjacent brackets are independent. Overlapping ranges on the same side are rejected. Use a newline for two lines of text. |
| `table` | A printed legend along one edge of the body. A row or position label is independent of the electrical pin assignment. |
| `nameSize` | A fixed size in cells, supplied in mm by the board layout (1–1.5 mm). For a single strip with an Open table, leave Cell depths blank and use one line per name. Each cell then takes the width of its printed name, leaving the same 0.18-cell gap at the pins. Blank positions and shared names keep their contact IDs. Omit the size to fit names individually. |
| `parallelNames` | Turns each label to run along the strip, as on the NodeMCU DevKit and the D1 mini. Needs a single strip of plain labels: no table, branches or second names. Labels along the strip in Playground. |
| `separate` | Draw one body per strip. This also supports adjacent strips with a shared pin order, as on the Edison PWM Block. |
| `name`, `caption`, `span`, `placement` | The model requires a name. The renderer uses it unless the preview supplies a caption. Bounds are one-based and inclusive along the strip. A missing span covers the whole strip. A caption too wide for a bracket goes outside the line. Printed placement uses the legends on the board artwork and draws just the body and contacts. |
| `orientation`, `orientHeader` | The board supplies a native orientation. The playground uses the vertical view as zero. Rotate clockwise in quarter turns. Mirror across the strip axis before turning. Reverse the corresponding captions and bracket span with the contacts. Where the names cross to the other side of the pads, an arrow at the end of a name moves to the other end and turns round, so it still points to the pad or away from it. |
| `pitchMm`, `rowPitch`, `grid` | Physical pitch in mm, schematic distance between rows in cells and display pixels per cell are independent. The field uses 24 px per cell at 100%. Changing zoom or row spacing never changes the physical pitch. A normal label uses 0.59 cell at every zoom. Long labels fit locally. Brackets, titles and the separation from the contact scale together. |
| `markFirst`, `numbers` | The optional cue and numbers belong to the physical connector. Several separate connectors can each have their own pin 1. |
| `selected`, `onSelect` | Select a standalone pin with the pointer or keyboard. The Scale comparison story links both views to the same selection. The board catalogue highlights its assignment in the table. |
| `connections` | The caller supplies a map by contact ID. The owner, wire colour, connected, touching and junction flags pass to Pin. Illustrative wire endpoints use header-local coordinates. Routing, electrical limits and simulation stay with the owner. |

Use [Numbering](http://localhost:6006/?path=/story/field-contacts-pinheader--numbering) to compare adjacent odd/even pairs, numbering along whole rows, and a return path that reverses every other row. The example editor offers one to six rows and 2 to 40 positions per row. These are review ranges. A real board supplies its own numbering. A key takes a position without supplying a contact. A label on each axis supports dense matrices while preserving a distinct identity per terminal.

## Stepped tables

In [PinHeader](http://localhost:6006/?path=/docs/field-contacts-pinheader--docs) choose Netduino power or Netduino analog under Pin bank. Use Rotation 270° to see the bank as mounted. Cell depths accepts one positive grid depth per pin on a single strip, up to 10 cells in the editor. Clearing the field restores uniform cells. A merge cannot cross a change in depth. A null print label leaves an empty cell and preserves the pin ID, accessible name and electrical role.

The [Netduino Plus 2 Rev A front](https://cdn-shop.adafruit.com/original/1104-05.jpg) has two taller cells for IOREF and /RESET and one empty cell of the same height. The [catalogue](../src/schematic/boards/pin-header-catalogue.ts) supplies those shapes through the common table settings. [Tests](../tests/looks/netduino-headers.test.ts) check all 32 positions, the two empty boxes, reversal and selection.

## Tables and ranges

In [Playground](http://localhost:6006/?path=/docs/field-contacts-pinheader--docs), select ETH for the mixed table or SAI1 for two shared regions. Positions count from 1 down the unrotated view. Enter `1-2, 5-8` in Shared positions for SAI1. Each of those six positions has one printed cell across the two rows. The two positions in between keep separate labels. Clearing the field splits every cell. On a single strip a range such as `6-7` spans neighbouring contacts instead. Invalid combinations show a warning and keep the contacts separate.

The [H405 EXT2 example](http://localhost:6006/?path=/story/field-contacts-pinheader--printed-labels) has 26 contacts in two bands of 1.8 grid cells each. The default follows the [H405 board layout](../src/schematic/boards/olimex-stm32-h405.ts) rounded to a tenth of a cell. The EXT2-23 cell prints `+5V` and `USB` on separate lines. The signal ID and accessible label retain `+5V_USB`. Long inline names still shrink locally. The other names, table boundaries and marker positions stay fixed. Inline labels have the same width limit. Merged labels have the combined width, and the second line of a passive contact has its own size limit.

The board author supplies a table by contact ID. Each merge describes one contiguous rectangle. Every member must agree on the printed text, marker kind and secondary label. The renderer rejects duplicate members, overlaps, missing IDs and dividers through a merged cell. Repeated names alone never imply a merge.

| Field | Meaning |
| --- | --- |
| `side`, `frame` | Choose the side at zero rotation. An outline separates regions where the cell span changes. A grid divides all cells. Open leaves just the text. Each cell stays centred on the positions it labels. |
| `labels` | Map a contact ID to the exact silkscreen spelling. A newline is a line break within the same name, such as REF and CLK. A secondary electrical note is a separate field. |
| `merge` | Each entry lists the IDs covered by one printed cell. A shared name can refer to two independent functions selected by the printed row name. |
| `dividers` | Each pair of adjacent contact IDs adds a rule along just that row. ULPI separates the two 5 V positions from the NC positions this way. |

The [examples](http://localhost:6006/?path=/story/field-contacts-pinheader--printed-labels) show the same placement rules on different boards. The [SparkFun XMega100](https://github.com/sparkfun/XMega100_Breakout/blob/ac6d36b847c8deccd64395a4eedd6284745f79a2/Hardware/SparkFun_XMega100_Breakout.brd) has adjacent ranges for ports D, E and F. The [Open429I-C photograph](https://www.waveshare.net/photo/development-board/Open429I-C/Open429I-C-3.jpg) shows partial dividers at ETH and SAI1.

## Physical examples

- [Open746I-C in Storybook](http://localhost:6006/?path=/story/field-contacts-pinheader--open-board) displays 25 mapped headers with 358 contacts in the [shared assembly](board-assembly.md). This [example](../src/components/field/OpenHeaderBoard.tsx) starts on CN2. Choose a connector in the list or press a contact in the assembly to see its header enlarged. Each supply strip has its own entry.
- The Open746I-C detail, catalogue and examples share the [catalogue](../src/schematic/boards/pin-header-catalogue.ts) and [placements](../src/schematic/boards/open746i-c.ts) for printed text, orientation, rules and tables. Only CN2 (POWER) and CN3 (AIN) have brackets. P6 has a vertical SDMMC legend on its right and nine signals below the pins. The overview and detail omit the invented DIGITAL titles and P18–P21 captions. The editable Playground uses its own caption controls.
- [Open746I-C](https://www.waveshare.com/wiki/Open746I-C) CN2 uses a POWER bracket from the fourth pin (3.3 V) to the eighth (VIN). NC, IOREF and NRST fall outside. P22, P24 and P23 are three independent strips carrying 5 V, ground and 3.3 V.
- Open746I-C P4 has matching SMBA, SCL, SDA, GND and 3.3 V labels across two banks. The [F746 definition](../src/schematic/components/open746i-c.ts) maps the left bank to I2C1 and the right to I2C4, as printed on the lab board. P5 has NC across from SDA and SCL, so the middle of its table uses two separate lists. Tests compare all printed labels on P5, P9, P10, P11, P12 and P13 with the board artwork.
- [Adafruit DS2482S-800 JP2](https://github.com/adafruit/Adafruit-DS2482S-800-Breakout-PCB/blob/520f5e8de72928ab3b5517cc8db37e8aedb6133c/Adafruit%20DS2482S-800%20Breakout.brd) is one 3 × 8 footprint. Each channel has VCC, OW and GND. [SparkFun Edison PWM Block](https://github.com/sparkfun/Edison_PWM_Block/blob/944a0e9369a9f3e0a617156ac0c0905018b991e0/Hardware/PWM_Block.brd) has eight separate three-pin footprints, each starting at GND. The four-UART example is a layout exercise.
- [Cydonia J1 and J2](https://github.com/greatscottgadgets/cydonia/blob/13b00a6ccc52937a01cccbdb7bb8cfc8c7f1c7ce/cydonia.kicad_pcb) use sequential rows on Pmod. [QT Py RP2040](https://github.com/adafruit/Adafruit-QT-Py-RP2040-PCB/blob/5b6ebd1661fd5250b4f60bdba14d5c475259b7f4/Adafruit%20QT%20Py%20RP2040.brd) has castellations duplicating the signals on a seven-pin strip. Count the actual terminals before turning a pattern of pads into a header.

## Evidence and limits

Both sides of all 63 double-row footprints on 45 designs were examined in CAD, as well as one triple-row footprint and 41 adjacent groups of individual strips. The [Solder Party Stamp Carrier XL](https://lectronz.com/products/rp2xxx-stamp-carrier-xl) uses a leader to connect a displaced PMOD table. The field keeps tables aligned with the contacts. No exact copy of the partially divided ETH frame was confirmed in the 63 footprints. The Waveshare photo references are outside the CAD sample. This is evidence for supporting an optional placement style. It does not establish a universal convention.

The 2026-12-20 review sampled 544 distinct public board files from six hardware vendors. It identified 1,016 regular through-hole groups on 406 boards. The other 138 had no match under the footprint filter. Among the detected groups 952 had one row, 63 had two and one had three. The dominant pitch was 2.54 mm. Prototype fields contribute many repeated strips. The sample favours open-source breakout boards. These counts describe the sample only.

[IEC 61666](https://webstore.iec.ch/en/publication/5705) addresses terminal identification. The neutral body and caption placement are εmul design decisions. [Molex Quad-Row](https://www.molex.com/en-us/products/connectors/board-to-board-connectors/quad-row-connectors) and [HARTING har-bus HM](https://www.harting.com/en-US/p/har-bus-HM-6row-male-72p-flange-PL1-17430721212) illustrate why a two-row cap would exclude real hardware.

The [catalogue](../src/schematic/boards/pin-header-catalogue.ts) uses 57 complete board headers across nine layouts, with Black Pill represented by F411, and four module headers. The [geometry checks](../tests/looks/pin-header.test.ts) compare all 942 pin centres, kinds and secondary labels with their source definitions. The catalogue omits partial interfaces and separate connector families such as FFC. The studio's physical survey also includes unpopulated and non-simulated headers. A catalogue name identifies each group independently of the optional printed caption.
