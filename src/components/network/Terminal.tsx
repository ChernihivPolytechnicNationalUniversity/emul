import * as React from "react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { Line, LineRequest } from "@/net/network"
import { FloatingWindow } from "./FloatingWindow"

type Entry = { n: number; from: string | null; text: string; error?: boolean }
type Props = {
  name: string
  narrow: boolean
  devices: { id: string; name: string; ip: string }[]
  open: (request: LineRequest, on: { data(from: string, data: Uint8Array): void; end(reason: string | null): void }) => Promise<Line>
  onClose: () => void
}

const KINDS = [
  { value: "udp", label: "UDP" },
  { value: "tcp", label: "TCP" },
]
const LINES_KEPT = 300
const FIELD = "h-6 min-w-0 rounded-md border bg-transparent px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 max-md:h-8 max-md:text-base"

export function Terminal({ name, narrow, devices, open, onClose }: Props) {
  const [kind, setKind] = React.useState<LineRequest["kind"]>("udp")
  const [address, setAddress] = React.useState(devices.at(0)?.ip ?? "")
  const [port, setPort] = React.useState("4210")
  const [text, setText] = React.useState("")
  const [line, setLine] = React.useState<Line | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [entries, setEntries] = React.useState<Entry[]>([])
  const current = React.useRef<Line | null>(null)
  const alive = React.useRef(true)
  const count = React.useRef(0)
  const log = React.useRef<HTMLDivElement>(null)
  const say = (from: string | null, what: string, error = false) => setEntries((now) => [...now, { n: ++count.current, from, text: what, error }].slice(-LINES_KEPT))

  React.useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      current.current?.close()
    }
  }, [])
  React.useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [entries])

  const hold = (next: Line | null) => {
    current.current = next
    setLine(next)
  }
  const number = /^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535 ? Number(port) : null
  const connect = async () => {
    if (number === null) return say(null, "The port is a number from 1 to 65535.", true)
    setBusy(true)
    try {
      const opened = await open(
        { kind, address, port: number },
        {
          data: (from, data) => say(from, new TextDecoder().decode(data).replace(/\r?\n$/, "")),
          end: (reason) => {
            say(null, reason ?? "The other side closed the connection.", !!reason)
            hold(null)
          },
        },
      )
      if (!alive.current) return opened.close()
      hold(opened)
      say(null, kind === "udp" ? `Listening on UDP port ${number}.` : `Connecting to ${address}, port ${number}.`)
    } catch (e) {
      say(null, (e as Error).message, true)
    } finally {
      setBusy(false)
    }
  }
  const disconnect = () => {
    current.current?.close()
    hold(null)
    say(null, "Closed.")
  }

  return (
    <FloatingWindow label={`Terminal on ${name}`} title="Terminal" owner={name} narrow={narrow} start={{ x: 40, y: 56 }} onClose={onClose}>
      <form
        className="flex shrink-0 flex-wrap items-center gap-1 border-b p-1"
        onSubmit={(e) => {
          e.preventDefault()
          if (line) disconnect()
          else void connect()
        }}
      >
        <Select value={kind} items={KINDS} disabled={!!line} onValueChange={(v) => v !== null && setKind(v as LineRequest["kind"])}>
          <SelectTrigger size="sm" className="h-6 w-16 text-[0.6875rem] max-md:h-8" aria-label="Protocol">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {KINDS.map((k) => (
              <SelectItem key={k.value} value={k.value} className="text-xs">
                {k.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <input className={cn(FIELD, "flex-1")} aria-label="Address" list="terminal-devices" value={address} disabled={!!line} placeholder={kind === "udp" ? "empty: everyone" : "192.168.1.101 or lamp.local"} onChange={(e) => setAddress(e.target.value)} />
        <datalist id="terminal-devices">
          {devices.map((d) => (
            <option key={d.id} value={d.ip}>
              {d.name}
            </option>
          ))}
        </datalist>
        <input className={cn(FIELD, "w-14")} aria-label="Port" inputMode="numeric" value={port} disabled={!!line} onChange={(e) => setPort(e.target.value)} />
        <Button type="submit" size="xs" variant={line ? "outline" : "default"} className="text-[0.6875rem] max-md:h-8" disabled={busy}>
          {line ? "Close" : kind === "udp" ? "Open" : "Connect"}
        </Button>
      </form>
      <div ref={log} role="log" aria-label="Messages" className="min-h-0 flex-1 overflow-y-auto p-2 font-mono">
        {!entries.length && <p className="font-sans text-muted-foreground">{kind === "udp" ? "Opens a port on this computer: messages sent to it show here, and yours go to the address above." : "Connects to a port of a device and shows what it sends."}</p>}
        {entries.map((e) => (
          <p key={e.n} className={cn("break-words whitespace-pre-wrap", e.from === null && "font-sans text-muted-foreground", e.error && "text-destructive")}>
            {e.from !== null && <span className="mr-2 text-muted-foreground">{e.from}</span>}
            {e.text}
          </p>
        ))}
      </div>
      <form
        className="flex shrink-0 gap-1 border-t p-1"
        onSubmit={(e) => {
          e.preventDefault()
          if (!line || !text) return
          line.send(new TextEncoder().encode(kind === "tcp" ? `${text}\n` : text))
          say("you", text)
          setText("")
        }}
      >
        <input className={cn(FIELD, "flex-1")} aria-label="Message" value={text} disabled={!line} placeholder={line ? "Message" : "Open the port first"} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" size="xs" variant="outline" className="text-[0.6875rem] max-md:h-8" disabled={!line || !text}>
          Send
        </Button>
      </form>
    </FloatingWindow>
  )
}
