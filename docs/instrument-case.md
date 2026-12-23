# InstrumentCase

[Field / Mechanical / InstrumentCase](../src/components/field/InstrumentCase.stories.tsx) draws the closed case of a small USB logic analyser. The [geometry](../src/schematic/instrument-case.ts) and [renderer](../src/components/field/InstrumentCase.tsx) set its size, angle and two printed lines.

[SparkFun TOL-18627](https://www.sparkfun.com/usb-logic-analyzer-24mhz-8-channel.html) lists 54.7 × 27.4 × 14.1 mm. Its photo shows a dark case with a label plate towards the USB end. The plate takes 72% of the length. This share and the marks for the two openings are illustration choices.

The shrouded header of two rows by five is a [PinHeader](pin-header.md) with Box side set. It needs no part of its own.

The drawing follows variant B, Inset, from the component studio. Auto shows the plate from 2 pixels per cell. The openings and the print appear from 10. The print stays inside the plate at any angle and shift.
