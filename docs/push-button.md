# PushButton

[Field / Controls / PushButton](http://localhost:6006/?path=/docs/field-controls-pushbutton--docs) previews a momentary board control. The [renderer](../src/components/field/PushButton.tsx) and [package catalogue](../src/schematic/push-button.ts) are independent of the solver. Boards on the field use the same component.

## Configuring a button

[Playground](http://localhost:6006/?path=/story/field-controls-pushbutton--playground) starts with a four-lead switch. The separate [Scale comparison](http://localhost:6006/?path=/story/field-controls-pushbutton--comparison) adds a synchronised close-up. The field view follows zoom, or you can choose its detail level.

| Group | Settings |
|---|---|
| Case | Width and height before rotation, flat surface pads or plated holes, lead count and clockwise angle |
| Actuator | Round, rectangular or slotted outline, width, height, colour and held state |
| Print | Two optional lines on the actuator, offsets, scale and a turn away from the readable position |
| Label | Optional text, font size, side, clearance, shift along the edge and an independent angle |
| View | Field zoom and detail level |

The example accepts cases from 0.3 to 12 mm per axis. The upper end covers the 12 mm through-hole examples in the footprint survey. Each actuator dimension starts at 0.1 mm and can reach the corresponding case dimension. Shrinking the case also updates the actuator fields when necessary. These are editor limits. The renderer accepts any positive finite dimensions that keep the actuator inside the case.

Choose equal actuator dimensions for a circle or square. A rectangular actuator with slots adds two recesses to the case. Full detail shows mounting pads. The five-lead option places the extra ground pad halfway along the left edge, as on the Uno TS42. The diagram illustrates the mounting style. Use the manufacturer’s land pattern for pad dimensions and drill sizes.

Print fits the outline at 100% and can shrink to 25%. Print X and Print Y use the remaining clearance after fitting the rotated lines. Zero centres them. The limits of −100% and 100% reach opposite edges of the inset area. Print travels with the actuator. Show print and Show label preserve the settings independently. The separate label uses millimetres for font size (0.25–5), gap (0–10) and offset (−30 to 30). Positive offsets move right along a horizontal edge and down along a vertical edge. The [label geometry](../src/schematic/part-label.ts) measures clearance from the rotated package including any visible pads. Clearing either text removes it.

## Placement

Centre the group on the switch and scale millimetres by the grid pitch divided by 2.54. Rotate clockwise in degrees. When placing a board label separately, allow room for the rotated case. The [Uno example](../src/components/field/PushButton.stories.tsx) reads the current RESET definition, keeps the board print and allows at least 0.45 mm between this larger case and the upper edge. That clearance is specific to the example.

The first ten entries in the [Packages example](http://localhost:6006/?path=/story/field-controls-pushbutton--packages) cover seventeen physical switches across nine board layouts. A name gives the case and then the cap in millimetres, so two boards with the same switch share one entry. Each case is the size in the [catalogue](part-standard.md#case-sources) that fits the photograph. The makers of the switches on Nano, Black Pill and Netduino and of the H405 reset button are unknown. Actuator dimensions are drawing estimates. Physical lead count controls the visible case details and says nothing about the number of independent signals. A round actuator with two different dimensions is oblong. The two narrow slots distinguish the H405 reset button. The rectangular Core746I reset actuator rotates with its case. Ink follows the original foreground token and remains the default. Blue and Ivory represent observed caps. See the [Nucleo-144 top view](https://www.st.com/resource/en/user_manual/dm00244518-stm32-nucleo144-boards-mb1137-stmicroelectronics.pdf#page=13), [Discovery layout](https://www.st.com/resource/en/user_manual/um1472-discovery-kit-for-stm32f407-mcus-stmicroelectronics.pdf#page=13), [Uno photograph](https://docs.arduino.cc/hardware/uno-rev3) and [Nano photograph](https://store.arduino.cc/products/arduino-nano). These are visual references. The [tokens](../src/index.css) are illustration choices. The photographs provide no calibrated colour values. The [browser test](../tests/storybook/part-actions.test.ts) checks the resolved cap and text fills against the [4.5∶1 normal text criterion](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum) in both themes. This checks contrast only.

The side actuator uses the [Alps Alpine SKSL drawing, p. 58](https://tech.alpsalpine.com/assets/catalog/product-catalog-ta-02.en.pdf#page=58). Its 4.5 × 2.6 mm package extends 0.4 mm further at the two rear terminals. The D1 mini V3.1.0 photographs show a longer plunger. With 1.1 mm of projection, the 2.1 mm case and the terminals occupy 3.6 mm overall. The plunger retracts 0.15 mm. At 90° it faces left. This is a dimensional candidate for the D1 mini. Its switch manufacturer is unconfirmed.

## Interaction

A primary pointer press captures the pointer until release or cancellation. Space and Enter press a focused control. Releasing the initiating key, losing focus or losing pointer capture releases the button. The parent supplies the pressed state and receives changes through `onPressChange`. Without that callback the drawing is a static image. The Playground's Hold down setting overrides release for inspection.

The motion represents the actuator. The button's `pressed` state closes the switch in the [electrical model](../src/sim/engine.ts). Wiring determines polarity. For example, the [H405](../src/schematic/components/olimex-stm32-h405.ts) user button pulls its input down and the [Discovery](../src/schematic/components/stm32f4-discovery.ts) user button drives it high. The [simulation loop](../src/sim/loop.ts) extends very brief presses to 50 ms of simulation time. It applies contact bounce only when a model enables it. On [Open746I-C](../src/schematic/components/open746i-c.ts) the enabled list contains the five joystick contacts. The preview runs no firmware, timers or contact bounce.

## Scale

| Screen pixels per cell | Drawing |
|---|---|
| 10 and above | Case, recess, actuator, fasteners or side details and the example label |
| 4 to below 10 | Case, recess and actuator |
| Below 4 | Case and actuator |

The case stays stationary. On top-actuated cases the actuator and its print shrink together when pressed. The scale factor represents visible motion and has no mechanical units. The [geometry tests](../tests/sim/push-button.test.ts) check package dimensions, visibility, containment and states. The interaction suite exercises keyboard release, focus loss, the package gallery and placement on Uno. The [browser checks](../tests/storybook/push-button.test.ts) edit the dimensions and both texts, then press the drawing at minimum field zoom. [Example tests](../tests/storybook/examples.test.ts) verify both linked views.
