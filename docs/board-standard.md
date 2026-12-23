# Standard for parts and boards

Every rule here is checked by a test. A part or a layout that breaks one does not go in. Change a rule only together with its source, its check and the example that proves the check works.

The code is in [part-standard.ts](../src/schematic/part-standard.ts) for parts and [standard.ts](../src/schematic/boards/standard.ts) for boards. The tests are [board-standard.test.ts](../tests/sim/board-standard.test.ts), [board-components.test.ts](../tests/sim/board-components.test.ts), [board-focus.test.ts](../tests/sim/board-focus.test.ts) and [controls.test.ts](../tests/storybook/controls.test.ts).

## Where the rules come from

| Mark | Source |
|---|---|
| KLC | [KiCad Library Convention](https://klc.kicad.org/) |
| IPC-7351 | [Land pattern standard, 2005 text](https://dn720001.ca.archive.org/0/items/ipc_20220718/IPC-7351%20eng_text.pdf) |
| IEC 60062 | Marking codes for resistors and capacitors, 2016 |
| Maker | Case drawings and marking pages in manufacturers' datasheets |
| House | A decision of this project, with no outside standard behind it |

The later IPC-7351 revisions and IEC 61188-7 were not available for checking, so nothing here cites them.

## Parts

| Rule | Limit | Source |
|---|---|---|
| Case size | Within 0.3 mm of a size in the catalogue: 0201 to 2512 chips, tantalum A to E, SOD, SMA to SMC, SOT-23 family, aluminium cans, [addressable LEDs](addressable-led.md), [display panels](display-panel.md) and [ultrasonic transducers](ultrasonic-transducer.md) | Maker |
| Dimensions | The case and its terminals, without solder. A photograph shows the fillets too and reads about 0.7 mm long | Measured on Discovery and Netduino photographs |
| Terminals | Arrays have two per resistor. Two rows hold an even count, or three or five. Four rows are equal. Leads are at least 0.4 mm apart | Maker |
| Resistance code | Three or four digits, R, K or M in place of the point, EIA-96, or zeros. A printed decimal point is accepted because Netduino R3 has one | IEC 60062, Maker |
| No marking | Ceramic capacitors, ferrite beads, varistors, and resistors of size 0402 and below | Maker |
| Polarity band | Positive end on tantalum, negative on an aluminium can, cathode on a diode | Maker |
| Pin 1 | Upper left at 0° on parts drawn with rows at the sides. Rows drawn at the top and bottom put it in the opposite corner, so the numbering still runs anticlockwise | KLC F4.2, IPC-7351 §16 |

## Boards

| Rule | Limit | Source |
|---|---|---|
| Library only | Layout files hold data. The two renderers draw with library components and `<g>` | House |
| Library first | A part needs an approved policy and a Storybook page before a board can use it | House |
| Overlap | No two bodies overlap by more than 0.05 mm, reserved areas included | KLC F5.3 asks for clearance. Real boards here place parts closer, so only contact is an error |
| Edge | Bodies stay on the board. USB, DC, ribbon and reserved connectors may stick out | IPC-2221A §8.1 exempts edge connectors |
| Mounting hole | No body over a hole | House |
| Angle | Multiples of 45° | House, from the eight boards |
| Designator | The letter matches the part, for example C for a capacitor. Boards keep their own names, so H and SB are allowed for links | KLC S6.1 |
| Text height | At least 1 mm for board print and captions | KLC F5.1 |
| Covered text | No print or caption under a body | KLC F5.1 |
| Text edge | Print stays on the board | House |
| Covered print | No line, logo or frame runs under a body, a hole, a reserved area, the plugged module or a text that is not its own. The check follows the drawn shape, not the rectangle around it | KLC F5.1 |
| Print gap | At least 0.15 mm between a text and any other text, line or logo. Letters that hang below the line, the underscore included, count | House, about the narrowest gap a silkscreen keeps |
| Print stub | No BoardLine shorter than 1 mm. Groups of pins use BoardBracket | House, brackets put together from dashes broke into loose dots on Nucleo |
| Bracket ends | Both ends of a BoardBracket stand on the row of a pin | House, follows the group brackets of the [Nucleo-144](https://www.st.com/en/evaluation-tools/nucleo-f429zi.html) |
| Far caption | USB, USB PWR and DC stand within 1.5 mm of their connector, or of the switch whose position they name | House, the [STM32-H405](https://www.olimex.com/Products/ARM/ST/STM32-H405/) prints USB right beside the socket |
| Pin names | No print within 0.1 mm of the drawn name of a pin | House, checked by a test because the names come from the header drawing |
| Print edge | Lines and logos stay on the board, or on the module they belong to | House |
| Contacts | Every pin lies on the 2.54 mm grid and matches the circuit model | House, enforced when a layout loads |

## Focus and detail

[detail.ts](../src/schematic/detail.ts) holds the only table of drawing levels. [focus.ts](../src/schematic/focus.ts) decides what appears first. Both work for any scene, and boards only supply a role for each part.

| Rule | Limit |
|---|---|
| One direction | Zooming in only adds parts and detail. Zooming out returns the same picture at the same scale |
| Always visible | Contacts, controls, links, lamps, sockets and the main processor |
| Anchors | Large landmarks such as the two Uno capacitors never drop below 65% opacity |
| Everything shown | By 25 pixels per millimetre |
| Lamps | Grow by at most half and never touch each other |

The first rule follows [Been, Daiches and Yap 2006](https://doi.org/10.1109/TVCG.2006.136) on consistent dynamic maps. The limits are House.

## Parameters

Every control on a Storybook page must change the drawing, and no two options of a list may draw the same thing. A control that depends on another setting is hidden until that setting is on. The same parameter has the same name on every page.

## What is not covered

- Clearance between parts is measured but not enforced, because several real boards are denser than the KiCad courtyard.
- Crystals, inductors, transformers and integrated circuits have no size catalogue yet. Only the lead count and spacing are checked for circuits.
- Positions follow a stretched working grid. The outline and coordinates are not manufacturing data.
