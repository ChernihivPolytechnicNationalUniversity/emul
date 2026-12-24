# PushEncoder

[Field / Controls / PushEncoder](../src/components/field/PushEncoder.stories.tsx) draws an EC11 rotary encoder with a push switch, as on KY-040. The [geometry](../src/schematic/push-encoder.ts) and [renderer](../src/components/field/PushEncoder.tsx) take a detent count and a pressed state. The count has no limits. Phases A and B belong to the circuit. A layout binds the shaft with `bind` and the switch with `push`.

The [Alps EC11E catalogue](https://d2sni0x5a02us0.cloudfront.net/assets/catalog/product-catalog-ec-all.en.pdf), pages D-7 and D-8, gives a body of 11.7 × 12 mm and a shaft of 6 mm cut 1.5 mm from its axis. Terminals A, C and B sit below at 2.5 mm pitch, D and E above. The base ring of 9 mm, the bushing of 7.2 mm, the lugs and the terminal reach are scaled from the front view.

| Shaft | Drawing | Source |
|---|---|---|
| Flat | The flat faces up at the first detent | EC11E drawing |
| Serrated | Eighteen teeth, an illustration count | EC11M in the same catalogue |
| Knob | Ø 15 mm cap that covers the body, with a light skirt that keeps the focus outline visible | [Parallax KY-040](https://www.parallax.com/products/ky-040-rotary-encoder-module-15-16-5-mm-with-knob) |

Alps lists 18, 30 and 36 detents. KY-040 modules are sold with 20, so 20 is the starting choice. The pointer on the bare shafts is a drawing aid.

The drawing follows variant B, Flat, from the component studio. Auto shows the ring and pointer from 5 pixels per cell. Lugs, terminals and shaft details appear from 12.

Press inside the shaft radius to close the switch. The target grows to 6 pixels when zoomed out and never exceeds 4.5 mm. Drag around it to turn by whole detents, or click on either side for one. Arrow keys turn, also while Space or Enter holds the switch. Release, cancellation and focus loss open it. The control follows the [WAI spinbutton pattern](https://www.w3.org/WAI/ARIA/apg/patterns/spinbutton/). A press never reaches the board under the part.
