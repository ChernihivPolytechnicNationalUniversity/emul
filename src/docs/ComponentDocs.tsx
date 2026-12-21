import { BookLink } from "./BookLink"
import { useContext, useId, useLayoutEffect, useRef, useState } from "react"
import { Canvas, Controls, DocsContext, useOf } from "@storybook/addon-docs/blocks"
import { ArrowUpRight } from "lucide-react"

type Guide = {
  purpose: string
  rules: Record<string, string>
  controls?: Record<string, string[]>
}

const guides: Record<string, Guide> = {
  PCB: {
    purpose: "Set the board size and shape, then place any number of holes and cutouts.",
    rules: {
      Board: "Set width and height in millimetres. Disc and Ring use a single diameter. Rounded also accepts a corner radius.",
      Openings: "You can remove every opening from the rounded board. Choose from 21 types here. Board definitions also accept custom paths. Ring and Castellated include fixed cuts.",
      Placement: "X runs right and Y runs down from the top left. Angles turn clockwise. A cut across an edge makes a notch. Overlapping cuts join.",
      Limits: "Blind and tented vias leave material in place. A cut fully outside the board removes nothing. Changes stay in this preview. It skips clearance and wiring checks.",
    },
  },
  Pin: {
    purpose: "Choose a contact type, then add wires to compare connection marks.",
    rules: {
      Labels: "The second line describes the actual circuit. Enter it explicitly. Clearing the name hides both lines.",
      Connections: "A discrete lead loses its circle when wired. A socket keeps the rim. NC marks an unused contact.",
    },
    controls: { Contact: ["Mount", "Label", "Secondary label", "Label side", "Wire colour", "Field zoom (%)"] },
  },
  PinHeader: {
    purpose: "Choose a pin bank, then select a contact to inspect its signal and number.",
    rules: {
      Labels: "Give each bank a visible name on a board. Leave it blank to inspect the contacts by themselves.",
      Placement: "Bracket positions count from one and include both endpoints. Rotation and mirroring preserve the pinout.",
    },
    controls: {
      Labels: ["Group name", "Name position", "Bracket start", "Bracket end", "Pin labels", "Stagger labels", "Label side", "Table lines", "Shared positions"],
      Rows: ["Row names", "Row name position", "Pin numbers", "Pin 1 mark", "Row spacing (cells)"],
      View: ["Rotation", "Mirror", "Field zoom (%)"],
    },
  },
  SmdLed: {
    purpose: "Set the current to see the brightness of a surface-mounted LED.",
    rules: {
      Brightness: "Current drives the main preview. Use Manual brightness to compare the artwork at a fixed light level.",
      Scale: "Auto changes the package detail with field zoom. The off state keeps the body visible.",
    },
    controls: {
      Light: ["Current (mA)", "Forward voltage (V)", "Emission colour", "On"],
      Package: ["Body length (mm)", "Package angle (°)", "Label"],
      View: ["Field zoom (%)", "Detail"],
    },
  },
  IcSymbol: {
    purpose: "Choose a model to inspect its package, pin numbers and wire exits.",
    rules: {
      Orientation: "Rotate the symbol or mirror it without changing the signal assigned to a pin.",
      Displays: "The screen and LED examples use a sample frame. Live firmware is outside this preview.",
    },
    controls: {
      Model: ["Model", "Pin numbers", "Wires", "Rotation (°)", "Mirror", "Zoom", "Text scale"],
      Display: ["Sample frame", "First line", "Second line"],
    },
  },
  UsbConnector: {
    purpose: "Select the USB-C socket to plug or unplug the cable.",
    rules: {
      Placement: "Point the socket mouth outwards. Allow space beyond the board edge for the cable.",
      Signals: "Serial pins show where TX and RX connect. Plugging in the cable here changes the drawing only.",
    },
    controls: { Cable: ["Plugged in at start", "Serial pins"] },
  },
  DcConnector: {
    purpose: "Select the barrel jack to plug or unplug the DC cable.",
    rules: {
      Placement: "Place the mouth on a board edge with room for the plug outside the outline.",
      Polarity: "This example connects the centre to VIN and the sleeve to GND. The preview shows the plug state only.",
    },
    controls: { Cable: ["Plugged in at start"] },
  },
  Button: {
    purpose: "Use a button for a single action such as starting a simulation.",
    rules: {
      Label: "Use a verb that names the action. Give an icon-only button an accessible name.",
      Keyboard: "Press Enter or Space to activate a focused button. Disabled buttons ignore activation.",
    },
    controls: { Button: ["Label", "Variant", "Size", "Disabled"] },
  },
  Popover: {
    purpose: "Open Pin details to inspect a signal without leaving the field.",
    rules: {
      Dismissal: "Press Escape to close the popover and return focus to the trigger.",
    },
  },
}

function Fields({ groups }: { groups: Record<string, string[]> }) {
  const table = useRef<HTMLDivElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const root = table.current!
    const connect = () => {
      root.querySelectorAll<HTMLTableRowElement>("table.docblock-argstable tbody tr").forEach((row, index) => {
        if (row.cells.length < 4) return
        const [name, description, , cell] = Array.from(row.cells)
        name.id = id + "-name-" + index
        description.id = id + "-help-" + index
        const bind = (target: Element) => {
          target.setAttribute("aria-labelledby", name.id)
          target.setAttribute("aria-describedby", description.id)
        }
        cell.querySelectorAll("input:not([type=radio]):not([type=hidden]),select,textarea,[role=slider],fieldset,[role=radiogroup]").forEach(bind)
        cell.querySelectorAll("label[aria-label]").forEach(label => {
          if (label.querySelector("input[aria-labelledby],textarea[aria-labelledby]")) label.removeAttribute("aria-label")
        })
      })
    }
    connect()
    const observer = new MutationObserver(connect)
    observer.observe(root, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [id])
  const options = Object.keys(groups)
  const [active, setActive] = useState(options[0])
  return <section className="ref-fields">
    <div className="ref-heading">
      <h2>Controls</h2>
      {options.length > 1 && <div role="group" aria-label="Control group">
        {options.map(key => <button key={key} aria-pressed={active === key} onClick={() => setActive(key)}>{key}</button>)}
      </div>}
    </div>
    <div className="field-controls" ref={table}><Controls include={groups[active]} /></div>
  </section>
}

export function ComponentDocs() {
  const { story } = useOf("story", ["story"])
  const context = useContext(DocsContext)
  const title = story.title.split("/").at(-1)!
  const guide = guides[title]
  const examples = context.componentStories().filter(example => example.id !== story.id)
  return <article className="ref-page sb-unstyled">
    <h1>{title}</h1>
    <p className="ref-intro">{guide.purpose}</p>
    <div className="ref-preview" data-example={title}><Canvas layout="fullscreen" sourceState="hidden" withToolbar={false} story={{ autoplay: false }} /></div>
    {guide.controls && <Fields key={title} groups={guide.controls} />}
    <section>
      <h2>Usage</h2>
      <dl>{Object.entries(guide.rules).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    </section>
    <section>
      <h2>Examples</h2>
      <nav aria-label="Examples">{examples.map(example => <BookLink key={example.id} path={"/story/" + example.id}>
        {example.name}<ArrowUpRight size={14} aria-hidden="true" />
      </BookLink>)}</nav>
    </section>
  </article>
}
