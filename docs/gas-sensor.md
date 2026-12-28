# GasSensor

[Field / Sensors / GasSensor](../src/components/field/GasSensor.stories.tsx) draws the cases of the MQ gas sensors from the mesh side. The [size catalogue](../src/schematic/gas-sensor.ts) and the [renderer](../src/components/field/GasSensor.tsx) are independent of the solver. The bare MQ sensors stand on the field with their contacts beside this case.

## Sizes

| Package | Diameter | Pins | Case | Example | Source |
|---|---|---|---|---|---|
| Ø 9.4 | 9.4 mm | 3 | Metal can with a tab | MQ303B, MQ316 | [Winsen MQ316](https://www.winsen-sensor.com/product/mq316.html) |
| Ø 16 | 16 mm | 6 | Black plastic with four vents | MQ131-L | [Winsen MQ131-L](https://www.winsen-sensor.com/product/mq131-l.html) |
| Ø 16.7 | 16.7 mm | 6 | Black or red plastic with a mesh | MQ-4B, MQ-7B | [Winsen MQ-7B](https://www.winsen-sensor.com/product/mq-7b.html) |
| Ø 19 | 19 mm | 6 | Metal with a tall mesh | MQ-2 | [Winsen MQ-2](https://www.winsen-sensor.com/product/mq-2.html) |

Winsen gives 17 mm for MQ-3B, and the [Hanwei MQ-9 sheet](https://www.kyohritsu.com/eclib/OTHER/DATASHEET/SENSOR/mq9.pdf) gives 16.8 ± 0.5 mm for the plastic case. Both use Ø 16.7. The case alone does not tell the model: MQ-7 and MQ-9 are sold in metal and in red plastic.

## Drawing

The outer diameters are the makers'. The inner sizes of Ø 9.4 are on the drawing in the MQ316 manual. The others are estimates: the metal case was read off the side view in the Hanwei sheet, the plastic cases off the Winsen product photos.

| Case | Feature | Radius |
|---|---|---|
| Ø 9.4 | Can, mesh | 4 mm, 2.45 mm |
| Ø 16 | Vent centres, vent | 5.1 mm, 0.6 mm |
| Ø 16.7 | Lip, mesh | 5.35 mm, 4.85 mm |
| Ø 19 | Neck, mesh, crown | 8 mm, 7.4 mm, 5.9 mm |

The mesh is the one of [UltrasonicTransducer](ultrasonic-transducer.md), with the same pitch at every size. The red plastic is the token `--sensor-red`, matched to the product photos. The black plastic is the mix that the jumper cap uses.

## Settings

The author chooses the package, angle and [caption](../src/components/field/label-controls.ts). Only Ø 16.7 has a choice of plastic. Gas concentration and heating are not shown.

The 22 bare sensors and 22 breakout boards on the field use this case. Their electrical model is in [`gas-sensor.ts`](../src/sim/gas-sensor.ts) and [`gas-module.ts`](../src/sim/gas-module.ts).

## Scale

| Pixels per cell | Drawing |
|---|---|
| 12 and above | Every ring, the mesh, the vents, the tab and the caption |
| 5 to below 12 | Main rings, vents and tab |
| Below 5 | Case |

The [tests](../tests/parts/gas-sensor-case.test.ts) check the sizes, the nesting, the colours and the three levels.
