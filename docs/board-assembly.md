# BoardAssembly

Open [BoardAssembly](http://localhost:6006/?path=/docs/field-assemblies-boardassembly--docs) to compare top faces. Choose a model in Playground or open a named example for a larger field. Click the substrate to select it. Move it with a drag, the arrow keys or the movement buttons. Use the wheel for zoom at the pointer, plus and minus for centre zoom, and 0 or Fit to return. Escape cancels a drag. A second Escape clears selection. Press R for a clockwise quarter turn or Shift+R for the other direction. The Rotation control in Docs and the buttons in examples use the same four orientations. Fit accounts for the angle, cables and the LCD tail. Turning a manually positioned board preserves its centre and scale.

The buttons, joystick, shunts, links, switches, cables and LED previews have local state. The preview uses the schematic defaults for the switches and cables. An LED click previews light. The joystick accepts four directions and a centre press. Its keys are the arrows and Space. No firmware runs here. No diagram, board definition or electrical connection is written back.

## Operating the board

Click, tap or use Space or Enter on a solder bridge, zero-ohm link or selector. The placement supplies the initial state when there is no switch in the schematic. On Nucleo-F429ZI, SB2–SB7 and SB12–SB13 start fitted. SB8–SB11 and SB14–SB17 start open. On Open746I-C, R9 starts empty and H6–H12 start on pads 2–3. JMP1 is a fixed chip resistor. Panning, rotating, changing detail and zooming keep the current choices. Changing the board resets them.

The closest neighbouring link limits the expansion of a hit target. The preview computes those distances once per layout. SB4–SB7 have only 1.5 mm between centres. An unconstrained 24 px target could cover several links at Fit.

Remove the cap to pick VBAT, VREF+ or a USART1 bridge contact on Open746I-C. Click the other post to refit the cap. Refitting clears the selection on the covered contact. A fine ring identifies the selected pin. Keyboard focus follows the case or pin. The board perimeter carries the board selection. Holes and break slots keep their normal rims.

## Working inventory

The [index](../src/schematic/boards/layouts.ts) maps every active board model to one front view. Each file lists the placed parts and the areas reserved for missing ones. Each layout adds a carrier PCB. Open746I-C also has a Core746I PCB. Its openings belong to the substrate.

| Layout | Models |
|---|---:|
| [Arduino Uno](../src/schematic/boards/arduino-uno.ts) | 1 |
| [Arduino Nano](../src/schematic/boards/arduino-nano.ts) | 1 |
| [WeAct Black Pill](../src/schematic/boards/weact-blackpill.ts) | 3 |
| [STM32F4 Discovery](../src/schematic/boards/stm32f4-discovery.ts) | 1 |
| [Nucleo-F429ZI](../src/schematic/boards/nucleo-f429zi.ts) | 1 |
| [Olimex STM32-H405](../src/schematic/boards/olimex-stm32-h405.ts) | 1 |
| [Netduino Plus 2](../src/schematic/boards/netduino-plus-2.ts) | 1 |
| [Open746I-C](../src/schematic/boards/open746i-c.ts) | 1 |

These coordinates describe the working grid. They include estimates, translated banks and extended outlines for readable labels. Use the original hardware drawings for fabrication. The [placement standard](board-standard.md) checks every layout. Hidden rear parts, empty sites and silk decorations outside the approved library are outside this view. Physical sources and visual contracts are recorded with the [PCB](pcb.md), [headers](pin-header.md), [controls](push-button.md), [packages](ic-package.md), [fixed devices](mounted-parts.md) and [reservations](soon.md).

## Focus and All parts

[Focus](../src/schematic/boards/focus.ts) starts enabled. The first visit computes reveal thresholds from the immutable layout and schematic model. Each background package has a 48 px neighbourhood centred on its own footprint at the candidate reveal scale. Its larger and equal neighbours contribute projected edge length. A load above 8.5% delays the reveal. Controls, headers, sockets, shunts and pending areas contribute a separate three-pixel clearance test. Pan, rotation and placement order leave the result unchanged.

A typical background part starts to appear at six pixels across its short side. ICs have a two-pixel threshold. Opacity increases smoothly with the projected size. At 25 px/mm every position is present. Identical electrolytic cans stay visible even in the smallest overview. The pair on Uno loses its lettering, bases and polarity bands together. The body remains at least 65% opaque. On Discovery, C33 appears between 35% and 40%. All parts bypasses background filtering. Both modes use the same family thresholds for controls, connectors and labels. Surface markings on passive parts need a projected font size of seven pixels.

Selecting a contact leaves its group at full contrast and reduces the contrast of distant groups by up to 24%. Escape clears the selection. Focus can enlarge an LED by up to half without moving its centre or touching the next one. These are local design choices. See the [complete model sweep](../tests/sim/board-focus.test.ts) and [browser round trips](../tests/storybook/board-assembly.test.ts).

## Zoom and lettering

The camera scales the drawing once. Contact lettering uses a fixed fraction of the pitch. The header fits long names to their own cells before projection. The headers switch between bare contacts and labelled strips at six screen pixels per pitch. The same decision controls both Uno ground legends, so the paired name stays horizontal and the individual one stays vertical. P15 uses the positions and type sizes from its ribbon artwork. Soon shows a clock until its fitted text reaches 11 px. LED captions follow the visible edge of the lens when Focus enlarges it.

The [browser tests](../tests/storybook/board-assembly.test.ts) transform each visible text anchor and font size back to board coordinates at 26 scales in both directions. These measurements catch changes inside a stationary device. On Uno the tests also sample actual lettering and marker spacing during wheel motion, in both themes. Crossing a label threshold may change visibility. Returning to a scale must restore the same labels and geometry.

## Working contours

The [PCB library](../src/schematic/boards/pcb-examples.ts) supplies the corner radii and shield steps to both mechanical profiles and assembled previews. [Working profiles](../src/schematic/boards/profile.ts) adapt the straight sections and openings to the pitch grid. Open746I-C retains 12.7 mm corners on a working outline of 187.96 × 139.7 mm. Its physical profile is 185 × 135 mm. Core746I retains its separate 57.5 × 83 mm profile. The Open name keeps its place on the photograph. It clears the plugged Micro-B cable and both lower headers. An unplugged cable may cover it, as on the real board. Nucleo has four breaks along the ST-LINK line. Both outer slots run through the edges.

The Black Pill V3.1 board drawing (BS31) puts the two banks 15.2 mm apart. The working layout uses six pitches (15.24 mm), labels on the outer faces, and the SWD pads near the end of the rows. The physical outline is 52.81 × 20.78 mm. The working outline is 55.88 × 25.4 mm to keep names inside the edge. Nano and Nucleo use 25.4 and 86.36 mm of working width respectively. The physical dimensions remain available in PCB with Show assembly cleared.

## Shared previews and performance

The [PCB layouts](http://localhost:6006/?path=/story/field-boards-pcb--boards), BoardLine, Pin, PinHeader, PushButton and SmdLed examples use the [same camera and board face](../src/docs/BoardAssembly.tsx). Clear Show assembly on the PCB page to inspect a bare mechanical profile. Open746I-C header inspection follows actual contacts including the three supply banks. A preview can select a pin or light an LED at startup. Layout data cannot inject rendering code.

Wheel events accumulate into one target. A single animation frame callback advances the camera while input continues. Reduced motion applies the target directly. A drag writes only the board transform until release. A memoized header receives the pitch in millimetres and a visibility flag. A zoom within a visibility band leaves its SVG untouched. The 159 mating pads share the parent transform. The [PCB renderer](../src/components/field/PCB.tsx) uses an even-odd clip for disjoint round mounts, retains a mask for other cut geometry and skips both for an uncut substrate.

To repeat the [performance run](../scripts/assembly-bench.ts), build with `pnpm build-storybook` and run `node scripts/assembly-bench.ts` in an idle session. It opens the local production bundle in Chromium. It warms each board, sends 48 wheel inputs, checks travel before and after settling, then drags the view for 48 frames. Compare the median and tail frame times in milliseconds and the number of DOM mutations below the camera. Keep browser, viewport, host load and build type identical. The script flags lost zoom distance and edits to board content during a pan. Frame times depend on hardware.

The approach draws on [React Flow memoization](https://reactflow.dev/learn/advanced-use/performance), [JointJS level of detail](https://docs.jointjs.com/learn/features/performance/level-of-detail), [tldraw frame metrics](https://tldraw.dev/examples/performance-hooks) and [Chrome frame analysis](https://developer.chrome.com/docs/devtools/performance). At fit, nearly every part is on screen. Keeping the interactive controls mounted preserves keyboard focus, pressed states and shunt positions across the entire zoom range.

## Board details

- [Waveshare's assembled board](https://www.waveshare.com/product/open746i-c-standard.htm), [bare carrier](https://www.waveshare.com/img/devkit/Open746I-C/Open746I-C-4.jpg) and [Core746I](https://www.waveshare.com/img/devkit/Core746I/Core746I-1.jpg) show two substrates. The optional daughter field places a second registered PCB in the same assembly. It owns the module print and [two 2 × 40 mating strips](../src/components/field/board/DaughterBoard.tsx) at 2 mm pitch. The layout keeps its qualified core references in carrier coordinates. The 159 repeated pads are passive and have no printed captions. BOOT0 retains its one real contact at P17-69. The four outer expansion banks retain the signal names without P18–P21 headings.
- The [temporary P15 component](../src/components/field/TemporaryRibbon.tsx) reuses the field’s rounded outline and Pin. It draws 40 real connections in two rows below the carrier until a full FFC drawing is available. In Storybook, open [Field / Connectors / TemporaryRibbon](http://localhost:6006/?path=/docs/field-connectors-temporaryribbon--docs) or search for P15. The [pinout example](../src/components/field/TemporaryRibbon.stories.tsx) opens with the touch interrupt on PD7 selected. P14 and JTAG/SWD remain inert. The lower right key bank, joystick and WAKEUP follow the edge offsets of the former field drawing.
- [JMP5](jumper.md) uses the [circuit on sheet 4](https://files.waveshare.com/upload/1/12/Open746I-C-Schematic.pdf#page=4). The column between PF6 and PB8 is A5. The one between PF7 and PB9 is A4. The photographed silk swaps these two names. The schematic and εmul agree. Electrical continuity has not been checked on hardware.
- [Netduino Plus 2 Rev A](https://cdn-shop.adafruit.com/original/1104-05.jpg) supplies the stepped contact frames and the three headings Digital I/O, Power and Analog In. J2, J4, J5 and J6 remain the connector identities. On the Olimex EXT2 table, the display splits +5V and USB over two lines while the accessible signal stays `+5V_USB`.
- [Board print](../src/schematic/boards/printing.ts) reuses the project artwork for Uno R3, MB997A, Nucleo, Olimex, Netduino and both Open substrates. The lettering uses the catalogue typeface. Positions follow the stretched views. Discovery, Nucleo and Core746I print three different versions of the ST logo, and the catalogue holds all three. Both Open substrates follow the product photographs above. The board in the lab has another print, with the Waveshare name below the mark. The [Nano front](https://store.arduino.cc/cdn/shop/files/A000005_03.front.jpg) and [Black Pill front](https://cdn.bodanius.com/media/1/b2d165110_stm32f411-inch-blackpill-inch-development_x.jpg) carry no corresponding logo. The [Black Pill mark](https://cdn.bodanius.com/media/1/63d165113_stm32f411-inch-blackpill-inch-development_x.jpg) is on the reverse.

## Connector captions

The [Uno R3 front](https://store.arduino.cc/cdn/shop/files/A000066_03.front.jpg) has POWER and ANALOG IN on the same line and one DIGITAL - PWM~ label. The [library print](../src/schematic/boards/uno-print.ts) supplies both inverse blocks, rules and GND plates. IOH-7 and the paired POWER-6 and POWER-7 retain their own contacts when their shared printing is visible. The reset button centre is 6.35 mm from the left edge and 3.937 mm from the top. Its caption runs up the left side. The L, TX and RX captions sit to the left of their lamps, ON to the right. The [Nano](https://store.arduino.cc/cdn/shop/files/A000005_03.front.jpg) has no J1, J2 or J4 heading. The Black Pill keeps the visible SW legend. The [Discovery](https://www.kartalotomasyon.com.tr/shop/ah/60/myassets/products/951/pr_01_58951.jpg?revision=1697143329) and [Nucleo](https://media.rs-online.com/F9173775-01.jpg) use inline names on both sides. The grouped titles on Open follow the front drawing. Only POWER and AIN use a bracket. The power strips show their three voltages or ground once each.

The [H405 Rev. C front](https://www.olimex.com/Products/ARM/ST/STM32-H405/images/STM32-H405-3.jpg) and the [manual cover](https://www.olimex.com/Products/ARM/ST/STM32-H405/resources/STM32-H405_UM.pdf#page=1) show JTAG along the left side of its socket. The two rows of pin assignments face outwards. The two expansion banks retain the simulator’s inward tables without EXT headings. The crossed bin and outline ESD symbol above U1 are approximate vector transcriptions for the [logo catalogue](../src/schematic/boards/board-logos.ts). PCB prints them through its normal silkscreen layer.

## Component boundary

Each placement calls its registered renderer. A missing capability belongs in the shared component and its own Storybook examples first. The board can supply the selected parameters. It cannot supply a custom renderer, additional SVG, styles, code or a replacement for a component. An unavailable feature stays under Soon. The temporary P15 connector requested for Open746I-C is a distinct registered component. It is restricted to that single placement and has no general design approval.

The [source tests](../tests/sim/board-components.test.ts) parse layouts, assembly code and stories. The [renderer tests](../tests/sim/board-renderers.test.ts) replace every component with a marker, compare the markers with the independent inventories and reject other drawing output. The [browser tests](../tests/storybook/board-assembly.test.ts) check the actual SVG in All parts. Together these are regression checks for the checked-in previews. Changes inside a library component still require its own review.

## Modules

A breakout module uses the same reader, the same `boardDef` and the same [placement standard](board-standard.md) as a board. Its layouts are in [modules](../src/schematic/boards/modules) and its substrate profiles in [module-profiles.ts](../src/schematic/boards/module-profiles.ts). Three additions serve modules, and boards can use them too.

- `frame` is the box of the schematic definition in layout millimetres. The definition keeps its earlier size and pin coordinates while the drawn substrate can start before the box or end after it, so saved schematics need no migration. Its width and height are whole grid cells.
- A three-post Jumper whose two `links` name the same control is a change-over cap. Fitted on, it joins posts 1 and 2. Off, it joins posts 2 and 3. A click moves it.
- `posts` lists the pins that a jumper's posts carry, for a cap that sits directly on a header.

A module's header pins are listed in its specification and carry no `connector`, so a module does not dock into another board's header. Pin names are printed inside the rows. CH340G and FT232RL are one grid cell longer than the real boards so that these names clear the parts beside them. The CH341A programmer still uses its earlier drawing.

The [module tests](../tests/sim/module-assemblies.test.ts) compare every pin and size with [the positions before the change](../tests/data/module-contacts.json).

## Authoring contract

1. Start a data-only version 1 layout in [boards](../src/schematic/boards). List active model IDs once. Use one top-left origin, millimetres, positive X right, positive Y down, clockwise degrees in [0, 360). Coordinates locate case centres, including socket bodies and pin strips. The [profile adapter](../src/schematic/boards/profile.ts) owns the contour and cut locations. The [socket adapter](../src/schematic/boards/ports.ts) accounts for the cable when it is unplugged.
2. Name each position with a unique physical reference. Qualify repeated designators by board on stacked hardware. Choose a registered kind and supply only its permitted fields. The [reader](../src/schematic/boards/model.ts) checks values before rendering, copies and freezes the result. A JSON round trip retains the layout. View position, zoom, selection and state belong to the viewer.
3. Bind each working control to its schematic part ID. Use `legend`, `labelSide` and `labelAngle` to place the physical inscription independently from the binding. The reader consumes every part and pin exactly once for every variant. Rows retain their pitch, signal, type, order and pin number. A header can move as one group. Pin centres must remain on the 2.54 mm grid. VCP contacts on Uno, Nano and Nucleo are individual Pin placements. On Open746I-C the serial contacts appear when their caps come off. The two POWER JMP caps expose VBAT and VREF+ independently. BOOT0 is a separate contact.
4. Record each unavailable region separately in `soon`. Every existing field reservation must survive. Additional names have a per-board allowlist. A reservation provides no binding, action or pin. This keeps [Soon](soon.md) out of the approved parts inventory. Choose a reviewed [drawing](../src/schematic/boards/reservations.ts) by model and reference. The label identifies the feature for validation and screen readers. Only an explicit caption adds visible text below the badge. The Discovery microphone remains simulated where covered by [audio tests](../tests/sim/discovery-audio.test.ts). A marker alone makes no claim about electrical coverage. Unbound solder and zero-ohm footprints have local preview state.
5. Review the references and repetitions against a [separate inventory](../tests/sim/boards). Add one example per layout to the [story](../src/components/field/BoardAssembly.stories.tsx) and update the reviewed catalogue and page text. Run the [model tests](../tests/sim/board-assembly.test.ts), [hardware comparisons](../tests/sim/board-layouts.test.ts), [publication checks](../tests/storybook/assemblies.test.ts) and [browser checks](../tests/storybook/board-assembly.test.ts). Check both themes and the extremes of the zoom range.

## Evidence and limits

| Evidence | Application in εmul |
|---|---|
| [KiCad file format](https://dev-docs.kicad.org/en/file-formats/sexpr-intro/index.html) and [PCB Editor](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html) | Separate footprint identity, position, orientation and pad assignments. Units and origin are explicit. The grid and allowed fields are project choices. |
| [LibrePCB file format](https://librepcb.org/features/file-format/) | Keep functional data readable and separate from local view settings. A file per layout limits unrelated changes. These files depend only on the repository. |
| [KiCad 3D viewer toolbar](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html#3d_viewer_controls) and [EasyEDA shortcuts](https://docs.easyeda.com/en/Introduction/Shortcut-Keys/) | KiCad documents separate view arrows, zoom, fit and rotation buttons. EasyEDA documents arrow keys and rotation of selected objects. Here the arrows move the preview, with no write to the circuit. |
| [xDBML diagram controls](https://xdbml.org/playground/help/diagram-pan-zoom#zoom-controls-in-the-corner) and [draw.io zoom controls](https://www.drawio.com/docs/manual/editor/zoom/) | xDBML shows minus, editable percentage, plus and Fit in that order. draw.io also documents a numeric zoom factor, Fit and a 100% reset. Here a click on the percentage resets to 100%. These references were checked after the original implementation. The combined row and placement are εmul decisions. |
| [SVG 2 coordinates](https://www.w3.org/TR/SVG2/coords.html) and [Pointer Events](https://www.w3.org/TR/pointerevents3/) | Transform the group as a unit. Preserve the anchor on zoom. Use pointer capture, handle cancellation and release the interaction on loss of capture. |
| [WCAG dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) and [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) | Offset fields and example buttons provide single-pointer alternatives. Dense contacts can be smaller than 24 CSS pixels at fit. Zoom in to inspect them. Click tests alone cannot establish accessibility conformance. |
| [Cockburn, Karlson and Bederson, survey of zoomable interfaces](https://faculty.cc.gatech.edu/~stasko/7450/Papers/cockburn-surveys08.pdf) | Inspection and navigation depend on the task. Test returning to the same view, locating pins and changing detail. The 5–600% range and the shared components’ thresholds are εmul choices. Browser tests measure rendering and input. No human search times were measured. |
