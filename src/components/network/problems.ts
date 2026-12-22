import type { Problem } from "@/components/explorer/problems"
import { reachable, ssidOf, type NetDoc, type Obstacle, type Wanted } from "@/net/doc"
import type { Network } from "@/net/network"

export const wifiKey = (board: string) => `${board}:wifi`
type Board = { id: string; name: string; ref?: string }

const WHY: Record<Obstacle, (ssid: string) => { title: string; detail: string; fix: string; action: string }> = {
  missing: (ssid) => ({ title: `no Wi-Fi “${ssid}”`, detail: "Its sketch looks for this network, and there is no such network on the bench.", fix: "Create it with the name and password from the sketch.", action: "Create this network" }),
  password: (ssid) => ({ title: `wrong password for “${ssid}”`, detail: "The sketch and the router have different passwords.", fix: "Give the router the sketch’s password.", action: "Use the sketch’s password" }),
  band: (ssid) => ({ title: `“${ssid}” is not on 2.4 GHz`, detail: "Its radio knows no other band.", fix: "Turn on 2.4 GHz on the router.", action: "Turn on 2.4 GHz" }),
  far: (ssid) => ({ title: `“${ssid}” is too far away`, detail: "The router does not hear the board at this distance.", fix: "Bring the router closer.", action: "Bring it closer" }),
  wpa3: (ssid) => ({ title: `“${ssid}” takes WPA3 only`, detail: "It knows no protection newer than WPA2.", fix: "Let WPA2 devices in too.", action: "Allow WPA2 too" }),
}

export function wifiProblem(board: Board, wanted: Wanted): Problem {
  const { title, detail, fix, action } = WHY[wanted.why](wanted.ssid)
  return { key: wifiKey(board.id), severity: "warning", object: board.id, title: `${board.ref ?? board.name}: ${title}`, detail, fix, action: { kind: "provide-wifi", label: action, board: board.id } }
}

export function networkProblems(doc: NetDoc, network: Pick<Network, "wantedBy" | "addressOf">, boards: readonly Board[], live: boolean): Problem[] {
  const out: Problem[] = []
  if (live)
    for (const b of boards) {
      const wanted = network.wantedBy(b.id)
      if (wanted) out.push(wifiProblem(b, wanted))
    }
  const holders = new Map<string, string>()
  for (const d of doc.devices) {
    if (d.kind === "switch") continue
    const ip = d.ip ?? network.addressOf(d.id)
    if (!ip) {
      const near = [...reachable(doc, d.id)].flatMap((id) => doc.devices.find((x) => x.id === id && x.kind === "router") ?? [])
      const [detail, fix] = !near.length
        ? ["No cable leads from it to a router.", "Connect it to a router, or give it an address by hand."]
        : near.every((r) => r.dhcp === false)
          ? [`${near[0].name} does not give out addresses.`, "Turn on DHCP on the router, or give it an address by hand."]
          : [`${near[0].name} has no free address left.`, "Give the router more addresses to hand out."]
      out.push({ key: `net:${d.id}:no-address`, severity: "info", tab: "network", title: `${d.name} has no address`, detail, fix })
      continue
    }
    const first = [...holders].find(([id, held]) => held === ip && reachable(doc, d.id).has(id))
    if (first) out.push({ key: `net:${d.id}:same-address`, severity: "warning", tab: "network", title: `Two devices have the address ${ip}`, detail: `${doc.devices.find((x) => x.id === first[0])!.name} and ${d.name} are in one network.`, fix: "Give one of them another address." })
    holders.set(d.id, ip)
  }
  const names = new Map<string, string>()
  for (const r of doc.devices) {
    if (r.kind !== "router" || r.wifi === false) continue
    const ssid = ssidOf(r)
    const twin = doc.devices.find((x) => x.id === names.get(ssid))
    if (twin && !reachable(doc, r.id).has(twin.id)) out.push({ key: `net:${r.id}:same-wifi`, severity: "info", tab: "network", title: `Two networks are called “${ssid}”`, detail: `${twin.name} and ${r.name} are not connected, so a board may join either.`, fix: "Rename one of them, or connect them with a cable." })
    names.set(ssid, r.id)
  }
  return out
}
