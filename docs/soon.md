# Soon

[Soon](../src/components/field/Soon.tsx) marks a reserved drawing area in a board review. Its full name is available to screen readers even when only a clock fits. The displayed marker has no terminals, action, background animation or simulation state. The status refers to the artwork. The simulator already models some of the underlying signals, including the [Discovery microphone](../tests/sim/discovery-audio.test.ts).

The product owner selected B on 2026-12-22 for its footprint and upright device name. The [catalogue](../src/schematic/part-library.ts) limits this marker to previews. A reservation cannot admit an unregistered part to a board or module. Placed circuits and the existing [SoonShape renderer](../src/components/field/ComponentView.tsx) are unchanged.

## Presentation

The blurred footprint carries the [existing clock](../src/components/field/body-paint.ts) and a status badge above the name. The [Lucide clock](https://lucide.dev/icons/clock) supplies the circular outline and hand proportions. Line weights, sizing and text placement are project choices.

In Field / Boards / Soon the Playground shows one area at the regular field scale. Set its size, turn it by a quarter turn, choose a blur colour, clear its label or zoom out. Colours compares all four shades. Labels shows a short, empty and truncated name. Placements uses the six review rectangles below. Zoom shows the same rectangle at 100%, 25% and 10%.

## Shape editor

The owner requested a blurred area like the existing field on 2026-12-22. Open **Shape editor** under Examples to draw. The [editor](../src/components/field/SoonEditor.tsx) follows the [PCB opening editor](../src/components/field/BoardEditor.tsx) and the [shared presentation rules](storybook-presentation.md). The Playground remains one passive marker. The starting sketch simplifies the Nucleo ST-LINK region of the former drawing from (0.6, 4.2) to (44.8, 24.3) mm. It illustrates the owner's reference. Coordinates and shades in the sketch are illustrative.

Choose Rectangle, Ellipse or Line and drag across the area. Select a shape to move it or drag its two handles to resize it. Add shape, the shape list and four numeric fields offer the same operations without dragging, following [WCAG 2.5.7](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html). The coordinates are percentages of the inset drawing area, measured from the top left before rotation. The editor fits the area to the available space. Show badge affects the editor only. Use Duplicate, Remove, Clear shapes and Undo to edit the list. Storybook's native Reset controls restores the example.

The [gesture model](../src/components/field/soon-gesture.ts) keeps the pointer offset from a handle and preserves the opposite corner. A click with a drawing tool places a preset shape. Dragging draws from the start point, even if the first segment is horizontal or vertical. A rectangle or ellipse crossing zero extent keeps one coordinate step until the pointer passes its opposite side. Lines can be exactly horizontal or vertical. The visible handles are 10 CSS pixels across on a large shape. Their transparent targets extend to 24 CSS pixels when space permits. The numeric inputs provide an alternative on smaller shapes. These dimensions belong to the editor.

The [pointer loop](../src/components/field/use-soon-drag.ts) updates the preview once per frame. One drag adds one entry to Undo. Press Escape during a drag to cancel it. Native pointer cancellation or loss of capture also restores the starting position.

An empty list uses one blurred fill. Otherwise each shape inherits the area colour until given its own. Overlaps follow list order. The four choices use the project's neutral scale at 950, 700, 400 and 300 for Black, Dark grey, Grey and Light grey. Grey is the default. Black gets a soft rim so it remains visible against a dark board. Text uses a contrasting neutral on a single fill. The badge contains the clock and status alone. A separate caption sits below it. A patterned background gives the caption a contrasting outline.

The [field canvas](../src/components/field/body-paint.ts), used when a cell is smaller than 5 px, and the [SVG drawing](../src/components/field/Soon.tsx) share [the model](../src/schematic/soon.ts). The canvas paints the blurred picture without the badge. The [Gaussian blur](https://www.w3.org/TR/filter-effects-1/#funcdef-filter-blur) uses a standard deviation of 0.22 cells, or 0.5588 mm in the drawing. For very small areas the preview limits it to one sixth of the short side. The inset is 1.5 times that value, up to one quarter of the short side. The preview clips the group at the footprint. The badge, name and neighbouring artwork stay outside the filter.

The limit of 24 shapes is a local editor choice to keep a full preview below 40 SVG elements including text overhead. The editor uses tenths of a percent for [drawing links](../src/docs/soon-drawing.ts) through [Storybook Args](https://storybook.js.org/docs/writing-stories/args#setting-args-through-the-url). The renderer accepts only bounded geometry, known colours and supported shape types. A drawing cannot add custom markup, connection points or actions.

## Assembly drawings

The [24 reserved areas](../src/schematic/boards/reservations.ts) use the field palette. Rectangles and ellipses describe the housings, openings, latches, chips and shunts. A bounded socket array draws at most 80 hollow marks in a single path. They have no hit targets. The default assembly badge shows only the clock and status. A reservation has a separate optional caption. Its full service name is still available through the accessible image name.

The assembly limits blur to 0.32 drawing units, 0.19 for sockets, and one fourteenth of the short side for small details. Long strips are drawn at a reduced internal scale and enlarged as a group. The standalone editor keeps its original blur and four neutral colour choices. [Assembly tests](../tests/sim/board-reservations.test.ts) cover shape bounds, rotations, contact counts and the independent caption. In the Open assembly the [temporary P15](board-assembly.md) replaces the standalone review rectangle below.

## Reference layouts

Each size comes from the corresponding review layout, in millimetres before rotation. The hardware sources identify the positions. The rectangles are drawing estimates, unsuitable for manufacturing or checking component clearance.

| Board | Area | Width × height | Angle | Hardware evidence |
|---|---|---|---|---|
| Nucleo F429ZI | CN14 Ethernet | 16.3 × 15.4 | 0° | [MB1137 B-01 schematic, archived copy](https://github.com/DutchEngineer/STM32F429_NUCLEO_LWIP_FREERTOS/blob/master/MB1137.pdf) |
| Netduino Plus 2 | J9 Ethernet | 14.6 × 20.2 | 90° | [Netduino Plus 2 hardware](https://github.com/WildernessLabs/Netduino_Hardware/tree/master/N2_Plus) |
| Netduino Plus 2 | J8 microSD | 14.2 × 15.9 | 0° | [Netduino Plus 2 hardware](https://github.com/WildernessLabs/Netduino_Hardware/tree/master/N2_Plus) |
| Open746I-C | P15 LCD ribbon | 23.5 × 6.3 | 0° | [Waveshare schematic](https://files.waveshare.com/upload/1/12/Open746I-C-Schematic.pdf) |
| STM32F4 Discovery | CN4 audio output | 8.3 × 14.5 | 0° | [UM1472 Rev 2, p. 34, archived copy](https://mail.joe-c.de/media/files/stm32f4discovery-board.pdf#page=34) |
| STM32F4 Discovery | U9 microphone | 4.7 × 3.8 | 90° | [UM1472 Rev 2, p. 34, archived copy](https://mail.joe-c.de/media/files/stm32f4discovery-board.pdf#page=34) |

## Scale and verification

The board provides the centre. Width and height follow the [field editor's 0.3–60 mm limits](../src/components/field/FixedLinkControls.ts). Four right-angle orientations cover the review layouts. The label follows the screen horizontally. At other board angles the [layout function](../src/schematic/soon.ts) uses an inscribed square with side equal to the shorter dimension divided by the sum of the absolute sine and cosine.

The [24 px grid](../src/schematic/grid.ts) corresponds to [2.54 mm](../src/schematic/usb-connectors.ts) at 100%. Auto follows the [field thresholds](../src/components/field/smd-led-detail.ts). Full starts at 12 pixels per cell. Simple starts at 5 pixels per cell and shows only the clock inside the area. Silhouette keeps the footprint. Below 6 pixels on the short side the icon is suppressed even with detail forced. The drawing fits the font to the smaller of 1.32 mm, one sixth of the available width and one quarter of the available height. Full shows the text from 11 screen pixels upward and keeps its geometry fixed as the view grows. The name requires 3.9 em in height. Longer names are shortened visually.

The marker communicates status through shape and text as described in [WCAG 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html). Check the clock against [3:1 for meaningful graphics](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) and the text against [4.5:1 for normal text](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html). The badge border is decorative. A very small silhouette communicates only the reserved space. Zoom in to read its status.

[Model and rendering tests](../tests/sim/soon.test.ts) cover screen projections, rejection of obsolete designs, all six positions, editor bounds, text escaping and reduced detail. [Story tests](../src/components/field/Soon.stories.tsx) verify the single passive image, the examples and zoom transitions.
