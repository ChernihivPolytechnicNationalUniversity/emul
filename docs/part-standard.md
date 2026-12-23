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
| [PCB](pcb.md) | Outline, dimensions, corner radius, individual openings, coordinates, dimensions and angles | Board editor owns its list and guides. Selection is a separate example. |
| [BoardText, BoardLine, BoardLogo](silkscreen.md) | Independent position, angle, size, visibility and zoom. Text and plate, length and thickness, or SVG and height | The mask clips ink. No hit regions, pins or handlers. Pictures keep their aspect ratio. |
| [Pin](pin.md) | Electrical role, socket or lead, two lines, side, connection, wire palette, zoom | Contact type and Connection are native Controls. Contact diameter and typography follow the field. |
| [PinHeader](pin-header.md) | Bank geometry, group and row names, bracket, numbering, table, box side, orientation, pitch and zoom | Pin assignment follows the selected bank. Selecting a pin reveals its signal. Contacts use Pin. |
| [SlideSwitch](slide-switch.md) | Dimensions, six or eight leads, orientation, mirror, initial position, label and view | Hold the selected position after release. Rotation and mirroring move the axis with the case. |
| [SolderBridge](solder-bridge.md) | Two or three pads, dimensions, angle, mirror, initial joint, label and view | Two pads open or close. Three pads share a centre. |
| [ZeroOhmLink and ZeroOhmSelector](zero-ohm.md) | Dimensions, angle, initial chip, marking, label and view. Mirror the selector | Remove the two-pad chip or move the three-pad chip. Keep the zero on the chip. |
| [ChipResistor, ChipCapacitor, FerriteBead, Inductor, Fuse, EsdSuppressor and Varistor](mounted-parts.md) | Package or custom dimensions, finish, orientation, print, label and detail | Both ends are alike, so there is no mirror. No mechanical action. ChipResistor with a zero stays fixed. |
| [PolarisedCapacitor, TantalumCapacitor, ElectrolyticCan and ChipDiode](mounted-parts.md#references) | Same surface controls and mirror. One diameter for ElectrolyticCan. | The first two mark the positive end, the can marks the negative end and the diode marks the cathode. Keep the band independent of the print switch. |
| [ResistorArray, Transistor and Transformer](mounted-parts.md#authoring) | Size, finish, orientation, mirror, inscriptions and view. Array and transistor also select pins. | Array 4 or 8, transistor 3 or 6, transformer fixed at 16. |
| [Accelerometer](mounted-parts.md#references) | Size, finish, orientation, mirror, inscriptions and view | Discovery U5 has fourteen contacts. Keep the orientation dot visible at full detail. |
| [Crystal](mounted-parts.md) | Housing, size, finish, orientation, mirror, print, label and detail | The housing fixes the seam and contact layout. |
| [IcPackage](ic-package.md) | Package, pins, case size and colour, orientation, mirror, two-line print, label and view | Preserve the physical count. Draw up to 16 marks per edge in Four sides. Projected spacing controls detail. Keep IcSymbol in Symbols. |
| [Jumper](jumper.md) | Pattern, pitch, orientation, mirror, fitted caps, one exposed contact, post labels, external caption and view | Toggle valid pairs. Exclusive choices displace a cap. Independent columns retain theirs. |
| [USB](../src/schematic/usb-connectors.ts) and [DC](../src/schematic/dc-jack.ts) | Kind, edge, cable, zoom, USB marking and serial pins | Socket and plug dimensions follow the selected kind. The DC choice is the 5.5 or 3.5 mm barrel. The 2.1 and 2.5 mm bores look the same from above. Plug and unplug in place. |
| [TemporaryRibbon](board-assembly.md#board-details) | Quarter turns and the board viewer’s 5–600% zoom | Only Open746I-C P15 uses this temporary component with 40 Pin contacts. The board fixes their order and signal assignments. Selection is local to the preview. |
| [PushButton](push-button.md) | Case, mount, leads, orientation, cap geometry and colour, held override, movable print, fixed caption and view | The cap fits the case. A momentary press ends on release, cancellation or focus loss. |
| [Joystick](joystick.md) | Starting contact, cap, hit radius, rotation, arrows, names, label size and placement, view | Four directions and centre. Screen directions follow rotation. Traces, bounce settings and board routing belong to examples. |
| [Soon](soon.md) | Area, rotation, name, blur colour, view and optional shapes | The shape editor owns the list, endpoints and individual shades. Blur the drawing once within the footprint. Keep the badge and name sharp. The marker has no contacts or interaction. Preview only. |
| [BicolourLed](bicolour-led.md) | Two emitter switches, currents, voltages and colours, package dimensions, angle, caption and view | The common lens combines both levels. Manual brightness and ST-LINK states have separate examples. |
| [AddressableLed](addressable-led.md) | Red, green and blue shares, package, angle, mirror, caption and view | The package fixes the body, lens and contacts. The live colour is a value, written without a render. |
| [DisplayPanel](display-panel.md) | Panel, sample picture, angle, caption and view | The panel fixes the body, window and active area. No mirror, because a picture never reflects. |
| [UltrasonicTransducer](ultrasonic-transducer.md) | Can diameter, angle, caption and view | The can is round, so there is no mirror. The angle turns the mesh. |
| [Trimmer](trimmer.md) | Package, wiper position, angle, caption and view | The package fixes the body, slot and travel. Turning ends at the stops. |
| [PushEncoder](push-encoder.md) | Shaft, detents, starting detent, held override, angle, caption and view | The body is fixed. Turning is endless and works while the switch is held. The press ends on release, cancellation or focus loss. |
| [MembraneKey](membrane-keypad.md) | Dimensions, legend, held override, angle, caption and view | A momentary press, as on PushButton. The legend turns with the key. |
| [Membrane](membrane-keypad.md) | Package, cable length, angle, caption and view | The package fixes the sheet. The cable carries eight contacts on the field pitch. |
| [SealedProbe](sealed-probe.md) | Visible cable, angle, caption and view | The flange and body are fixed. The probe is round, so there is no mirror. |
| [InstrumentCase](instrument-case.md) | Dimensions, print, angle, caption and view | The label plate follows the case. The header is a separate PinHeader. |
| [FfcTail](ffc-tail.md) | Cable length, angle, caption and view | Forty conductors and the contact plate are fixed. Contacts are a separate PinHeader. |
| [SmdLed](../src/schematic/smd-led.ts) | Current, forward voltage, on/off, emission palette, length, angle, caption and view | Current drives the light. Manual brightness is a separate example. |

Use [Args](https://storybook.js.org/docs/writing-stories/args) for serialisable settings. Give each one a default, type, effect, group, unit and bounds or closed choices where applicable. Express dependencies with [conditional controls](https://storybook.js.org/docs/essentials/controls). A visibility switch preserves hidden settings. Distinguish an initial condition from a live action. A control labelled as an initial value resets its own state when edited. Other edits preserve the current state. Reset restores both controls and local interaction state. Check the value on the drawing after editing, clearing, changing groups, resetting and editing again.

Use the [field palette](../src/index.css), [wire colours](../src/schematic/wire-colors.ts) and [emission colours](../src/schematic/smd-led.ts). Offer a choice only for a role with evidence. Neutral surface and outline tokens stay fixed. The physical arrangement and circuit are separate from zoom, comparison and simulated traces. In an assembly, fit each label once in drawing coordinates. Vary visibility with the detail level and keep the visible label anchored to its component. Check the projected size and position throughout a zoom cycle.

### Shared vocabulary

A parameter that means the same thing has the same name, input, range and step on every page. The [vocabulary](../tests/storybook/parameters.ts) lists them and the [test](../tests/storybook/parameters.test.ts) refuses a deviation.

| Parameter | Control |
|---|---|
| Angle, Print angle and Label angle | A slider from −180° to 180° in steps of 1°. Board data keeps 0° to 359°. |
| Rotation | Quarter turns only, for connectors, boards and the joystick |
| Package | A case from the [size catalogue](board-standard.md), or Custom to enter the width and height |
| Mirror | Only on a part whose two ends differ |
| Detail | Auto, full, simple or silhouette |
| Label size, Gap and Along edge | 0.25 to 5 mm, 0 to 10 mm and −30 to 30 mm |

Every number names its unit and has limits and a step. A choice has at least two different options. A dependent control appears only when it has an effect. Its condition names a control that is always visible, because Docs and the manager resolve a chain of conditions differently. Every field a board layout may set has a control here. The page lists exactly the controls that exist. A [second test](../tests/storybook/controls.test.ts) changes every control and fails when the drawing stays the same or two options draw the same.

Defaults come from the existing field examples. New caption controls use the [shared label settings](../src/components/field/label-controls.ts) from the button and jumper. The joystick label gap uses the same clearance range. The connector preview keeps its existing 42 pixels per cell at 100% and uses the jumper preview’s 10–200% zoom range. The USB label follows [socket clearance](../src/schematic/usb-connectors.ts) automatically. Its position is fixed by the connector geometry. The three print pages inherit the [original sample’s placement ranges](../src/components/field/print-controls.ts). These are local editing conventions.

## One starting state

Docs and Canvas open the same Playground with one operable instance and no synthetic input, time-driven demonstration or focus change. Use [separate stories](storybook-presentation.md) for scale comparisons, the PCB opening editor and the Soon shape editor. Put variants, waveforms and device-specific wiring in named examples. The [GitLab button](https://design.gitlab.com/components/button/), [Carbon v10 live demo](https://v10.carbondesignsystem.com/components/button/code/) and [React Spectrum v3 button](https://react-spectrum.adobe.com/v3/Button.html) show a primary example separately from additional cases. The latter two are versioned precedents. The single-instance rule is a product decision.

[Storybook's Story block](https://storybook.js.org/docs/api/doc-blocks/doc-block-story) treats Docs autoplay separately. Exercise inputs in [interaction tests](https://storybook.js.org/docs/writing-tests/interaction-testing) and test the actual published pages too. Check both final state and transient input. A click followed by an undo still interrupts a person. The product rule is stricter than [WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide). Preserve [keyboard operation](https://www.w3.org/WAI/WCAG22/Understanding/keyboard), [pointer cancellation](https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation) and [alternatives to dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements).

## Focus on momentary controls

Mouse and touch operate PushButton and Joystick without a surrounding highlight, including after a keyboard press. The actuator or stick still moves. Keep focus on the control so a person can switch straight to the keyboard. Tab and keyboard operation highlight the existing case edge. The transparent hit target and the SVG viewport never get a frame. This applies in Docs, Playground and assembled examples.

The same rule applies to switches, links, sockets and interactive LED previews through [caseInput](../src/components/field/case-input.ts). A pin in a bank, on a ribbon or under a removable cap uses the same small ring as a single pin. Disable the browser outline for both focus modes on SVG controls. A pointer can focus an SVG group without matching `:focus-visible`, and the native outline scales with its coordinate system.

[W3C technique C45](https://www.w3.org/WAI/WCAG22/Techniques/css/C45) describes keyboard focus indication with `:focus-visible`. Chromium can retain that match when the same element receives a click after a key press. The input handlers record pointer use until the next key or blur. εmul uses the existing case, the foreground token and a [two-pixel non-scaling stroke](../src/index.css). The [browser tests](../tests/storybook/part-actions.test.ts) exercise both input orders in both themes.

## Admission

The [part policies](../src/schematic/part-library.ts) declare dependency names and owner status. Every component uses the same primary presentation. A candidate may have a page for review. Ordinary placements require explicit approval for the part and its dependencies. The separately tracked temporary P15 component is restricted to Open746I-C. The [component checks](board-assembly.md#component-boundary) verify every renderer against its placement. A missing part goes through this review first. A new part, parameter, model or example must fail the independent inventory until reviewed. A layout needs a separate inventory and source validation as described in [assembly publication](storybook.md#before-publishing-a-layout). Existing placed boards and modules retain their legacy definitions during this Storybook change. Approval of a page layout confers no approval of a physical design.
