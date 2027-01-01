import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { NetDoc } from "@/net/doc"
import { cabledBoards, ssidOf } from "@/net/doc"
import type { Network } from "@/net/network"
import { Browser } from "./Browser"
import { viewers } from "./browsing"
import { wifiProblem } from "./problems"
import type { NetBoard } from "./NetworkPanel"
import type { Page } from "./page"

type Props = { doc: NetDoc; network: Network; boards: NetBoard[]; running: boolean; onRun: () => void; onProblem: (board: string) => void; visited: string; kept: Page | null; onVisit: (page: Page) => void; from: string | null; onFrom: (id: string) => void }

export default function BrowserTab({ doc, network, boards, running, onRun, onProblem, visited, kept, onVisit, from, onFrom }: Props) {
  const computers = viewers(doc, network, boards)
  const cabled = cabledBoards(doc)
  /** Some board can get on the network once it runs: over Wi-Fi, or with its cable in. */
  const joinable = boards.some((b) => !b.wired || cabled.includes(b.id))
  const computer = computers.find((c) => c.id === from) ?? computers.find((c) => c.serves.length) ?? computers.at(0)
  const online = computer?.serves ?? []
  const joining = boards.map((b) => network.hotspotOf(b.id)).find((s) => s?.expectsPhone && !s.ip)
  const onPhone = !!computer && !doc.devices.some((d) => d.id === computer.id)
  const known = !onPhone || online.some((b) => visited.startsWith(`http://${b.ip}/`))
  const seeking = boards.flatMap((b) => {
    const wanted = network.wantedBy(b.id)
    return wanted ? [{ ...b, wanted }] : []
  }).at(0)
  const apart = boards.flatMap((b) => {
    const ap = doc.devices.find((d) => d.id === network.boardOf(b.id)?.ap)
    return ap && network.boardOf(b.id)?.ip ? [{ name: b.name, router: ap.name }] : []
  }).at(0)
  const router = doc.devices.find((d) => d.kind === "router" && d.wifi !== false)
  if (!computer) return <p className="p-2.5 text-xs text-muted-foreground">The browser runs on a computer of the network, and none has an address. Add one in the Network tab and connect it to the router.</p>
  return (
    <Browser
      key={computer.id}
      name={computer.name}
      start={online.length && known ? visited : ""}
      kept={kept && online.some((b) => kept.url.startsWith(`http://${b.ip}/`)) ? kept : null}
      auto={online.length === 1 ? online[0].ip : undefined}
      onVisit={onVisit}
      devices={online}
      source={
        <Select value={computer.id} items={computers.map((c) => ({ value: c.id, label: c.name }))} onValueChange={(id) => id !== null && onFrom(id)}>
          <SelectTrigger size="sm" className="h-6 max-w-44 shrink-0 text-[0.6875rem] max-md:h-8 max-md:max-w-32" aria-label="Open pages from" title={`Pages open from ${computer.name}, ${network.addressOf(computer.id)}`}>
            <span className="text-muted-foreground max-md:hidden">From</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false} className="border shadow-lg">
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
      action={!joinable ? undefined : !running ? { label: "Run", run: onRun } : seeking && { label: "Show in Problems", run: () => onProblem(seeking.id) }}
      waiting={
        !boards.length
          ? "Pages served by your board open here. Put a Wi-Fi or Ethernet board on the bench, such as the NodeMCU, and load a web server sketch."
          : !joinable
            ? "Connect the board to a router with a cable in the Network tab. Its page opens here."
          : !running
            ? "Run the bench: the page opens here as soon as the board is on the network."
            : boards.every((b) => b.wired)
              ? "Waiting for the board to get an address. Its cable is in the Network tab."
            : apart && computer
              ? `${apart.name} is on ${apart.router}, and ${computer.name} is not connected to it. Connect them with a cable in the Network tab.`
            : joining
              ? `A phone is joining “${joining.ssid}”. The page opens here when it gets an address.`
            : seeking
              ? `${wifiProblem(seeking, seeking.wanted).title}.`
            : router
              ? `Waiting for the board to join Wi-Fi. ${boards.every((b) => b.flash) ? `Its sketch has to call WiFi.begin("${ssidOf(router)}"${router.password ? ", password" : ""})` : `Its program has to join “${ssidOf(router)}”${router.password ? " with its password" : ""}`}.`
              : "No router has Wi-Fi on. Turn it on in the Network tab."
      }
    />
  )
}
