# InstrumentCase

[Field / Mechanical / InstrumentCase](../src/components/field/InstrumentCase.stories.tsx) draws the closed case of a small USB logic analyser. The [geometry](../src/schematic/instrument-case.ts) and [renderer](../src/components/field/InstrumentCase.tsx) set its size, angle, print and channel names.

[SparkFun TOL-18627](https://www.sparkfun.com/usb-logic-analyzer-24mhz-8-channel.html) lists 54.7 × 27.4 × 14.1 mm. The width includes the header that sticks out of the case. The maker's [top view with a ruler](https://www.sparkfun.com/media/catalog/product/1/8/18627-USB_Logic_Analyzer_-_24MHz_8-Channel-02.jpg) gives a shell of about 48.5 mm. The label and header sizes come from the same photo, so perspective limits their accuracy. The label is drawn in one dark shade.

The drawing follows variant C from the component studio. The name starts at the left of the label and takes two lines when that makes it larger. Channel names are settings, given by rows from top to bottom. Each row stands level with a row of contacts at 2.54 mm. The names stay upright on a turned case.

The print stays clear of the parts that stand on the case. The [placement standard](board-standard.md) reports a USB connector or an LED that covers a word. Mirror moves the header to the other end and keeps every word readable.

The contacts are a separate [PinHeader](pin-header.md) on top of the light socket.

Auto shows the label and socket from 2 pixels per cell. The rim, print and channel names appear from 10. A case too small for the names shrinks them.
