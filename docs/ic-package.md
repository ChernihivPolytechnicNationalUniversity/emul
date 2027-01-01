# IcPackage

[Field / Packages / IcPackage](http://localhost:6006/?path=/docs/field-packages-icpackage--docs) draws the physical housing and visible leads of a chip mounted on a board or module. [IcSymbol](ic-symbol.md) owns schematic pins and their wiring. The package has no pin targets or electrical model of its own.

## Reference drawings

The owner selected the studio's D (Focus) on Black Pill and Core746I and requested longer visibility of both bodies and leads when zooming out. The eight [package examples](../src/schematic/ic-package.ts), one per layout, take their sizes from the [case catalogue](part-standard.md#case-sources). Width and height include leads for surface-mount packages. For the DIP they describe the plastic case, with the socket extending beyond it to 35.43 × 10.16 mm, as on the [3M 4800 series](https://multimedia.3m.com/mws/media/218496O/3m-tm-dip-socket-4800-series-ts1099.pdf?&fn=ts1099.pdf). Use the manufacturer's documentation for fabrication.

| Example | Drawing in mm | Layout and source |
|---|---|---|
| Black Pill U1 | 7 × 7 | 48 perimeter pads, [WeAct MiniF4x1Cx V3.1 schematic](https://github.com/WeActStudio/WeActStudio.MiniSTM32F4x1/blob/master/Hardware/MiniF4x1Cx_V31%20SchDoc.pdf) |
| Core746I U1 | 26 × 26 | 176 leads, [Core746I schematic](https://files.waveshare.com/upload/7/76/Core746I-Schematic.pdf) and [Waveshare kit](https://www.waveshare.com/product/open746i-c-standard.htm) |
| Uno ZU4 and U1 | 34.67 × 7.24 and 6.5 × 7 | DIP-28 in a socket and SOT-223, [Arduino Uno Rev3 CAD](https://docs.arduino.cc/static/6bb7a3ca51ebee82a252f60c0b418787/A000066-cad-files.zip) |
| Netduino U5 and U1 | 10.2 × 7.8 and 6.54 × 9.91 | Two rows of 14 leads and a DPAK tab with a short centre lead, [Wilderness Labs BOM and placement](https://github.com/WildernessLabs/Netduino_Hardware/tree/master/N2_Plus) |
| Nucleo U6 | 3 × 3 | Six pads under two opposite edges, [ST LD39050](https://www.st.com/resource/en/datasheet/ld39050.pdf) |
| Discovery U8 | 1.44 × 1.94 | Eleven bumps under a flip chip, [ST EMIF02-USB03F2](https://www.st.com/resource/en/datasheet/emif02-usb03f2.pdf). From above only the back of the die and the dot at A1 are visible, so the bumps are not drawn. The owner chose the light square-cornered die with the dot alone on 2026-12-23; the logo and the code of the real marking are left out |
| Pico 2 W U4 | 12.16 × 10.37 | The metal can over the CYW43439 and its parts, [Pico 2 W datasheet](https://datasheets.raspberrypi.com/picow/pico-2-w-datasheet.pdf#page=21), figure 12. No leads and no orientation mark. The pins are the 63 balls of the chip inside |

The source documents identify board parts. Corners, palette and markings follow the approved illustration. The body between two rows of leads keeps one proportion and looks deeper than the real one on small packages. SOT-223, DPAK and the four-sided bodies have their real proportions. A printed model name identifies an example and need not match a production lot code.

## Controls

Choose a package to load its layout, size, pin count and lead pitch, or Custom to enter them. Width and height accept 0.3–60 mm and general layouts accept 2–208 terminals, matching the studio inspector. A custom case spreads its leads over the edge. The DIP socket keeps 28 positions at up to 2.54 mm pitch. The two tabbed forms keep three leads. Changing layout normalises their pin count. The three finishes follow the studio's Ink, Silver and Ivory choices. Ink uses the theme foreground.

The orientation mark follows the case. SOT-23, SOT-223, DPAK and the shield can have none, and on the flip chip it takes the place of the missing first bump. Mirroring reverses only the package geometry. Two independently editable lines share a size, angle and horizontal and vertical offset within the case. An optional maker's mark from the [board logos](../src/schematic/boards/board-logos.ts) stands above the lines, turns with them and shares their scale and offset. The D1 mini's ESP8266EX is the only chip that carries one, as on its [photograph](https://www.wemos.cc/en/latest/_static/boards/d1_mini_v3.1.0_1_16x16.jpg). A separate board caption uses the [common label model](../src/schematic/part-label.ts). Each inscription retains its values when hidden. The range, offsets and automatic fitting follow [PushButton](push-button.md).

## Scale

The renderer compares the smallest pitch of the drawn marks with a two-screen-pixel interval, reserving samples for a lead and an intervening gap. This is an εmul visibility rule derived from the approved drawing and the existing [field marker threshold](../src/components/field/detail.ts). It does not guarantee human legibility. Below the threshold, the package shows continuous terminal banks. Below five pixels on the short side of an unresolved package, its silhouette remains. The board overview keeps each projected IC envelope at least two pixels across visible even in dense areas. Its screen-space threshold is separate from the detail of the leads.

The owner requested fewer, more widely spaced strokes on dense four-sided packages after reviewing the STM32F746IGT6. The drawing uses at most 16 marks per edge in **Four sides**. The inspector and SVG `data-pins` keep the physical count. The marks of a standard case fill the same row as its real leads. The flip chip draws none because its bumps are under the die. The other layouts keep one mark per terminal. The cap is an εmul illustration choice.

The reference view is Core746I at 25% zoom, 24 px per 2.54 mm cell. Its 44 leads per edge, 0.5 mm apart, span 21.5 mm. Sixteen marks over the same span are 1.43 mm or 3.39 px apart. The [renderer](../src/components/field/IcPackage.tsx) assigns 58% of each interval to metal, which leaves a gap of 1.42 px. With 44 marks the gap would be 0.50 px. The same cap applies at every scale so marks stay in place while zooming.

| Package | Physical pins | Marks at full detail | Lowest whole zoom with separate marks |
|---|---:|---:|---:|
| Core746I U1 | 176 | 64 | 15% |
| Nucleo F429ZI U8 | 144 | 64 | 19% |
| STM32F4 Discovery U4 | 100 | 64 | 27% |
| Olimex H405 U1 | 64 | 64 | 43% |
| Black Pill U1 (Leadless) | 48 | 48 | 43% |

[Tests](../tests/looks/ic-package.test.ts) verify all eight layouts, the exact switching boundaries, mirrored geometry, print fitting and rejected dimensions. The [catalogue test](../tests/standards/part-standard.test.ts) compares the drawn leads with the makers' pitch. [Packages](http://localhost:6006/?path=/story/field-packages-icpackage--packages) compares layouts, while [Zoom](http://localhost:6006/?path=/story/field-packages-icpackage--zoom) shows successive zoom levels around the Black Pill and Core746I thresholds.
