import type { Problem } from "@/components/explorer/problems"
import { datasetOf, isAppliance, reachable, ssidOf, type NetDoc, type Obstacle, type Wanted } from "@/net/doc"
import type { Network } from "@/net/network"
import type { PhoneState, PhoneTrouble } from "@/net/ble/phone"
import type { PanView } from "@/net/pan-view"
import type { Appliances } from "@/net/thread/appliance"
import { parseDataset } from "@/net/thread/dataset"

export const wifiKey = (board: string) => `${board}:wifi`
export const bluetoothKey = (board: string) => `${board}:bluetooth`
type Board = { id: string; name: string; ref?: string }

const WHY: Record<Obstacle, (ssid: string) => { title: string; detail: string; fix: string; action: string }> = {
  missing: (ssid) => ({ title: `no Wi-Fi “${ssid}”`, detail: "Its sketch looks for this network, and there is no such network on the bench.", fix: "Create it with the name and password from the sketch.", action: "Create this network" }),
  password: (ssid) => ({ title: `wrong password for “${ssid}”`, detail: "The sketch and the router have different passwords.", fix: "Give the router the sketch’s password.", action: "Use the sketch’s password" }),
  band: (ssid) => ({ title: `“${ssid}” is not on 2.4 GHz`, detail: "Its radio knows no other band.", fix: "Turn on 2.4 GHz on the router.", action: "Turn on 2.4 GHz" }),
  far: (ssid) => ({ title: `“${ssid}” is too far away`, detail: "They do not hear each other at this distance.", fix: "Bring them closer together.", action: "Bring closer" }),
  wpa3: (ssid) => ({ title: `“${ssid}” takes WPA3 only`, detail: "It knows no protection newer than WPA2.", fix: "Let WPA2 devices in too.", action: "Allow WPA2 too" }),
}

export function wifiProblem(board: Board, wanted: Wanted): Problem {
  const { title, detail, fix, action } = WHY[wanted.why](wanted.ssid)
  return { key: wifiKey(board.id), severity: "warning", object: board.id, title: `${board.ref ?? board.name}: ${title}`, detail, fix, action: { kind: "provide-wifi", label: action, board: board.id } }
}

type Trouble = { short: string; detail: string; fix: string }
/** The error codes of the attribute protocol (Bluetooth Core 5.4, Vol 3, Part F, 3.4.1.1). */
const REFUSED: Record<number, Trouble> = {
  2: { short: "It refused to be read", detail: "The program does not let this value be read.", fix: "Give the characteristic the permission to be read." },
  3: { short: "It refused to be written", detail: "The program does not let this value be written.", fix: "Give the characteristic the permission to be written." },
  5: { short: "It needs a pairing with a code", detail: "The value is only for a phone paired with a passkey, and this pairing had none.", fix: "Let the program show a passkey, or ask for less protection." },
  13: { short: "The value has the wrong length", detail: "The program takes another number of bytes here.", fix: "Write as many bytes as the program expects." },
}
/** The reasons of the security manager (Vol 3, Part H, 3.5.5). */
const UNPAIRED: Record<number, Trouble> = {
  1: { short: "Pairing was cancelled", detail: "No code was typed on the phone.", fix: "Read or write the value again and type the code." },
  3: { short: "The board refused the kind of pairing", detail: "What the phone can show and type does not give the protection the program asks for.", fix: "Let the program show or take a passkey." },
  4: { short: "The code was wrong", detail: "The phone and the board had different passkeys.", fix: "Try again with the code the program prints now." },
  12: { short: "The numbers were not confirmed", detail: "The phone and the board have to show the same number.", fix: "Try again and compare them." },
}
/** The reasons a connection ends with (Vol 1, Part F, 2). */
const LOST: Record<number, Trouble> = {
  0x08: { short: "The connection was lost", detail: "The board stopped answering, or it is too far away.", fix: "Bring the phone closer, check that the program still runs and connect again." },
  0x13: { short: "The board ended the connection", detail: "The program disconnected the phone.", fix: "Connect again if this was not meant." },
  0x3e: { short: "The connection did not come about", detail: "The board did not answer the first packets.", fix: "Bring the phone closer and connect again." },
  0x3d: { short: "The encryption failed", detail: "A packet did not match its check value.", fix: "Connect and pair again." },
}
function troubleOf({ kind, code }: { kind: PhoneTrouble["kind"]; code: number }): Trouble {
  const hex = `0x${code.toString(16).padStart(2, "0")}`
  if (kind === "att") return REFUSED[code] ?? { short: `It refused, error ${hex}`, detail: `The program answered with the attribute error ${hex}.`, fix: "Look up what the program means by it." }
  if (kind === "pairing") return UNPAIRED[code] ?? { short: "Pairing failed", detail: `The reason given was ${hex}.`, fix: "Try again." }
  return LOST[code] ?? { short: "The connection ended", detail: `The reason given was ${hex}.`, fix: "Connect again." }
}
export function bluetoothProblem(board: Board, { trouble }: Pick<PhoneState, "trouble">): (Problem & { short: string }) | null {
  if (!trouble) return null
  const { short, detail, fix } = troubleOf({ kind: trouble.kind, code: trouble.kind === "lost" ? trouble.reason : trouble.code })
  return { key: bluetoothKey(board.id), severity: "warning", object: board.id, title: `${board.ref ?? board.name}, Bluetooth: ${short[0].toLowerCase()}${short.slice(1)}`, detail, fix, short }
}
export const bluetoothProblems = (phones: ReadonlyMap<string, Pick<PhoneState, "trouble">>, boards: readonly Board[]): Problem[] =>
  boards.flatMap((b) => {
    const state = phones.get(b.id)
    return (state && bluetoothProblem(b, state)) ?? []
  })

/** Thread bulbs and buttons that have looked for their network in vain. */
export function applianceProblems(doc: NetDoc, appliances: Pick<Appliances, "get">, pan: Pick<PanView, "nodes">): Problem[] {
  return doc.devices.flatMap((d): Problem[] => {
    const wanted = isAppliance(d) && appliances.get(d.id)?.lost ? parseDataset(datasetOf(d)) : null
    if (!wanted) return []
    const near = [...pan.nodes].some(([id, n]) => id !== d.id && !doc.devices.some((x) => x.id === id) && n.channel === wanted.channel && n.pan === wanted.pan)
    const [detail, fix] = near
      ? ["A board uses the same channel and network number, but does not answer.", "Compare the dataset with what the board prints, and check the distance."]
      : [`No board runs Thread on channel ${wanted.channel}, network 0x${wanted.pan.toString(16).padStart(4, "0")}.`, "Start a Thread program on a board, then give the device the dataset it prints."]
    return [{ key: `net:${d.id}:thread`, severity: "warning", tab: "network", title: `${d.name} finds no Thread network`, detail, fix }]
  })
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
    if (d.kind === "switch" || isAppliance(d)) continue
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
