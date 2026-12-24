# Zero-ohm links

[ZeroOhmSelector](http://localhost:6006/?path=/docs/field-contacts-zeroohmselector--docs) moves a chip between two pairs on a three-pad footprint. [ZeroOhmLink](http://localhost:6006/?path=/docs/field-contacts-zeroohmlink--docs) fits or removes a chip on a two-pad footprint. The assembly supplies a boolean state and receives the next value through `onChange`. Omit the callback for static artwork.

## Assembly choices

| Component | False | True | Evidence |
|---|---|---|---|
| [ZeroOhmSelector](../src/components/field/ZeroOhmSelector.tsx) | Chip on 1–2 | Chip on 2–3 | H6–H12 on [Waveshare Open746I-C, sheet 4](https://files.waveshare.com/upload/1/12/Open746I-C-Schematic.pdf#page=4) and the reviewed microscope photo of the seven aligned links. [Watterott SPU and SPD](https://github.com/watterott/USB-Isolator/blob/8d353ce07dfefb73923ab744cf303b34a125a7c8/hardware/USB-Isolator_v11.brd) are additional examples of three-pad 0603 footprints. |
| [ZeroOhmLink](../src/components/field/ZeroOhmLink.tsx) | Two exposed lands | Chip in place | The Nucleo-F429ZI review of [MB1137 B-01](https://github.com/DutchEngineer/STM32F429_NUCLEO_LWIP_FREERTOS/blob/master/MB1137.pdf) and the [top view](https://media.rs-online.com/F9173775-01.jpg) records a zero on SB2–7 and SB12–13. Use the component when the selected board revision has that chip. |

The board review approved Detail C for the selector and F for a fitted two-pad chip. The selector starts on 1–2 to show the reviewed view. The studio’s installed position can differ. Numbering here follows the local drawing from left to right before mirror and rotation. A board maps each pair to its own nets. An SB designator alone cannot establish that a resistor is present. Use [SolderBridge](solder-bridge.md) for a solder joint.

## Editing and interaction

Click, tap or press Space or Enter to change the fit. Release outside the footprint to cancel a mouse click. No physical pad is a wire socket. The preview illustrates assembly changes and leaves the electrical model and saved documents alone.

In Full and Simple, both pads extend past the ends and sides of the fitted chip. They stay in place when the chip is removed. This distinguishes SB7 from a fixed [ChipResistor](mounted-parts.md), even when both carry a zero. Silhouette keeps a solid shape for a fitted link and a gap for an open one.

Width and height cover the entire footprint. The default drawings measure 4.15 × 1.3 mm for H9 and 2.4 × 1.2 mm at 90° for SB7. The selector follows H6–H12, measured on a rectified lab photograph at 20 pixels per millimetre: the printed box between the centres of its lines, lands 1.46 mm apart, and a chip 0.66 mm from the centre. The chips there are 1.6 mm long, so the drawing carries a 0603 from the [case catalogue](part-standard.md#case-sources), 1.6 × 0.8 mm with 0.25 mm ends. The size of SB7, the neutral fills and the selection of views come from the reviewed board drawings. The 0.3–60 mm editor bounds follow the studio. These are illustration settings, with no manufacturing tolerance implied.

The zero moves with the chip. Show zero preserves the 25–100% print scale and angle when hidden. The font shrinks to keep the rotated zero inside the body. The [board caption](../src/schematic/part-label.ts) has its own text, edge, size, clearance, shift and angle. Changing Start fitted or Start on right restarts the preview. Other edits retain the current placement.

## Zoom and verification

The [geometry](../src/schematic/fixed-link.ts) follows the studio’s field thresholds in screen pixels per grid cell. On the selector, Full begins at 14 pixels and Simple at 6. On the link, Full begins at 10 and Simple at 5. Full shows the zero and metal ends when fitted. Simple drops the lettering and simplifies the contacts. Silhouette keeps the chosen side or a visible gap. The zoom slider spans 10–400% and starts at 300% so the small print can be inspected. The local focus behaviour follows the [shared interaction rule](part-standard.md#focus-on-momentary-controls).

[Model tests](../tests/sim/fixed-link.test.ts) check dimensions, three zoom tiers, orientation, switching and containment. [Browser tests](../tests/storybook/fixed-link.test.ts) operate the controls in both themes, including repeated reset, touch, keyboard and pointer focus.
