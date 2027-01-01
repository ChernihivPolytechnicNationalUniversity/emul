# Shared parts for boards and modules

This is the εmul authoring contract. The product owner selected the same library for both devices, approved the separation of three print items, requested local SVG input and retained design approval. See the [page standard](storybook.md) for navigation, copy, layout and review.

## Decide what gets a page

1. Name the job, the independently placed object, the dimensions that locate it, and its inputs and outputs. If either object can be placed and configured independently, give it a contract of its own. A print layer can contain many objects.
2. Keep variants together when they share that job, coordinate system and action. The body and actuator are parts of one momentary switch. Its actuator print moves with it. A separate caption stays fixed. A latching switch and a solder bridge need different actions. A change of colour alone keeps the same component.
3. Describe a composition by its registered children. PinHeader uses Pin. An exposed jumper contact uses Pin only when mapped by the circuit. A shared plate has no electrical connection of its own. PCB owns its cutouts. The logo, line and text each have their own origin and rotation. The text owns its optional backing. Silkscreen paints the result below the components.
4. Record the counterexample in the review. For example, moving a line must leave a neighbouring logo in place. A new axis of variation needs an example and a test. The test inventory is reviewed independently of the code that draws the part.

[Carbon's component checklist](https://www.carbondesignsystem.com/getting-started/contributing/component-checklist) covers configurations, states, tokens, typed properties and tests. [Atlassian composition](https://atlassian.design/get-started/develop/composition/) explains reuse and bounded customisation. [KiCad PCB Editor](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html) distinguishes footprint fields, graphic text and drawings. These sources inform the decisions above. They do not prescribe εmul's inventory.

## Parameter review

For every row, specify what the author changes, what the hardware fixes and what the preview alone controls. Record the source for each choice. Distinguish a drawing estimate, an editor limit, an electrical limit and an owner decision. Do not guess a range for a fixed feature.

| Family and evidence | Author settings | State, dependencies and fixed features |
|---|---|---|
| PrintedAntenna | Trace, angle and detail | The D1 mini trace can stand alone. RadioModule also places a trace inside its outline. The line follows the photographed copper pattern. |
| RadioModule | Carrier, angle and detail | Carrier selects the shield print, lands and trace. The board places an independent SmdLed on the module. Lands carry no pins. |
| [PCB](pcb.md) | Outline, dimensions, corner radius, individual openings, coordinates, dimensions and angles | Board editor owns its list and guides. Selection is a separate example. |
| [BoardText, BoardLine, BoardBracket, BoardLogo](silkscreen.md) | Independent position, angle, size, visibility and zoom. Text and plate, length and thickness, or SVG and height | The mask clips ink. No hit regions, pins or handlers. Pictures keep their aspect ratio. |
| [Pin](pin.md) | Electrical role, socket or lead, two lines, side, connection, wire palette, zoom | Contact type and Connection are native Controls. Contact diameter and typography follow the field. |
| [PinHeader](pin-header.md) | Bank geometry, group and row names, bracket, numbering, table, box side, orientation, pitch and zoom | Pin assignment follows the selected bank. Selecting a pin reveals its signal. Contacts use Pin. |
| [SlideSwitch](slide-switch.md) | Package or custom dimensions with two or three positions, start position, orientation, mirror, label and view | The positions fix six or eight terminals. Hold the selected position after release. Rotation and mirroring move the axis with the case. |
| [SolderBridge](solder-bridge.md) | Two or three pads, dimensions, angle, mirror, initial joint, label and view | Two pads open or close. Three pads share a centre. |
| [ZeroOhmLink and ZeroOhmSelector](zero-ohm.md) | Dimensions, angle, initial chip, marking, label and view. Mirror the selector | Remove the two-pad chip or move the three-pad chip. Keep the zero on the chip. |
| [ChipResistor, ChipCapacitor, FerriteBead, Inductor, Fuse, EsdSuppressor and Varistor](mounted-parts.md) | Package or custom dimensions, finish, orientation, print, label and detail | Both ends are alike, so there is no mirror. No mechanical action. ChipResistor with a zero stays fixed. |
| [PolarisedCapacitor, TantalumCapacitor, ElectrolyticCan and ChipDiode](mounted-parts.md#references) | Same surface controls and mirror. One diameter for ElectrolyticCan. | The first two mark the positive end, the can marks the negative end and the diode marks the cathode. Keep the band independent of the print switch. |
| [ResistorArray, Transistor and Transformer](mounted-parts.md#authoring) | Package or custom dimensions, finish, orientation, print, label and view. A custom array or transistor also selects its leads. Mirror the transformer | Array 4 or 8, transistor 3 or 6, transformer fixed at 16. The package fixes the pitch. Only a six-lead transistor and the transformer mark pin one. |
| [Accelerometer](mounted-parts.md#references) | Size, finish, orientation, mirror, inscriptions and view | Discovery U5 has fourteen contacts, six on each long side and one on each end. Keep the orientation dot visible at full detail. |
| [Crystal](mounted-parts.md) | Package, or custom dimensions and housing, finish, orientation, mirror, print, label and detail | The housing fixes the seam and contact layout. |
| [IcPackage](ic-package.md) | Package, or custom layout, dimensions and pins, case colour, orientation, mirror, two-line print with an optional maker's mark, label and view | Preserve the physical count and the pitch of the package. Draw up to 16 marks per edge in Four sides. Projected spacing controls detail. Keep IcSymbol in Symbols. |
| [Jumper](jumper.md) | Pattern, pitch, orientation, mirror, fitted caps, one exposed contact, post labels, external caption and view | Toggle valid pairs. Exclusive choices displace a cap. Independent columns retain theirs. |
| [USB](../src/schematic/usb-connectors.ts) and [DC](../src/schematic/dc-jack.ts) | Kind, edge, cable, zoom, USB marking and serial pins | Socket and plug dimensions follow the selected kind. The DC choice is the 5.5 or 3.5 mm barrel. The 2.1 and 2.5 mm bores look the same from above. Plug and unplug in place. |
| [EthernetConnector](ethernet-connector.md) | Housing, edge, starting connection, zoom and detail | Use the marked lid. Plug and unplug in place. Compare contact layouts and play simulated traffic in separate examples. |
| [TemporaryRibbon](board-assembly.md#board-details) | Quarter turns and the board viewer’s 5–600% zoom | Only Open746I-C P15 uses this temporary component with 40 Pin contacts. The board fixes their order and signal assignments. Selection is local to the preview. |
| [PushButton](push-button.md) | Case, mount, leads, orientation, cap geometry and colour, held override, movable print, fixed caption and view | The cap fits the case. A momentary press ends on release, cancellation or focus loss. |
| [Joystick](joystick.md) | Starting contact, cap, hit radius, rotation, arrows, names, label size and placement, view | Four directions and centre. Screen directions follow rotation. Traces, bounce settings and board routing belong to examples. |
| [Soon](soon.md) | Area, rotation, name, blur colour, view and optional shapes | The shape editor owns the list, endpoints and individual shades. Blur the drawing once within the footprint. Keep the badge and name sharp. The marker has no contacts or interaction. Preview only. |
| [BicolourLed](bicolour-led.md) | Two emitter switches, currents, voltages and colours, package or custom dimensions, angle, caption and view | The common lens combines both levels. Manual brightness and ST-LINK states have separate examples. |
| [AddressableLed](addressable-led.md) | Red, green and blue shares, package, angle, mirror, caption and view | The package fixes the body, lens and contacts. The live colour is a value, written without a render. |
| [DisplayPanel](display-panel.md) | Panel, sample picture, angle, caption and view | The panel fixes the body, window and active area. No mirror, because a picture never reflects. |
| [UltrasonicTransducer](ultrasonic-transducer.md) | Can diameter, angle, caption and view | The can is round, so there is no mirror. The angle turns the mesh. |
| [GasSensor](gas-sensor.md) | Case, plastic, angle, caption and view | The case is round, so there is no mirror. The angle turns the mesh, the vents or the tab. |
| [Trimmer](trimmer.md) | Package, wiper position, angle, caption and view | The package fixes the body, slot and travel. Turning ends at the stops. |
| [PushEncoder](push-encoder.md) | Shaft, detents, starting detent, held override, angle, caption and view | The body is fixed. Turning is endless and works while the switch is held. The press ends on release, cancellation or focus loss. |
| [MembraneKey](membrane-keypad.md) | Dimensions, legend, held override, angle, caption and view | A momentary press, as on PushButton. The legend turns with the key. |
| [Membrane](membrane-keypad.md) | Package, cable length, angle, caption and view | The package fixes the sheet. The cable carries eight contacts on the field pitch. |
| [SealedProbe](sealed-probe.md) | Visible cable, socket, angle, caption and view | The free probe has a 25 mm flange. The socketed probe head is drawn at 40% size. The probe is round, so there is no mirror. |
| [InstrumentCase](instrument-case.md) | Dimensions, mirror, print, channel names, angle, caption and view | The label and header follow the case. The header is a separate PinHeader. |
| [FfcTail](ffc-tail.md) | Cable length, angle, caption and view | Forty conductors and the contact plate are fixed. Contacts are a separate PinHeader. |
| [SmdLed](../src/schematic/smd-led.ts) | Current, forward voltage, on/off, emission palette, package or custom length and width, angle, caption and view | Current drives the light. Manual brightness is a separate example. A layout gives the length, and the nearest package gives the width. The cathode is at the top at 0°. |

Use [Args](https://storybook.js.org/docs/writing-stories/args) for serialisable settings. Give each one a default, type, effect, group, unit and bounds or closed choices where applicable. Express dependencies with [conditional controls](https://storybook.js.org/docs/essentials/controls). A visibility switch preserves hidden settings. Distinguish an initial condition from a live action. A control labelled as an initial value resets its own state when edited. Other edits preserve the current state. Reset restores both controls and local interaction state. Check the value on the drawing after editing, clearing, changing groups, resetting and editing again.

Use the [field palette](../src/index.css), [wire colours](../src/schematic/wire-colors.ts) and [emission colours](../src/schematic/smd-led.ts). Offer a choice only for a role with evidence. Neutral surface and outline tokens stay fixed. The physical arrangement and circuit are separate from zoom, comparison and simulated traces. In an assembly, fit each label once in drawing coordinates. Vary visibility with the detail level and keep the visible label anchored to its component. Check the projected size and position throughout a zoom cycle.

### Radio modules and markings

The [shield marks](../src/schematic/boards/radio-logos.ts) use the same [logo registry](../src/schematic/boards/board-logos.ts) and [silkscreen rules](silkscreen.md) as the PCB. The [FCC product symbol](https://commons.wikimedia.org/wiki/File:FCC-Symbol.svg) and [Wi-Fi badge](https://commons.wikimedia.org/wiki/File:Wi-Fi.svg) are public-domain geometry and lettering according to the file pages. The [Espressif mark](https://github.com/simple-icons/simple-icons/blob/develop/icons/espressif.svg) comes from the [CC0 Simple Icons collection](https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md). [Brand rights](https://github.com/simple-icons/simple-icons/blob/develop/DISCLAIMER.md) remain with the respective owners. Paths are centred and normalized to ten units of height. The Wi-Fi path uses opposite winding for cutouts and omits the separate TM.

A board places the module and its LED separately. A child reference such as `U1:LED2` names its parent. The complete footprint must fit on that module, including when rotated. Siblings still require clearance from each other. The board supplies the LED's electrical binding and the shared renderer handles its light.

An IC case marking normally uses the automatic fit. Where the package axis is known, `print.angle` can be 0 along the case or 90 across it. The renderer retains the selected axis and turns the words through 180° when needed for reading.

### Shared vocabulary

A parameter that means the same thing has the same name, input, range and step on every page.

| Parameter | Control |
|---|---|
| Angle and Print angle | A slider from −180° to 180° in steps of 1°. Angle has steps of 0.5° or 0.25° on a part that a board places between whole degrees. Board data keeps 0° to 359°. Print stays readable as the part turns, on a board and alone. Print angle turns it away from that position. |
| Label angle | −90°, 0° or 90°, the directions a board accepts for a caption |
| Rotation | Quarter turns only, for connectors, boards and the joystick |
| Package | A case from the [catalogue](#case-sources), or Custom to enter the dimensions and what else the case fixes |
| Mirror | Only on a part whose two ends differ |
| Detail | Auto, full, simple or silhouette |
| Label size, Gap and Along edge | 0.25 to 5 mm, 0 to 10 mm and −30 to 30 mm, in steps of 0.05 mm |

Every number names its unit and has limits and a step. A choice has at least two different options. A dependent control appears only when it has an effect. Its condition names a control that is always visible, because Docs and the manager resolve a chain of conditions differently. Every field a board layout may set has a control here. The page lists exactly the controls that exist.

A control stands above the ones it reveals and stays in place when they appear. Docs lists the story's arguments first and then the properties it reads from the component's own type, so the switch comes first in both.

Storybook drops an argument whose condition is false, so a preview must draw without it. When a control depends on two others, the story keeps a hidden argument for the combined condition, as [Pin](../src/components/field/Pin.stories.tsx) and [PCB](../src/components/field/PCB.stories.tsx) do.

A control and the [layout reader](../src/schematic/boards/layout.ts) keep the same limits. A [sim test](../tests/looks/layout-fields.test.ts) changes every field a layout may store and fails when the board stays the same.



Defaults come from the existing field examples. New caption controls use the [shared label settings](../src/components/field/label-controls.ts) from the button and jumper. The joystick label gap uses the same clearance range. The connector preview keeps its existing 42 pixels per cell at 100% and uses the jumper preview’s 10–200% zoom range. The USB label follows [socket clearance](../src/schematic/usb-connectors.ts) automatically. Its position is fixed by the connector geometry. The three print pages inherit the [original sample’s placement ranges](../src/components/field/print-controls.ts). These are local editing conventions.

## One starting state

Docs and Canvas open the same Playground with one operable instance and no synthetic input, time-driven demonstration or focus change. Use [separate stories](storybook-presentation.md) for scale comparisons, the PCB opening editor and the Soon shape editor. Put variants, waveforms and device-specific wiring in named examples. The [GitLab button](https://design.gitlab.com/components/button/), [Carbon v10 live demo](https://v10.carbondesignsystem.com/components/button/code/) and [React Spectrum v3 button](https://react-spectrum.adobe.com/v3/Button.html) show a primary example separately from additional cases. The latter two are versioned precedents. The single-instance rule is a product decision.

[Storybook's Story block](https://storybook.js.org/docs/api/doc-blocks/doc-block-story) treats Docs autoplay separately. Exercise inputs in [interaction tests](https://storybook.js.org/docs/writing-tests/interaction-testing) and test the actual published pages too. Check both final state and transient input. A click followed by an undo still interrupts a person. The product rule is stricter than [WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide). Preserve [keyboard operation](https://www.w3.org/WAI/WCAG22/Understanding/keyboard), [pointer cancellation](https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation) and [alternatives to dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements).

## Focus on momentary controls

Mouse and touch operate PushButton and Joystick without a surrounding highlight, including after a keyboard press. The actuator or stick still moves. Keep focus on the control so a person can switch straight to the keyboard. Tab and keyboard operation highlight the existing case edge. The transparent hit target and the SVG viewport never get a frame. This applies in Docs, Playground and assembled examples.

The same rule applies to switches, links, sockets and interactive LED previews through [caseInput](../src/components/field/case-input.ts). A pin in a bank, on a ribbon or under a removable cap uses the same small ring as a single pin. Disable the browser outline for both focus modes on SVG controls. A pointer can focus an SVG group without matching `:focus-visible`, and the native outline scales with its coordinate system.

[W3C technique C45](https://www.w3.org/WAI/WCAG22/Techniques/css/C45) describes keyboard focus indication with `:focus-visible`. Chromium can retain that match when the same element receives a click after a key press. The input handlers record pointer use until the next key or blur. εmul uses the existing case, the foreground token and a [two-pixel non-scaling stroke](../src/index.css).

## Admission

The [part policies](../src/schematic/part-library.ts) declare dependency names and owner status. Every component uses the same primary presentation. A candidate may have a page for review. Ordinary placements require explicit approval for the part and its dependencies. The separately tracked temporary P15 component is restricted to Open746I-C. The [component checks](board-assembly.md#component-boundary) verify every renderer against its placement. A missing part goes through this review first. A new part, parameter, model or example must fail the independent inventory until reviewed. A layout needs a separate inventory and source validation as described in [assembly publication](storybook.md#before-publishing-a-layout). Approval of a page layout confers no approval of a physical design.

## Case sources

Every case in the [catalogue](../src/schematic/part-standard.ts) has a row here, and every row has a case. A [test](../tests/standards/part-standard.test.ts) compares the two in both directions, sizes and leads included. Sizes are the case with its terminals, width first, as drawn at 0°. Add the maker's sheet before adding a case.

| Parts | Case | Size, mm | Leads | Source |
|---|---|---|---|---|
| ChipResistor | 0201 | 0.6 × 0.3 | 2 | [Yageo RC](https://yageogroup.com/content/datasheet/asset/file/PYU-RC_GROUP_51_ROHS_L) |
| ChipResistor | 0402 | 1 × 0.5 | 2 | [Yageo RC](https://yageogroup.com/content/datasheet/asset/file/PYU-RC_GROUP_51_ROHS_L) |
| ChipResistor | 0603 | 1.6 × 0.8 | 2 | [Yageo RC](https://yageogroup.com/content/datasheet/asset/file/PYU-RC_GROUP_51_ROHS_L) |
| ChipResistor | 0805 | 2 × 1.25 | 2 | [Yageo RC](https://yageogroup.com/content/datasheet/asset/file/PYU-RC_GROUP_51_ROHS_L) |
| ChipResistor | 1206 | 3.1 × 1.6 | 2 | [Yageo RC](https://yageogroup.com/content/datasheet/asset/file/PYU-RC_GROUP_51_ROHS_L) |
| ChipResistor | 1210 | 3.1 × 2.6 | 2 | [Yageo RC](https://yageogroup.com/content/datasheet/asset/file/PYU-RC_GROUP_51_ROHS_L) |
| ChipResistor | 2010 | 5 × 2.5 | 2 | [Yageo RC](https://yageogroup.com/content/datasheet/asset/file/PYU-RC_GROUP_51_ROHS_L) |
| ChipResistor | 2512 | 6.35 × 3.1 | 2 | [Yageo RC](https://yageogroup.com/content/datasheet/asset/file/PYU-RC_GROUP_51_ROHS_L) |
| ChipCapacitor | 0402 | 1 × 0.5 | 2 | [KEMET X7R](https://content.kemet.com/datasheets/KEM_C1002_X7R_SMD.pdf) |
| ChipCapacitor | 0603 | 1.6 × 0.8 | 2 | [KEMET X7R](https://content.kemet.com/datasheets/KEM_C1002_X7R_SMD.pdf) |
| ChipCapacitor | 0805 | 2 × 1.25 | 2 | [KEMET X7R](https://content.kemet.com/datasheets/KEM_C1002_X7R_SMD.pdf) |
| ChipCapacitor | 1206 | 3.2 × 1.6 | 2 | [KEMET X7R](https://content.kemet.com/datasheets/KEM_C1002_X7R_SMD.pdf) |
| ChipCapacitor | 1210 | 3.2 × 2.5 | 2 | [KEMET X7R](https://content.kemet.com/datasheets/KEM_C1002_X7R_SMD.pdf) |
| ChipCapacitor | 1812 | 4.5 × 3.2 | 2 | [KEMET X7R](https://content.kemet.com/datasheets/KEM_C1002_X7R_SMD.pdf) |
| ChipCapacitor | 2220 | 5.7 × 5 | 2 | [KEMET X7R](https://content.kemet.com/datasheets/KEM_C1002_X7R_SMD.pdf) |
| FerriteBead | 0201 | 0.6 × 0.3 | 2 | [Murata BLM](https://media.distrelec.com/Web/Downloads/_t/ds/blm-series_eng_tds.pdf) |
| FerriteBead | 0402 | 1 × 0.5 | 2 | [Murata BLM](https://media.distrelec.com/Web/Downloads/_t/ds/blm-series_eng_tds.pdf) |
| FerriteBead | 0603 | 1.6 × 0.8 | 2 | [Murata BLM](https://media.distrelec.com/Web/Downloads/_t/ds/blm-series_eng_tds.pdf) |
| FerriteBead | 0805 | 2 × 1.25 | 2 | [Murata BLM](https://media.distrelec.com/Web/Downloads/_t/ds/blm-series_eng_tds.pdf) |
| FerriteBead | 1206 | 3.2 × 1.6 | 2 | [Murata BLM](https://media.distrelec.com/Web/Downloads/_t/ds/blm-series_eng_tds.pdf) |
| FerriteBead | 1806 | 4.5 × 1.6 | 2 | [Murata BLM](https://media.distrelec.com/Web/Downloads/_t/ds/blm-series_eng_tds.pdf) |
| Varistor | 0402 | 1 × 0.5 | 2 | [Littelfuse MLA](https://www.littelfuse.com/assetdocs/littelfuse-varistor-mla-datasheet?assetguid=7092c93f-7453-48dd-8345-d10368b54a20) |
| Varistor | 0603 | 1.6 × 0.8 | 2 | [Littelfuse MLA](https://www.littelfuse.com/assetdocs/littelfuse-varistor-mla-datasheet?assetguid=7092c93f-7453-48dd-8345-d10368b54a20) |
| Varistor | 0805 | 2 × 1.25 | 2 | [Littelfuse MLA](https://www.littelfuse.com/assetdocs/littelfuse-varistor-mla-datasheet?assetguid=7092c93f-7453-48dd-8345-d10368b54a20) |
| Varistor | 1206 | 3.2 × 1.6 | 2 | [Littelfuse MLA](https://www.littelfuse.com/assetdocs/littelfuse-varistor-mla-datasheet?assetguid=7092c93f-7453-48dd-8345-d10368b54a20) |
| Varistor | 1210 | 3.2 × 2.5 | 2 | [Littelfuse MLA](https://www.littelfuse.com/assetdocs/littelfuse-varistor-mla-datasheet?assetguid=7092c93f-7453-48dd-8345-d10368b54a20) |
| Fuse | 0805 | 2 × 1.25 | 2 | [Bourns MF-PSMF, p. 2](https://www.bourns.com/docs/Product-Datasheets/mfpsmf.pdf#page=2) |
| Fuse | 1206 | 3.2 × 1.6 | 2 | [Littelfuse 1206L](https://www.littelfuse.com/assetdocs/resettable-ptcs-1206l-datasheet?assetguid=2b6a1515-d4ee-4c83-8bd4-152b4901b8f5) |
| Fuse | 1812 | 4.5 × 3.2 | 2 | [Littelfuse 1812L](https://www.littelfuse.com/assetdocs/resettable-ptcs-1812l-datasheet?assetguid=CA5C80CB-504E-4A8A-8E74-0107520A1717) |
| EsdSuppressor | 0402 | 1.04 × 0.51 | 2 | [Littelfuse PGB1](https://www.littelfuse.com/assetdocs/pulseguard-esd-suppressors-pgb1-datasheet?assetguid=8a337998-d54d-466b-be4e-dc5bcd1f9321) |
| EsdSuppressor | 0603 | 1.66 × 0.84 | 2 | [Littelfuse PGB1](https://www.littelfuse.com/assetdocs/pulseguard-esd-suppressors-pgb1-datasheet?assetguid=8a337998-d54d-466b-be4e-dc5bcd1f9321) |
| PolarisedCapacitor, TantalumCapacitor | 3216 | 3.2 × 1.6 | 2 | [Vishay TR3](https://www.vishay.com/docs/40080/tr3.pdf) |
| PolarisedCapacitor, TantalumCapacitor | 3528 | 3.5 × 2.8 | 2 | [Vishay TR3](https://www.vishay.com/docs/40080/tr3.pdf) |
| PolarisedCapacitor, TantalumCapacitor | 6032 | 6 × 3.2 | 2 | [Vishay TR3](https://www.vishay.com/docs/40080/tr3.pdf) |
| PolarisedCapacitor, TantalumCapacitor | 7343 | 7.3 × 4.3 | 2 | [Vishay TR3](https://www.vishay.com/docs/40080/tr3.pdf) |
| PolarisedCapacitor, TantalumCapacitor | 7360 | 7.3 × 6 | 2 | [KEMET T491](https://content.kemet.com/datasheets/KEM_T2005_T491.pdf) |
| ElectrolyticCan | Ø 4 | 4.3 × 4.3 | 2 | [Nichicon UWT](https://www.nichicon.co.jp/english/series_items/catalog_pdf/e-uwt.pdf) |
| ElectrolyticCan | Ø 5 | 5.3 × 5.3 | 2 | [Nichicon UWT](https://www.nichicon.co.jp/english/series_items/catalog_pdf/e-uwt.pdf) |
| ElectrolyticCan | Ø 6.3 | 6.6 × 6.6 | 2 | [Nichicon UWT](https://www.nichicon.co.jp/english/series_items/catalog_pdf/e-uwt.pdf) |
| ElectrolyticCan | Ø 8 | 8.3 × 8.3 | 2 | [Nichicon UWT](https://www.nichicon.co.jp/english/series_items/catalog_pdf/e-uwt.pdf) |
| ElectrolyticCan | Ø 10 | 10.3 × 10.3 | 2 | [Nichicon UWT](https://www.nichicon.co.jp/english/series_items/catalog_pdf/e-uwt.pdf) |
| ElectrolyticCan | Ø 12.5 | 13.5 × 13.5 | 2 | [Panasonic surface mount cans](https://industrial.panasonic.com/cdbs/www-data/pdf/RDE0000/ABA0000C1242.pdf) |
| ElectrolyticCan | Ø 16 | 17 × 17 | 2 | [Panasonic surface mount cans](https://industrial.panasonic.com/cdbs/www-data/pdf/RDE0000/ABA0000C1242.pdf) |
| ElectrolyticCan | Ø 18 | 19 × 19 | 2 | [Panasonic surface mount cans](https://industrial.panasonic.com/cdbs/www-data/pdf/RDE0000/ABA0000C1242.pdf) |
| ResistorArray | 2 × 0402 | 1 × 1 | 4 | [Panasonic EXB](https://industrial.panasonic.com/cdbs/www-data/pdf/AOC0000/AOC0000C14.pdf) |
| ResistorArray | 4 × 0402 | 2 × 1 | 8 | [Panasonic EXB](https://industrial.panasonic.com/cdbs/www-data/pdf/AOC0000/AOC0000C14.pdf) |
| ResistorArray | 2 × 0603 | 1.6 × 1.6 | 4 | [Panasonic EXB](https://industrial.panasonic.com/cdbs/www-data/pdf/AOC0000/AOC0000C14.pdf) |
| ResistorArray | 4 × 0603 | 3.2 × 1.6 | 8 | [Panasonic EXB](https://industrial.panasonic.com/cdbs/www-data/pdf/AOC0000/AOC0000C14.pdf) |
| Inductor | 0402 | 1 × 0.5 | 2 | [TDK MLF](https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/2265/MLF_Series_Rev_Feb2014.pdf) |
| Inductor | 0603 | 1.6 × 0.8 | 2 | [TDK MLF](https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/2265/MLF_Series_Rev_Feb2014.pdf) |
| Inductor | 0805 | 2 × 1.25 | 2 | [TDK MLF](https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/2265/MLF_Series_Rev_Feb2014.pdf) |
| Inductor | 2016 | 2 × 1.6 | 2 | [Taiyo Yuden NR](https://www.100y.com.tw/pdf_file/49-NR3015.pdf) |
| Inductor | 2520 | 2.5 × 2 | 2 | [Taiyo Yuden NR](https://www.100y.com.tw/pdf_file/49-NR3015.pdf) |
| Inductor | 3 × 3 | 3 × 3 | 2 | [Murata LQH3NPN](https://media.onzuu.com/static/datasheets/murata-electronics-lqh3npn680mgrl.pdf) |
| Inductor | 4 × 4 | 4 × 4 | 2 | [Taiyo Yuden NR](https://www.100y.com.tw/pdf_file/49-NR3015.pdf) |
| Inductor | 5 × 5 | 5 × 5 | 2 | [Taiyo Yuden NR](https://www.100y.com.tw/pdf_file/49-NR3015.pdf) |
| Inductor | 6 × 6 | 6 × 6 | 2 | [Taiyo Yuden NR](https://www.100y.com.tw/pdf_file/49-NR3015.pdf) |
| Inductor | 2525 | 6.86 × 6.47 | 2 | [Vishay IHLP-2525CZ-01](https://www.vishay.com/docs/34104/ihlp-2525cz-01.pdf) |
| Inductor | 8 × 8 | 8 × 8 | 2 | [Taiyo Yuden NR](https://www.100y.com.tw/pdf_file/49-NR3015.pdf) |
| Inductor | 10 × 10 | 10 × 10 | 2 | [Coremaster NR](https://www.coremaster.com.tw/Templates/att/SHIELDED%20SMD%20POWER%20INDUCTORS%20%20NR%20TYPE.pdf?lng=en) |
| Transformer | KMS-1102NL | 12.7 × 9.4 | 16 | [USAKRO KMS-1102NL](https://web-static.partgenie.ai/component/docs/1ceb46aef6e6755e88f0fab426c69c7a_2312221754_USAKRO-KMS-1102NL_C19725172.pdf) |
| Transformer | HX1198NL | 12.7 × 9.65 | 16 | [Pulse HX1198NL](https://productfinder.pulseeng.com/doc_type/WEB301/doc_num/HX1198NL-01/doc_part/HX1198NL.pdf) |
| ChipDiode | SOD-523 | 1.6 × 0.8 | 2 | [Vishay diode packages](https://www.vishay.com/docs/80128/package_information.pdf) |
| ChipDiode | SOD-323 | 2.5 × 1.25 | 2 | [Nexperia SOD323](https://assets.nexperia.com/documents/package-information/SOD323.pdf) |
| ChipDiode | 1206 | 3.2 × 1.5 | 2 | [Bourns CD1206](https://www.bourns.com/docs/technical-documents/obsolete-parts/cd1206_s01575_obsolete.pdf) |
| ChipDiode | MiniMELF | 3.5 × 1.5 | 2 | [Vishay diode packages](https://www.vishay.com/docs/80128/package_information.pdf) |
| ChipDiode | SOD-123F | 3.5 × 1.6 | 2 | [Nexperia SOD123F](https://assets.nexperia.com/documents/package-information/SOD123F.pdf) |
| ChipDiode | SOD-123 | 3.7 × 1.6 | 2 | [Vishay diode packages](https://www.vishay.com/docs/80128/package_information.pdf) |
| ChipDiode | MELF | 5 × 2.5 | 2 | [Vishay diode packages](https://www.vishay.com/docs/80128/package_information.pdf) |
| ChipDiode | SMA | 5.1 × 2.6 | 2 | [Diodes SMA](https://www.diodes.com/assets/Package-Files/SMA.pdf) |
| ChipDiode | SMB | 5.3 × 3.6 | 2 | [Diodes SMB](https://www.diodes.com/assets/Package-Files/SMB.pdf) |
| ChipDiode | SMC | 7.9 × 5.9 | 2 | [Diodes SMC](https://www.diodes.com/assets/Package-Files/SMC.pdf) |
| Transistor | SC-75 | 1.6 × 1.6 | 3 | [onsemi MMBT3906T](https://www.onsemi.com/pdf/datasheet/mmbt3906tt1-d.pdf) |
| Transistor | SOT-323 | 2 × 2.1 | 3 | [Nexperia SOT323](https://assets.nexperia.com/documents/package-information/SOT323.pdf) |
| Transistor | SC-88 | 2 × 2.1 | 6 | [onsemi NTJD4152P](https://www.onsemi.com/pdf/datasheet/ntjd4152p-d.pdf) |
| Transistor | SOT-23 | 2.9 × 2.4 | 3 | [onsemi NTR4101P](https://www.onsemi.com/pdf/datasheet/ntr4101p-d.pdf) |
| Transistor | SOT-23-6 | 2.9 × 2.8 | 6 | [ST USBLC6-2](https://www.st.com/resource/en/datasheet/usblc6-2.pdf) |
| Accelerometer | LGA-14 | 3 × 5 | 14 | [ST LIS302DL](https://www.st.com/resource/en/datasheet/lis302dl.pdf) |
| Crystal | 1610 | 1.6 × 1 | 2 | [NDK catalogue](https://www.ndk.com/en/products/upload/lineup/pdf/2026NDK_PRODUCTCATALOG_e.pdf) |
| Crystal | 2012 | 2 × 1.2 | 2 | [NDK catalogue](https://www.ndk.com/en/products/upload/lineup/pdf/2026NDK_PRODUCTCATALOG_e.pdf) |
| Crystal | 2016 | 2 × 1.6 | 2 | [Abracon ABM11](https://abracon.com/Resonators/ABM11.pdf) |
| Crystal | 3213 | 3.2 × 1.3 | 3 | [Murata CSTNE](https://cdn.sparkfun.com/assets/1/a/1/2/f/SPEC-CSTNE16M0V530000R0_resonator_COM-27917.pdf) |
| Crystal | 3215 | 3.2 × 1.5 | 2 | [NDK catalogue](https://www.ndk.com/en/products/upload/lineup/pdf/2026NDK_PRODUCTCATALOG_e.pdf) |
| Crystal | 3225 | 3.2 × 2.5 | 2 | [NDK NX3225GD](https://www.ndk.com/cn/products/upload/lineup/pdf/NDKX03-00009_en.pdf) |
| Crystal | 4520 | 4.5 × 2 | 3 | [Murata CERALOCK](https://datasheet.octopart.com/CSTCE16M0V53-R0-Murata-datasheet-13536434.pdf) |
| Crystal | 2 × 6 | 6 × 2 | 2 | [KDS DT](https://ftp.kds.info/products/DT_en.pdf) |
| Crystal | 5032 | 5 × 3.2 | 2 | [Abracon ABM3](https://abracon.com/Resonators/abm3.pdf) |
| Crystal | 6035 | 6 × 3.5 | 2 | [Abracon ABM7](https://abracon.com/Resonators/abm7.pdf) |
| Crystal | 8038 | 8 × 3.8 | 2 | [Abracon ABS25](https://abracon.com/Resonators/ABS25.pdf) |
| Crystal | 3 × 8 | 8 × 3 | 2 | [KDS DT](https://ftp.kds.info/products/DT_en.pdf) |
| Crystal | HC-49/US | 10.9 × 4.65 | 2 | [Binarytech HC-49](https://binarytech-dz.com/wp-content/uploads/2020/04/crystal-quartz-HC-49S-Datasheet.pdf) |
| Crystal | HC-49/US-SMD | 13 × 4.7 | 2 | [Binarytech HC-49](https://binarytech-dz.com/wp-content/uploads/2020/04/crystal-quartz-HC-49S-Datasheet.pdf) |
| IcPackage | Flip-Chip-11 | 1.44 × 1.94 | 11 | [ST EMIF02-USB03F2](https://www.st.com/resource/en/datasheet/emif02-usb03f2.pdf) |
| IcPackage | SC-70-5 | 2 × 2.1 | 5 | [TI LMV358](https://www.ti.com/lit/ds/symlink/lmv358.pdf) |
| IcPackage | SC-88 | 2 × 2.1 | 6 | [onsemi NTJD4152P](https://www.onsemi.com/pdf/datasheet/ntjd4152p-d.pdf) |
| IcPackage | XSON-8 | 2 × 3 | 8 | [Winbond W25Q32RV brief, p. 2](https://www.winbond.com/productResource-files/Winbond%20W25Q-RV%20Series%20Flash%20Memories_202503.pdf#page=2) |
| IcPackage | WDFN-10 | 2.5 × 2.5 | 10 | [Richtek RT6150B, p. 13](https://www.richtek.com/assets/product_file/RT6150A=RT6150B/DS6150AB-06.pdf#page=13) |
| IcPackage | WDFN-14 | 4 × 3 | 14 | [Richtek RT6154A/B, p. 18](https://www.richtek.com/content/dam/richtek/data/en/resources/product-specifications/rt61/rt6154a-rt6154b/product-data-sheets/pdf/DS6154AB-05.pdf#page=18) |
| IcPackage | SOT-23 | 2.9 × 2.4 | 3 | [onsemi NTR4101P](https://www.onsemi.com/pdf/datasheet/ntr4101p-d.pdf) |
| IcPackage | SOT-23-5 | 2.9 × 2.8 | 5 | [TI LP2985](https://www.ti.com/lit/ds/symlink/lp2985.pdf) |
| IcPackage | SOT-23-6 | 2.9 × 2.8 | 6 | [ST USBLC6-2](https://www.st.com/resource/en/datasheet/usblc6-2.pdf) |
| IcPackage | DFN-6 | 3 × 3 | 6 | [ST LD39050](https://www.st.com/resource/en/datasheet/ld39050.pdf) |
| IcPackage | VSSOP-8 | 3 × 4.9 | 8 | [TI LMV358](https://www.ti.com/lit/ds/symlink/lmv358.pdf) |
| IcPackage | QFN-24 | 4 × 4 | 24 | [Microchip LAN8742A](https://ww1.microchip.com/downloads/en/DeviceDoc/DS_LAN8742_00001989A.pdf) |
| IcPackage | TSSOP-8 | 3 × 6.4 | 8 | [TI LM358](https://www.ti.com/lit/ds/symlink/lm358.pdf) |
| IcPackage | QFN-28 | 5 × 5 | 28 | [Silicon Labs CP2102](https://www.silabs.com/documents/public/data-sheets/CP2102-9.pdf) |
| IcPackage | QFN-32 | 5 × 5 | 32 | [Microchip ATmega328P](https://ww1.microchip.com/downloads/en/DeviceDoc/ATmega48A-PA-88A-PA-168A-PA-328-P-DS-DS40002061B.pdf) |
| IcPackage | SOIC-8 | 4.9 × 6 | 8 | [TI LM358](https://www.ti.com/lit/ds/symlink/lm358.pdf) |
| IcPackage | SOIC-8 208 mil | 5.28 × 7.9 | 8 | [Winbond W25Q32FV, §10.1, p. 87](https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/1775/W25Q32FV.pdf#page=88) |
| IcPackage | TSSOP-14 | 5 × 6.4 | 14 | [TI LMV358](https://www.ti.com/lit/ds/symlink/lmv358.pdf) |
| IcPackage | TSSOP-16 | 5 × 6.4 | 16 | [TI SN74HC595](https://www.ti.com/lit/ds/symlink/sn74hc595.pdf) |
| IcPackage | QFN-40 | 6 × 6 | 40 | [Cirrus CS43L22](https://statics.cirrus.com/pubs/proDatasheet/CS43L22_F2.pdf) |
| IcPackage | QFN-40 5 × 5 | 5 × 5 | 40 | [Bouffalo Lab BL616, table 8.1, p. 78](https://aithinker-static.oss-cn-shenzhen.aliyuncs.com/docs/Public%20Document%20Center/WiFi/ai_m61/ChipManual/bl616_bl618_ds_en_2.5_open_.pdf#page=78) |
| IcPackage | TSSOP-20 | 6.5 × 6.4 | 20 | [TI TXB0108](https://www.ti.com/lit/ds/symlink/txb0108.pdf) |
| IcPackage | SOT-223 | 6.5 × 7 | 3 | [ST LD1117](https://www.st.com/resource/en/datasheet/ld1117.pdf) |
| IcPackage | SSOP-16 | 6.2 × 7.8 | 16 | [TI SN74HC595](https://www.ti.com/lit/ds/symlink/sn74hc595.pdf) |
| IcPackage | UFQFPN-48 | 7 × 7 | 48 | [ST STM32F411CE](https://www.st.com/resource/en/datasheet/stm32f411ce.pdf) |
| IcPackage | QFN-60 | 7 × 7 | 60 | [Raspberry Pi RP2350, §14.1, p. 1324](https://datasheets.raspberrypi.com/rp2350/rp2350-datasheet.pdf#page=1325) |
| IcPackage | SOIC-14 | 8.65 × 6 | 14 | [TI LMV358](https://www.ti.com/lit/ds/symlink/lmv358.pdf) |
| IcPackage | SOIC-16 | 9.9 × 6 | 16 | [TI SN74HC595](https://www.ti.com/lit/ds/symlink/sn74hc595.pdf) |
| IcPackage | DPAK | 6.54 × 9.91 | 3 | [onsemi MC33269](https://www.onsemi.com/pdf/datasheet/mc33269-d.pdf) |
| IcPackage | SSOP-28 | 10.2 × 7.8 | 28 | [Microchip ENC28J60](https://ww1.microchip.com/downloads/en/DeviceDoc/39662e.pdf) |
| IcPackage | Pico 2 W radio | 12.16 × 10.37 | 63 | [Raspberry Pi Pico 2 W, figure 12, p. 20](https://datasheets.raspberrypi.com/picow/pico-2-w-datasheet.pdf#page=21) |
| IcPackage | TQFP-32 | 9 × 9 | 32 | [Microchip ATmega328P](https://ww1.microchip.com/downloads/en/DeviceDoc/ATmega48A-PA-88A-PA-168A-PA-328-P-DS-DS40002061B.pdf) |
| IcPackage | LQFP-48 | 9 × 9 | 48 | [ST STM32F103C8](https://www.st.com/resource/en/datasheet/stm32f103c8.pdf) |
| IcPackage | SOIC-16W | 10.3 × 10.3 | 16 | [TI SN74HC595](https://www.ti.com/lit/ds/symlink/sn74hc595.pdf) |
| IcPackage | SOIC-28W | 17.9 × 10.3 | 28 | [WCH common package dimensions V4.0, p. 22](https://www.wch-ic.com/download/file?id=34) |
| IcPackage | LQFP-64 | 12 × 12 | 64 | [ST STM32F746](https://www.st.com/resource/en/datasheet/dm00037051.pdf) |
| IcPackage | DIP-28 | 34.67 × 7.24 | 28 | [Microchip ATmega328P](https://ww1.microchip.com/downloads/en/DeviceDoc/ATmega48A-PA-88A-PA-168A-PA-328-P-DS-DS40002061B.pdf) |
| IcPackage | LQFP-100 | 16 × 16 | 100 | [ST STM32F746](https://www.st.com/resource/en/datasheet/dm00037051.pdf) |
| IcPackage | LQFP-144 | 22 × 22 | 144 | [ST STM32F746](https://www.st.com/resource/en/datasheet/dm00037051.pdf) |
| IcPackage | LQFP-176 | 26 × 26 | 176 | [ST STM32F746](https://www.st.com/resource/en/datasheet/dm00037051.pdf) |
| IcPackage | LQFP-208 | 30 × 30 | 208 | [ST STM32F429ZI](https://www.st.com/resource/en/datasheet/stm32f429zi.pdf) |
| PushButton | 4 × 2.5 | 4 × 2.5 | 2 | [Omron B3U](https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3u.pdf) |
| PushButton | 4.5 × 3.6 | 4.5 × 3.6 | 2 | D1 mini V3.1.0 front and rear photos, 1.1 mm actuator on the [Alps Alpine SKSL, drawing 1, p. 58](https://tech.alpsalpine.com/assets/catalog/product-catalog-ta-02.en.pdf#page=58) |
| PushButton | 4.2 × 2.8 | 4.2 × 2.8 | 4, 5 | [C&K KMR2](https://www.tti.com/content/dam/ttiinc/manufacturers/c-k-components/doc/ck-kmr2-microminiature-smt-tactile-switches-datasheet-specifications.pdf) |
| PushButton | 4.2 × 3.2 | 4.2 × 3.2 | 4 | [C&K PTS810](https://www.littelfuse.com/assetdocs/littelfuse-ck-tactile-pts810-series-datasheet?assetguid=f1e4bc97-66e9-4beb-99c6-eaef0bd3bff4) |
| PushButton | 4.5 × 4.5 | 4.5 × 4.5 | 4 | [Hua-Jie TSX-S](https://www.hua-jie.com/en/products/47) |
| PushButton | 6 × 3.5 | 6 × 3.5 | 2 | [C&K PTS636](https://www.littelfuse.com/assetdocs/littelfuse-ck-tactile-pts636-series-datasheet?assetguid=8a16fd39-1f87-4545-ab06-9e057a0fe304) |
| PushButton | 5.2 × 5.2 | 5.2 × 5.2 | 4 | [Alps SKQG](https://www.farnell.com/datasheets/78970.pdf) |
| PushButton | 6 × 6 | 6 × 6 | 2, 4, 5 | [Omron B3F](https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf) |
| PushButton | 12 × 12 | 12 × 12 | 4, 5 | [Omron B3F](https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf) |
| SlideSwitch | DPDT | 9 × 3.6 | 6 | [C&K JS](https://media.distrelec.com/Web/Downloads/_t/ds/js_eng_tds.pdf) |
| SlideSwitch | DP3T | 13 × 3.6 | 8 | [C&K JS](https://media.distrelec.com/Web/Downloads/_t/ds/js_eng_tds.pdf) |
| SmdLed | 0402 | 0.5 × 1 | 2 | [Lite-On LTST-C281](https://optoelectronics.liteon.com/upload/download/DS22-2008-0170/LTST-C281KGKT.PDF) |
| SmdLed | 0603 | 0.8 × 1.6 | 2 | [Lite-On LTST-C190](https://optoelectronics.liteon.com/upload/download/DS22-2000-207/LTST-C190KGKT.PDF) |
| SmdLed | 0805 | 1.25 × 2 | 2 | [Everlight 17-21](https://everlightamericas.com/datasheets/17-21-GPC-AK0M1B-4T.pdf) |
| SmdLed | 1206 | 1.6 × 3.2 | 2 | [Kingbright SMD LEDs](https://admin.egelectronics.com/wp-content/uploads/2025/02/Kingbright_SMD_LED_datasheet.pdf) |
| SmdLed | PLCC-2 | 2.8 × 3.5 | 2 | [Kingbright AA3528](https://www.kingbrightusa.com/KCpack.asp?page=1&txtPack=AA3528) |
| BicolourLed | 0603 | 0.8 × 1.6 | 4 | [Kingbright APHB1608](http://www.kingbrightusa.com/images/catalog/spec/aphb1608qbdcgkc.pdf) |
| BicolourLed | 0606 | 1.5 × 1.6 | 4 | [Lite-On LTST-C195](https://optoelectronics.liteon.com/en-global/led/index/Detail/443) |
| BicolourLed | PLCC-4 | 2.8 × 3.5 | 4 | [Broadcom HSMF-A2xx](https://docs.broadcom.com/doc/HSMF-A2xx-xxxxx-Bicolor-LED-PLCC-4-SMT-LED-DS) |
| AddressableLed | 3535 | 3.46 × 3.46 | 4 | [Worldsemi WS2812B-Mini](https://www.peace-corp.co.jp/data/WS2812B-Mini-V3_V3.0_EN.pdf) |
| AddressableLed | 5050 | 5 × 5 | 4 | [Worldsemi WS2812B](http://www.world-semi.com/web/userfiles/productfile/WS2812B_V5WDatasheet_V6.1_EN.pdf) |
| DisplayPanel | 0.91" OLED | 30 × 11.5 | none | [Univision UG-2832HSWEG02](https://cdn-shop.adafruit.com/datasheets/UG-2832HSWEG02.pdf) |
| DisplayPanel | 0.96" OLED | 26.7 × 19.26 | none | [Univision UG-2864HSWEG01](https://cdn-shop.adafruit.com/datasheets/UG-2864HSWEG01.pdf) |
| DisplayPanel | 16 × 2 LCD | 71.2 × 25.2 | none | [Vishay LCD-016M002B](https://www.vishay.com/docs/37217/016m002b.pdf) |
| DisplayPanel | 7" TFT | 164.9 × 100 | none | [Riverdi RVT70HSUNWN00](https://download.riverdi.com/RVT70HSUNWN00/DS_RVT70HSUNWN00_Rev.1.0.pdf) |
| UltrasonicTransducer | Ø 10 | 9.7 × 9.7 | 2 | [Pro-Wave open types](http://www.prowave.com.tw/english/products/ut/open.htm) |
| UltrasonicTransducer | Ø 13 | 12.7 × 12.7 | 2 | [Pro-Wave open types](http://www.prowave.com.tw/english/products/ut/open.htm) |
| UltrasonicTransducer | Ø 16 | 16.2 × 16.2 | 2 | [Pro-Wave open types](http://www.prowave.com.tw/english/products/ut/open.htm) |
| UltrasonicTransducer | Ø 18 | 18.2 × 18.2 | 2 | [Pro-Wave open types](http://www.prowave.com.tw/english/products/ut/open.htm) |
| UltrasonicTransducer | Ø 24 | 24 × 24 | 2 | [Pro-Wave open types](http://www.prowave.com.tw/english/products/ut/open.htm) |
| GasSensor | Ø 9.4 | 9.4 × 9.4 | 3 | [Winsen MQ316](https://www.winsen-sensor.com/product/mq316.html) |
| GasSensor | Ø 16 | 16 × 16 | 6 | [Winsen MQ131-L](https://www.winsen-sensor.com/product/mq131-l.html) |
| GasSensor | Ø 16.7 | 16.7 × 16.7 | 6 | [Winsen MQ-7B](https://www.winsen-sensor.com/product/mq-7b.html) |
| GasSensor | Ø 19 | 19 × 19 | 6 | [Winsen MQ-2](https://www.winsen-sensor.com/product/mq-2.html) |
| Trimmer | PVZ3A | 3.1 × 3.6 | 3 | [Murata PVZ3](https://media.digikey.com/pdf/Data%20Sheets/Murata%20PDFs/PVZ3%20Trimpot.pdf) |
| Trimmer | TC33X | 3 × 3.8 | 3 | [Bourns TC33](https://www.bourns.com/docs/product-datasheets/tc33.pdf) |
| PushEncoder | EC11E | 11.7 × 12 | 5 | [Alps EC11E](https://d2sni0x5a02us0.cloudfront.net/assets/catalog/product-catalog-ec-all.en.pdf) |
| Membrane | 27899 | 69 × 76 | 8 | [Parallax 27899](https://web.archive.org/web/20200716041601/https://www.parallax.com/sites/default/files/downloads/27899-4x4-Matrix-Membrane-Keypad-v1.2.pdf) |
| Membrane | MP013547 | 95 × 100 | 8 | [Farnell MP013547](https://www.farnell.com/datasheets/4073535.pdf) |
| InstrumentCase | TOL-18627 | 54.7 × 27.4 | none | [SparkFun TOL-18627](https://www.sparkfun.com/usb-logic-analyzer-24mhz-8-channel.html) |
| SealedProbe | JSN-SR04T | 25 × 25 | none | [JSN-SR04T manual](https://make.net.za/wp-content/datasheets/JSN-SR04T-V3.3%20Datasheet%20-%20Translated.pdf) |
