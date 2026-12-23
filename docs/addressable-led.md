# AddressableLed

[Field / Indicators / AddressableLed](../src/components/field/AddressableLed.stories.tsx) draws a WS2812B type package with the colour it currently shows. The [package catalogue](../src/schematic/addressable-led.ts) and the [renderer](../src/components/field/AddressableLed.tsx) are independent of the solver. The part is a candidate and waits for the owner's approval.

## Packages

| Package | Body | Across contacts | Lens, outer and inner | Contact width | Source |
|---|---|---|---|---|---|
| 5050 | 5.0 mm | 5.4 mm | 4.00 and 3.35 mm | 0.9 mm | [WS2812B-V6](http://www.world-semi.com/web/userfiles/productfile/WS2812B_V5WDatasheet_V6.1_EN.pdf) |
| 3535 | 3.46 mm | 3.8 mm, estimate | 2.85 and 2.2 mm | 0.63 mm, estimate | [WS2812B-Mini-V3](https://www.peace-corp.co.jp/data/WS2812B-Mini-V3_V3.0_EN.pdf) |

The Mini sheet does not dimension its contacts. Their span, width and position are scaled from its outline drawing. The size of the cut corner is a drawing choice.

Seen from above with the cut corner at the lower right, both packages have VDD at the upper left, DOUT at the lower left, VSS at the cut corner and DIN at the upper right. The 2020 package has a rectangular window and another pin order, so it needs a drawing of its own.

## Live colour

`rgb` takes a colour word such as `0x8b5cf6`. Zero, no value and an invalid word leave the lens dark. The lens keeps the hue and lifts a weak colour to a readable level. The halo follows the strongest channel. This is the rule the [field](../src/components/field/ComponentView.tsx) already uses for its pixels.

The colour reaches the drawing only through `--pixel-color` and `--pixel-halo`. An animation loop can keep a `ref` to the group and call [paintPixel](../src/components/field/addressable-led-light.ts) without rendering the part again. The Playground builds the word from three shares.

## Scale

| Pixels per cell | Drawing |
|---|---|
| 12 and above | Body, contacts, cut corner, lens, halo and caption |
| 5 to below 12 | Body and lens |
| Below 5 | Body in the live colour |

Angle and Mirror move the cut corner and the contacts together. The [tests](../tests/sim/addressable-led.test.ts) check the sizes, the colour rule, live writes and the three levels.
