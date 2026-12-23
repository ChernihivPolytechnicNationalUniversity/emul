# SealedProbe

[Field / Sensors / SealedProbe](../src/components/field/SealedProbe.stories.tsx) draws the waterproof probe of a JSN-SR04T distance sensor from the front, with the visible part of its cable. The [geometry](../src/schematic/sealed-probe.ts) and [renderer](../src/components/field/SealedProbe.tsx) contain no acoustic behaviour. Use [UltrasonicTransducer](ultrasonic-transducer.md) for an open can.

The [JSN-SR04T-V3.3 manual](https://make.net.za/wp-content/datasheets/JSN-SR04T-V3.3%20Datasheet%20-%20Translated.pdf), section 6, gives a flange of 25 mm, a body of 22 mm and a cable of 2.5 m. The cable thickness of 4 mm is estimated from a photo in the same manual. The face of 18.4 mm is an illustration choice.

The two-pin connector is missing from the library. The manual calls it a connector without a type. Its board drawing scales to a body of about 5.8 × 3.8 mm, while a [JST XH](https://www.jst-mfg.com/product/pdf/eng/eXH.pdf) header for two pins measures 7.4 × 5.75 mm. It sits on the rear face, so the front view of the module does without it.

The drawing follows variant B, Collar, from the component studio. Auto shows the body from 2 pixels per cell and the face from 8. The probe is round, so there is no mirror. The angle moves the cable.
