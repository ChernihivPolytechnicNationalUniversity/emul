import { boardEnd, reachable, type NetDoc } from "@/net/doc"
import { phoneId, type Network } from "@/net/network"

export const browsingComputers = (doc: NetDoc, network: Network) => doc.devices.filter((d) => d.kind === "computer" && network.addressOf(d.id))
export const browsingComputer = (doc: NetDoc, network: Network) => browsingComputers(doc, network).at(0)

export type Served = { id: string; name: string; ip: string }
export type Viewer = { id: string; name: string; serves: Served[] }
export function viewers(doc: NetDoc, network: Network, boards: readonly { id: string; name: string }[]): Viewer[] {
  const routed = boards.flatMap((b) => {
    const ip = network.addressOfBoard(b.id)
    return ip ? [{ id: b.id, name: b.name, ip, at: network.boardOf(b.id)?.ap ?? boardEnd(b.id) }] : []
  })
  const phones = boards.flatMap((b): Viewer[] => {
    const spot = network.hotspotOf(b.id)
    return spot?.phone && spot.ip ? [{ id: phoneId(b.id), name: `Phone on ${spot.ssid}`, serves: [{ ...b, ip: spot.ip }] }] : []
  })
  const computers = browsingComputers(doc, network).map((c): Viewer => {
    const near = reachable(doc, c.id)
    return { id: c.id, name: c.name, serves: routed.filter((b) => near.has(b.at)) }
  })
  return routed.length ? [...computers, ...phones] : [...phones, ...computers]
}
