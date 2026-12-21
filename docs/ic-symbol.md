# IC symbols

`IcSymbol` renders the same body, parts, fields and [pins](pin.md) as the schematic field.

Run `pnpm storybook` and open [Field / Symbols / IcSymbol](http://localhost:6006/?path=/story/field-symbols-icsymbol--playground). The model selector uses the registry and includes every definition built with [icSymbol](../src/schematic/ic-symbol.ts). The catalogue currently has 18 plain packages, 21 microcontrollers, 24 addressable LED devices and five LCD or OLED modules.

## Add a package

Spread the result into a regular `ComponentDef`. The component still owns its model, fields, part number and catalogue metadata. The symbol generates its dimensions, pins, shapes and live parts.

```ts
import { icSymbol } from "@/schematic/ic-symbol"

const layout = icSymbol({
  title: "Logic",
  left: ["IN", { id: "EN", inverted: true, number: 2 }],
  right: ["OUT"],
  top: ["VDD"],
  bottom: ["GND"],
})
```

- A string supplies the pin ID and label. Use `label` to change the printed name. The defaults are power for VCC and VDD, ground for GND and VSS, and digital otherwise. Specify `kind: "analog"` or another kind where needed.
- Lists set the order along each side. The component keeps at least one grid cell between a terminal centre and either corner. Horizontal rows use a two-cell pitch when it fits. A single horizontal row centres the housing, even when the row spans an odd number of cells.
- Use `inverted: true` for the overbar. Set `orientationDot: true` for the orientation mark. The grouped `mcuSymbol` layout adds it by default.
- Physical numbers come from `number` or `connectorPin`. Omit both to leave a pin unnumbered. **View → Show package pin numbers** controls the field and PNG export. Numbers are hidden by default. The display setting does not change the document. A number moves aside as soon as drawing starts, follows the preview at either end and returns on cancellation. It is omitted if all nearby positions are occupied.
- Connected pins use the same markers as board headers. Leave `pinsAreSockets` for physical sockets because it also affects routing and placement.

## Add content

Use `content: { kind: "pixel" }`, `{ kind: "stick", count: 8 }`, `{ kind: "ring", count: 16 }` or `{ kind: "matrix", columns: 8, rows: 8 }` for addressable pixels. Their indices and part IDs start at zero. [displaySymbol](../src/schematic/ic-symbol.ts) builds the LCD and OLED bezel around the live screen.

For a custom drawing, return ordinary schematic shapes or parts from the assigned area. Coordinates are in grid cells.

```ts
const sample = icSymbol({
  title: "Pulse",
  left: ["IN"], right: ["OUT"],
  content: {
    width: 3, height: 1.4,
    draw({ x, y, h }) {
      return { body: [{ type: "path", d: `M${x} ${y + h} h1 v-${h} h1 v${h} h1` }] }
    },
  },
})
```

## Migrate a definition

Keep IDs, terminal coordinates, array order, model and part IDs stable. Use `at` for a fixed row or column. For unusual packages supply `pins` with explicit coordinates in place of the side lists. A legacy `footprint` preserves mechanical and routing clearances while the visible frame reaches the terminals. Use `contentAt` to preserve a live surface's existing origin.

The [layout tests](../tests/sim/ic-symbol.test.ts) cover the whole catalogue. The [stories](../src/components/field/IcSymbol.stories.tsx) use the field renderer and sample simulation frames. Check **Connections** for wired pins, **Edge Header** for corner spacing and **Custom** for drawing in the content area.
