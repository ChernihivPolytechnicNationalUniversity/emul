import { useMemo, useState } from "react"
import { ArrowLeft, ArrowRight, Pause, Play, RotateCcw, StepForward } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PACKET_COLORS } from "@/components/network/packet-colors"
import { EthernetConnector } from "./EthernetConnector"
import { exchange, scenarios, type Scenario } from "./ethernet-frames"
import "./ethernet-exchange.css"

const routes = Object.keys(scenarios) as Scenario[]
const tags = { ...PACKET_COLORS, ICMP: PACKET_COLORS.PING }

function Trace({ scenario }: { scenario: Scenario }) {
  const { board, chip, connector, bus, peer, task } = scenarios[scenario]
  const frames = useMemo(() => exchange(scenario), [scenario])
  const [ends, setEnds] = useState({ board: true, peer: true })
  const [index, setIndex] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const linked = ends.board && ends.peer
  const done = index === frames.length
  const frame = frames[index]

  function toggle(end: keyof typeof ends) {
    setEnds(old => ({ ...old, [end]: !old[end] }))
    setPlaying(false)
    setIndex(-1)
  }
  function play() {
    if (done || index < 0) setIndex(0)
    setPlaying(!playing)
  }
  function next() {
    const last = index === frames.length - 1
    if (last) setPlaying(false)
    setIndex(index + 1)
  }
  const status = !linked ? "Cable disconnected" : done ? "Complete" : !frame ? "Link up" : playing ? "Sending" : "Paused"
  return <>
    <div className="mt-6 flex items-start justify-between gap-4 text-sm">
      <div><strong>{board}</strong><div className="mt-1 font-mono text-xs">{chip} / {bus}</div></div>
      <div className="text-right"><strong>{peer}</strong><div className="mt-1 font-mono text-xs">192.168.1.1</div></div>
    </div>
    <div className="ethernet-trace relative my-3">
      {/* The two cable halves overlap by one unit to cover subpixel seams. */}
      <svg className="block w-full" viewBox="0 0 122 22">
        <g transform="translate(21 11)">
          <EthernetConnector connector={connector} side="right" reach={43} tier="full" name={board + " cable"}
            value={ends.board} link={linked} activity={playing} onChange={() => toggle("board")} />
        </g>
        <g transform="translate(106 11)">
          <EthernetConnector connector="Shielded" side="left" reach={43} tier="full" name={peer + " cable"}
            value={ends.peer} link={linked} activity={playing} onChange={() => toggle("peer")} />
        </g>
      </svg>
      {frame && <span key={index} aria-hidden="true" data-outbound={frame.outbound} data-frame={index}
        style={{ animationPlayState: playing ? "running" : "paused" }} onAnimationEnd={() => { if (playing) next() }}
        className="ethernet-frame pointer-events-none absolute top-1/2 flex items-center gap-1 rounded-md border border-foreground bg-background px-2 py-1 font-mono text-xs font-semibold text-foreground">
        {!frame.outbound && <ArrowLeft size={14} />}{frame.protocol}{frame.outbound && <ArrowRight size={14} />}
      </span>}
    </div>
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <Button disabled={!linked} onClick={play}>
        {playing ? <Pause /> : done ? <RotateCcw /> : <Play />}{playing ? "Pause" : done ? "Replay" : frame ? "Resume" : "Play"}
      </Button>
      <Button variant="outline" disabled={!linked || done} onClick={() => { setPlaying(false); next() }}><StepForward />Step</Button>
      <span role="status" className="ml-auto text-sm">{status} {frame && `(${index + 1}/${frames.length})`}</span>
    </div>
    <table className="w-full text-left text-sm">
      <caption className="pb-2 text-left font-semibold">{task}</caption>
      <thead><tr className="border-b text-xs">
        <th scope="col" className="py-2 pr-2">Protocol</th><th scope="col" className="pr-2">Board</th><th scope="col">Message</th><th scope="col" className="text-right">Bytes</th>
      </tr></thead>
      <tbody>{frames.map(({ protocol, message, bytes, outbound }, n) =>
        <tr key={n} data-packet={protocol} aria-current={n === index ? "step" : undefined}
          className="border-b last:border-0 aria-[current=step]:bg-secondary aria-[current=step]:font-semibold">
          <td className="whitespace-nowrap py-2 pr-2"><span className={`mr-2 inline-block size-2 rounded-full ${tags[protocol]}`} />{protocol}</td>
          <td className="pr-2"><span className="inline-flex items-center gap-1 font-mono text-xs">
            {outbound ? <>TX <ArrowRight size={14} /></> : <><ArrowLeft size={14} /> RX</>}
          </span></td>
          <td className="whitespace-pre-wrap wrap-anywhere pr-2 font-mono text-xs">{message}</td>
          <td className="text-right font-mono text-xs">{bytes}</td>
        </tr>)}</tbody>
    </table>
  </>
}

export function EthernetExchange() {
  const [scenario, setScenario] = useState<Scenario>("DHCP")
  return <div className="mx-auto w-[min(46rem,calc(100vw-2rem))] text-foreground">
    <div className="flex flex-wrap gap-2" role="group" aria-label="Packet exchange">
      {routes.map(name => <Button key={name} variant={scenario === name ? "default" : "outline"}
        aria-pressed={scenario === name} onClick={() => setScenario(name)}>{name === "ICMP" ? "ARP + ICMP" : name}</Button>)}
    </div>
    <Trace key={scenario} scenario={scenario} />
  </div>
}
