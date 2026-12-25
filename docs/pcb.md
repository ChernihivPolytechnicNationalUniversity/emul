# PCB profiles and openings

Open [Field / Boards / PCB](http://localhost:6006/?path=/docs/field-boards-pcb--docs) for the outline and [Opening editor](http://localhost:6006/?path=/story/field-boards-pcb--editor) for individual cuts. The initial rounded board measures 64 × 42 mm. Its four mounts and one slot are examples.

## Resize the board

Use **Controls** in Docs or Playground. The opening editor also places **Board** above its drawing. Change Board width and Board height, or choose Disc or Ring and set Board diameter. Rounded also has a Corner radius up to half the shorter side. Shield has the stepped right edge of an Arduino Uno, and Shield step sets how far down it sits. **Board shapes** keeps its simplified shield. The [Playground](http://localhost:6006/?path=/story/field-boards-pcb--playground) exposes the same dimensions in Controls. Changing width moves the right edge. Changing height moves the bottom edge. The drawing scales to fit. The opening centres and tool sizes stay in millimetres.

## Place openings

In [Opening editor](http://localhost:6006/?path=/story/field-boards-pcb--editor), use **Openings** to add a cut, pick one from the list or remove it. The list has no fixed maximum. You can remove all five examples. Ring adds a fixed centre bore and Castellated adds 16 fixed edge cuts. Changing the outline replaces these fixed cuts.

Drag a centre, focus it and press an arrow key, or enter X and Y. An arrow moves it by 1 mm. Shift with an arrow moves it by 0.1 mm. X increases to the right and Y downwards from the top left of the board bounds. Angles turn clockwise. Set X to zero to cut a notch on the straight left edge. A centre outside the drawing remains accessible from the list. A cut entirely outside the board leaves the material intact. Use **Reset controls** in the Storybook panel to restore the original dimensions, guides and openings.

The opening list is local to the preview. A link to Playground can share board dimensions. It does not store edits to individual cuts.

## Inspect selection and reference boards

[Selection](http://localhost:6006/?path=/story/field-boards-pcb--selection) responds to click, Enter and Space. Escape clears selection when the outline has focus. [Board layouts](http://localhost:6006/?path=/story/field-boards-pcb--boards) starts with Open746I-C. All eight choices open the same [assembly](board-assembly.md) as their named example. Clear **Show assembly** to check the physical dimensions, opening count and selection on a bare profile. The [working grid](board-assembly.md#working-contours) may be wider or taller to make room for readable labels. Both views use the same corner radii, the 2.54 mm shield step and the Netduino Ethernet notch depth. The perimeter, selection plate and interactive outline follow the same path.

## Geometry

[pcb.ts](../src/schematic/pcb.ts) keeps the substrate and machining features in millimetres. The width and height bound the local drawing. Supply a closed SVG path to `pcb` for a profile with straight segments, arcs or curves. Each `cut` has a centre, a diameter or scale and an optional angle. Slots accept an overall length including both round ends. A local path can describe a routed window. The renderer subtracts all through openings in a single mask, so a drill overlap stays open. Only the central bore of a counterbore or countersink goes through. A square land surrounds a circular bore. A blind via stops in the board and a tented via retains its cover.

The screen scale is pixels per millimetre. Below 2 pixels across the tool diameter only the silhouette remains. From 2 to just under 7 pixels the lip narrows. At 7 pixels it reaches full detail. The cut geometry stays constant at every scale.

## Appearance

The field card has a 3 px outline. Selection follows the outer contour with a 3.6 px stroke and the neutral plate. The fill uses 4.5% of the selection colour in light mode and 17% in dark mode. Separate circular mounts are transparent through an even-odd clip. A mask preserves overlapping drills and routed cuts. An uncut profile needs neither. Rims use 77% opacity. All openings keep the same rim when the board is selected, including edge slots and castellations.

## Reference limits

The [nine examples](../src/schematic/boards/pcb-examples.ts) show mechanical features. The Uno example reuses the mounting coordinates in its artwork. Nano uses the V3.3 drawing. The Netduino outline includes the notch below the Ethernet jack. The Open746I-C mounts, the Nucleo-F429ZI mount below the MCU and its fourth break slot are photo estimates. The outline, holes and break slots of the Nucleo-L476RG come from ST's MB1136C Gerber files. The remaining rectangular examples without documented openings show their outlines only. The custom shapes, plating and section diagrams are illustrative. The library does not check machining tolerances or infer electrical connections from holes.

The live field draws boards and modules with the same component.
