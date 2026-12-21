# Storybook page standard

Run `pnpm storybook` and open [Introduction](http://localhost:6006/?path=/docs/introduction--docs). The library covers schematic parts and interface controls in εmul. It uses the same renderers and tokens as the application.

## Where a page belongs

| Section | Reader's task | Source |
|---|---|---|
| Introduction | Find a component, a task, a release or the issue tracker | [Directory](../src/docs/Directory.tsx) |
| Foundations | Choose a token by role, compare themes or inspect actual text sizes | [Colors](../src/docs/Colors.tsx) and [Typography](../src/docs/Typography.tsx) |
| Field | Try a board outline, contact, connector, indicator or symbol | Stories beside [field components](../src/components/field) |
| UI | Try an action or overlay | Stories beside [interface components](../src/components/ui) |
| Guides | Check a board assembly, accessibility or a contribution | [Guides](../src/docs/Guides.tsx) |

Use the component's public name under its functional group. The CSF title determines the path. Export `Playground` first and name each further story for the distinct behaviour, variant or assembly it shows. The [reviewed catalogue](../tests/storybook/catalogue.ts) lists the paths, IDs and order. Add a group when the first component in that group is ready.

This hierarchy is an εmul decision. [Storybook's survey of 60 libraries](https://storybook.js.org/blog/structuring-your-storybook/) reports functional groups, overviews, playgrounds and examples in context. [Storybook naming](https://storybook.js.org/docs/writing-stories/naming-components-and-hierarchy) explains the mechanics. The survey does not establish an optimal number of levels.

## What to show

Use [Autodocs](https://storybook.js.org/docs/writing-docs/autodocs) and the shared [component page](../src/docs/ComponentDocs.tsx). Give it a single heading and a sentence naming the task. Show the working Playground once with its source collapsed. A click on the primary example should do only what its instructions promise. For example, [PCB](pcb.md) keeps selection in a separate story.

1. **Controls** groups editable settings by task. Use visible names and units. Explain the effect of a change and put choices in the input. Hide implementation objects and callbacks. Skip the table when the example contains all controls, as on PCB and Popover. See [ArgTypes](https://storybook.js.org/docs/api/arg-types), [IBM Products](https://github.com/carbon-design-system/ibm-products/blob/main/docs/CODE_GUIDELINES.md#L274-L300) and [WCAG labels and instructions](https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions).
2. **Usage** explains placement, dependencies and limits that affect the result. Mark estimates, example data and behaviours that only change a drawing. The renderer, model and executable scenarios supply those facts.
3. **Examples** links to each remaining story once, in sidebar order. Use a real assembly where it answers a question. [Storybook composition](https://storybook.js.org/docs/writing-stories/stories-for-multiple-components) describes showing components together.

Use [standalone MDX](https://storybook.js.org/docs/writing-docs/mdx) for the directory, foundations and task guides. Each has a single heading, an introduction and the sections listed in the [reviewed text](../tests/storybook/approved-text.json). Keep links specific to the task and preserve the active theme. This follows the separation of role, example and usage in [Atlassian typography](https://atlassian.design/foundations/typography), [Atlassian color](https://atlassian.design/foundations/color) and [Carbon themes](https://www.carbondesignsystem.com/building-blocks/foundations/themes/overview).

## Text and presentation

Use sentence case and preserve technical identifiers such as USB-C, I2C and Open746I-C. Give each instruction an object and a visible result. Keep labels short enough to fit. Remove repeated options, type badges, filler and bullet separators in captions. See [Microsoft capitalization](https://learn.microsoft.com/en-us/style-guide/capitalization) and [GitLab language](https://docs.gitlab.com/development/documentation/styleguide/language/).

The tests flag English prose at 26 words per sentence or six sentences per paragraph. These are editorial review thresholds from [Google](https://developers.google.com/style/accessibility) and [GOV.UK](https://guidance.publishing.service.gov.uk/writing-to-gov-uk-standards/writing-guidelines/clear-language/). Count English words and sentences with `Intl.Segmenter`. Review any wording change against the implementation and task before updating the fixture. There is no minimum page length. A readability score cannot establish comprehension, as illustrated by [Duffy and Kabance](https://files.eric.ed.gov/fulltext/ED215330.pdf).

The [page stylesheet](../src/docs/pages.css) uses the product fonts and colour roles. The 960 px content width, 72ch prose measure and 24 px section spacing are local layout choices. [USWDS typography](https://designsystem.digital.gov/components/typography/) informs the line measure. At [320 CSS pixels](https://www.w3.org/WAI/WCAG22/Understanding/reflow), keep horizontal scrolling local to the drawing or table. Also check 390 and 1440 px as regression sizes. Provide [keyboard access](https://www.w3.org/WAI/WCAG22/Understanding/keyboard) and a [pointer alternative to dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements).

Colors reports [normal text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum) from 8-bit sRGB pairs. The 4.5∶1 label describes a sampled pair. Check the actual background, text size and [non-text cues](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast) separately. Review incomplete automated checks manually.

## Changing the library

1. Implement the shared component and add its model tests, stories, directory entry and usage guidance. Build new boards from ready library components. Add any missing part to the library first. The Storybook inventory describes documentation coverage. It does not validate a saved schematic or certify fabrication.
2. Review the intended paths, examples, text and link destinations independently. Update the catalogue and text fixture in the same change. Keep the tests independent from the rendering configuration. A changed string requires a reviewer to verify the fact it states. The tests detect differences and mechanical errors. They cannot judge the usefulness of an arbitrary sentence.
3. Run `pnpm typecheck`, `pnpm test:storybook` and `pnpm test:visual`. The [test inventory](tests.md) describes the checks. Inspect visual differences in both themes before updating baselines. Review each new task with a keyboard and in its real assembly.
