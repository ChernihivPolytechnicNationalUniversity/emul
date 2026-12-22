import { BookLink } from "./BookLink"

const wcag = "https://www.w3.org/WAI/WCAG22/Understanding/"
const github = "https://github.com/ChernihivPolytechnicNationalUniversity/emul"

export function Assembly() {
  return <article className="ref-page sb-unstyled">
    <h1>Board and module assembly</h1>
    <p className="ref-intro">Check the outline, contact order and indicators on a board or module. Changes stay in the preview.</p>
    <section>
      <h2>Choose a component</h2>
      <p>Boards and modules share the same parts. Find each part by function in Field. Add and test any missing part in the library before using it.</p>
      <dl>
        <div><dt>Boards</dt><dd>Use PCB for the outline, holes and cutouts.</dd></div>
        <div><dt>Contacts</dt><dd>Use Pin for a single contact and PinHeader for a group of pins.</dd></div>
        <div><dt>Assemblies</dt><dd>Choose a board in BoardAssembly. ModuleAssembly stays reserved for complete modules.</dd></div>
      </dl>
      <nav><BookLink path="/docs/field-assemblies-boardassembly--docs">Try the assembled boards</BookLink></nav>
    </section>
    <section>
      <h2>Place the openings</h2>
      <p>Set the rounded board to 80 × 50 mm. Select the slot and set X to zero. The slot now cuts into the left edge. Move it inward until both ends sit inside the outline.</p>
      <nav><BookLink path="/story/field-boards-pcb--editor">Edit the outline and slots</BookLink>
        <BookLink path="/story/field-boards-pcb--boards">Compare board layouts</BookLink></nav>
    </section>
    <section>
      <h2>Check the contacts</h2>
      <p>On Open746I-C, choose the I2C header at P4. Check the order of the signals against the pins. Switch to CN2 to inspect the power header.</p>
      <p>In Module headers, set Source to Keypad 4×4 and count the eight contacts. Switch to the CH341A adapter and check all 16 pin numbers.</p>
      <nav><BookLink path="/story/field-contacts-pinheader--open-board">Inspect Open746I-C headers</BookLink>
        <BookLink path="/story/field-contacts-pinheader--modules">Compare module headers</BookLink>
        <BookLink path="/story/field-contacts-pin--electrical-roles">Compare electrical roles</BookLink></nav>
    </section>
    <section>
      <h2>Check an indicator in place</h2>
      <p>On the Arduino Nano, switch PWR off and on. The lens stays in place as its light changes. The example uses a copy of the Nano definition with four SmdLed indicators.</p>
      <nav><BookLink path="/story/field-indicators-smdled--arduino-nano">Try the Nano</BookLink>
        <BookLink path="/story/field-indicators-smdled--detail">Compare zoom levels</BookLink></nav>
    </section>
    <section>
      <h2>What the examples cover</h2>
      <p>PCB takes dimensions in millimetres. The schematic uses grid cells. A board layout can stretch to keep pin names readable. Check the physical mounting pattern separately.</p>
      <p>The examples exercise drawing and interaction. Verify electrical behaviour in the simulator.</p>
    </section>
  </article>
}

