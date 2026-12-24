# SolderBridge

[Field / Contacts / SolderBridge](http://localhost:6006/?path=/docs/field-contacts-solderbridge--docs) shows the Pair G drawing approved for solder joints on both two and three lands. Use [ZeroOhmLink or ZeroOhmSelector](zero-ohm.md) where a chip forms the connection. A [Jumper](jumper.md) sits on posts and can expose a mapped terminal. Solder lands have no wire target.

## States and references

| Pads | False | True | Reference |
|---|---|---|---|
| 2 | Open gap | Pads 1–2 joined | USBP_E on the [Olimex STM32-H405 schematic](https://www.olimex.com/Products/ARM/ST/STM32-H405/resources/STM32-H405_sch.pdf) closes the VBUS sense path to PC4. [Adafruit SJ1](https://github.com/adafruit/Adafruit-3.5in-TFT-Featherwing-PCB/blob/824a68056b2b102a71621405b9bd683ddf38796b/Adafruit%203.5in%20480x320%20FeatherWing%20Rev%20B.brd) illustrates two lands connected by a narrow trace. |
| 3 | Pads 1–2 joined | Pads 2–3 joined | BOOT0 and BOOT1 on the [STM32-H405](https://www.olimex.com/Products/ARM/ST/STM32-H405/resources/STM32-H405_UM.pdf) select one of two logic levels. See also the [Olimex A20-CAN 3.3/5 V selector](https://github.com/OLIMEX/A20-CAN/blob/814c949ccf66dcef14b31112e0f52c8be825a527/A20-CAN_Rev_A.kicad_pcb). |

The [component](../src/components/field/SolderBridge.tsx) uses local pad order before mirroring and rotation. Its `active` flag describes the joined pair in the table. The [H405 electrical model](../src/schematic/components/olimex-stm32-h405.ts) calls a high boot level “on”. On the reviewed front view the right pair selects low, so its drawing flag is the inverse of that switch state. The diagram does not assume that every three-pad solder footprint in [KiCad](https://kicad.github.io/symbols/Jumper.html) must have a joint. The two allowed positions model the mutually exclusive boot straps reviewed here.

## Drawing and operation

The review used a 3.81 × 1.52 mm footprint for BOOT0 and 3.15 × 2.05 mm for USBP_E. These are illustration dimensions. The reference boards support the connection patterns. The frame, paired marks and neutral fills are product decisions. The [editor](../src/components/field/FixedLinkControls.ts) uses the same 0.3–60 mm range as the board studio. Label placement and the 10–400% zoom control follow [the zero-ohm parts](zero-ohm.md). Full starts at 10 screen pixels per grid cell. Simple starts at 5 and retains the paired area. Silhouette shows either the joined span or the two separated pads.

Click, tap or press Enter or Space to change the joint. Changing Pads or Start closed or right restarts the example. Two pads are symmetric, so Mirror is hidden until three pads are selected again. Its setting is preserved. Editing the dimensions, orientation, label or zoom preserves the current joint. The drawing reports changes through `onChange`. With no handler the artwork is static. The example leaves the circuit unchanged.

[Geometry tests](../tests/sim/fixed-link.test.ts) check both positions at every tier and reject invalid pad counts. [Browser tests](../tests/storybook/fixed-link.test.ts) cover actual Docs controls, mirrored placement, lossless reset, focus, mouse and touch.
