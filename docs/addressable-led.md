# AddressableLed

[Field / Indicators / AddressableLed](../src/components/field/AddressableLed.stories.tsx) draws a WS2812B type package with the colour it currently shows. The [package catalogue](../src/schematic/addressable-led.ts) and the [renderer](../src/components/field/AddressableLed.tsx) are independent of the solver.

## Packages

| Package | Body | Across contacts | Lens, outer and inner | Contact width | Source |
|---|---|---|---|---|---|
| 5050 | 5.0 mm | 5.4 mm | 4.00 and 3.35 mm | 0.9 mm | [WS2812B-V6](http://www.world-semi.com/web/userfiles/productfile/WS2812B_V5WDatasheet_V6.1_EN.pdf) |
| 3535 | 3.46 mm | 3.8 mm, estimate | 2.85 and 2.2 mm | 0.63 mm, estimate | [WS2812B-Mini-V3](https://www.peace-corp.co.jp/data/WS2812B-Mini-V3_V3.0_EN.pdf) |

The Mini sheet does not dimension its contacts. Their span, width and position are scaled from its outline drawing. The size of the cut corner is a drawing choice.

Seen from above with the cut corner at the lower right, both packages have VDD at the upper left, DOUT at the lower left, VSS at the cut corner and DIN at the upper right. The 2020 package has a rectangular window and another pin order, so it needs a drawing of its own.

## Live light

`rgb` takes a colour word such as `0x8b5cf6`. Zero, no value and an invalid word leave the lens dark. Each channel of a WS2812B runs at full current for its share of the time, so a share is an amount of light and the channels add as light. The result is encoded for the screen, which makes mixed colours paler than the same word read as a screen colour: `0xff8000` looks amber.

The lens, core and halo are those of [SmdLed](../src/components/field/SmdLed.css), and the level is the square root of the light, the rule of [led-light.ts](../src/sim/led-light.ts). One channel at its full share already gives the top level.

The light reaches the drawing only through the variables of SmdLed. An animation loop can keep a `ref` to the group and call [paintPixel](../src/components/field/addressable-led-light.ts) without rendering the part again. The Playground builds the word from three shares.

Show corner mark hides the triangle at pin three.

## On a board

The 8-LED stick, the three rings and the 8 × 8 matrix place this component through their [layouts](board-assembly.md#modules). There `index` is the place of the LED in the chain and `feed` brings the colours, so a new frame repaints the lens without rendering the board. A single LED on the field keeps its [IcSymbol](ic-symbol.md).

## Scale

| Pixels per cell | Drawing |
|---|---|
| 5 and above | Body, contacts, cut corner, lens and caption |
| 3 to below 5 | Body and lens |
| Below 3 | Body in the live colour |

A lit LED keeps its [halo](board-assembly.md#zoom-and-lettering) at all three sizes.

Angle and Mirror move the cut corner and the contacts together. The [tests](../tests/looks/addressable-led.test.ts) check the sizes, the light, live writes and the three levels.
