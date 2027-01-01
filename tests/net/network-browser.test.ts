import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import BrowserTab from "@/components/network/BrowserTab"
import type { NetBoard } from "@/components/network/NetworkPanel"
import { boardEnd, DEFAULT_NETWORK, withCable, type NetDoc } from "@/net/doc"
import { Network } from "@/net/network"

const nothing = () => {}

function shown(doc: NetDoc, boards: NetBoard[], running = false) {
  const network = new Network()
  network.apply(doc)
  const markup = renderToStaticMarkup(createElement(BrowserTab, { doc, network, boards, running, onRun: nothing, onProblem: nothing, visited: "", kept: null, onVisit: nothing, from: null, onFrom: nothing }))
  return { run: /<button[^>]*>Run<\/button>/.test(markup), says: ["Connect the board to a router with a cable", "Run the bench", "Put a Wi-Fi or Ethernet board on the bench"].filter((words) => markup.includes(words)) }
}

describe("the network's browser", () => {
  const wired: NetBoard = { id: "a", name: "Netduino", wired: true, radios: [] }
  const radio: NetBoard = { id: "b", name: "NodeMCU", radios: ["wifi"] }
  const plugged = withCable(DEFAULT_NETWORK, { id: "wire", a: "router", b: boardEnd("a") })

  it("offers Run only while some board can get online", () => {
    const run = { run: true, says: ["Run the bench"] }
    expect.soft(shown(DEFAULT_NETWORK, [wired]), "a board unplugged").toEqual({ run: false, says: ["Connect the board to a router with a cable"] })
    expect.soft(shown(plugged, [wired]), "its cable in").toEqual(run)
    expect.soft(shown(DEFAULT_NETWORK, [radio]), "a board on Wi-Fi").toEqual(run)
    expect.soft(shown(DEFAULT_NETWORK, [wired, radio]), "one unplugged beside one on Wi-Fi").toEqual(run)
    expect.soft(shown(DEFAULT_NETWORK, []), "no board").toEqual({ run: false, says: ["Put a Wi-Fi or Ethernet board on the bench"] })
    expect.soft(shown(plugged, [wired], true).run, "running already").toBe(false)
  })
})
