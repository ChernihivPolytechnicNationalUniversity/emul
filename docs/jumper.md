# Jumper

[Field / Contacts / Jumper](http://localhost:6006/?path=/docs/field-contacts-jumper--docs) shows a removable shunt on fixed posts. Click or tap a cap to remove it. Choose a free post to fit the cap on that pair. Tab moves between pairs, and Space or Enter toggles the focused pair. The hover and focus outline spans both posts even where two pairs share a centre post.

## Layout and access

The [layout](../src/schematic/jumper.ts) numbers posts in row order from one. The positions in `fitted` index the available pairs from one. The origin is the centre of the bank. Spacing is in millimetres and angles turn clockwise. Board references may number the same posts differently.

| Layout | Pairs | Constraint |
|---|---|---|
| Pair | 1–2 | One removable cap |
| Three posts | 1–2, 2–3 | The centre is shared |
| Inline | 1–2, 3–4 | Two independent caps |
| Double | 1–3, 2–4 | Two independent columns |
| Dual selector | 1–3 or 3–5, 2–4 or 4–6 | One independent cap per column, as on JMP5 |
| Power block | 1–4, 2–5, 3–6 | One source at a time |

Change Post layout or the initial cap settings to restart the preview. For Double, Left cap and Right cap set each column independently. Inline uses Start fitted for posts 1–2 and Second cap for posts 3–4. The other layouts use Start fitted to initialise the first pair of each selector or leave all posts open. Other edits preserve the caps. Pitch sets the spacing from 0.4 to 5.08 mm in the preview. Mirror reverses columns before rotation. Label uses the same side, size, gap, offset and independent angle as [PushButton](push-button.md).

The [renderer](../src/components/field/Jumper.tsx) accepts an explicit contact map. A post can display a Pin marker only when its number is in the map and it is uncovered. With `onSelect`, a click, tap, Space or Enter selects that contact independently of the cap. The caller supplies the selected ID through `selected`. Covering that contact clears the selection and leaves the other column alone. On [Open746I-C](../src/schematic/components/open746i-c.ts) the VBAT cap connects the backup supply to 3.3 V. The [VBAT story](http://localhost:6006/?path=/story/field-contacts-jumper--battery) makes the second post available when the cap comes off. The supply side remains a mechanical post.

## Two independent supplies

[Open746I-C POWER JMP](http://localhost:6006/?path=/story/field-contacts-jumper--power-jmp) uses the two switches VBATJ and VREFJ, their initial states and the matching exported power pins from the [board definition](../src/schematic/components/open746i-c.ts). The [Core746I circuit](https://files.waveshare.com/upload/7/76/Core746I-Schematic.pdf) and [board artwork](../src/schematic/components/open746i-c-art.ts) supply the topology and lettering. Removing only the right cap exposes VREF+ while VBAT remains on the supply. Both rail posts remain mechanical. Click the free rail post to restore a cap.

The POWER JMP story exposes the same Controls as Playground. To reproduce that state in Playground, set Post layout to Double. Leave Left cap on and turn off Right cap. Set posts 3 and 4 to Power and keep the first two at None. Enter 3.3V, VBAT and VREF+ as the rail, left and right labels. The default post label size is 1.016 mm. Set the board caption to POWER JMP at the right, rotated 90°, with a 1.143 mm size and 0.7 mm gap. Pin names follow their columns when mirrored. Empty labels remove just the corresponding text. Pair also offers contact assignment on each post.

## Two independent signal selectors

The Pair layout accepts `pairLabels` for the left and right posts and an optional title above the pair. The Open746I-C USART1, LED and key banks use those settings. The renderer hides this print at silhouette size and keeps the contacts in place.

Set Post layout to Dual selector. Under Signals, edit the six names in row order. Clear one field to leave its post unlabelled. Show post labels hides all six names and keeps their values. The default size is 1.016 mm. The renderer limits the letter height to the row spacing divided by 1.2. The names move with their posts when mirrored or rotated. Full and Simple retain them. Silhouette drops them below 5 pixels per pitch. The independent caption sits outside the post labels.

To reproduce [JMP5 on Open746I-C](http://localhost:6006/?path=/story/field-assemblies-boardassembly--open-746-i-c), use these assignments. Turn on Mirror, set Angle to 180° and fit the caps across 3–5 and 4–6. The PF6 and PF7 contacts now face the top edge.

| Local post numbers | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|
| Circuit | PB8 | PB9 | A5 | A4 | PF6 | PF7 |

The [Waveshare schematic, sheet 4](https://files.waveshare.com/upload/1/12/Open746I-C-Schematic.pdf#page=4) and the [simulated switches](../src/schematic/components/open746i-c.ts) connect A5 to PF6 or PB8, and A4 to PF7 or PB9. The photographed baseboard prints A4 beside PF6 and A5 beside PF7. The preview follows the circuit. Electrical continuity on that physical sample remains unverified. The [model test](../tests/sim/jumper.test.ts) checks the four switch routes. The [browser test](../tests/storybook/jumper.test.ts) checks both caps, every post label and the complete rotation and reset sequence.

## Inline SWD links

The [Nucleo-144 CN4](https://www.st.com/resource/en/user_manual/dm00244518-stm32-nucleo144-boardsstmicroelectronics.pdf) and [STM32F4 Discovery CN3](https://mail.joe-c.de/media/files/stm32f4discovery-board.pdf#page=32) examples use the studio's four-post Inline placement at 90° with a 2.54 mm pitch. The [browser test](../tests/storybook/jumper.test.ts) uses the screen positions of the first and last posts to check that the upper and lower cap can each be removed with a mouse and restored by touch. These are preview states. They do not simulate SWD.

## Scale and scope

At 13 pixels per pitch and above, the shunt shows the posts, clips and channel. At 5 to below 13 pixels the grip and openings remain. Below 5 pixels the silhouette distinguishes one solid cap from two separate posts. Post centres stay fixed. [Scale comparison](http://localhost:6006/?path=/story/field-contacts-jumper--comparison) links the field view to a synchronised close-up. The field view follows these thresholds unless the user selects a fixed detail level.

The preview keeps state locally. It does not route a wire, change a net or modify saved board definitions. Solder bridges and zero-ohm resistors have separate physical and electrical behaviour.
