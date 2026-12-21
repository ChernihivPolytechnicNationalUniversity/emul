import { BookLink } from "./BookLink"

const components = {
  PCB: "Field/Boards",
  Pin: "Field/Contacts",
  PinHeader: "Field/Contacts",
  UsbConnector: "Field/Connectors",
  DcConnector: "Field/Connectors",
  SmdLed: "Field/Indicators",
  IcSymbol: "Field/Symbols",
  Button: "UI/Actions",
  Popover: "UI/Overlays",
}

const repo = "https://github.com/ChernihivPolytechnicNationalUniversity/emul"

function link(name: string, section: string) {
  const root = section.toLowerCase().replace("/", "-")
  return <BookLink key={name} path={"/docs/" + root + "-" + name.toLowerCase() + "--docs"}>{name}</BookLink>
}

function Library({ root }: { root: string }) {
  const items = Object.entries(components).filter(([, path]) => path.startsWith(root + "/"))
  const groups = [...new Set(items.map(([, path]) => path))]
  return <section><h2>{root}</h2><dl>{groups.map(group =>
    <div key={group}><dt>{group.split("/")[1]}</dt><dd><nav>
      {items.filter(([, path]) => path === group).map(([name]) => link(name, group))}
    </nav></dd></div>
  )}</dl></section>
}

export function Directory() {
  return <article className="ref-page sb-unstyled">
    <h1>εmul components</h1>
    <p className="ref-intro">Explore the parts used to draw boards and the controls used in the simulator interface.</p>
    <section>
      <h2>Get started</h2>
      <p>Open Docs for the component and its controls. Try changes in Playground. Use the examples to check individual states and complete assemblies.</p>
      <nav>
        <BookLink path="/docs/field-boards-pcb--docs">Set board size and openings</BookLink>
        <BookLink path="/story/field-contacts-pin--electrical-roles">Compare pin types</BookLink>
        <BookLink path="/docs/guides-board-assembly--docs">Check a board assembly</BookLink>
      </nav>
    </section>
    <section>
      <h2>Foundations</h2>
      <dl>
        <div><dt><BookLink path="/docs/foundations-colors--docs">Colors</BookLink></dt><dd>Choose tokens by purpose and compare both themes.</dd></div>
        <div><dt><BookLink path="/docs/foundations-typography--docs">Typography</BookLink></dt><dd>Choose a text style and see how field labels scale.</dd></div>
      </dl>
    </section>
    <Library root="Field" />
    <Library root="UI" />
    <section>
      <h2>Guides</h2>
      <nav><BookLink path="/docs/guides-board-assembly--docs">Board assembly</BookLink>
        <BookLink path="/docs/guides-accessibility--docs">Accessibility</BookLink>
        <BookLink path="/docs/guides-contributing--docs">Contributing</BookLink></nav>
    </section>
    <section>
      <h2>Project</h2>
      <p>The εmul project maintains this library. Include the story link, theme and steps to reproduce when reporting a problem.</p>
      <nav><a href={repo + "/issues"} target="_blank" rel="noreferrer">Project issues</a>
        <a href={repo + "/releases"} target="_blank" rel="noreferrer">Releases</a></nav>
    </section>
  </article>
}
