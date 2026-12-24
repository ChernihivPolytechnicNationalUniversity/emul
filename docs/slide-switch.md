# SlideSwitch

[Field / Controls / SlideSwitch](http://localhost:6006/?path=/docs/field-controls-slideswitch--docs) shows one latching control with two or three positions, named A, B and C along its travel.

Drag the grip with a mouse, pen or finger. It follows the pointer between its ends and falls to the nearest position on release. The state changes as the grip passes from one position to the next, once per crossing. An overlap of an eighth of a step keeps a trembling hand on the boundary from chattering. At a small zoom, where a step would be under 12 pixels on the screen, the grip moves slower than the pointer so that each step still takes 12 pixels and the middle is easy to stop in. Escape or a cancelled touch returns the grip to where it started. A press that moves less than 4 pixels is a click. A finger on the switch never scrolls the page: the component cancels `touchstart` itself, because Chromium ignores `touch-action: none` on an SVG group inside a scrollable page.

A click on a three-position switch goes to one of three equal zones over the whole length of the case. No zone gets narrower than 24 CSS pixels, the minimum of [WCAG 2.2 Target Size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html). When three do not fit, a click beside the grip moves it one position that way, and a click on the grip steps through the positions and turns back at the ends. A two-position switch changes over anywhere on the case. Clicking and the keys also cover [WCAG 2.5.7 Dragging Movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements).

| Key | Effect |
|---|---|
| Arrows | Move the grip one position the way the arrow points on the screen, in any rotation and mirrored. Across the travel axis, Right and Up go towards the last position |
| Home, End | First and last position |
| Space, Enter | Next position, then back to the first |

Two positions follow the [WAI switch pattern](https://www.w3.org/WAI/ARIA/apg/patterns/switch/), and the checked state is B. Three positions follow the [slider pattern](https://www.w3.org/WAI/ARIA/apg/patterns/slider/), with the signal name in `aria-valuetext` and the axis in `aria-orientation`. That pattern allows reversed arrows where they are more intuitive, which covers a grip that travels down or to the left. The state is the place of the grip. It does not mean that the circuit is powered.

## Open746I-C

| Part | Case in mm | Terminals | Rotation | A | B | C | Start |
|---|---|---|---|---|---|---|---|
| Base S2 | 9 × 3.6 | 6 | 270° | U5V | 5VDC | | A |
| Core S1 (BOOT) | 9 × 3.6 | 6 | 0° | FLASH | SYSTEM | | B |
| Core SW1 | 13 × 3.6 | 8 | 270° | 5Vin | U5VIN | USB | C |

The [Waveshare base schematic](https://files.waveshare.com/upload/1/12/Open746I-C-Schematic.pdf) and [Core746I schematic](https://files.waveshare.com/upload/7/76/Core746I-Schematic.pdf) fix the number of positions.

- S2 has terminals 1 5VDC, 2 5Vin and 3 U5V, repeated on 4 to 6. Its symbol bridges 1 with 2 and 4 with 5 and leaves 3 and 6 open. The middle terminal is the common, so there are two positions. The three printed names belong to the three terminals.
- S1 has terminals 1 3.3V, 2 BOOT0 through 10 kΩ and 3 GND. It has two positions.
- SW1 has terminals 1 and 8 USB_5V, 2 and 7 U5VIN, 3 and 6 5V, 4 and 5 5Vin. The common 5V reaches one of three supplies. U5VIN appears nowhere else on the module sheet, so the middle position leaves the module without 5 V.

The makers of the fitted parts are unknown. Their cases and terminals match the [C&K JS series](https://media.distrelec.com/Web/Downloads/_t/ds/js_eng_tds.pdf), pages I-50 to I-53, which supplies the numbers. DPDT is 9 × 3.6 mm with a 2.5 mm pitch. DP3T is 13 × 3.6 mm with gaps of 2, 4 and 2 mm. The grip travels 2 mm per position. Photographs of the lab board show the same terminal gaps. The drawing keeps the terminals inside the case outline, so it is unsuitable as a footprint.

A two-position part keeps its state as `on`. SW1 keeps `position`, counted from A. An `on` saved before the third position existed still reads as USB, and `off` as 5Vin.

## Drawing and motion

The approved Grip D design has three ribs. The case uses 6% foreground in the secondary fill for a slightly grey surface. The colour mix and the grip size are illustration choices. [Geometry](../src/schematic/slide-switch.ts) and [rendering](../src/components/field/SlideSwitch.tsx) share the field grid and colour tokens. Auto shows full detail at 10 pixels per cell, hides the leads and ribs below 10 and keeps only the case and grip below 5. These thresholds follow the studio switch profile.

The grip and its ribs slide as one group with the same 300 ms ease-out transform as the USB and DC plugs. A new position redirects the grip from where it is. While held, it follows the pointer without animation. Mounting, zoom and a change of detail do not move it, and reduced motion places it at once.

Package loads a real case. Custom opens the width along the travel axis, the height across the two terminal rows, and the number of positions, which sets six or eight terminals. In a custom case too short for 2 mm steps the travel shrinks to keep the grip on its track. The 0.3 to 60 mm editor range follows the studio package fields. Mirror swaps the two ends before rotation. The [label](../src/schematic/part-label.ts) has its own angle, offset, gap and size. Edits keep the current position except for Start position and Reset controls. The preview changes no placed circuit.

[Geometry tests](../tests/sim/slide-switch.test.ts) check the sourced sizes, gaps and travel, every key and press, and one closed path per position. [SW1 tests](../tests/sim/open746-sw1.test.ts) solve the module supply in all three positions. [Browser tests](../tests/storybook/slide-switch.test.ts) reach every position by drag, click, touch and keyboard in four rotations, mirrored too, at full size and at the smallest zoom, and measure the motion.
