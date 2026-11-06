import * as React from "react"
import { SendHorizontalIcon, XIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { CH341_I2C_KHZ, type Ch341State, type MasterOp, type MasterResult } from "@/sim/ch341"
import { formatSI } from "@/sim/units"
import { formatOp, parseBytes, parseOp, previewOp } from "./send-syntax"

/** An adapter on the bench the PC can send through. */
export type SendAdapter = { id: string; name: string; plugged: boolean }

type Props = {
  adapters: readonly SendAdapter[]
  /** What an adapter reports: its transfers' results. */
  stateOf: (id: string) => Ch341State | undefined
  onSend: (adapter: string, op: MasterOp) => void
  onClose: () => void
}

type Form = { protocol: "i2c" | "spi"; khz: number; addr: string; write: string; read: string; stop: boolean; cs: 0 | 1 | 2; hold: boolean; lsbFirst: boolean }

const DEFAULT_FORM: Form = { protocol: "i2c", khz: 100, addr: "50", write: "00", read: "0", stop: true, cs: 0, hold: false, lsbFirst: false }
const FORM_KEY = "emul.bus.send"

function loadForm(): Form {
  try {
    return { ...DEFAULT_FORM, ...JSON.parse(localStorage.getItem(FORM_KEY) ?? "{}") }
  } catch {
    return DEFAULT_FORM
  }
}

/** The form as a transfer, or why it is none. */
function opOf(f: Form): { op: MasterOp } | { error: string } {
  const write = parseBytes(f.write)
  if (!write) return { error: "Bytes: hex, as 00 10 CA FE" }
  const read = Number(f.read || 0)
  if (!Number.isInteger(read) || read < 0 || read > 256) return { error: "Read: a count of bytes, 0–256" }
  if (f.protocol === "spi") return { op: { kind: "spi", cs: f.cs, out: write, read, hold: f.hold, lsbFirst: f.lsbFirst } }
  const addr = parseInt(f.addr.replace(/^0x/i, ""), 16)
  if (!/^(0x)?[0-9a-f]{1,2}$/i.test(f.addr.trim()) || addr > 0x7f) return { error: "Address: 7 bits in hex, 00–7F (the CH341 has no 10-bit addressing)" }
  return { op: { kind: "i2c", addr, write, read, stop: f.stop, khz: f.khz } }
}

/** A transfer's result in a line: "ACK · read 48 65 6C" or "NACK at the address (0x3C W)". */
function resultText(r: MasterResult): { text: string; tone: "ok" | "error" } {
  if (r.error) return { text: r.error, tone: "error" }
  const bytes = (b: number[]) => b.map((v) => v.toString(16).toUpperCase().padStart(2, "0")).join(" ")
  if (r.op.kind === "spi") return { text: `MISO ${bytes([...(r.in ?? []), ...(r.read ?? [])]) || "—"}`, tone: "ok" }
  if (r.nack?.at === "address") return { text: `NACK at the address (0x${r.op.addr.toString(16).toUpperCase().padStart(2, "0")} ${r.nack.rw === "write" ? "W" : "R"}): nobody answers there, or it is busy`, tone: "error" }
  if (r.nack?.at === "byte") return { text: `NACK at byte ${r.nack.index + 1} of ${r.op.write.length}: the device refused it`, tone: "error" }
  return { text: r.read.length ? `ACK · read ${bytes(r.read)}` : "ACK", tone: "ok" }
}

/**
 * Send… (master): the PC clocks a transfer onto the bus through a USB adapter on the bench (a
 * CH341A), as Total Phase Control Center does through an Aardvark: the fields, a live preview of
 * what goes on the wire, the same as a Bus Pirate line either way, and what came back. The
 * transfer itself lands in the log above like any other, decoded from the lines.
 */
export function SendBar({ adapters, stateOf, onSend, onClose }: Props) {
  const [form, setFormState] = React.useState<Form>(loadForm)
  const [adapter, setAdapter] = React.useState<string | null>(null)
  const [line, setLine] = React.useState<string | null>(null)
  const ad = adapters.find((a) => a.id === adapter) ?? adapters[0]
  const setForm = (p: Partial<Form>) =>
    setFormState((f) => {
      const next = { ...f, ...p }
      localStorage.setItem(FORM_KEY, JSON.stringify(next))
      return next
    })
  const built = opOf(form)
  // The line follows the fields until it is typed in; typed, it sets the fields when it reads.
  const shownLine = line ?? ("op" in built ? formatOp(built.op) : "")
  const parsed = line === null ? null : parseOp(line, form.protocol, { khz: form.khz, cs: form.cs, lsbFirst: form.lsbFirst })
  const typeLine = (text: string) => {
    setLine(text)
    const p = parseOp(text, form.protocol, { khz: form.khz, cs: form.cs, lsbFirst: form.lsbFirst })
    if (!p.ok) return
    const hexs = (b: number[]) => b.map((v) => v.toString(16).toUpperCase().padStart(2, "0")).join(" ")
    if (p.op.kind === "i2c") setForm({ addr: p.op.addr.toString(16).toUpperCase().padStart(2, "0"), write: hexs(p.op.write), read: String(p.op.read), stop: p.op.stop })
    else setForm({ write: hexs(p.op.out), read: String(p.op.read), hold: p.op.hold })
  }
  const op = parsed ? (parsed.ok ? parsed.op : null) : "op" in built ? built.op : null
  const error = parsed && !parsed.ok ? parsed.error : "error" in built ? built.error : null
  const warnings = parsed?.ok ? parsed.warnings : []
  const state = ad ? stateOf(ad.id) : undefined
  const last = state?.results.at(-1)
  const send = () => {
    if (!ad || !op) return
    onSend(ad.id, op)
  }

  if (!adapters.length)
    return (
      <div className="flex shrink-0 items-center gap-2 border-t bg-muted/30 px-2 py-1.5 text-muted-foreground">
        <span className="min-w-0 flex-1">To send from the PC, put a CH341A USB-I²C/SPI adapter (Instruments) on the bench and wire its SDA/SCL or SPI pins to the bus.</span>
        <Button variant="ghost" size="icon-xs" className="size-6" onClick={onClose} aria-label="Close Send">
          <XIcon />
        </Button>
      </div>
    )
  const field = "h-6 rounded-md border bg-transparent px-1.5 font-mono outline-none focus-visible:ring-2 focus-visible:ring-ring"
  return (
    <div className="flex shrink-0 flex-col gap-1 border-t bg-muted/30 px-2 py-1.5" role="group" aria-label="Send a transfer from the PC">
      <div className="flex flex-wrap items-center gap-1.5">
        {adapters.length > 1 ? (
          <Select value={ad.id} onValueChange={(v) => setAdapter(v as string)}>
            <SelectTrigger size="sm" className="h-6 text-[0.6875rem]" aria-label="Adapter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {adapters.map((a) => (
                <SelectItem key={a.id} value={a.id} className="text-xs">
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="font-medium">{ad.name}</span>
        )}
        <ToggleGroup
          value={[form.protocol]}
          onValueChange={(v: string[]) => {
            if (v[0]) {
              setForm({ protocol: v[0] as Form["protocol"] })
              setLine(null)
            }
          }}
          size="sm"
          variant="outline"
          aria-label="Protocol"
        >
          <ToggleGroupItem value="i2c" className="h-6 px-2 text-[0.6875rem]">
            I²C
          </ToggleGroupItem>
          <ToggleGroupItem value="spi" className="h-6 px-2 text-[0.6875rem]">
            SPI
          </ToggleGroupItem>
        </ToggleGroup>
        {form.protocol === "i2c" ? (
          <>
            <Select value={String(form.khz)} onValueChange={(v) => setForm({ khz: Number(v) })}>
              <SelectTrigger size="sm" className="h-6 w-24 text-[0.6875rem]" aria-label="I²C speed">
                <SelectValue>{(v: string) => `${v} kHz`}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {CH341_I2C_KHZ.map((k) => (
                  <SelectItem key={k} value={String(k)} className="text-xs">
                    {k} kHz
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <label className="flex items-center gap-1">
              Addr 0x
              <input className={cn(field, "w-9")} value={form.addr} onChange={(e) => (setForm({ addr: e.target.value }), setLine(null))} aria-label="7-bit address, hex" />
            </label>
          </>
        ) : (
          <Select value={String(form.cs)} onValueChange={(v) => setForm({ cs: Number(v) as Form["cs"] })}>
            <SelectTrigger size="sm" className="h-6 w-20 text-[0.6875rem]" aria-label="Chip select">
              <SelectValue>{(v: string) => `CS${v}`}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {[0, 1, 2].map((c) => (
                <SelectItem key={c} value={String(c)} className="text-xs">
                  CS{c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <label className="flex min-w-32 flex-1 items-center gap-1">
          {form.protocol === "i2c" ? "Write" : "Out"}
          <input className={cn(field, "w-full")} value={form.write} onChange={(e) => (setForm({ write: e.target.value }), setLine(null))} placeholder="00 10 CA FE" aria-label="Bytes to write, hex" />
        </label>
        <label className="flex items-center gap-1">
          Read
          <input className={cn(field, "w-11")} type="number" min={0} max={256} value={form.read} onChange={(e) => (setForm({ read: e.target.value }), setLine(null))} aria-label="Bytes to read" />
        </label>
        {form.protocol === "i2c" ? (
          <label className="flex items-center gap-1" title="Left off, the bus stays the master's (no STOP): the next transfer starts with a repeated START">
            <input type="checkbox" checked={form.stop} onChange={(e) => (setForm({ stop: e.target.checked }), setLine(null))} />
            STOP
          </label>
        ) : (
          <>
            <label className="flex items-center gap-1" title="CS stays low after the transfer, for the next one to go on">
              <input type="checkbox" checked={form.hold} onChange={(e) => (setForm({ hold: e.target.checked }), setLine(null))} />
              Hold CS
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={form.lsbFirst} onChange={(e) => setForm({ lsbFirst: e.target.checked })} />
              LSB first
            </label>
          </>
        )}
        <Button size="xs" className="h-6 px-2 text-[0.6875rem]" disabled={!op || !ad.plugged || state?.busy} onClick={send} title={!ad.plugged ? `${ad.name} is unplugged` : undefined}>
          <SendHorizontalIcon /> Send
        </Button>
        <Button variant="ghost" size="icon-xs" className="size-6" onClick={onClose} aria-label="Close Send">
          <XIcon />
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground" aria-hidden>
          ›
        </span>
        <input
          className={cn(field, "min-w-0 flex-1", parsed && !parsed.ok && "border-destructive")}
          value={shownLine}
          onChange={(e) => typeLine(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              send()
            }
            if (e.key === "Escape") setLine(null)
          }}
          placeholder={form.protocol === "i2c" ? "[0xA0 0x00 [0xA1 r:8]" : "[0x9F r:3]"}
          aria-label="The transfer as a Bus Pirate line"
          spellCheck={false}
        />
        <span className={cn("min-w-0 shrink truncate font-mono", error ? "text-destructive" : "text-muted-foreground")} title={error ?? undefined}>
          {error ?? (op ? previewOp(op) : "")}
        </span>
      </div>
      {(warnings.length > 0 || last) && (
        <div className="flex flex-wrap items-center gap-x-3 text-[0.625rem]">
          {warnings.map((w) => (
            <span key={w} className="text-amber-700 dark:text-amber-400">
              {w}
            </span>
          ))}
          {last && (
            <span className={cn("font-mono", resultText(last).tone === "error" ? "text-destructive" : "text-emerald-700 dark:text-emerald-400")} role="status">
              #{last.seq} {formatSI(last.start, "s", 4)} · {resultText(last).text}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
