# DisplayPanel

[Field / Displays / DisplayPanel](../src/components/field/DisplayPanel.stories.tsx) draws the glass of a display with its frame and leaves the active area free for a live picture. The [panel catalogue](../src/schematic/display-panel.ts) and the [renderer](../src/components/field/DisplayPanel.tsx) are independent of the solver.

## Panels

All sizes are width by height in millimetres. The offset runs from the centre of the body to the centre of the active area, right and down.

| Package | Body | Window | Active area | Offset | Source |
|---|---|---|---|---|---|
| 16 × 2 LCD | 71.2 × 25.2 | 66.0 × 16.0 | 56.2 × 11.5 | 0, 0.5 | [Vishay LCD-016M002B](https://www.vishay.com/docs/37217/016m002b.pdf) |
| 0.96" OLED | 26.7 × 19.26 | 23.744 × 12.864 | 21.744 × 10.864 | 0, −2.098 | [Univision UG-2864HSWEG01](https://cdn-shop.adafruit.com/datasheets/UG-2864HSWEG01.pdf) |
| 0.91" OLED | 30 × 11.5 | 24.384 × 7.584 | 22.384 × 5.584 | −1.708, −0.858 | [Univision UG-2832HSWEG02](https://cdn-shop.adafruit.com/datasheets/UG-2832HSWEG02.pdf) |
| 7" TFT | 164.9 × 100 | 156.9 × 89.63 | 154.21 × 85.92 | −1.725, −2.07 | [Riverdi RVT70HSUNWN00](https://download.riverdi.com/RVT70HSUNWN00/DS_RVT70HSUNWN00_Rev.1.0.pdf) |

The LCD body is the metal bezel. Its 80 × 36 mm circuit board belongs to the [module](board-assembly.md#modules). Its 32 characters measure 2.95 × 5.55 mm at a pitch of 3.55 × 5.95 mm and fill the active area exactly. The strip on an OLED is the ledge that carries the driver.

The 7" outline is Riverdi's. The [Waveshare 7" module](https://www.waveshare.com/product/displays/7inch-capacitive-touch-lcd-f.htm) states the same 154.21 × 85.92 mm active area, and the [board drawing](https://www.waveshare.com/img/devkit/LCD/7inch-Capacitive-Touch-LCD-F/7inch-Capacitive-Touch-LCD-F-size.jpg) shows lines about 100 mm apart for the panel. The [module](board-assembly.md#modules) places this outline on a 164.90 × 124.27 mm board. Corner radii and tones are drawing choices.

## The picture

Pass the picture as the child of the panel. It lands in a `foreignObject` that covers the active area, keeps its place at every level of detail and turns with the panel. A canvas or SVG that fills its parent works. An empty panel shows the character cells or the outline of the active area at full detail.

On a board the panel draws the simulation itself. `picture` names the simulated display, `feed` delivers its frames and `onTouch` receives the finger in display pixels. The [canvas](../src/components/field/DisplayGlass.tsx) is painted between React renders and the backlight sets its brightness.

`glass` tints the window around the picture through `--panel-glass`. A backlit LCD needs it, because its window is larger than the active area. The dark default stays dark in both themes, like the [screens on the field](../src/components/field/ComponentView.tsx).

There is no mirror. A display never shows a reflected picture, and the angle covers every way to mount it. The sample text in the Playground uses the [HD44780 character set](../src/sim/hd44780-a00.ts) and runs no firmware.

## Scale

| Pixels per cell | Drawing |
|---|---|
| 10 and above | Body, window, ledge, empty picture area and caption |
| 4 to below 10 | Body, window and ledge |
| Below 4 | Body and window |

The picture stays at every level. The [tests](../tests/looks/display-panel.test.ts) check the drawings' dimensions, the slot and the three levels.
