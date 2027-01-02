# Pin

The individual pin and the pin header were approved separately on 2026-12-20.

[Field / Contacts / Pin](http://localhost:6006/?path=/docs/field-contacts-pin--docs) compares the markers, connections, electrical roles, label positions, zoom levels, module layouts and Uno sockets. The [component template](../src/docs/ComponentDocs.tsx) shows Playground once, followed by Controls, Usage and links to examples.

Choose **Contact type** and **Connection** in Controls. The single marker starts at 400% field zoom. [Scale comparison](http://localhost:6006/?path=/story/field-contacts-pin--comparison) displays 400% beside a configurable 100% view. These scales are εmul examples.

## Labels

A [Pin](../src/components/field/Pin.tsx) has one electrical centre. Omit `label` or pass an empty string to draw just the marker. A standalone label defaults to the right. `labelAt` accepts a side or an explicit placement with an offset in grid cells from the pin centre, a text anchor and an angle in degrees.

The board author can set `secondaryLabel` on a [pin definition](../src/schematic/types.ts). Omit it to leave the second line blank. The examples pass that text directly to `Pin`. Neither the board circuit nor attached wires generate text. Both lines rotate together and disappear during direct contact.

In Storybook, **Label** sets the pin name and **Secondary label** sets the line below it. Clear the second field to keep just the name. Clearing the name hides both lines. Choosing **Node** with both fields empty loads the H405 JTAG-11 example into the two controls. Switching away from Node clears the example if it is unchanged. Custom text stays in the controls.

[PinHeader](pin-header.md) groups these contacts and keeps the connector name visible.

The container arranges its pins. A single row can share one side. Two rows can have labels facing away from the gap. Use individual offsets for irregular positions. [Label examples](http://localhost:6006/?path=/story/field-contacts-pin--labels) use Nano J2, H405 JTAG and Nano J4.

On the field, [PinLayer](../src/components/field/PinLayer.tsx) passes in the orientation, spacing and size computed by [pin-label](../src/components/field/pin-label.ts). It handles pin numbers separately. A board that already prints a name sets `printed` on that pin. Its silkscreen draws the text once. The pin ID, wire endpoint and net are independent of the visible label.

## Mount

| Mount | Example | Behaviour |
| --- | --- | --- |
| Socket | Arduino Uno header | The board exposes a socket for routing and docking. Its rim stays visible when wired. |
| Package | NE555 pin | The pin sits on the package edge. It keeps its rim without granting socket placement rules. The drawing is the same as a socket, so Playground offers Socket and Lead only. |
| Lead | Resistor leg | The free end has a circle. A connected lead runs straight into the wire. |

## Connections

- A free terminal uses its own fill. Digital pins are hollow. An NC pin has a cross inside its rim.
- One wire puts the net colour around a socket or package pin. A discrete lead loses its open circle so the conductor runs straight through.
- Two or more wire ends on a pad share one net. The second creates a junction and its dot stays visible inside a socket, including a passive node. NC keeps its cross.
- Direct contact places two pins at one point. A socket or package gets a larger solid mark. Contact hides the individual pin label, its overbar and number. A wire passing over a socket without ending there leaves it free.

## Electrical roles

The marker shows the role on the part. Direction, driver mode and alternate functions belong to its electrical description. Switching a GPIO to PWM leaves the same physical pin in place. An overbar means active low. Each side of a differential pair has its own pin.

[KiCad’s electrical types](https://docs.kicad.org/9.0/en/eeschema/eeschema.html) describe connection checks. Check the pinout for exposed pads, shields, test points and multifunction pins.

### Nodes and terminals

The [IEC and ANSI comparison, p. 19](https://www.apec.org/docs/default-source/Publications/2016/2/Training-Curriculum-for-Solar-PV-Installers-and-System-Designers/TOC/Common-Electrical-Drawing-Symbols.pdf#page=19) shows a filled dot for a conductor connection (IEC 03-02-01) and an open circle for a terminal (03-02-02). These symbols apply to schematics. A wire junction in εmul takes the colour of the wire.

The [KiCad 9 default theme](https://github.com/KiCad/kicad-source-mirror/blob/9.0.0/common/settings/builtin_color_themes.h#L23-L71) uses green for both wires and junctions and dark red for symbol pins. CircuitJS draws [connection points](https://github.com/sharpie7/circuitjs1/blob/master/src/com/lushprojects/circuitjs1/client/CircuitElm.java#L528-L530) in [white on black or black on white](https://github.com/sharpie7/circuitjs1/blob/master/src/com/lushprojects/circuitjs1/client/CirSim.java#L1193-L1200).

The [Olimex STM32-H405 schematic, revision C](https://www.olimex.com/Products/ARM/ST/STM32-H405/resources/STM32-H405_sch.pdf) shows JTAG pins 11 and 17 connected to ground through separate 10 kΩ resistors R24 and R2. Neither has a GPIO connection. The model uses `node` for those contacts even though 17 carries the label NC. A passive terminal has the same hollow marker as a digital pin, on the field and in Storybook, and a second line under its name says what it connects to. NC keeps its crossed circle.

The [H405 pin definitions](../src/schematic/components/olimex-stm32-h405.ts) specify `10k→GND` below RTCK and NC. The [board test](../tests/boards/olimex-h405.test.ts) checks each caption against the simulator’s netlist. Each pin must connect to just one fixed 10 kΩ resistor with its other end at ground. Add a board test for each new caption that describes a circuit.

Storybook shows the approved hollow marker and two-line H405 example. The simulator still uses a sky blue marker and the board's printed labels until the H405 layout is migrated.

### NC, DNC and reserved

| Marking | Interpretation |
| --- | --- |
| NC | Check the [manufacturer’s pin table](https://www.analog.com/en/resources/analog-dialogue/raqs/raq-issue-123.html). Leave it open when its purpose is unclear. In εmul, wire ends on the same pad still join each other. |
| Soon | The pin works on the real part and εmul does not simulate it yet: a clock in the rim. Wires attach to it as to any pin. |
| DNC | Keep isolated when specified. [TPSM53602 pins 4 and 5](https://www.ti.com/lit/ds/symlink/tpsm53602.pdf#page=3) must even stay separate from each other. |
| RSV, RSVD | Follow the individual pin instructions. [TMS320C6711D](https://www.ti.com/lit/ds/symlink/tms320c6711d.pdf#page=32) gives different instructions for C12, N2 and B11. |
| Unused in this circuit | Leave the working pin’s own marker intact. A schematic no-connect flag records the designer’s intent. |

DNC, reserved and no-connect flags are reference terms here. εmul does not enforce those restrictions.

## Placement and zoom

[IC symbols](ic-symbol.md) put pin centres on package edges and labels inside. A pin stays at least a cell from the corner. Top and bottom rows use two cells between pins when they fit, otherwise one. Side columns use one cell. Fixed packages keep the pinout’s order and coordinates.

The [Uno Rev3 pinout](https://docs.arduino.cc/static/c57a658e0f7afad334f6f73e82dfd83d/A000066-full-pinout.pdf) fixes the order. The cross precedes IOREF. Keep connector IDs, row offsets and pin 1 when rotating a board. Symbols use whole grid cells. Board sockets may use half cells.

At 100% one cell is 24 px. A free circle is 0.4 cell across, or 0.48 cell for NC to leave space for the cross. Its 1 px rim becomes 2 px when wired. Below 5 px per cell the field batches the pins into compact marks without individual hit targets. The interactive SVG drops the mark below 0.5 px.

## Colour references

[IEC 60445](https://webstore.iec.ch/en/publication/66712) covers identified terminals and conductors. The [Arduino legend](https://docs.arduino.cc/static/c57a658e0f7afad334f6f73e82dfd83d/A000066-full-pinout.pdf) illustrates the red supply and dark return convention. εmul defines its own [pin colours](http://localhost:6006/?path=/docs/foundations-colors--docs) for both themes. A wire’s colour belongs to the net. It never specifies a voltage rating.
