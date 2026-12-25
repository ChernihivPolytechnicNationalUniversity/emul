import { BookLink } from "./BookLink"
import { fieldGroups } from "@/schematic/part-library"

const sections = {
  Field: fieldGroups,
  UI: { Actions: ["Button"], Overlays: ["Popover"] },
}

const repo = "https://github.com/ChernihivPolytechnicNationalUniversity/emul"

function link(name: string, section: string) {
  const root = section.toLowerCase().replace("/", "-")
  return <BookLink key={name} path={"/docs/" + root + "-" + name.toLowerCase() + "--docs"}>{name}</BookLink>
}

function Library({ root }: { root: keyof typeof sections }) {
  const groups = Object.entries(sections[root]).filter(([, names]) => names.length)
  return <section><h2>{root}</h2><dl>{groups.map(([group, names]) =>
    <div key={group}><dt>{group}</dt><dd><nav>
      {names.map((name: string) => link(name, root + "/" + group))}
    </nav></dd></div>
  )}</dl></section>
}

export function Directory() {
  return <article className="ref-page sb-unstyled">
    <h1>εmul components</h1>
    <p className="ref-intro">Explore the parts used on boards and modules, and the controls in the simulator interface.</p>
    <section>
      <h2>Get started</h2>
      <p>Open Docs for the component and its controls. Try changes in Playground. Use the examples to check individual states and placement.</p>
      <nav>
        <BookLink path="/story/field-boards-pcb--editor">Set board size and openings</BookLink>
        <BookLink path="/story/field-contacts-pin--electrical-roles">Compare pin types</BookLink>
        <BookLink path="/docs/guides-board-and-module-assembly--docs">Check a board or module</BookLink>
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
      <nav><BookLink path="/docs/guides-board-and-module-assembly--docs">Board and module assembly</BookLink>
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
