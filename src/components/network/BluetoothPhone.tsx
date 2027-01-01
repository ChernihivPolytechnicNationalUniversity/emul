import * as React from "react"
import { BellIcon, BellOffIcon, BluetoothIcon, ChevronRightIcon, LockIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { Bluetooth } from "@/net/ble/bluetooth"
import { PROPERTY, type PhoneItem, type PhoneState } from "@/net/ble/phone"
import { measured, parseValue, valueText, type Format } from "@/net/ble/values"
import { quality } from "@/net/signal"
import { bluetoothProblem } from "./problems"

export const BLUETOOTH_PHONE = "phone"
type Board = { id: string; name: string; ref?: string }
const SMALL = "h-6 px-2 text-[0.6875rem] max-md:h-8"
const FIELD = "h-6 min-w-0 flex-1 rounded-md border bg-transparent px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive max-md:h-8 max-md:text-base"
const FORMATS: { value: Format; label: string }[] = [
  { value: "number", label: "Number" },
  { value: "hex", label: "Hex" },
  { value: "text", label: "Text" },
]
/** The services every device has, which say nothing of what it is for. */
const PLUMBING = new Set(["1800", "1801"])

export function bluetoothStatus(bluetooth: Bluetooth): string {
  const [board, state] = [...bluetooth.phones][0] ?? []
  if (board && state) return state.phase === "ready" ? `on “${bluetooth.nameOf(board) ?? "no name"}”` : state.phase === "closed" ? "disconnected" : "connecting"
  return "Bluetooth on"
}

export function BluetoothPhone({ bluetooth, boards, onProblem }: { bluetooth: Bluetooth; boards: readonly Board[]; onProblem: (board: string) => void }) {
  const connected = [...bluetooth.phones]
  const nearby = [...bluetooth.found].filter(([board]) => !bluetooth.phones.has(board))
  const boardOf = (id: string) => boards.find((b) => b.id === id)
  return (
    <>
      {connected.map(([board, state]) => (
        <Connected key={board} name={bluetooth.nameOf(board)} board={boardOf(board)} state={state} bluetooth={bluetooth} id={board} onProblem={() => onProblem(board)} />
      ))}
      <section className={cn("flex flex-col gap-1", connected.length > 0 && "border-t pt-2")} aria-label="Bluetooth devices nearby">
        <h4 className="text-muted-foreground">Nearby</h4>
        {nearby.map(([board, f]) => (
          <div key={board} className="flex min-h-6 items-center gap-1.5">
            <BluetoothIcon className="size-3 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate" title={`${f.address}, ${f.level} dBm${boardOf(board) ? `, ${boardOf(board)!.name}` : ""}`}>{f.name ?? "No name"}</span>
            <span className="text-muted-foreground tabular-nums">{quality(f.level)}</span>
            {f.open ? (
              <Button variant="outline" size="xs" className={SMALL} onClick={() => bluetooth.call(board)}>
                Connect
              </Button>
            ) : (
              <span className="text-muted-foreground">broadcast only</span>
            )}
          </div>
        ))}
        {!nearby.length && <p className="text-muted-foreground">{connected.length ? "Nothing else." : "Nothing found. The program has to advertise over Bluetooth."}</p>}
      </section>
    </>
  )
}

function Connected({ id, name, board, state, bluetooth, onProblem }: { id: string; name: string | null; board?: Board; state: PhoneState; bluetooth: Bluetooth; onProblem: () => void }) {
  const problem = board && bluetoothProblem(board, state)
  const own = state.services.filter((s) => !PLUMBING.has(s.uuid))
  const plumbing = state.services.filter((s) => PLUMBING.has(s.uuid))
  const closed = state.phase === "closed"
  return (
    <section className="flex flex-col gap-2" aria-label={name ?? "Bluetooth device"}>
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{name ?? "No name"}</span>
        {state.secure && <LockIcon className="size-3 text-muted-foreground" aria-label="Encrypted" />}
        <Button variant="outline" size="xs" className={SMALL} onClick={() => (closed ? bluetooth.forgive(id) : bluetooth.act(id, { do: "leave" }))}>
          {closed ? "Close" : state.phase === "connecting" ? "Cancel" : "Disconnect"}
        </Button>
      </div>
      {(state.phase === "connecting" || state.phase === "reading") && <p className="text-muted-foreground" role="status">{state.phase === "connecting" ? "Connecting." : "Reading its services."}</p>}
      {state.ask && <Passkey key={state.ask.kind} ask={state.ask} onCode={(code) => bluetooth.act(id, { do: "code", code })} />}
      {problem && (
        <div className="flex items-center gap-1.5">
          <p className="min-w-0 flex-1 text-amber-700 dark:text-amber-400">{problem.short}.</p>
          <Button variant="outline" size="xs" className={SMALL} onClick={onProblem}>
            Show in Problems
          </Button>
        </div>
      )}
      {!closed && own.map((s) => <Service key={s.handle} service={s} id={id} bluetooth={bluetooth} />)}
      {!closed && state.phase === "ready" && !own.length && <p className="text-muted-foreground">It offers no services of its own.</p>}
      {!closed && state.phase === "ready" && plumbing.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger className="group flex items-center gap-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRightIcon className="size-3 transition-transform group-aria-expanded:rotate-90" /> General services
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-2 pt-2">
            {plumbing.map((s) => (
              <Service key={s.handle} service={s} id={id} bluetooth={bluetooth} />
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  )
}

function Service({ service, id, bluetooth }: { service: PhoneState["services"][number]; id: string; bluetooth: Bluetooth }) {
  return (
    <div className="flex flex-col gap-1.5 border-t pt-2">
      <h4 className="truncate text-muted-foreground" title={service.uuid}>{service.name ?? service.uuid}</h4>
      {service.items.map((item) => (
        <Characteristic key={item.handle} item={item} id={id} bluetooth={bluetooth} />
      ))}
    </div>
  )
}

function Characteristic({ item, id, bluetooth }: { item: PhoneItem; id: string; bluetooth: Bluetooth }) {
  const [format, setFormat] = React.useState<Format>("number")
  const [draft, setDraft] = React.useState("")
  const { properties: can, value, handle } = item
  const title = item.label ?? item.name ?? item.uuid
  const data = parseValue(draft, format)
  const writes = (can & (PROPERTY.WRITE | PROPERTY.WRITE_ONLY)) !== 0
  const hears = (can & (PROPERTY.NOTIFY | PROPERTY.INDICATE)) !== 0
  const write = (e: React.FormEvent) => {
    e.preventDefault()
    if (data) bluetooth.act(id, { do: "write", handle, data })
  }
  return (
    <div className="flex flex-col gap-1" aria-busy={item.busy}>
      <div className="flex min-h-6 items-center gap-1.5">
        <span className="min-w-0 flex-1">
          <span className="block truncate" title={[item.label && item.name, item.uuid].filter(Boolean).join(", ")}>{title}</span>
        </span>
        <output className="max-w-24 truncate font-mono text-foreground" title={value ? valueText(value, "hex") : undefined}>{value ? (measured(item.uuid, value) ?? valueText(value, format)) : ""}</output>
        {hears && (
          <Button variant={item.heard ? "default" : "outline"} size="icon-xs" aria-pressed={item.heard} aria-label={`Notifications of ${title}`} title={item.heard ? "Stop notifications" : "Get notifications"} disabled={item.busy} onClick={() => bluetooth.act(id, { do: "hear", handle, on: !item.heard })}>
            {item.heard ? <BellIcon /> : <BellOffIcon />}
          </Button>
        )}
        {(can & PROPERTY.READ) !== 0 && (
          <Button variant="outline" size="xs" className={SMALL} disabled={item.busy} aria-label={`Read ${title}`} onClick={() => bluetooth.act(id, { do: "read", handle })}>
            Read
          </Button>
        )}
      </div>
      {writes && (
        <form className="flex items-center gap-1" onSubmit={write}>
          <input className={FIELD} value={draft} aria-label={`New value of ${title}`} aria-invalid={draft !== "" && !data} placeholder={format === "text" ? "hello" : format === "hex" ? "01 ff" : "1"} onChange={(e) => setDraft(e.target.value)} />
          <Select value={format} items={FORMATS} onValueChange={(v) => v && setFormat(v)}>
            <SelectTrigger size="sm" className="h-6 w-[5.5rem] text-[0.6875rem] max-md:h-8" aria-label={`Format of ${title}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {FORMATS.map((f) => (
                <SelectItem key={f.value} value={f.value} className="text-xs">
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" variant="outline" size="xs" className={SMALL} disabled={!data || item.busy}>
            Write
          </Button>
        </form>
      )}
    </div>
  )
}

function Passkey({ ask, onCode }: { ask: NonNullable<PhoneState["ask"]>; onCode: (code: number | null) => void }) {
  const [code, setCode] = React.useState("")
  const field = React.useId()
  if (ask.kind === "show")
    return (
      <p>
        Type this code on the board: <strong className="font-mono text-sm tracking-wider">{String(ask.code).padStart(6, "0")}</strong>
      </p>
    )
  if (ask.kind === "compare")
    return (
      <div className="flex flex-col gap-1.5 rounded-md border p-2" role="group" aria-label="Pairing">
        <p>
          Pairing: does the board show <strong className="font-mono text-sm tracking-wider">{String(ask.code).padStart(6, "0")}</strong> too?
        </p>
        <div className="flex gap-1">
          <Button size="xs" className={SMALL} onClick={() => onCode(ask.code)}>
            Yes, pair
          </Button>
          <Button variant="outline" size="xs" className={SMALL} onClick={() => onCode(null)}>
            No
          </Button>
        </div>
      </div>
    )
  return (
    <form
      className="flex flex-col gap-1.5 rounded-md border p-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (/^\d{6}$/.test(code)) onCode(Number(code))
      }}
    >
      <label htmlFor={field}>Pairing: type the six digits the board shows.</label>
      <div className="flex items-center gap-1">
        <input id={field} autoFocus inputMode="numeric" autoComplete="off" maxLength={6} className={cn(FIELD, "font-mono tracking-wider")} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
        <Button type="submit" size="xs" className={SMALL} disabled={code.length !== 6}>
          Pair
        </Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Cancel pairing" onClick={() => onCode(null)}>
          <XIcon />
        </Button>
      </div>
    </form>
  )
}
