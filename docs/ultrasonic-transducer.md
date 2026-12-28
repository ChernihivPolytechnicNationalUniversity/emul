# UltrasonicTransducer

[Field / Sensors / UltrasonicTransducer](../src/components/field/UltrasonicTransducer.stories.tsx) draws the open metal can used in pairs on HC-SR04 type distance sensors. The [size catalogue](../src/schematic/ultrasonic-transducer.ts) and the [renderer](../src/components/field/UltrasonicTransducer.tsx) are independent of the solver.

## Sizes

| Package | Diameter | Height | Source |
|---|---|---|---|
| Ø 10 | 9.7 mm | 6.7 mm | Pro-Wave 400ST/SR100 |
| Ø 13 | 12.7 mm | 8.8 mm | Pro-Wave 400ST/SR120 |
| Ø 16 | 16.2 mm | 12 mm | Pro-Wave 400ST/SR160 |
| Ø 18 | 18.2 mm | 14.2 mm | Pro-Wave 250/328ST180 |
| Ø 24 | 24.0 mm | 14.0 mm | Pro-Wave 250ST/SR240 |

The diameters come from the [Pro-Wave open type list](http://www.prowave.com.tw/english/products/ut/open.htm). The CTDCO [40TR-16W2](https://www.ctdco.com.tw/product_d.php?id=51&lang=en&tb=1) is 16.1 ± 0.3 mm across and 12.0 ± 0.4 mm high, with its two leads 10.0 ± 0.5 mm apart. It has an aluminium housing with a white mesh. The height is recorded for reference and is not drawn.

## Drawing

The rings and the mesh repeat the sonar drawings of the released field. They were measured on its 16 mm can and scale with the can. The mesh keeps its pitch and wire width at every size, because the wire of a real mesh does not grow with the can.

| Feature | Radius on a 16 mm can | Fill | Contour |
|---|---|---|---|
| Can | 8 mm | Muted | 0.10 mm |
| Rim | 6.9 mm | Card | 0.12 mm |
| Opening | 6.5 mm | None | Hairline |
| Cone | 4.6 mm | Muted | 0.10 mm |
| Disc | 3.3 mm | Card | 0.12 mm |
| Centre | 2.8 mm | None | Hairline |
| Mesh | Ends at 6.45 mm | None | 0.102 mm wires, 0.705 mm apart |

The mesh lies over the rings, so the cone and the disc of the transducer show through it.

## Settings

The author chooses the package, angle and [caption](../src/components/field/label-controls.ts). The can is round, so there is no mirror and only the mesh shows the angle. Transmitter and receiver look the same. Name them with the caption.

## Scale

| Pixels per cell | Drawing |
|---|---|
| 12 and above | Can, rim, opening, cone, disc, centre, mesh and caption |
| 5 to below 12 | Can, rim, cone and disc |
| Below 5 | Can |

The [tests](../tests/looks/ultrasonic-transducer.test.ts) check the sizes, the nesting, the mesh and the three levels.
