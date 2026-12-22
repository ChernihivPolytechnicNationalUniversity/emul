import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { NetDoc } from "@/net/doc"
import { ssidOf } from "@/net/doc"
import type { Network } from "@/net/network"
import { Browser } from "./Browser"
import { browsingComputers } from "./browsing"
import { wantedAction, wantedText } from "./wanted"
import type { WirelessBoard } from "./NetworkPanel"

type Props = { doc: NetDoc; network: Network; boards: WirelessBoard[]; running: boolean; onRun: () => void; onProvide: (board: string) => void; visited: string; onVisit: (url: string) => void; from: string | null; onFrom: (id: string) => void }

export default function BrowserTab({ doc, network, boards, running, onRun, onProvide, visited, onVisit, from, onFrom }: Props) {
  const computers = browsingComputers(doc, network)
  const computer = computers.find((c) => c.id === from) ?? computers.at(0)
  const online = boards.flatMap((b) => {
    const ip = network.boardOf(b.id)?.ip
    return ip ? [{ id: b.id, name: b.name, ip }] : []
  })
  const seeking = boards.flatMap((b) => {
    const wanted = network.wantedBy(b.id)
    return wanted ? [{ ...b, wanted }] : []
  }).at(0)
  const router = doc.devices.find((d) => d.kind === "router" && d.wifi !== false)
  if (!computer) return <p className="p-2.5 text-xs text-muted-foreground">The browser runs on a computer of the network, and none has an address. Add one in the Network tab and connect it to the router.</p>
  return (
    <Browser
      key={computer.id}
      embedded
      narrow={false}
      name={computer.name}
      start={online.length ? visited : ""}
      auto={online.length === 1 ? online[0].ip : undefined}
      onVisit={onVisit}
      devices={online}
      source={
        <Select value={computer.id} items={computers.map((c) => ({ value: c.id, label: c.name }))} onValueChange={(id) => id !== null && onFrom(id)}>
          <SelectTrigger size="sm" className="h-6 max-w-44 shrink-0 text-[0.6875rem] max-md:h-8 max-md:max-w-32" aria-label="Open pages from" title={`Pages open from ${computer.name}, ${network.addressOf(computer.id)}`}>
            <span className="text-muted-foreground max-md:hidden">From</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {computers.map((c) => (
              <SelectItem key={c.id} value={c.id} className="text-xs">
                {c.name}
                <span className="text-muted-foreground tabular-nums">{network.addressOf(c.id)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
      load={(request) => network.browse(computer.id, request)}
      dial={(url, protocols, on) => network.openSocket(computer.id, url, protocols, on)}
      action={!boards.length ? undefined : !running ? { label: "Run", run: onRun } : seeking && { label: wantedAction(seeking.wanted), run: () => onProvide(seeking.id) }}
      waiting={
        !boards.length
          ? "Pages served by your board open here. Put a Wi-Fi board on the bench, such as the NodeMCU, and load a web server sketch."
          : !running
            ? "Run the bench: the page opens here as soon as the board is on Wi-Fi."
            : seeking
              ? wantedText(seeking.name, seeking.wanted)
            : router
              ? `Waiting for the board to join Wi-Fi. Its sketch has to call WiFi.begin("${ssidOf(router)}"${router.password ? ", password" : ""}).`
              : "No router has Wi-Fi on. Turn it on in the Network tab."
      }
    />
  )
}
