# FfcTail

[Field / Connectors / FfcTail](../src/components/field/FfcTail.stories.tsx) draws the 40-way flat cable of the 7-inch LCD. The [geometry](../src/schematic/ffc-tail.ts) and [renderer](../src/components/field/FfcTail.tsx) draw the cable and a plate for the contacts. The contacts are a [PinHeader](pin-header.md) placed on the plate. The part exports their forty positions in the order of the [LCD model](../src/schematic/components/lcd7-f.ts).

The [Würth 687740200002](https://www.we-online.com/components/products/datasheet/687740200002.pdf) drawing gives 40 conductors of 0.3 mm at 0.5 mm pitch, a width of 20.5 mm and a support tape of 8 mm. Waveshare ships its LCD with a [40-pin cable with contacts on opposite sides](https://hubtronics.in/7inch-capacitive-touch-lcd-f). Its maker is unknown, so the Würth part supplies the dimensions.

The real contacts are too close to wire on the field. The plate spreads them into two rows of twenty at 2.54 mm, as the LCD model does. It is 5.6 cells deep like the one in the model and has no counterpart on the real cable.

Set the visible length between the module and the plate. The tape covers up to 8 mm and at most half of the cable. Auto shows it from 4 pixels per cell. The conductors appear from 11, where they are at least two pixels apart. The cable is symmetric, so there is no mirror.
