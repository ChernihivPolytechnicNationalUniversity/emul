# Storybook page standard

Run `pnpm storybook` and open [Introduction](http://localhost:6006/?path=/docs/introduction--docs). The library covers schematic parts and interface controls in εmul. It uses the same renderers and tokens as the application.

The [presentation rules and evidence](storybook-presentation.md) cover the full catalogue, native toolbar, reset behaviour, layout measurements and the limits of the supporting research. Changes to Storybook itself require a fresh review of its rendered controls.

## Where a page belongs

| Section | Reader's task | Source |
|---|---|---|
| Introduction | Find a component, a task, a release or the issue tracker | [Directory](../src/docs/Directory.tsx) |
| Foundations | Choose a token by role, compare themes or inspect actual text sizes | [Colors](../src/docs/Colors.tsx) and [Typography](../src/docs/Typography.tsx) |
| Field | Try a part, a schematic symbol or a complete assembly | Stories beside [field components](../src/components/field) |
| UI | Try an action or overlay | Stories beside [interface components](../src/components/ui) |
| Guides | Check a board or module, accessibility or a contribution | [Guides](../src/docs/Guides.tsx) |

Use the component's public name under its functional group. The CSF title determines the path. Export `Playground` first and name each further story for the distinct behaviour, variant or assembly it shows. The [reviewed catalogue](../tests/storybook/catalogue.ts) lists the paths, IDs and order. Add a group when the first component in that group is ready.

This hierarchy is an εmul decision. [Storybook's survey of 60 libraries](https://storybook.js.org/blog/structuring-your-storybook/) reports functional groups, overviews, playgrounds and examples in context. [Storybook naming](https://storybook.js.org/docs/writing-stories/naming-components-and-hierarchy) explains the mechanics. The survey does not establish an optimal number of levels.

## Boards and modules

Use the [part standard](part-standard.md) before adding a component, variant or assembly. It records the decision criteria, the parameter review for each family and the evidence for one stable, interactive preview.

| Path | What belongs here |
|---|---|
| Field / Boards / PCB | The substrate, its outline, holes and cutouts |
| Field / Boards / BoardBracket, BoardLine, BoardLogo and BoardText | [Background marks](silkscreen.md) including logos, group headings and contact plates |
| Field / Contacts / Jumper | [Removable caps](jumper.md) and their posts |
| Field / Contacts | [SolderBridge](solder-bridge.md), [ZeroOhmLink and ZeroOhmSelector](zero-ohm.md) |
| Field / Controls | [PushButton](push-button.md), [Joystick](joystick.md), [SlideSwitch](slide-switch.md), [Trimmer](trimmer.md), [PushEncoder](push-encoder.md) and [MembraneKey](membrane-keypad.md) |
| Field / Passives | [ChipCapacitor, ChipResistor, ElectrolyticCan, FerriteBead, Inductor, PolarisedCapacitor, ResistorArray, TantalumCapacitor and Transformer](mounted-parts.md) |
| Field / Protection | [EsdSuppressor, Fuse and Varistor](mounted-parts.md) |
| Field / Semiconductors | [ChipDiode and Transistor](mounted-parts.md) |
| Field / Sensors | [Accelerometer](mounted-parts.md), [SealedProbe](sealed-probe.md) and [UltrasonicTransducer](ultrasonic-transducer.md) |
| Field / Displays | [DisplayPanel](display-panel.md) |
| Field / Mechanical | [InstrumentCase](instrument-case.md) and [Membrane](membrane-keypad.md) |
| Field / Connectors / FfcTail | [Flat cable of a display](ffc-tail.md) |
| Field / Indicators / AddressableLed | [Addressable LED packages](addressable-led.md) |
| Field / Timing | [Crystal and resonator housings](mounted-parts.md) |
| Field / Packages / IcPackage | [IC housings and terminals](ic-package.md) |
| Field / Contacts, Connectors, Indicators and further functional groups | One component page per shared part, including examples of that part on real devices |
| Field / Symbols / IcSymbol | A schematic symbol for a complete object. The physical case has its own IcPackage page. |
| Field / Assemblies / ModuleAssembly | [Three USB to UART modules](board-assembly.md#modules) |
| Field / Assemblies / BoardAssembly | [Ten board models in eight interactive layouts](board-assembly.md) |
| [Guides / Board and module assembly](http://localhost:6006/?path=/docs/guides-board-and-module-assembly--docs) | A task that spans several component pages |

The [Field library](../src/schematic/part-library.ts) reserves the two assembly names. The [sidebar order](../.storybook/main.ts) uses [nested title groups](https://storybook.js.org/docs/api/main-config/main-config-story-sorts). The directory lists only published components. Publish each assembly page with its first reviewed layout. A PinHeader shown on a keypad remains a PinHeader example. A complete keypad belongs under ModuleAssembly.

[Atlassian's composition guide](https://atlassian.design/get-started/develop/composition) describes reusing existing components. [Storybook's multi-component stories](https://storybook.js.org/docs/writing-stories/stories-for-multiple-components) support showing the result together. Controls apply to the parent args. Keep part-specific controls on the part page. Give the assembly one Playground for choosing a model and one example per distinct layout. Models sharing that layout can share the example. State limitations in Usage.

### Before publishing a layout

1. Use only parts with explicit design approval from the shared library. A candidate can have Docs while approval is pending. Implement and test a missing part there first. Include dependencies such as Pin inside PinHeader and Jumper. Track the temporary Open746I-C P15 separately under the [assembly component rules](board-assembly.md#component-boundary). Each part needs its own Docs, Playground and examples.
2. Check the active schematic model, its pins, states and connections against its source definition. Validate the actual layout before rendering. Reject extra drawing code and unregistered parts. Verify the visible result with [interaction tests](https://storybook.js.org/docs/writing-tests/interaction-testing).
3. In the [assembly tests](../tests/storybook/assemblies.test.ts), derive each example's model IDs and part names from its validated source. Supply an independently reviewed inventory for each model. Count repeated placements separately. The [checks](../tests/storybook/assemblies.ts) compare both directions and reject an unreviewed model, missing or extra parts, duplicate coverage and misplaced stories.

[BoardAssembly](board-assembly.md) has a versioned reader, schematic adapters, independent inventories and browser checks. Set Rotation in Controls. Use Detail to compare Focus with All parts. The named examples also have view buttons. [Soon](soon.md) stays a preview overlay outside the installed parts. Its allowlist preserves every reservation in the corresponding schematic. ModuleAssembly shows the modules that already have a layout and grows with each converted family. These checks cover the published views. Existing saved schematics use their original definitions.

## What to show

Use [Autodocs](https://storybook.js.org/docs/writing-docs/autodocs) and the shared [component page](../src/docs/ComponentDocs.tsx). Give it a single heading and a sentence naming the task. Show the working Playground once with its source collapsed. A click on the primary example should do only what its instructions promise. For example, [PCB](pcb.md) keeps selection in a separate story.

1. **Controls** groups editable settings by task. Use visible names and units. Explain the effect of a change and put choices in the input. Hide implementation objects and callbacks. Skip the table for a direct trigger with no editable inputs, as on Popover. PCB has an outline and dimensions table. The opening editor has its own story. See [ArgTypes](https://storybook.js.org/docs/api/arg-types), [IBM Products](https://github.com/carbon-design-system/ibm-products/blob/main/docs/CODE_GUIDELINES.md#L274-L300) and [WCAG labels and instructions](https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions).
2. **Usage** explains placement, dependencies and limits that affect the result. Mark estimates, example data and behaviours that only change a drawing. The renderer, model and executable scenarios supply those facts.
3. **Examples** links to each remaining story once, in sidebar order. Use a real assembly where it answers a question. [Storybook composition](https://storybook.js.org/docs/writing-stories/stories-for-multiple-components) describes showing components together.

For a board or module part, let the author build one instance directly in Playground. Start in the same state in Docs and Canvas. Put comparisons in separate stories. Keep all configuration fields in native Controls. Put measurements and circuit-specific traces in examples. Expose its dimensions, physical options, markings, state and zoom where applicable. Keep specific board presets, wiring and connector IDs in the examples. A board may supply values to the same preview through its link. Use direct pointer, touch and keyboard interaction on the drawing. A hit area can extend beyond a small part. Draw feedback on the part’s contour.

Keep printing on a moving actuator separate from a label beside the case. Give the label its own size and position. Exercise limits, empty input, a change of control group and a second edit after a reset. Clearing a dropdown with an initial value restores that value and leaves the other settings intact.

The [manager addon](../.storybook/manager.ts) and Docs restore a cleared selection before Storybook handles the change. The [manager API](https://storybook.js.org/docs/addons/addons-api) supplies the current story. In Storybook 11.0.5 the empty option has no value attribute. Keep the browser checks when upgrading. The light and dark Vitest configurations enable the exercise global for scripted input. Public previews and visual tests use the resting state.

Use [standalone MDX](https://storybook.js.org/docs/writing-docs/mdx) for the directory, foundations and task guides. Each has a single heading, an introduction and the sections checked by the [page test](../tests/storybook/pages.test.ts). Keep links specific to the task and preserve the active theme. This follows the separation of role, example and usage in [Atlassian typography](https://atlassian.design/foundations/typography), [Atlassian color](https://atlassian.design/foundations/color) and [Carbon themes](https://www.carbondesignsystem.com/building-blocks/foundations/themes/overview).

## Text and presentation

Use sentence case and preserve technical identifiers such as USB-C, I2C and Open746I-C. Give each instruction an object and a visible result. Keep labels short enough to fit. Remove repeated options, type badges, filler and bullet separators in captions. See [Microsoft capitalization](https://learn.microsoft.com/en-us/style-guide/capitalization) and [GitLab language](https://docs.gitlab.com/development/documentation/styleguide/language/).

The tests flag English prose at 26 words per sentence or six sentences per paragraph. These are editorial review thresholds from [Google](https://developers.google.com/style/accessibility) and [GOV.UK](https://guidance.publishing.service.gov.uk/writing-to-gov-uk-standards/writing-guidelines/clear-language/). Count English words and sentences with `Intl.Segmenter`. Review any wording change against the implementation and task before updating the fixture. There is no minimum page length. A readability score cannot establish comprehension, as illustrated by [Duffy and Kabance](https://files.eric.ed.gov/fulltext/ED215330.pdf).

The [page stylesheet](../src/docs/pages.css) uses the product fonts and colour roles. The native document column is at most 1000 px wide. Use the Carbon spacing and type metrics listed in the [presentation rules](storybook-presentation.md), including a 24 px gap between sections. [USWDS typography](https://designsystem.digital.gov/components/typography/) informs the line measure. At [320 CSS pixels](https://www.w3.org/WAI/WCAG22/Understanding/reflow), keep horizontal scrolling local to the drawing or table. Also check 390 and 1440 px as regression sizes. Provide [keyboard access](https://www.w3.org/WAI/WCAG22/Understanding/keyboard) and a [pointer alternative to dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements).

Colors reports [normal text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum) from 8-bit sRGB pairs. The 4.5∶1 label describes a sampled pair. Check the actual background, text size and [non-text cues](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast) separately. Review incomplete automated checks manually.

## Changing the library

1. Implement the shared component and add its model tests, stories, directory entry and usage guidance. Apply the same publication rules to boards and modules.
2. Review the intended paths, examples, text and link destinations independently. Update the catalogue and text fixture in the same change. Keep the tests independent from the rendering configuration. A changed string requires a reviewer to verify the fact it states. The tests detect differences and mechanical errors. They cannot judge the usefulness of an arbitrary sentence.
3. Run `pnpm typecheck`, `pnpm test:storybook` and `pnpm test:visual`. The [test inventory](tests.md) describes the checks. Inspect visual differences in both themes before updating baselines. Review each new task with a keyboard and in its real assembly.
