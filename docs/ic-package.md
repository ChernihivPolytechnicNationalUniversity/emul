# IcPackage

[Field / Packages / IcPackage](http://localhost:6006/?path=/docs/field-packages-icpackage--docs) draws the physical housing and visible leads of a chip mounted on a board or module. [IcSymbol](ic-symbol.md) owns schematic pins and their wiring. The package has no pin targets or electrical model of its own.

## Reference drawings

The owner selected the studio's D (Focus) on Black Pill and Core746I and requested longer visibility of both bodies and leads when zooming out. The six [package examples](../src/schematic/ic-package.ts) use the top-view envelopes in the εmul board inventory. Width and height include leads for surface-mount packages. For the DIP they describe the plastic case, with the socket extending beyond it. These are drawing dimensions. Use the manufacturer's documentation for fabrication.

| Example | Drawing in mm | Layout and source |
|---|---|---|
| Black Pill U1 | 7.6 × 7.6 | 48 perimeter pads, [WeAct MiniF4x1Cx V3.1 schematic](https://github.com/WeActStudio/WeActStudio.MiniSTM32F4x1/blob/master/Hardware/MiniF4x1Cx_V31%20SchDoc.pdf) |
| Core746I U1 | 26.6 × 26.6 | 176 leads, [Core746I schematic](https://files.waveshare.com/upload/7/76/Core746I-Schematic.pdf) and [Waveshare kit](https://www.waveshare.com/product/open746i-c-standard.htm) |
| Uno ZU4 and U1 | 35.5 × 6.4 and 6.5 × 6.8 | DIP-28 in a socket and SOT-223, [Arduino Uno Rev3 CAD](https://docs.arduino.cc/static/6bb7a3ca51ebee82a252f60c0b418787/A000066-cad-files.zip) |
| Netduino U5 and U1 | 10.2 × 7.8 and 6.6 × 9.6 | Two rows of 14 leads and a DPAK tab with a short centre lead, [Wilderness Labs BOM and placement](https://github.com/WildernessLabs/Netduino_Hardware/tree/master/N2_Plus) |

The source documents identify board parts. Case proportions, corners, palette, reference dots and markings follow the approved illustration. A printed model name identifies an example and need not match a production lot code.

## Controls

Choose the layout, dimensions, physical pin count, finish, angle and mirror setting. Width and height accept 0.3–60 mm and general layouts accept 2–208 terminals, matching the studio inspector. The DIP socket keeps 28 positions at up to 2.54 mm pitch. The two tabbed forms keep three leads. Changing layout normalises their pin count. The three finishes follow the studio's Ink, Silver and Ivory choices. Ink uses the theme foreground.

The orientation mark follows the case. Mirroring reverses only the package geometry. Two independently editable lines share a size, angle and horizontal and vertical offset within the case. A separate board caption uses the [common label model](../src/schematic/part-label.ts). Each inscription retains its values when hidden. The range, offsets and automatic fitting follow [PushButton](push-button.md).

## Scale

The renderer compares the smallest pitch of the drawn marks with a two-screen-pixel interval, reserving samples for a lead and an intervening gap. This is an εmul visibility rule derived from the approved drawing and the existing [field marker threshold](../src/components/field/detail.ts). It does not guarantee human legibility. Below the threshold, the package shows continuous terminal banks. Below five pixels on the short side of an unresolved package, its silhouette remains. The board overview keeps each projected IC envelope at least two pixels across visible even in dense areas. Its screen-space threshold is separate from the detail of the leads.

The owner requested fewer, more widely spaced strokes on dense four-sided packages after reviewing the STM32F746IGT6. The drawing uses at most 16 marks per edge in **Four sides**. The inspector and SVG `data-pins` keep the physical count. The other five layouts keep one mark per terminal. The cap is an εmul illustration choice.

The reference view is Core746I at 25% zoom. At 24 px per 2.54 mm cell its 26.6 mm edge has a drawn row spanning 62% of the edge, or 38.96 px on screen. The [renderer](../src/components/field/IcPackage.tsx) assigns 58% of each interval to metal. With 42% left for spacing, 16 is the largest number of evenly spaced marks that leaves a one-pixel gap between neighbours. With 44 intervals the gap would be 0.37 px. With 16 it is 1.02 px. The same cap applies at every scale so marks stay in place while zooming.

| Package | Physical pins | Marks at full detail | Lowest whole zoom with separate marks |
|---|---:|---:|---:|
| Core746I U1 | 176 | 64 | 21% |
| Nucleo F429ZI U8 | 144 | 64 | 24% |
| STM32F4 Discovery U4 | 100 | 64 | 34% |
| Olimex H405 U1 | 64 | 64 | 46% |
| Black Pill U1 (Leadless) | 48 | 48 | 43% |

[Tests](../tests/sim/ic-package.test.ts) verify all six cases, the exact switching boundaries, mirrored geometry, print fitting and rejected dimensions. [Packages](http://localhost:6006/?path=/story/field-packages-icpackage--packages) compares layouts, while [Zoom](http://localhost:6006/?path=/story/field-packages-icpackage--zoom) shows successive zoom levels around the Black Pill and Core746I thresholds.
