# BoardAssembly

Open [BoardAssembly](http://localhost:6006/?path=/docs/field-assemblies-boardassembly--docs) or [ModuleAssembly](http://localhost:6006/?path=/docs/field-assemblies-moduleassembly--docs). Choose a model in Playground or open a named example for a larger view. Scroll to pan, or drag with the middle button. Ctrl+wheel zooms at the pointer. On a Mac, Command+wheel works too. Use two fingers to pan and pinch on a touch screen.

With the view focused, hold Space and drag or use the arrow keys to pan. Use plus and minus to zoom at the centre and 0 to fit. Press R to turn clockwise or Shift+R to turn back. The Rotation control and the buttons in named examples use the same four orientations. Fit includes cables and the LCD tail at the current angle. Click the percentage in a named example to return to 100%.

Each example opens a local schematic with one object. Try its buttons, joystick, jumpers, links, switches and cables. The joystick accepts four directions and a centre press with the arrow keys and Space. Click an SMD indicator to light it by hand. The [example](../src/docs/assembly-lamps.ts) supplies the level through the field’s [lamp feed](../src/components/field/live-feed.ts). No firmware runs here. Changing the model resets the example. Saved circuits stay untouched.

## Operating the board

Click, tap or use Space or Enter on a solder bridge, zero-ohm link or selector. The [controls](../src/schematic/boards/controls.ts) read the schematic defaults. On [Nucleo-F429ZI](../src/schematic/components/nucleo-f429zi.ts) and [Nucleo-F767ZI](../src/schematic/components/nucleo-f767zi.ts), SB2, SB3, SB5, SB6 and SB12 start fitted. SB10, SB11, SB14 and SB15 start open. [Reserved links](../src/schematic/boards/nucleo-f429zi.ts) marked Soon have no controls. On [Nucleo-L476RG](../src/schematic/components/nucleo-l476rg.ts) and [Nucleo-F446RE](../src/schematic/components/nucleo-f446re.ts), SB2 starts fitted and SB1 open. On [Open746I-C](../src/schematic/components/open746i-c.ts), R9 starts empty and H6–H12 start on pads 2–3. JMP1 is a fixed chip resistor. Panning, rotating, changing detail and zooming keep the current choices.

The closest neighbouring link limits the expansion of a hit target. The preview computes those distances once per layout. SB5 and SB6 have only 1.5 mm between centres. An unconstrained 24 px target could cover several links at Fit.

On Open746I-C, remove a cap to expose VBAT, VREF+ or a USART1 bridge contact. Refitting the cap hides the contact again. Click the board or use Enter or Space in the focused view to toggle selection. The field selection layer marks the whole object. Click the grid or press Escape to clear it. Individual pins stay unselected. For a larger view of a header, use the [Open746I-C connector example](pin-header.md#physical-examples).

## Working inventory

The [index](../src/schematic/boards/layouts.ts) maps every active board model to one front view. Each file lists the placed parts and the areas reserved for missing ones. Each layout adds a carrier PCB. Open746I-C also has a Core746I PCB. Its openings belong to the substrate.

| Layout | Models |
|---|---:|
| [Arduino Uno](../src/schematic/boards/arduino-uno.ts) | 1 |
| [Arduino Nano](../src/schematic/boards/arduino-nano.ts) | 1 |
| [WeAct Black Pill](../src/schematic/boards/weact-blackpill.ts) | 3 |
| [STM32F4 Discovery](../src/schematic/boards/stm32f4-discovery.ts) | 1 |
| [Nucleo-144](../src/schematic/boards/nucleo-f429zi.ts) (F429ZI and F767ZI) | 2 |
| [Nucleo-64](../src/schematic/boards/nucleo-l476rg.ts) (L476RG and F446RE) | 2 |
| [Olimex STM32-H405](../src/schematic/boards/olimex-stm32-h405.ts) | 1 |
| [Olimex STM32-E407](../src/schematic/boards/olimex-stm32-e407.ts) | 1 |
| [Netduino Plus 2](../src/schematic/boards/netduino-plus-2.ts) | 1 |
| [Open746I-C](../src/schematic/boards/open746i-c.ts) | 1 |
| [NodeMCU DevKit 1.0](../src/schematic/boards/nodemcu-devkit.ts) | 1 |
| [LoLin NodeMCU V3](../src/schematic/boards/nodemcu-v3.ts) | 1 |
| [LOLIN D1 mini](../src/schematic/boards/d1-mini.ts) | 1 |
| [WeMos D1 R1](../src/schematic/boards/d1-r1.ts) | 1 |
| [WeMos D1 R2](../src/schematic/boards/d1-r2.ts) | 1 |
| [Raspberry Pi Pico 2](../src/schematic/boards/pico-2.ts) | 1 |
| [Raspberry Pi Pico 2 W](../src/schematic/boards/pico-2-w.ts) | 1 |
| [Sipeed M0S Dock](../src/schematic/boards/m0s-dock.ts) | 1 |

These coordinates describe the working grid. They include estimates, translated banks and extended outlines for readable labels. Use the original hardware drawings for fabrication. The [placement standard](board-standard.md) checks every layout. Hidden rear parts, empty sites and silk decorations outside the approved library are outside this view. Physical sources and visual contracts are recorded with the [PCB](pcb.md), [headers](pin-header.md), [controls](push-button.md), [packages](ic-package.md), [fixed devices](mounted-parts.md) and [reservations](soon.md).

### ESP8266 boards

The [saved projects](../tests/data/esp8266-v5) use the version 5 contact grid. The working frame starts 2.54 mm inside the left edge on both NodeMCUs and the mini, and 5.08 mm to the left of the PCB on the full-size D1s. The extra room carries pin legends and keeps the two virtual serial contacts on the grid. The [placement measurements](../tests/data/board-centres.json) record the adjustments to clear the serial contacts and bring the sockets to the edge.

On D1 R1 and R2 the IOH and IOL numbers increase from left to right. The internal IDs still run from right to left so an existing reference to IOH-10 addresses contact 1. R2 has a parallel row of plated holes one pitch inside each of its four shield headers. The header sockets remain the wiring targets. The LoLin V3 uses S3 on GPIO10, S2 on GPIO9 and SK on GPIO6. These assignments describe the simulator. Continuity on other V3 variants is unconfirmed.

Four boards carry a shielded RadioModule. The mini has a PrintedAntenna on its PCB. The [footprint checks](../tests/looks/esp-radio-layouts.test.ts) verify their positions, the [board faults](../tests/looks/board-faults.test.ts) all eight orientations. The working LEDs use SmdLed and remain connected. Case markings follow the shared readability rule when a board turns.

The [photographs](../tests/lib/sources.ts) identify the front print and cases. The R1 specimen has LM358 on the case and a zero link at the fuse site. The circuit still models the MCP6002 from the schematic. Printed case markings alone do not establish electrical ratings.

### Raspberry Pi Pico 2

The board is drawn wider than its 21 × 51 mm so that the names of the contacts fit between the rows. The pin rows are 25.4 mm apart instead of 17.78 mm. An odd number of steps between the rows would leave the three debug contacts, which stand on the centre line, half a step off the contact grid. The parts keep the order of the maker's [STEP model](https://pip.raspberrypi.com/documents/RP-009061-CA) and move to clear the names. The [placement measurements](../tests/data/board-centres.json) hold the real centres and every shift. The names of the contacts are printed on the back of the real board. The [names](../tests/lib/printed-names.ts) are read from a photograph of it.

### Raspberry Pi Pico 2 W

The outline, the rows and the names are those of the Pico 2. The debug contacts stand inside the board, between the RP2350 and the can of the radio, as on the real one. The real centres are read off figure 12 of the [datasheet](https://datasheets.raspberrypi.com/picow/pico-2-w-datasheet.pdf#page=21), to about 0.1 mm. The can is one part, an IcPackage with the layout Shield can: it carries no marking on the photographed board. The antenna is a window in the ground plane. The drawing shows the copper strips across it, with their four capacitors as children of the PrintedAntenna.

### Sipeed M0S Dock

The drawing shows the board with the USB socket on the left, as Sipeed photographs it, at 38.1 × 22.86 mm instead of 30.48 × 15.24 mm. The room keeps the names of the contacts and the parts apart. Contact 1 of J2 and J3 is at the bottom, contact 1 of J4 at the left. Sipeed publishes no placement file. The real centres in the [placement measurements](../tests/data/board-centres.json) are read off the dimension drawing of the [specification](https://dl.sipeed.com/shareURL/Maix-Zero/M0S/M0S_Dock/1_Specification), to about 0.2 mm, and the parts inside the module come from its STEP model. The order of the three lamps is not documented. The module is not drawn as a part of its own: its chip, crystal and antenna stand on the board.

## Focus and All parts

[Focus](../src/schematic/boards/focus.ts) starts enabled. The [reveal schedule](../src/schematic/focus.ts) uses size, crowding and clearance to decide when background parts appear. Live controls and the main part stay visible. Pan and rotation leave the schedule unchanged.

A typical background part starts to appear at six pixels across its short side. ICs have a two-pixel threshold. All positions reach full opacity by 25 px/mm. The two electrolytic cans on Uno stay at least 65% opaque and lose their lettering, bases and polarity bands together. Focus can enlarge an LED by up to half without moving its centre or touching its neighbour.

All parts keeps every placement visible. Both modes still use the field’s zoom thresholds for device detail, print and names. See the [model tests](../tests/looks/board-focus.test.ts).

## Zoom and lettering

The field and Storybook use the same [viewport](../src/components/field/use-viewport.ts) and [scale rules](../src/components/field/board/board-scale.ts). Part opacity, LED size and halo radius follow each frame of a zoom. Most tiers and case markings change at quarter-octave steps. Header names appear at six screen pixels per grid cell and indicator names at eight. Both Uno ground legends follow the header threshold, so the paired name stays horizontal and the individual one stays vertical. Case markings, including the zero on a link, need a projected font size of seven pixels. At 20% zoom [pin marks](../src/components/field/PinLayer.tsx) replace round contacts on both surfaces.

SmdLed, BicolourLed and AddressableLed keep full detail down to five pixels per cell, switch to Simple below five and use Silhouette below three. A lit LED has one [halo](../src/components/field/LedLens.tsx) at every tier. As the case shrinks below its normal size, the [radius](../src/components/field/smd-led-detail.ts) approaches 2.6 screen pixels. Focus enlargement already counts towards that size. Brightness follows the light level, and the halo ignores the pointer.



## Working contours

The [PCB library](../src/schematic/boards/pcb-examples.ts) supplies the corner radii and shield steps to both mechanical profiles and assembled previews. [Working profiles](../src/schematic/boards/profile.ts) adapt the straight sections and openings to the pitch grid. Open746I-C retains 12.7 mm corners on a working outline of 187.96 × 139.7 mm. Its physical profile is 185 × 135 mm. Core746I retains its separate 57.5 × 83 mm profile. The Open name keeps its place on the photograph. It clears the plugged Micro-B cable and both lower headers. An unplugged cable may cover it, as on the real board. Both Nucleo layouts have four breaks along the ST-LINK line. The outer two slots run through the edges.

The Black Pill V3.1 board drawing (BS31) puts the two banks 15.2 mm apart. The working layout uses seven pitches (17.78 mm), labels on the outer faces, and the SWD pads near the end of the rows. Six pitches leave five positions between the banks, so four pads cannot stand in the middle. Seven leave six. The physical outline is 52.81 × 20.78 mm. The working outline is 55.88 × 27.94 mm to keep names inside the edge. Nano, Nucleo-144 and Nucleo-L476RG use 25.4, 86.36 and 83.82 mm of working width respectively. The physical dimensions remain available in PCB with Show assembly cleared.

## Shared previews and performance

[BoardView](../src/components/field/BoardView.tsx) draws a placed board or module. The [field](../src/components/field/ComponentView.tsx), [assembly examples](../src/docs/BoardAssembly.tsx), [IcSymbol](../src/components/field/IcSymbol.tsx) and [PNG export](../src/components/field/board/board-picture.tsx) all use it. The [face](../src/components/field/board/BoardFace.tsx) draws the board, parts and lettering. The [pin layer](../src/components/field/PinLayer.tsx) draws exposed contacts above the wires. PNG export captures both layers at full detail. The [painter](../src/components/field/field-paint.ts) places the body below the wires and the contacts above them.

The populated examples in PCB, BoardLine, BoardBracket, Pin, PinHeader, PushButton and SmdLed use BoardPreview. Clear Show assembly on the [PCB page](http://localhost:6006/?path=/story/field-boards-pcb--boards) to inspect a bare mechanical profile.

[SymbolPreview](../src/components/parts/PartFacts.tsx) requests [full detail](../src/components/field/detail.ts) for modules and ordinary symbols in the [hover card](../src/components/palette/PartCard.tsx) and [Part tab](../src/components/parts/PartTab.tsx). Board cards use it for **On the bench**. Their Part tab shows a photograph. Fitting scales the drawing as a whole. All parts keep their print, holes, transformer leads, package labels and exposed round contacts without Focus fading. The [placement ghost](../src/components/field/GhostLayer.tsx) follows the field’s current detail, including the silhouette on a crowded canvas.

To repeat the [performance run](../scripts/assembly-bench.ts), build with `pnpm build-storybook` and run `pnpm assembly-bench` in an idle session. Chromium warms each board, sends 48 Ctrl+wheel inputs, checks zoom travel and then pans with the middle button for 48 frames. Compare frame times and the number of DOM changes inside the drawing. The script flags lost travel and edits to board content during a pan. Keep the browser, viewport, host load and build type identical.

The approach draws on [React Flow memoization](https://reactflow.dev/learn/advanced-use/performance), [JointJS level of detail](https://docs.jointjs.com/learn/features/performance/level-of-detail), [tldraw frame metrics](https://tldraw.dev/examples/performance-hooks) and [Chrome frame analysis](https://developer.chrome.com/docs/devtools/performance). At fit, nearly every part is on screen. Keeping the interactive controls mounted preserves keyboard focus, pressed states and shunt positions across the entire zoom range.

## Board details

- The two MB1136 assemblies share one layout. `modelPrint` gives U5 its STM32F446 / RET6U marking and `fittedOn` places the 1206 capacitor C26 only on the F446RE (C-04). The L476RG (C-05) leaves that site empty.
- [Waveshare's assembled board](https://www.waveshare.com/product/open746i-c-standard.htm), [bare carrier](https://www.waveshare.com/img/devkit/Open746I-C/Open746I-C-4.jpg) and [Core746I](https://www.waveshare.com/img/devkit/Core746I/Core746I-1.jpg) show two substrates. The optional daughter field places a second registered PCB in the same assembly. It owns the module print and [two 2 × 40 mating strips](../src/components/field/board/DaughterBoard.tsx) at 2 mm pitch. The layout keeps its qualified core references in carrier coordinates. The 159 repeated pads are passive and have no printed captions. BOOT0 retains its one real contact at P17-69. The four outer expansion banks retain the signal names without P18–P21 headings.
- The [temporary P15 component](../src/components/field/TemporaryRibbon.tsx) reuses the field’s rounded outline and Pin. It draws 40 real connections in two rows below the carrier until a full FFC drawing is available. In Storybook, open [Field / Connectors / TemporaryRibbon](http://localhost:6006/?path=/docs/field-connectors-temporaryribbon--docs) or search for P15. The [pinout example](../src/components/field/TemporaryRibbon.stories.tsx) opens with the touch interrupt on PD7 selected. P14 and JTAG/SWD remain inert. The lower right key bank, joystick and WAKEUP follow the edge offsets of the former field drawing.
- [JMP5](jumper.md) uses the [circuit on sheet 4](https://files.waveshare.com/upload/1/12/Open746I-C-Schematic.pdf#page=4). The column between PF6 and PB8 is A5. The one between PF7 and PB9 is A4. The photographed silk swaps these two names. The schematic and εmul agree. Electrical continuity has not been checked on hardware.
- [Netduino Plus 2 Rev A](https://cdn-shop.adafruit.com/original/1104-05.jpg) supplies the stepped contact frames and the three headings Digital I/O, Power and Analog In. J2, J4, J5 and J6 remain the connector identities. On the Olimex EXT2 table, the display splits +5V and USB over two lines while the accessible signal stays `+5V_USB`.
- [Board print](../src/schematic/boards/printing.ts) reuses the project artwork for Uno R3, MB997A, Nucleo, Olimex, Netduino and both Open substrates. The lettering uses the catalogue typeface. Positions follow the stretched views. Discovery, Nucleo and Core746I print three different versions of the ST logo, and the catalogue holds all three. Both Open substrates follow the product photographs above. The board in the lab has another print, with the Waveshare name below the mark. The [Nano front](https://store.arduino.cc/cdn/shop/files/A000005_03.front.jpg) and [Black Pill front](https://cdn.bodanius.com/media/1/b2d165110_stm32f411-inch-blackpill-inch-development_x.jpg) carry no corresponding logo. The [Black Pill mark](https://cdn.bodanius.com/media/1/63d165113_stm32f411-inch-blackpill-inch-development_x.jpg) is on the reverse.

## Connector captions

The [Uno R3 front](https://store.arduino.cc/cdn/shop/files/A000066_03.front.jpg) has POWER and ANALOG IN on the same line and one DIGITAL - PWM~ label. The [library print](../src/schematic/boards/uno-print.ts) supplies both inverse blocks, rules and GND plates. IOH-7 and the paired POWER-6 and POWER-7 retain their own contacts when their shared printing is visible. The reset button centre is 6.35 mm from the left edge and 3.937 mm from the top. Its caption runs up the left side. The L, TX and RX captions sit to the left of their lamps, ON to the right. The [Nano](https://store.arduino.cc/cdn/shop/files/A000005_03.front.jpg) has no J1, J2 or J4 heading. The Black Pill keeps the visible SW legend. The [Discovery](https://www.kartalotomasyon.com.tr/shop/ah/60/myassets/products/951/pr_01_58951.jpg?revision=1697143329) and [Nucleo](https://media.rs-online.com/F9173775-01.jpg) use inline names on both sides. The grouped titles on Open follow the front drawing. Only POWER and AIN use a bracket. The power strips show their three voltages or ground once each.

The [STM32-E407](../src/schematic/boards/olimex-stm32-e407.ts) follows the [Rev. F board file](https://github.com/OLIMEX/STM32F4/tree/master/HARDWARE/STM32-E407): part centres, outline, holes and print. Its connectors already share one 2.54 mm grid, so they moved by at most 0.4 mm. The board grew by 7.6 mm in height and 5.1 mm in width for the names of PD, PE, PF, PG, UEXT and JTAG, which the real one does not print. The second row of Arduino holes (U4) and parts marked NA are left out.

The [H405 Rev. C front](https://www.olimex.com/Products/ARM/ST/STM32-H405/images/STM32-H405-3.jpg) and the [manual cover](https://www.olimex.com/Products/ARM/ST/STM32-H405/resources/STM32-H405_UM.pdf#page=1) show JTAG along the left side of its socket. The two rows of pin assignments face outwards. The two expansion banks retain the simulator’s inward tables without EXT headings. The crossed bin and outline ESD symbol above U1 are approximate vector transcriptions for the [logo catalogue](../src/schematic/boards/board-logos.ts). PCB prints them through its normal silkscreen layer.

## Component boundary

Each placement calls its registered renderer. A missing capability belongs in the shared component and its own Storybook examples first. The board can supply the selected parameters. It cannot supply a custom renderer, additional SVG, styles, code or a replacement for a component. An unavailable feature stays under Soon. The temporary P15 connector requested for Open746I-C is a distinct registered component. It is restricted to that single placement and has no general design approval.

The [source tests](../tests/standards/board-components.test.ts) check layouts and drawing code. One [guard](../tests/standards/part-library-drawing.test.ts) checks that the field, stories and PNG export use BoardView, that only BoardView imports BoardFace, and that fitted previews and exported boards use full detail. The [renderer tests](../tests/looks/board-renderers.test.ts) replace every component with a marker, compare the markers with the independent inventories and reject other drawing output. Together these are regression checks for the checked-in previews. Changes inside a library component still require its own review.

## Modules

A breakout module uses the same reader, the same `boardDef` and the same [placement standard](board-standard.md) as a board. Its layouts are in [modules](../src/schematic/boards/modules) and its substrate profiles in [module-profiles.ts](../src/schematic/boards/module-profiles.ts). Three additions serve modules, and boards can use them too.

- `frame` defines the schematic box in layout millimetres. Its top-left corner is the [origin](../src/schematic/boards/layout.ts) for contact coordinates. Width and height are whole grid cells. The substrate and cables may extend beyond the frame. [Fit](../src/schematic/boards/fit.ts) uses the drawing bounds and leaves the saved origin and rotation centre in place.
- A three-post Jumper whose two `links` name the same control is a change-over cap. Fitted on, it joins posts 1 and 2. Off, it joins posts 2 and 3. A click moves it.
- `posts` lists the pins that a jumper's posts carry, for a cap that sits directly on a header.

A module's header pins are listed in its specification and carry no `connector`, so a module does not dock into another board's header. Pin names are printed inside the rows. CP2102 and CH340G are one grid cell longer than the real boards and FT232RL is 4 mm longer, so that these names clear the parts and holes beside them. The CH341A adapter is 7.3 mm longer: its 2 × 8 header prints the names of each row on the outer side, and the crystal keeps clear of them. `nameSize` prints every name of a header in one size, in millimetres, without fitting long names into the usual lane. US-100 uses it for Trig/Tx and Echo/Rx.

Can, hole, crystal and header positions on the sonars come from the drawings the field used before, compared with the photographs of [HC-SR04](https://www.adafruit.com/product/3942), [RCWL-1601](https://www.adafruit.com/product/4007), [US-100](https://www.adafruit.com/product/4019) and [PING)))](https://www.parallax.com/products/ping-ultrasonic-distance-sensor). RCWL-1601 is 2 mm and US-100 3 mm longer than the real boards, because the cans would otherwise cover the first and last pin names. PING))) follows [Rev. C of 2011](https://www.sciencepurchase.com/products/parallax-ping-ultrasonic-distance-sensor-28015). Its activity LED starts dark. The HC-SR04 crystal has no marking on the reference photograph, so ours has none.

The two LCD 1602 modules follow the [Vishay LCD-016M002B drawing, p. 2](https://www.vishay.com/docs/37217/016m002b.pdf): 80 × 36 mm, 2.5 mm holes and a bezel 4.95 mm from the left. The parallel module is 1.6 mm higher than that, so the pin names clear the bezel. The I²C module is 6 mm longer on the header side for the same reason. Its backpack is on the rear and is not drawn. The 0.91" OLED follows the drawing of the EastRising ER-OLEDM0.91-1. No drawing exists for the 0.96" OLED boards. Their outline, holes and the notch for the flexible cable are scaled from the module photographs by the 2.54 mm pin pitch, and the boards are up to 1 mm higher than measured. The LX-LCBST outline, with its two round edge notches of 2.2 mm, is scaled from a photograph too and enlarged for the pin names.

The KY-040 is scaled from the [Parallax photograph](https://www.parallax.com/products/ky-040-rotary-encoder-module-15-16-5-mm-with-knob) by its 2.54 mm pin pitch: 25.7 × 18.8 mm with two holes of 3.2 mm. The header order and lack of a printed name follow the photograph.

The five WS2812B boards follow Adafruit's CAD files: [Stick 8 v2](https://github.com/adafruit/NeoPixel-Sticks), [Ring 12 rev B, 16 rev C and 24 rev C](https://github.com/adafruit/Adafruit-NeoPixel-Ring) and [NeoMatrix 8x8 v2](https://github.com/adafruit/Adafruit-NeoPixel-8x8-Matrix). The LED places, their turn, the order of the chain, the capacitors and the holes come from there. The pads are on the back of the real boards and are shown on the front here.

| Board | Real | Drawn | Other differences |
|---|---|---|---|
| Stick | 50.8 × 10.16 mm | 63.5 × 10.16 mm | Pins at the two ends |
| Ring 12 | 36.83 mm, hole 23.37 mm | 39.4 mm, hole 23.37 mm | C6, C9 and R1 one gap further |
| Ring 16 | 44.45 mm, hole 31.75 mm | 44.45 mm, hole 31.75 mm | The chain runs anticlockwise, as on the real board, and ran clockwise in v1.54.1 |
| Ring 24 | 65.53 mm, hole 52.32 mm | 65.53 mm, hole 52.32 mm | C12 and R1 one gap further |
| Matrix | 71.12 mm square | 71.12 mm square | No holes at the middle of the left and right edges, two capacitors moved from the names 5V and GND |

The logic analyser follows the [SparkFun TOL-18627](https://www.sparkfun.com/usb-logic-analyzer-24mhz-8-channel.html): 54.7 × 27.4 mm, the texts and channel names of its [label](https://www.sparkfun.com/media/catalog/product/1/8/18627-USB_Logic_Analyzer_-_24MHz_8-Channel-02.jpg). The title is moved to the right of the USB connector, which is drawn on top of the case. The supply LED glows through the label and has no name there. Its place comes from the [open board of an earlier revision](https://cdn.sparkfun.com/assets/learn_tutorials/7/9/3/IMG_6916-1000w.JPG).

The keypad is the [Parallax 27899](https://web.archive.org/web/20200716041601/https://www.parallax.com/sites/default/files/downloads/27899-4x4-Matrix-Membrane-Keypad-v1.2.pdf). The names R1–C4 on its cable are not on the real part.

The [JSN-SR04T](../src/schematic/boards/modules/jsn-sr04t.ts) shows the side of version 2.0 with the [print and socket](https://wolles-elektronikkiste.de/wp-content/uploads/2019/08/jsn-sr04t__small.jpg). The [probe](sealed-probe.md) is **not to scale**. Its 10 mm flange sits 1 mm above the PCB on a short grey cable. The visible length including the plug is 17.3 mm. The drawing is 40 mm tall. The 17 × 23 cell frame keeps its origin at (−0.59, −26.94) mm relative to the PCB. The board, print, [contacts](../tests/data/module-contacts.json) and saved wire ends stay in place.

A sheet or a case carries the parts that stand on it: they may overlap it, but not each other. Its outline is made from the same measures as its drawing.

A module prints only what the real one prints on that side. The displays print pin names and nothing else, and the LCD 1602 also `1` and `16` at the ends of its [pad row](https://www.adafruit.com/product/181). The stick carries the [Adafruit star](https://www.adafruit.com/product/1426). The matrix has the five texts of its CAD file, seen on the [photograph](https://cdn-shop.adafruit.com/970x728/1487-04.jpg). Two of them are moved by 2.2 and 0.4 mm to clear the names DIN and DOUT. Driver, resolution and I²C address are in the inspector.

The LEDs of all three rings are turned by half a step, so that each pin stands between two of them. The first LED is beside DIN.

The [module tests](../tests/looks/module-assemblies.test.ts) compare every pin and size with [the positions before the change](../tests/data/module-contacts.json).

## Authoring contract

1. Start a data-only version 1 layout in [boards](../src/schematic/boards). List active model IDs once. Use one top-left origin, millimetres, positive X right, positive Y down, clockwise degrees in [0, 360). Coordinates locate case centres, including socket bodies and pin strips. The [profile adapter](../src/schematic/boards/profile.ts) owns the contour and cut locations. The [first view](../src/schematic/boards/fit.ts) makes room for an unplugged cable and for parts that overhang the board.
2. Name each position with a unique physical reference. Qualify repeated designators by board on stacked hardware. Choose a registered kind and supply only its permitted fields. The [reader](../src/schematic/boards/model.ts) checks values before rendering, copies and freezes the result. A JSON round trip retains the layout. View position, zoom and control state stay outside the layout.
3. Bind each working control to its schematic part ID. Use `legend`, `labelSide` and `labelAngle` to place the physical inscription independently from the binding. The reader consumes every part and pin exactly once for every variant. Rows retain their pitch, signal, type, order and pin number. A header can move as one group. Pin centres must remain on the 2.54 mm grid. VCP contacts on Uno, Nano and Nucleo are individual Pin placements. On Open746I-C the serial contacts appear when their caps come off. The two POWER JMP caps expose VBAT and VREF+ independently. BOOT0 is a separate contact.
4. Record each unavailable region separately in `soon`. Every existing field reservation must survive. Additional names have a per-board allowlist. A reservation provides no binding, action or pin. This keeps [Soon](soon.md) out of the approved parts inventory. Choose a reviewed [drawing](../src/schematic/boards/reservations.ts) by model and reference. The label identifies the feature for validation and screen readers. Only an explicit caption adds visible text below the badge. The Discovery microphone remains simulated where covered by [audio tests](../tests/boards/discovery-audio.test.ts). A marker alone makes no claim about electrical coverage.
5. Review the references and repetitions against a [separate inventory](../tests/data/boards). Add one example per layout to the [story](../src/components/field/BoardAssembly.stories.tsx) and update the page text. Run the [model tests](../tests/looks/board-assembly.test.ts) and [hardware comparisons](../tests/looks/board-layouts.test.ts). Check both themes and the extremes of the zoom range.

## Evidence and limits

| Evidence | Application in εmul |
|---|---|
| [KiCad file format](https://dev-docs.kicad.org/en/file-formats/sexpr-intro/index.html) and [PCB Editor](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html) | Separate footprint identity, position, orientation and pad assignments. Units and origin are explicit. The grid and allowed fields are project choices. |
| [LibrePCB file format](https://librepcb.org/features/file-format/) | Keep functional data readable and separate from local view settings. A file per layout limits unrelated changes. These files depend only on the repository. |
| [KiCad 3D viewer toolbar](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html#3d_viewer_controls) and [EasyEDA shortcuts](https://docs.easyeda.com/en/Introduction/Shortcut-Keys/) | KiCad documents separate view arrows, zoom, fit and rotation buttons. EasyEDA documents arrow keys and rotation of selected objects. In an assembly the arrows pan the view. |
| [xDBML diagram controls](https://xdbml.org/playground/help/diagram-pan-zoom#zoom-controls-in-the-corner) and [draw.io zoom controls](https://www.drawio.com/docs/manual/editor/zoom/) | xDBML shows minus, editable percentage, plus and Fit in that order. draw.io also documents a numeric zoom factor, Fit and a 100% reset. Here a click on the percentage resets to 100%. These references were checked after the original implementation. The combined row and placement are εmul decisions. |
| [SVG 2 coordinates](https://www.w3.org/TR/SVG2/coords.html) and [Pointer Events](https://www.w3.org/TR/pointerevents3/) | Transform the group as a unit. Preserve the anchor on zoom. Use pointer capture, handle cancellation and release the interaction on loss of capture. |
| [WCAG dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) and [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) | Offset fields and example buttons provide single-pointer alternatives. Dense contacts can be smaller than 24 CSS pixels at fit. Zoom in to inspect them. Click tests alone cannot establish accessibility conformance. |
| [Cockburn, Karlson and Bederson, survey of zoomable interfaces](https://faculty.cc.gatech.edu/~stasko/7450/Papers/cockburn-surveys08.pdf) | Inspection and navigation depend on the task. Browser tests cover returning to the same view, locating pins and changing detail. No human search times were measured. |
