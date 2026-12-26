# Trimmer

[Field / Controls / Trimmer](../src/components/field/Trimmer.stories.tsx) draws a small open SMD trimmer with a cross slot. Drag the slot, click on either half, or use the keyboard. The [geometry](../src/schematic/trimmer.ts) and [renderer](../src/components/field/Trimmer.tsx) take the wiper position from 0 to 100% and report whole percent. The part has no resistance of its own. On a board it stands for one property of the module: the definition says which position a value gives and which value a position gives.

| Package | Body in mm | Travel | Source |
|---|---|---|---|
| TC33X | 3 × 3.8 | 270° | [Bourns TC33](https://www.bourns.com/docs/product-datasheets/tc33.pdf), page 1: slot 2.1 × 0.5 mm, end terminals 0.65 mm, wiper terminal 1.5 mm |
| PVZ3A | 3.1 × 3.6 | 230° | [Murata PVZ3](https://media.digikey.com/pdf/Data%20Sheets/Murata%20PDFs/PVZ3%20Trimpot.pdf): rotor Ø 3 mm |

The trimmer on the LX-LCBST module is unidentified. Its photo shows an open part with three terminals and a cross slot. TC33X is the starting choice because its slot and terminals look the same. PVZ3A reuses the slot and terminals of TC33X. The TC33X rotor of 2.7 mm, the terminal depth and the longer index arm are illustration choices.

The drawing follows variant B, Screw, from the component studio. Auto shows the slot from 6 pixels per cell and the terminals from 14. The index arm points at the wiper position at both levels.

A drag turns the slot by the angle the pointer covers around the centre. It stops at the ends of the track and leaves them at once in the other direction. A click moves five percent towards that side of the screen. The control follows the [WAI slider pattern](https://www.w3.org/WAI/ARIA/apg/patterns/slider/). Arrow keys move one percent, Shift with an arrow or Page keys ten, Home and End reach the stops. A press never reaches the board under the part.
