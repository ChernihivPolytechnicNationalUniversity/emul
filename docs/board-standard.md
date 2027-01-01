# Standard for parts and boards

Every rule here is checked by a test. A part or a layout that breaks one does not go in. Change a rule only together with its source, its check and the example that proves the check works.

The code is in [part-standard.ts](../src/schematic/part-standard.ts) for parts and [standard.ts](../src/schematic/boards/standard.ts) for boards. The tests are [board-standard.test.ts](../tests/looks/board-standard.test.ts), [part-library-drawing.test.ts](../tests/standards/part-library-drawing.test.ts), [board-components.test.ts](../tests/standards/board-components.test.ts), [board-focus.test.ts](../tests/looks/board-focus.test.ts), [board-positions.test.ts](../tests/looks/board-positions.test.ts) and [marking.test.ts](../tests/looks/marking.test.ts).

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
| Case | Width and height match a case in the [catalogue](part-standard.md#case-sources), which links a datasheet for every size. The difference may reach 0.05 mm plus a tenth of the long side, and never more than 0.3 mm | Maker for the sizes, House for the difference |
| Housing | The layout or form is the one made in that size. A 6.5 × 7 mm case with three leads is a SOT-223, not two rows of pins | Maker |
| Dimensions | The case and its terminals, without solder. A photograph shows the fillets too and reads about 0.7 mm long | Measured on Discovery and Netduino photographs |
| Leads | The count is one the case is made with. A standard case draws its leads at its own pitch, so the pair on a SOT-23 is 1.9 mm apart | Maker |
| Resistance code | Three or four digits, three to five characters with L, R, K, M or G in place of the point, an E96 code from 01 to 96 with its multiplier letter, or zeros. A printed decimal point is accepted because Netduino R3 has one | IEC 60062, Maker |
| No marking | Ceramic capacitors, ferrite beads, varistors, and resistors of size 0402 and below | Maker |
| Polarity | Positive end on tantalum, negative on an aluminium can, cathode on a diode. LEDs carry no polarity mark: the owner wants a clean case with a lens | Maker, house |
| Pin 1 | Upper left at 0° on parts drawn with rows at the sides. Rows drawn at the top and bottom put it in the upper right, so the numbering still runs anticlockwise. Three-lead packages and resistor arrays have no dot | KLC F4.2, IPC-7351 §16, photographs |

## Boards

| Rule | Limit | Source |
|---|---|---|
| Library only | Layout files hold data. The two renderers draw with library components and `<g>` | House |
| Library first | A part needs an approved policy and a Storybook page before a board can use it | House |
| Overlap | No two bodies overlap by more than 0.05 mm, reserved areas included. Transducer cans, drilled holes and single pins count as circles. A pin is 2.54 mm across | KLC F5.3 asks for clearance. Real boards here place parts closer, so only contact is an error |
| Edge | Only the plunger of a side push button may project past its mounting edge. Bodies stay on the board, and parts of a plugged module stay on the module. USB, DC, ribbon, flat cable, sealed probe and reserved connectors may stick out | IPC-2221A §8.1 exempts edge connectors |
| Port edge | The mouth of a USB or DC socket reaches the edge of its board or module, within 0.05 mm | House, a plug has to get in |
| Under module | No carrier part under a plugged module, except the contact it plugs into | House |
| Mounting hole | No body over a hole | House |
| Angle | Multiples of 45° | House, from the nine boards |
| Ring angle | On a round board with a round hole at its centre, the LEDs of the chain all stand at the same turn to the radius, 0, 90, 180 or 270°, on one circle and evenly spaced. Every other part is turned by a multiple of 45° or along the radius, with no rule for spacing | [Adafruit ring CAD](https://github.com/adafruit/Adafruit-NeoPixel-Ring). House for the tolerances, 0.1° and 0.05 mm |
| Designator | The letter matches the part, for example C for a capacitor. Boards keep their own names, so H and SB are allowed for links, and Q or T for a transistor in a chip's case, such as T2 of the Nucleo-L476RG. ANT is allowed for a ceramic chip antenna, drawn as a chip capacitor of its size. Lamps, buttons, switches, sockets, headers and jumpers may carry a word such as PWR, but not the designator of another part | KLC S6.1 |
| Text height | At least 1 mm for board print, captions and the names of jumper posts | KLC F5.1 |
| Covered text | No print or caption under a body | KLC F5.1 |
| Covered name | No body over the printed name of a header contact or a jumper post, tables included, and at least 0.15 mm between them. A plugged module counts as a body | KLC F5.1 for the overlap, House for the gap |
| Separator | No middle dot, bullet or vertical bar in a print, caption, contact name, case marking or the name of a Soon area. | House, the owner rejected `LCD 1602 · PCF8574 · 0x27` |
| Filled text | No print or caption takes its text from a property of the object | House, real boards are printed once |
| Evidence | Every free text, bracket name, caption, logo and chip marking has a row in [print-evidence.ts](../tests/lib/print-evidence.ts) with the photo, board or drawing it was read from, written as shown in [Name a source](#name-a-source). Print seen on the photo but partly covered also needs a source from the maker that gives the name. For a module without a document from the maker, most of the characters must be readable on a photo of this very board, and the row says which are hidden and where the rest comes from. Print that cannot be seen at all is left out. A chip marking that no photo shows may rest on a document of this very board (schematic, parts list, manual or seller page) with its page and quoted words. Such a row proves which chip is fitted, not what is legible on its case, and it is refused for any other print. A deliberate difference says what the board really prints. A row without a text fails too | House, checked by [board-print-evidence.test.ts](../tests/looks/board-print-evidence.test.ts) |
| Print by part | [part-prints.ts](../tests/lib/part-prints.ts) lists what each marking, caption, key, jumper post, row of a header and branch of a pin name reads, by the reference of its part. Read it on that very part of the photo. The table above it only proves that the board has the text somewhere, so two swapped codes would pass it | House, checked by [board-print-evidence.test.ts](../tests/looks/board-print-evidence.test.ts) |
| Names of contacts | [printed-names.ts](../tests/lib/printed-names.ts) lists every header and loose pad contact by contact, in the order the board shows them, and the drawing must carry the same names in the same places. Take the names from the photo or the document, never from our code. `NAME` is read on the photo. `[NAME]` is hidden there and named by the document. `(NAME)` is not printed and named by the document. `NAME=OURS` is a deliberate difference and needs its reason. Names of one contact are joined with `+` | House, checked by [printed-names.test.ts](../tests/looks/printed-names.test.ts) |
| Pin side | A bank on a PCB whose outer row lies within two pitches of the nearer parallel edge prints its pin names inward. This includes separate contact legends and aligned BoardText. Individual multi-row headers without tables place names on both sides. A parallel single-strip name reads along the bank. | House. The photographed Black Pill P1 and P2 remain flagged pending owner review. J2 of the M0S Dock stands right beside J3, so its names have room only at the edge: the owner chose this drawing. |
| Pin name size | All printed pin names of one edge header use one size, including table entries, branches and separate contact legends. The same edge band applies to both sides of a two-row bank. Each bank is checked independently. | House. [Released drawings awaiting review](../tests/lib/pending-header-faults.ts) still report their measured differences. |
| Text edge | Print stays on the board, and the names of pins end at least 0.15 mm inside it | House |
| Covered print | No line, logo or frame runs under a body, a hole, a reserved area, the plugged module or a text that is not its own. The check follows the drawn shape, not the rectangle around it | KLC F5.1 |
| Print gap | At least 0.15 mm between a text and any other text, line or logo, the bracket of the text included. Names of two facing headers stay at least one letter apart, so that they do not read as one word. Letters that hang below the line, the underscore included, count | House, about the narrowest gap a silkscreen keeps |
| Print stub | No BoardLine shorter than 1 mm. Groups of pins use BoardBracket | House, brackets put together from dashes broke into loose dots on Nucleo |
| Bracket ends | Both ends of a BoardBracket stand on the row of a pin | House, follows the group brackets of the [Nucleo-144](https://www.st.com/en/evaluation-tools/nucleo-f429zi.html) |
| Far caption | USB, USB PWR and DC stand within 1.5 mm of their connector, or of the switch whose position they name | House, the [STM32-H405](https://www.olimex.com/Products/ARM/ST/STM32-H405/) prints USB right beside the socket |
| Pin names | No print within 0.1 mm of the drawn name of a pin | House, checked by a test because the names come from the header drawing |
| Print edge | Lines and logos stay on the board, or on the module they belong to | House |
| Position | A part stands within 0.3 mm of the place measured on the photographs, after the shift of its block, and has the turn it has there | House. The places and the reason for each shift are in [board-centres.json](../tests/data/board-centres.json) |
| Turned print | On a board turned by 90, 180 or 270° or mirrored, print still meets every rule above. Lines of one name share a `block`, and each name of a jumper position is a text of its own, so a turned name stays where it belongs | House, the owner wants no print upside down |
| Reading direction | On a turned or mirrored board every text reads from the left or from below: print, captions and the names of jumper posts and headers, like the names of the pins beside them. Logos, arrows and signs turn with the board. An arrow at the end of a pin name keeps pointing to its pad, or away from it, so `TX1→` on the Nano reads `←TX1` once the name stands on the other side of the pad. At 0°, not mirrored, vertical print keeps the direction it has on the photograph | House, two directions side by side are a defect. The owner approved the picture at 0° |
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
- Solder bridges, zero-ohm footprints, jumpers, headers, USB and DC sockets and the joystick have no case in the catalogue. Their pages give the source of each size.
- The body between two rows of leads keeps one approved proportion of the case. On small packages it is deeper than the real one: 2.1 mm instead of 1.6 mm on a SOT-23-5.
- The outline and coordinates are not manufacturing data. Boards are stretched for the names of their pins, so blocks of parts are shifted, and headers follow the contact grid.
- Names of the power strips P22 to P24 on Open746I-C are not checked against bodies.
- Marking codes are checked on resistors and passives only. Any text passes on a chip.

## Name a source

A source says where a reviewer can see the same thing. [sources.ts](../tests/lib/sources.ts) knows four kinds, and pictures stay out of the repository.

| You have | Write | It proves |
|---|---|---|
| A document | `textIn("st-um1974", "table 17", undefined, 53)`: the key of the document, the table, figure, section or part, the quoted words, the page. Either the place or the page is enough | Which chip is fitted, with the words quoted, and names that are hidden or not printed |
| A photo, figure or silkscreen inside a document | `printIn("olimex-h405-um", "cover photograph", 1)` | Print on the board |
| A photo on the web | `photo("arduino-uno")`, after adding what it shows and its https address to `photographs` | Print on the board |
| The board itself | `{ ownBoard: "Arduino Uno R3", marking: "R3, made in Italy", checked: "2026-12-24", seen: "top side, left of the USB socket" }` | Print on the board |
| A difference on purpose | `ours("names the socket in the drawing, not printed on the board")` | Nothing, it gives the reason |

The key of a document comes from [datasheets/docs.ts](../src/schematic/datasheets/docs.ts), the same list the part cards use. It keeps the maker, the full title, the revision, the link and the day it was checked. Add a new document there when a part card cites it too, otherwise to `documents` in `sources.ts`.

`noted(source, "the header hides the first letters", another)` adds a remark and a second source.

[sources.test.ts](../tests/standards/sources.test.ts) refuses an unknown document, a document without a place, a photo without an address, a board without its marking or day, and a path to a file on one computer. No test reads the photo: the reviewer opens the source and compares.

## Adding a part or a board

Boards, modules and circuits are put together from parts of the library. If a part is missing, add it to the library first.

| Step | Do | Checked by |
|---|---|---|
| 1. Look for it | Search `sharedParts` in [part-library.ts](../src/schematic/part-library.ts) and the Field section of Storybook (`pnpm storybook`). A new size of an existing part goes into `caseSizes` in [part-standard.ts](../src/schematic/part-standard.ts) with a link to its datasheet | `part-library-drawing`: no other table of sizes |
| 2. Component | Add `src/components/field/<Part>.tsx` that exports only the part. Colours and fonts come from the design tokens. Register it in `sharedParts` and `partPolicies` as `candidate`, with every part it draws in `requires` | `part-library-drawing`: drawing, tokens and `requires` |
| 3. Page | Add `<Part>.stories.tsx` titled `Field/<Group>/<Part>`, with `Playground` first, at least one real example, `args` and `argTypes` | `part-library-drawing`, then `controls.test.ts` in the browser |
| 4. Tests | Test its size, limits and drawing in a file under `tests/looks` | `part-library-drawing`: each part is named in a test |
| 5. Approval | Show the page to the owner. After he agrees, set the status to `approved` and add the name to his list in [owner-approvals.ts](../tests/lib/owner-approvals.ts). A candidate goes into `withoutApproval` there | `part-library-drawing`: the list and the statuses match. `module-gate`: only approved parts on modules |
| 6. Layout | Print only what a photo, a board in your hands or a drawing shows, and [name that source](#name-a-source). Record the print in [print-evidence.ts](../tests/lib/print-evidence.ts), the print of every part in [part-prints.ts](../tests/lib/part-prints.ts) and the names of the contacts in [printed-names.ts](../tests/lib/printed-names.ts). Add a data file under `src/schematic/boards` or `boards/modules` and list it in `layouts.ts` or `module-layouts.ts` | `board-components`: plain data. `board-standard`: the rules above |
| 7. Board | Build the definition with `boardDef(layout, spec)`, export it in `defs`, add its id to `placedParts` in [admission.ts](../src/schematic/boards/admission.ts) and run `pnpm catalogue`. `boardDef` takes only a layout that `readLayout` returned, and a specification of electrical fields: a chip symbol, a readout or a body of its own is refused. A bare part with a body of its own goes into `drawnByHand` there | The registry refuses a changed or handmade board. `part-library-drawing`: nothing new without a layout |
| 8. Circuit | Write the example with the circuit builder | `circuit-source` |

Quick check of one file: `pnpm vitest run --project sim tests/standards/part-library-drawing.test.ts`. Everything without a browser: `pnpm test:sim`. The pages: `pnpm test:storybook`.

A test cannot tell whether the owner really agreed, whether a new part repeats an old one under another name, or whether an example is worth showing. Reviewers check those.
