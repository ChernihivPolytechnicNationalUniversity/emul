# SealedProbe

[Field / Sensors / SealedProbe](../src/components/field/SealedProbe.stories.tsx) draws the waterproof probe of a JSN-SR04T distance sensor from the front, with the visible part of its cable. The [geometry](../src/schematic/sealed-probe.ts) and [renderer](../src/components/field/SealedProbe.tsx) contain no acoustic behaviour. Use [UltrasonicTransducer](ultrasonic-transducer.md) for an open can.

The [JSN-SR04T-V3.3 manual](https://make.net.za/wp-content/datasheets/JSN-SR04T-V3.3%20Datasheet%20-%20Translated.pdf), section 6, gives a flange of 25 mm, a body of 22 mm and a cable of 2.5 m. The groove of 13.1 mm is scaled from the drawing in that section. The cable of 2.7 mm is estimated from shop photos ([Gotronic](https://www.gotronic.fr/art-capteur-etanche-a-ultrasons-sen0208-25729.htm), [LaskaKit](https://www.laskakit.cz/en/arduino-vodotesny-ultrazvukovy-meric-vzdalenosti-jsn-sr04t-s-kabelem/)). The lighter face of 18.4 mm and the plug cap of 4.4 × 3.6 mm are illustration choices: the real probe is black all over.

Socket adds the two-pin socket under the plug. Its body of 8.1 × 6.4 mm, notch and contacts come from the earlier field drawing, which agrees with a [photo of the board](https://wolles-elektronikkiste.de/wp-content/uploads/2019/08/jsn-sr04t__small.jpg). The manual gives the connector no type.

The [JSN-SR04T module](../src/schematic/boards/modules/jsn-sr04t.ts) shows a plugged-in probe. **The socketed probe is not to scale.** Its head is drawn at 40% size, with a 10 mm flange. The drawing shows 17.3 mm of grey cable including the plug, with 1 mm between the flange and the board edge. The PCB, its print and its contacts stay in place. The 17 × 23 cell frame preserves pin positions and wires in saved projects at every rotation. The free probe keeps its 25 mm flange.

The owner approved the probe and cable on 2026-12-23. The socket came later. Auto shows the body and the plug cap from 2 pixels per cell, the face and its groove from 8. The probe is round, so there is no mirror. The angle moves the cable.
