# Mounted parts on boards and modules

On 2026-12-21 the owner chose the Body drawing for fifteen families and Focus for the transformer. The written choice for the inductor was B, including the solid circular core. The two resistor networks and the two metal crystal cases each have one job and one placement contract. Their dimensions, leads, finish and print are package settings. A resistor, a fuse and a diode each have their own public component, even where they share the geometry of the end caps.

Each link opens one editable item. Packages, Markings, Orientation or Polarity compares cases separately. Zoom holds the same envelope at three levels of detail. The parts are passive drawings in this library. There are no switch actions, simulated failures or wire targets on them. The schematic owns the electrical behaviour. A fixed resistor printed with a zero differs from the [removable zero-ohm link](zero-ohm.md).

## References

The [Netduino Plus 2 BOM](https://github.com/WildernessLabs/Netduino_Hardware/tree/master/N2_Plus) identifies the ordered parts by reference. The [assembly files](https://github.com/WildernessLabs/Netduino_Hardware/tree/master/N2_Plus/netduino_plus2_20Dec16_ASSEMBLY) locate them. The [Uno Rev3e CAD board](https://docs.arduino.cc/static/6bb7a3ca51ebee82a252f60c0b418787/A000066-cad-files.zip) gives the Uno element names and packages. The [Open746I-C schematic](https://files.waveshare.com/upload/1/12/Open746I-C-Schematic.pdf) gives the circuit context. The photographed jumper marking and the selected illustrations come from the owner's comparison. The drawings below use the reviewed top views, including rotations of the lettering.

| Component | Starting example and envelope in mm | Evidence and comparison |
|---|---|---|
| [ChipResistor](http://localhost:6006/?path=/docs/field-passives-chipresistor--docs) | Open746I-C R1, 1.6 × 0.8 | Playground opens with 472 (4.7 kΩ). Markings also shows the fixed 0 Ω resistor at JMP1 and the blank case at R5. |
| [ChipCapacitor](http://localhost:6006/?path=/docs/field-passives-chipcapacitor--docs) | Open746I-C C1, 1.6 × 0.8 | Two unpolarised ends. Compare C1 on [Black Pill V3.1](https://github.com/WeActStudio/WeActStudio.MiniSTM32F4x1/blob/master/Hardware/MiniF4x1Cx_V31%20SchDoc.pdf) and Netduino. |
| [PolarisedCapacitor](http://localhost:6006/?path=/docs/field-passives-polarisedcapacitor--docs) | Discovery C22, 3.2 × 1.6 | [ST UM1472 Rev 2, Fig. 13, p. 33](https://mail.joe-c.de/media/files/stm32f4discovery-board.pdf#page=33) shows plus signs beside C22 and C23, both 1 µF. In this illustration the stripe indicates the positive end. The schematic leaves the chemistry and production markings unspecified. [Nucleo MB1137, sheet 1](https://github.com/DutchEngineer/STM32F429_NUCLEO_LWIP_FREERTOS/blob/master/MB1137.pdf) supplies C17 and C18 for the comparison. |
| [TantalumCapacitor](http://localhost:6006/?path=/docs/field-passives-tantalumcapacitor--docs) | Netduino C25, 6 × 3.2 | TR3C107K010C0100. The band identifies the positive terminal in [Vishay TR3, Marking, p. 4](https://www.vishay.com/docs/40080/tr3.pdf#page=4). |
| [ElectrolyticCan](http://localhost:6006/?path=/docs/field-passives-electrolyticcan--docs) | Uno PC1, diameter 6.3 | Round lid on a square base. [Panasonic, Marking and Dimensions, p. 1](https://industrial.panasonic.com/cdbs/www-data/pdf/RDE0000/ABA0000C1145.pdf#page=1) illustrates the negative stripe on this type of aluminium can. The example does not establish a supplier for PC1. |
| [ResistorArray](http://localhost:6006/?path=/story/field-passives-resistorarray--packages) | Netduino R4, 2 × 1 | R4 EXB-N8V103JX has eight contacts, R14 EXB-24V220JX has four. Uno RN1 uses the longer 3.2 × 1.6 drawing with 103 on the case. |
| [FerriteBead](http://localhost:6006/?path=/docs/field-passives-ferritebead--docs) | Netduino L2, 1 × 0.5 | BLM15AX102SN1D. Two interior bars are the approved visual cue. Neither bar is a polarity mark. |
| [Inductor](http://localhost:6006/?path=/docs/field-passives-inductor--docs) | Netduino L1, 3.3 × 3.3 | LQH3NPN2R2NM0L. The round core scales with the shorter side. Packages also shows the 2 × 1.25 drawing for Uno L2. |
| [Transformer](http://localhost:6006/?path=/docs/field-passives-transformer--docs) | Netduino T1, 12.7 × 9.5 | [Pulse HX1198NL, Final Outline, p. 3](https://productfinder.pulseeng.com/doc_type/WEB301/doc_num/HX1198NL-01/doc_part/HX1198NL.pdf#page=3) shows two rows of eight and pin one. The [MB1137 schematic](https://github.com/DutchEngineer/STM32F429_NUCLEO_LWIP_FREERTOS/blob/master/MB1137.pdf) identifies the second example U11. |
| [Fuse](http://localhost:6006/?path=/docs/field-protection-fuse--docs) | Netduino F1, 3.2 × 1.6 | 1206L050YR with the F from the approved drawing. The unprinted Uno F1 uses the central strip. |
| [EsdSuppressor](http://localhost:6006/?path=/docs/field-protection-esdsuppressor--docs) | Netduino D4, 1 × 0.5 | PGB1010402KR. The two-ended protection device has no cathode stripe. |
| [Varistor](http://localhost:6006/?path=/docs/field-protection-varistor--docs) | Uno Z1, 1.6 × 0.8 | [Uno Rev3 schematic](https://docs.arduino.cc/resources/schematics/A000066-schematics.pdf#page=1) identifies Z1 and Z2. [Bourns ChipGuard CG0603MLC-05E](https://www.bourns.com/docs/product-datasheets/cg0603mlc-05e_cg0603mlc-12e.pdf) is bidirectional. The studio uses the 0603 drawing dimensions. Its centre patch is an illustration cue. As with the fuse trace, custom print occupies that space when present. |
| [ChipDiode](http://localhost:6006/?path=/docs/field-semiconductors-chipdiode--docs) | Netduino D1, 5.1 × 2.6 | SS15-TP. [MCC SS12–SS110, package drawing, p. 1](https://www.mccsemi.com/pdf/products/SS12-SS110%28HSMA%29-B.pdf#page=1) locates the cathode band. Uno D1 shows a single line. |
| [Transistor](http://localhost:6006/?path=/docs/field-semiconductors-transistor--docs) | Netduino Q1, 1.6 × 1.6 | MMBT3906TT1G and MBT3904DW1T1G on Q1 and Q2 give the three and six lead choices. |
| [Accelerometer](http://localhost:6006/?path=/docs/field-sensors-accelerometer--docs) | Discovery U5, 3 × 5 | [ST MB997 B-02, sheet 6](https://www.st.com/resource/en/schematic_pack/mb997-f407vgt6-b02_schematic.pdf#page=6) uses the [LIS302DL](https://www.st.com/resource/en/datasheet/lis302dl.pdf) in LGA-14. The approved top view groups the contacts into two rows of seven and marks pin one with a dot. The actual lands are underneath. [UM1472, revision history](https://www.st.com/resource/en/user_manual/um1472-discovery-kit-with-stm32f407vg-mcu-stmicroelectronics.pdf#page=35) distinguishes the later LIS3DSH boards. |
| [Crystal](http://localhost:6006/?path=/story/field-timing-crystal--packages) | Netduino Y1, 6 × 3.5 | The ABM7 drawing, Uno Y1 and Y2 and [H405 Q2](https://www.olimex.com/Products/ARM/ST/STM32-H405/resources/STM32-H405_sch.pdf) cover the rectangular metal, oval metal, ceramic and cylindrical packages. Q2 is an underside example. In the original ceramic drawing the centre electrode matches the case finish. |

The sources identify device functions, ordering codes, placement and the meanings of markings. They do not specify the illustration palette, dimensions in the viewer or the exact text printed on each production lot. The drawing dimensions include the visible end contacts. Playground defaults use 0.01 mm steps. Examples and links from a board can carry the more precise original placement dimensions. These drawings are unsuitable for manufacturing.

## Authoring

Open **Show code** to copy a JSX example with the selected component, its current props and an SVG sized for the preview. The [source transform](storybook-presentation.md#research-limits-and-implementation-checks) resolves automatic detail at the selected zoom. The copied example captures that view. The host board controls zoom during placement.

The [components](../src/components/field/MountedParts.tsx) share [geometry and validation](../src/schematic/mounted-part.ts). The [preview controls](../src/components/field/MountedControls.ts) follow the physical inspector and the [part standard](part-standard.md).

- Choose a case under Package to load its dimensions from the [size catalogue](board-standard.md). Custom opens the width and height, from 0.3 to 60 mm. A crystal, inductor and transformer have no standard set and always show both fields. The can uses a single diameter. The only lead choices are those in the table. The transformer has sixteen contacts and the accelerometer has fourteen. Both counts are fixed. Housing belongs to Crystal.
- Mirror reflects the package before rotation. Parts with two equal ends have no mirror. Body and print each turn from −180° to 180°. Mirroring keeps the glyphs readable. For the four banded components the pre-rotation band starts on the left. The polarity examples show how the band moves.
- Auto uses the family finish. Ink, Silver and Ivory use the field palette in each theme. A forced finish that would conceal an index, stripe or core uses a contrasting detail colour. These choices concern the drawing only.
- The catalogue opens body print horizontally in Playground, comparison examples and Zoom. Each preset offsets the initial case angle. After opening, the two angles are independent. A board link can pass an explicit print angle to match its physical placement.
- Body print has two lines of up to 28 characters each. At 100% the renderer fits the rotated lines inside the available print area. Scale goes down to 25%. Offsets from −100% to 100% move the block within the remaining space. Hiding print retains its settings.
- The optional board label has its own side, size, gap, offset and angle from the [shared controls](../src/components/field/label-controls.ts). The limit is 32 characters. A package with no label or print opens with those fields collapsed. The controls for either can be restored independently.
- The common preview uses 24 pixels per 2.54 mm cell at 100%. Its 10–1600% range accommodates the small packages from the inspection views. The opening scale gives a roughly 125 px long side, including on the 1 mm cases. This is a library choice. The design on the field retains its specified dimensions.

## Zoom

Automatic detail follows the approved family profiles, in screen pixels per cell. At or above the first threshold use Full. Below the second use Silhouette. Between them use Simple. Body lettering and the external caption appear only in Full.

| Family | Full | Simple |
|---|---:|---:|
| ChipResistor, ChipCapacitor, FerriteBead, EsdSuppressor, Varistor | 14 | 6 |
| ResistorArray, Transistor, Transformer, Accelerometer | 10 | 5 |
| PolarisedCapacitor, TantalumCapacitor, ElectrolyticCan, Inductor, Fuse, ChipDiode, Crystal | 10 | 4 |

In the approved Focus view a transformer keeps its terminal banks until the image reaches 16 px/mm and the projected row pitch reaches 5 px. The row estimate uses 70% of the width divided by eight. The 12.7 mm example resolves individual leads at 170% field zoom. This rule is specific to Transformer. [IcPackage](ic-package.md) has its own visibility contract.

[Model tests](../tests/sim/mounted-part.test.ts) check the geometry, colour overrides, limits and tier boundaries. [Browser tests](../tests/storybook/mounted.test.ts) exercise the published pages, markings, labels, reset and the package examples.