export function Accessibility() {
  return <article className="ref-page sb-unstyled">
    <h1>Accessibility</h1>
    <p className="ref-intro">Check keyboard access, pointer controls and contrast in both themes.</p>
    <section>
      <h2>Keyboard and pointer</h2>
      <dl>
        <div><dt><BookLink path="/docs/ui-overlays-popover--docs">Popover</BookLink></dt><dd>Tab to Pin details. Press Enter to open the popover. Escape should close it and return focus to the trigger.</dd></div>
        <div><dt><BookLink path="/story/field-boards-pcb--selection">Board selection</BookLink></dt><dd>Tab to the board. Space and Enter toggle selection. Escape clears it. Check that the focus outline stays visible.</dd></div>
        <div><dt><BookLink path="/story/field-boards-pcb--editor">Opening position</BookLink></dt><dd>Move an opening with a pointer. Repeat the move with the X and Y fields. A focused opening also accepts arrow keys.</dd></div>
      </dl>
      <nav><a href={wcag + "keyboard"} target="_blank" rel="noreferrer">WCAG keyboard access</a>
        <a href={wcag + "dragging-movements"} target="_blank" rel="noreferrer">WCAG dragging movements</a></nav>
    </section>
    <section>
      <h2>Contrast and reflow</h2>
      <p>Compare normal text against its surface at 4.5∶1 or higher. Large text and essential visual cues generally need 3∶1. Check the actual background in each state.</p>
      <p>At 320 CSS pixels wide, read the instructions and operate each control. Keep any necessary two-dimensional scrolling within the drawing or data table.</p>
      <nav><BookLink path="/docs/foundations-colors--docs">Compare colour pairs</BookLink>
        <a href={wcag + "contrast-minimum"} target="_blank" rel="noreferrer">Text contrast</a>
        <a href={wcag + "non-text-contrast"} target="_blank" rel="noreferrer">Non-text contrast</a>
        <a href={wcag + "reflow"} target="_blank" rel="noreferrer">Reflow</a></nav>
    </section>
    <section>
      <h2>Review the result</h2>
      <p>Open the Accessibility panel on the story. Investigate violations and review incomplete checks manually. Repeat the task with a keyboard and a screen reader.</p>
      <nav><a href="https://storybook.js.org/docs/writing-tests/accessibility-testing" target="_blank" rel="noreferrer">Storybook checks</a>
        <a href="https://www.w3.org/WAI/test-evaluate/tools/selecting/" target="_blank" rel="noreferrer">Limits of automated checks</a></nav>
    </section>
  </article>
}

export function Contributing() {
  return <article className="ref-page sb-unstyled">
    <h1>Contributing</h1>
    <p className="ref-intro">Start from an existing component and reproduce the behaviour you want to change.</p>
    <section>
      <h2>Choose the component</h2>
      <p>Look in Field for schematic parts and UI for interface controls. Open Docs to check the component’s purpose, settings and limits.</p>
      <nav><BookLink path="/docs/introduction--docs">Component directory</BookLink>
        <BookLink path="/docs/guides-board-and-module-assembly--docs">Board and module assembly</BookLink></nav>
    </section>
    <section>
      <h2>Write a story</h2>
      <dl>
        <div><dt>Playground</dt><dd>Show one usable state. Give each control a visible name. Include units for measurements and explain what changes.</dd></div>
        <div><dt>States</dt><dd>Name the behaviour or variant. Include a state only if it shows a distinct result. Keep technical names such as USB-C and Open746I-C intact.</dd></div>
        <div><dt>Assembly</dt><dd>Keep examples of a single part on its own page. Put complete boards and modules in Field / Assemblies. Identify simulated data and estimated positions.</dd></div>
      </dl>
      <nav><a href="https://storybook.js.org/blog/structuring-your-storybook/" target="_blank" rel="noreferrer">Organising stories</a>
        <a href="https://storybook.js.org/docs/api/arg-types" target="_blank" rel="noreferrer">Control metadata</a></nav>
    </section>
    <section>
      <h2>Verify the change</h2>
      <p>Run these commands in the εmul checkout with the Storybook tests. Check the rendered page in both themes and review any visual changes.</p>
      <dl>
        <div><dt>Types</dt><dd><code>pnpm typecheck</code></dd></div>
        <div><dt>Stories and Docs</dt><dd><code>pnpm test:storybook</code></dd></div>
        <div><dt>Visual comparison</dt><dd><code>pnpm test:visual</code> requires Docker.</dd></div>
      </dl>
      <nav><BookLink path="/docs/guides-accessibility--docs">Accessibility checks</BookLink>
        <a href={github + "/issues"} target="_blank" rel="noreferrer">Project issues</a>
        <a href={github + "/releases"} target="_blank" rel="noreferrer">Releases</a></nav>
    </section>
  </article>
}
