# Silkscreen

The [board viewer](board-assembly.md#component-boundary) places reviewed [vector assets](../src/schematic/boards/board-logos.ts) through the PCB printing input. Uno reuses the Digital and Power and analog blocks and both GND plates. The contact IDs reserve those names for the print layer. The PCB input `contactLabels` synchronizes the two plates with the visibility of the header names. Standalone prints retain their default seven-pixel threshold. The H405 set includes the crossed bin, outline ESD hand and lead-free mark. The assembly checks reject embedded images and unregistered paths.

[BoardText](http://localhost:6006/?path=/docs/field-boards-boardtext--docs), [BoardLine](http://localhost:6006/?path=/docs/field-boards-boardline--docs) and [BoardLogo](http://localhost:6006/?path=/docs/field-boards-boardlogo--docs) are separate items. Each has an origin, rotation, visibility and size. Hiding the item preserves its values. **Show plate** adds a backing to the text. Empty text leaves no plate. Move the line in [Combined print](http://localhost:6006/?path=/story/field-boards-boardline--combined) to check that the caption and logo keep their positions. The [mark constructors](../src/schematic/board-print.ts) centre each item independently.

[BoardBracket](http://localhost:6006/?path=/docs/field-boards-boardbracket--docs) names a group of neighbouring contacts. One unbroken line runs from the first contact to the last and the caption stands outside it, so a long name never eats into the line. Where two groups share contacts, the brackets stand side by side and `shift` slides a caption along its line into the half the other bracket leaves free: `I2S_B` and `SPI_B` on the Nucleo stand 0.6 mm apart, `lastArm` takes the far bracket up to its pin, and all captions beside the row keep one column. Length, line width, arms, text gap and side are independent. On a board the bracket and its caption appear and disappear with the pin names. Never build a bracket from BoardLine pieces: the [board check](board-standard.md) rejects lines shorter than 1 mm and brackets that do not end on a pin.

BoardLogo offers every logo a board or module may print, from `storedLogos` in `src/schematic/boards/printing.ts`. A logo added to the library without a name on this page fails the type check. The page also accepts a trial file. BoardLogo takes one local SVG through [Storybook Controls](https://storybook.js.org/docs/essentials/controls) using a [file input](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/file). The [loader](../src/components/field/logo-file.ts) accepts static shapes, groups, text, local references, masks and gradients with a positive viewBox or dimensions. Use presentation attributes. Script, event attributes, animation, embedded images, external references and stylesheets are outside this subset. Use Reset controls to restore the original mark. The file argument accepts one same-origin blob URL and rejects multiple selections. The file stays in memory and is never added to the catalogue or sent to a server.

The preview uses SVG [image mode](https://www.w3.org/TR/SVG/embedded.html) with no inserted user markup. SVG [processing modes](https://www.w3.org/TR/SVG/conform.html) can permit declarative animation even in an image. The static subset is an additional εmul restriction. Image content still needs review before use in a device.

In [Ground markings](http://localhost:6006/?path=/story/field-boards-boardtext--grounds), use **Show plate** to compare plain and reversed GND labels. In the light theme the plate is dark and the letters are light. The colours swap in the dark theme. **Show text** hides both labels and leaves the contacts in place.

The [Arduino Uno example](http://localhost:6006/?path=/story/field-boards-boardline--arduino-uno) uses the [original vector artwork](../src/schematic/arduino-logo.ts), [board profile](../src/schematic/boards/pcb-examples.ts) and [pin assignments](../src/schematic/components/arduino-uno.ts). It shows four banks at the physical pitch. The legacy field shifts IOH by 0.4 pitch to reach its wiring grid.

## Authoring

The internal paint layer receives a list of [marks](../src/schematic/silkscreen.ts) through the PCB’s `printing` prop. The origin is the top left of the board in millimetres. Each mark has a local origin, a clockwise rotation and a uniform scale. A vector path can include any number of contours. Glyphs can be part of the path, as in the UNO block. Editable lettering uses a list of text runs. Each run can use the board colour to reverse the lettering on a dark plate.

| Role | Use | Uno example |
|---|---|---|
| Line | One straight printed rule | A separate rule can move independently of the header caption. |
| Logo | An emblem, wordmark or model badge | The Arduino emblem and UNO R3 badge can move separately. |
| Legend | A group heading with its lines and printed blocks | DIGITAL and its horizontal rule form one mark. POWER and ANALOG IN share another. |
| Contact | A decorated name for one or more contacts | IOH pin 7 has a vertical legend. POWER pins 6 and 7 share a horizontal label. |

[Contact print](../src/schematic/boards/uno-print.ts) takes explicit pin IDs from the board and requires matching names and kinds. The author checks that the pins share a net. Supply a positive plate width for reversed lettering or omit the width for plain lettering. The two contacts retain independent hit targets. Choosing a ground pin by itself adds no plate. An author can keep the ordinary Pin or PinHeader label on other boards.

## Rendering

PCB paints these marks inside its edge and through-cut mask. Opening rims and all mounted parts appear above them. Artwork ignores hit testing, has no electrical state and cannot supply a connection. Arbitrary SVG elements and event handlers are outside the mark format.

At less than 7 projected pixels of text height the whole legend disappears, including its backing. A logo disappears below 12 pixels of height. A logo with a simplified path uses that path until it reaches 32 pixels. These are display choices for the preview. Print scale affects the thresholds. The [overlap example](http://localhost:6006/?path=/story/field-boards-boardlogo--overlap) deliberately moves the emblem behind IOH.

On a turned or mirrored board a text that would read upside down or downwards is turned by 180° in its own place, so it covers the same area and names the same thing. Lines that make one name, such as the number and the site on Nucleo, carry the same `block` and turn as one, which keeps their order. Logos and texts without a letter or digit, such as an arrow or a plus, turn with the board. At 0° all print stands as on the real board. `readingFlip` in [part-label.ts](../src/schematic/part-label.ts) decides the direction of the print, the captions and the names of jumper posts and headers. `uprightMarks` in [silkscreen.ts](../src/schematic/silkscreen.ts) turns the print with it. The field, the PNG export and the board check draw from the same two functions.

This work adds a library component. Placed boards, exported schematics and their existing printed name sheets retain their original renderers.
