# Membrane and MembraneKey

[Field / Mechanical / Membrane](../src/components/field/Membrane.stories.tsx) draws the sheet of a keypad with its flat cable. [Field / Controls / MembraneKey](../src/components/field/MembraneKey.stories.tsx) draws one key. A keypad is one sheet with a key for every contact. The [Keypad example](../src/components/field/Membrane.stories.tsx) composes sixteen keys and a [PinHeader](pin-header.md) with eight contacts at the end of the cable. The [geometry](../src/schematic/membrane.ts) exports both sets of positions.

| Package | Sheet in mm | Source |
|---|---|---|
| 27899 | 69 × 76 | [Parallax 4x4 keypad, v1.2](https://web.archive.org/web/20200716041601/https://www.parallax.com/sites/default/files/downloads/27899-4x4-Matrix-Membrane-Keypad-v1.2.pdf), page 1: cable 20 × 88 mm |
| MP013547 | 95 × 100 | [Farnell data sheet](https://www.farnell.com/datasheets/4073535.pdf) |

No maker publishes the key size. Keys of 12 × 12 mm at a pitch of 14.7 × 14.2 mm were measured on the Parallax product photo, scaled to the 69 mm sheet. The key layout applies to 27899 only. The keypad in εmul shows 15 mm of the 88 mm cable, so it takes less room on the field. The frame inset, corner radii and trace width are illustration choices. Contacts keep the 2.54 mm field pitch.

The traces stop 4.67 mm before the end. PinHeader prints its names on that clean end and holds the contacts. The real cable ends in a black socket, which would hide both.

The drawings follow variant B from the component studio, Backing for the sheet and Keycap for the key. Auto shows the frame from 2 pixels per cell and the traces from 6. A key shows its legend from 3 and its border from 8.

Hold a key with the pointer, Space or Enter. It opens on release, cancellation or focus loss, like [PushButton](push-button.md). The held key inverts at every level of detail. The legend turns with the key. On a turned keypad it stays upright.
