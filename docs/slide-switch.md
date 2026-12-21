# SlideSwitch

[Field / Controls / SlideSwitch](http://localhost:6006/?path=/docs/field-controls-slideswitch--docs) shows one latching, two-position control. Click or tap the grip. Space and Enter operate the focused switch. A second activation reverses it. The [WAI switch pattern](https://www.w3.org/WAI/ARIA/apg/patterns/switch/) supports Space, optional Enter and a stable accessible name. The checked state maps to B. It does not mean that the circuit is powered.

## Open746I-C

The [Waveshare base schematic](https://files.waveshare.com/upload/1/12/Open746I-C-Schematic.pdf), [Core746I schematic](https://files.waveshare.com/upload/7/76/Core746I-Schematic.pdf) and [kit photographs](https://www.waveshare.com/product/open746i-c-standard.htm) distinguish the three installations. The [board definition](../src/schematic/components/open746i-c.ts) supplies the initial positions in Packages. Sizes and visible leads below are the studio’s drawing estimates based on those boards. They are unsuitable as fabrication footprints.

| Part | Span in mm | Leads | Rotation | A | B | Start |
|---|---|---|---|---|---|---|
| Base S2 | 8.7 × 3.9 | 6 | 270° | U5V | 5VDC | A |
| Core S1 (BOOT) | 8.8 × 3.6 | 6 | 0° | FLASH | SYSTEM | B |
| Core SW1 | 13.3 × 5 | 8 | 270° | 5Vin | USB | B |

The approved Grip D design has three ribs. The case uses 6% foreground in the secondary fill for a slightly grey surface. The colour mix and the 0.252 body-length displacement on either side of the centre are illustration choices. [Geometry](../src/schematic/slide-switch.ts) and [rendering](../src/components/field/SlideSwitch.tsx) share the field grid and colour tokens. Auto shows full detail at 10 pixels per cell, hides the leads and ribs below 10 and keeps only the case and grip below 5. These thresholds follow the studio switch profile.

Set width along the travel axis and height across the two lead rows before rotation. The 0.3–60 mm editor range follows the studio package fields. Mirror swaps the two ends before rotation. The [label](../src/schematic/part-label.ts) has its own angle, offset, gap and size. Edits keep the current position except for Start in B and Reset controls. The preview changes no placed circuit.

[Geometry tests](../tests/sim/slide-switch.test.ts) compare both throws with the board and check the envelope at all three tiers. [Browser tests](../tests/storybook/board-controls.test.ts) exercise both themes, input methods, motion, mirroring, zoom and reset.
