import * as React from "react"
import { ArrowLeftIcon, ArrowRightIcon, LoaderCircleIcon, RotateCwIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { HttpRequest } from "@/net/http"
import type { Socket, SocketEvents } from "@/net/websocket"
import { addressOf, follow, HOME, openPage, stepped, visited, type Load, type Page } from "./page"

type Props = { name: string; start: string; kept?: Page | null; source?: React.ReactNode; auto?: string; waiting?: string; action?: { label: string; run: () => void }; onVisit?: (page: Page) => void; devices: { id: string; name: string; ip: string }[]; load: Load; dial: Dial }
export type Dial = (url: string, protocols: string[], on: SocketEvents) => Promise<Socket>
type FromPage =
  | { emulPage: true; kind: "open"; url: string }
  | { emulPage: true; kind: "submit"; method: string; url: string; data: string | Uint8Array; type?: string }
  | { emulPage: true; kind: "fetch"; id: number; method: string; url: string; headers: Record<string, string>; body?: string | Uint8Array }
  | { emulPage: true; kind: "socket"; id: number; url: string; protocols: string[] }
  | { emulPage: true; kind: "socket-send"; id: number; data: string | Uint8Array }
  | { emulPage: true; kind: "socket-close"; id: number; code?: number; reason?: string }

const AUTO_TRIES = 4
const AUTO_MS = 1000
const LOST = 1006
const FORM = "application/x-www-form-urlencoded"

export function Browser({ name, start, kept = null, source, auto, waiting, action, onVisit, devices, load, dial }: Props) {
  const [address, setAddress] = React.useState(kept?.url ?? start)
  const [page, setPage] = React.useState<Page | null>(kept)
  const [history, setHistory] = React.useState(kept ? visited(HOME, kept.url) : HOME)
  const [opening, setOpening] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const frame = React.useRef<HTMLIFrameElement>(null)
  const latest = React.useRef(0)
  const loader = React.useRef(load)
  const dialer = React.useRef(dial)
  const visit = React.useRef(onVisit)
  const typed = React.useRef(false)
  React.useEffect(() => {
    loader.current = load
    dialer.current = dial
    visit.current = onVisit
  }, [load, dial, onVisit])

  React.useLayoutEffect(() => () => { latest.current++ }, [])

  const go = React.useCallback(async (request: HttpRequest, keep = true) => {
    const turn = ++latest.current
    setBusy(true)
    setOpening(request.url)
    setError(null)
    setAddress(request.url)
    try {
      const next = await openPage((r) => loader.current(r), request)
      if (turn !== latest.current) return
      setPage(next)
      setAddress(next.url)
      visit.current?.(next)
      if (keep) setHistory((h) => visited(h, next.url))
    } catch (e) {
      if (turn !== latest.current) return
      setPage(null)
      setError((e as Error).message)
      if (keep) setHistory((h) => (h === HOME ? h : visited(h, request.url)))
    } finally {
      if (turn === latest.current) setBusy(false)
    }
  }, [])
  const type = (text: string) => {
    typed.current = true
    const url = addressOf(text)
    if (url) void go({ method: "GET", url })
    else setError("Type an address such as 192.168.1.101 or lamp.local.")
  }
  const move = (by: 1 | -1) => {
    const next = stepped(history, by)
    if (!next) return
    setHistory(next)
    void go({ method: "GET", url: next.urls[next.at] }, false)
  }
  const elsewhere = busy && opening !== null && (!page || new URL(opening).host !== new URL(page.url).host)

  React.useEffect(() => {
    const url = addressOf(start || auto || "")
    if (!url || typed.current || page) return
    let tries = 0
    let timer = 0
    let stopped = false
    const open = () => {
      if (typed.current || stopped) return
      tries++
      void go({ method: "GET", url }).then(() => {
        if (!stopped && tries < AUTO_TRIES) timer = window.setTimeout(open, AUTO_MS)
      })
    }
    timer = window.setTimeout(open, start ? 0 : AUTO_MS)
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [start, auto, page, go])

  React.useEffect(() => {
    if (!page?.refresh) return
    const { after, url } = page.refresh
    const timer = window.setTimeout(() => void go({ method: "GET", url }), Math.max(after, 0.2) * 1000)
    return () => window.clearTimeout(timer)
  }, [page, go])

  React.useEffect(() => {
    if (!page) return
    const sockets = new Map<number, Promise<Socket | null>>()
    const plug = (to: Window, { id, url, protocols }: { id: number; url: string; protocols: string[] }) => {
      const tell = (message: object) => sockets.has(id) && to.postMessage({ socket: id, ...message }, "*")
      const close: SocketEvents["close"] = (code, reason, clean, problem) => {
        tell({ event: "close", code, reason, clean, problem })
        sockets.delete(id)
      }
      sockets.set(id, dialer.current(url, protocols, { open: (protocol) => tell({ event: "open", protocol }), message: (data) => tell({ event: "message", data }), close }).catch((e: Error) => {
        close(LOST, "", false, e.message)
        return null
      }))
    }
    const listen = (e: MessageEvent<FromPage>) => {
      if (!e.source || e.source !== frame.current?.contentWindow || !e.data?.emulPage) return
      const m = e.data
      const reply = (answer: object) => (e.source as Window).postMessage({ id: "id" in m ? m.id : 0, ...answer }, "*")
      if (m.kind === "socket") return plug(e.source as Window, m)
      if (m.kind === "socket-send") return void sockets.get(m.id)?.then((s) => s?.send(m.data))
      if (m.kind === "socket-close") return void sockets.get(m.id)?.then((s) => s?.close(m.code, m.reason))
      let url: URL
      try {
        url = new URL(m.url, page.url)
      } catch {
        return reply({ error: "Bad address" })
      }
      if (m.kind === "open") return void go({ method: "GET", url: url.href })
      if (m.kind === "submit") {
        if (m.method === "POST") return void go({ method: "POST", url: url.href, headers: { "Content-Type": m.type || FORM }, body: m.data })
        url.search = String(m.data)
        return void go({ method: "GET", url: url.href })
      }
      follow((r) => loader.current(r), { method: m.method, url: url.href, headers: m.headers, body: m.body }).then(
        ({ response }) => reply({ ...response }),
        (problem: Error) => reply({ error: problem.message }),
      )
    }
    window.addEventListener("message", listen)
    return () => {
      window.removeEventListener("message", listen)
      const open = [...sockets.values()]
      sockets.clear()
      for (const s of open) void s.then((socket) => socket?.close())
    }
  }, [page, go])

  return (
    <section aria-label={`Browser on ${name}`} className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-card text-[0.6875rem]">
      <form
        className="flex shrink-0 items-center gap-1 border-b p-1"
        onSubmit={(e) => {
          e.preventDefault()
          type(address)
        }}
      >
        {source}
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Back" disabled={!stepped(history, -1)} onClick={() => move(-1)}>
          <ArrowLeftIcon />
        </Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Forward" disabled={!stepped(history, 1)} onClick={() => move(1)}>
          <ArrowRightIcon />
        </Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Reload" disabled={!addressOf(address)} onClick={() => type(address)}>
          <RotateCwIcon className={busy ? "animate-spin [animation-delay:300ms]" : undefined} />
        </Button>
        <input aria-label="Address" className="h-6 w-full min-w-0 rounded-md border bg-transparent px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-8 max-md:text-base" value={address} placeholder="192.168.1.101" onChange={(e) => setAddress(e.target.value)} />
        {devices.length > 1 && devices.map((d) => (
          <Button key={d.id} type="button" variant="outline" size="xs" className="text-[0.6875rem] font-normal max-md:hidden" onClick={() => type(d.ip)}>
            {d.name}
          </Button>
        ))}
        <Button type="submit" variant="outline" size="xs" className="text-[0.6875rem] max-md:h-8">
          Go
        </Button>
      </form>
      <p role="status" className="sr-only">{busy ? "Loading…" : ""}</p>
      {busy && <div aria-hidden className="browser-progress h-0.5 shrink-0 bg-primary" />}
      {elsewhere ? (
        <p className="flex items-center gap-2 p-2.5 text-muted-foreground">
          <LoaderCircleIcon className="size-3.5 animate-spin" /> Opening {new URL(opening).host}…
        </p>
      ) : page ? (
        <iframe ref={frame} title={page.title} sandbox="allow-scripts allow-forms" srcDoc={page.html} className="min-h-0 flex-1 bg-white" />
      ) : (
        <div className="flex flex-col gap-2 p-2.5">
          {error && <p className="text-destructive">{error}</p>}
          {devices.length ? (
            <>
              <p className="text-muted-foreground">Boards in this network:</p>
              <div className="flex flex-col items-start gap-1">
                {devices.map((d) => (
                  <Button key={d.id} variant="outline" size="xs" className="text-[0.6875rem]" onClick={() => type(d.ip)}>
                    {d.name} · {d.ip}
                  </Button>
                ))}
              </div>
            </>
          ) : (
            <>
              <p className="text-muted-foreground">{waiting ?? "No board is on Wi-Fi yet. Run one with a web server sketch."}</p>
              {action && (
                <Button size="xs" className="self-start text-[0.6875rem]" onClick={action.run}>
                  {action.label}
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
