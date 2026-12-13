import * as React from "react"
import { CrosshairIcon, EraserIcon, Gamepad2Icon, KeyboardIcon, MouseIcon, UsbIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Toggle } from "@/components/ui/toggle"
import { keyName, ledReportOf } from "@/usb/hid-report"
import { parseHex } from "./sources"
import { POINTER_BOX, type HidLog, type HidRow, type HidStore } from "./hid-store"
import type { SerialSource } from "./sources"
import { VirtualRows } from "./VirtualRows"
import type { HidLocks } from "@/sim/hid-log"

const ROW_H = 18
const hex2 = (b: number) => b.toString(16).padStart(2, "0")
const hex4 = (n: number) => n.toString(16).padStart(4, "0")

/**
 * A HID function of a board's own USB, as the PC uses it: a keyboard types into a text field and
 * has the PC's lock keys for LEDs, a mouse moves a pointer, anything else shows each control's
 * value; under it, every report that crossed the bus with what it means — the log a USB analyser
 * or `usbhid-dump` would give.
 */
export function HidPane({ source, store, version, live, onLocks, onOutput, onLocate }: {
  source: SerialSource
  store: HidStore
  version: number
  live: boolean
  onLocks: (locks: Partial<HidLocks>) => void
  onOutput: (report: number[]) => void
  onLocate: () => void
}) {
  const hid = source.hid!
  const log = store.peek(source.id)
  React.useEffect(() => store.markSeen(source.id), [store, source.id, version])
  const Icon = hid.usage === "keyboard" || hid.usage === "keypad" ? KeyboardIcon : hid.usage === "mouse" ? MouseIcon : hid.usage === "joystick" || hid.usage === "gamepad" ? Gamepad2Icon : UsbIcon
  const leds = hid.layout ? ledReportOf(hid.layout) : null
  const usable = live && hid.present
  const [, redraw] = React.useReducer((n: number) => n + 1, 0)
  return (
    <div data-slot="hid-device" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-2 text-xs">
        <Icon className="size-4 text-muted-foreground" />
        <span className="font-medium">
          {source.ref} {source.name}
        </span>
        <span className="truncate text-muted-foreground">
          {hid.product ?? "USB device"} · {hex4(hid.vid)}:{hex4(hid.pid)}
          {!hid.present && " · disconnected"}
        </span>
        <Button variant="ghost" size="icon-xs" className="ml-auto" onClick={onLocate} aria-label={`Show ${source.ref} on the bench`}>
          <CrosshairIcon />
        </Button>
      </div>
      <div className="grid max-h-[60%] shrink-0 gap-2 overflow-y-auto border-b p-2 text-xs">
        {hid.usage === "keyboard" || hid.usage === "keypad" ? (
          <KeyboardView log={log} locks={hid.locks} hasLeds={!!leds} usable={usable} onLocks={onLocks} onClear={() => {
              log?.clearTyped()
              redraw()
            }} />
        ) : hid.usage === "mouse" ? (
          <MouseView log={log} />
        ) : (
          <ValuesView log={log} />
        )}
        {hid.usage === "vendor HID" || hid.usage === "HID device" ? <OutputBar usable={usable} onSend={onOutput} /> : null}
        {hid.layout?.warnings.length ? <p className="text-amber-800 dark:text-amber-300">Report descriptor: {hid.layout.warnings.join("; ")}</p> : null}
        {!hid.layout && hid.present && <p className="text-amber-800 dark:text-amber-300">The device did not give its report descriptor: the PC cannot tell what its reports mean.</p>}
      </div>
      <VirtualRows count={log?.rows.length ?? 0} rowHeight={ROW_H} version={version} label={`${source.name} reports`} className="min-h-12 flex-1 font-mono text-[0.6875rem]" row={(i) => <ReportRow row={log!.rows[i]} />} />
      <div className="flex h-6 shrink-0 items-center gap-3 border-t px-2 text-[0.6875rem] text-muted-foreground tabular-nums">
        <span>{log?.inReports ?? 0} in</span>
        <span>{log?.outReports ?? 0} out</span>
        <span className="ml-auto">{hid.outEndpoint ? "output reports on the interrupt OUT endpoint" : "output reports by SET_REPORT on EP0"}</span>
      </div>
    </div>
  )
}

function ReportRow({ row }: { row: HidRow }) {
  if (row.dir === "note")
    return (
      <div className="flex h-[18px] items-center gap-2 px-2 text-muted-foreground italic">
        <span className="w-20 shrink-0 text-right">{row.t ? `${row.t.toFixed(3)} s` : ""}</span>
        <span className="truncate">{row.meaning}</span>
      </div>
    )
  return (
    <div className="flex h-[18px] items-center gap-2 px-2">
      <span className="w-20 shrink-0 text-right text-muted-foreground">{row.t.toFixed(3)} s</span>
      <span className={cn("w-7 shrink-0 font-semibold", row.dir === "in" ? "text-emerald-700 dark:text-emerald-400" : "text-sky-700 dark:text-sky-400")}>{row.dir === "in" ? "IN" : "OUT"}</span>
      <span className="w-52 shrink-0 truncate">{row.bytes.map(hex2).join(" ")}</span>
      <span className="truncate font-sans">{row.meaning}</span>
    </div>
  )
}

function KeyboardView({ log, locks, hasLeds, usable, onLocks, onClear }: { log: HidLog | undefined; locks: HidLocks; hasLeds: boolean; usable: boolean; onLocks: (l: Partial<HidLocks>) => void; onClear: () => void }) {
  const box = React.useRef<HTMLPreElement>(null)
  const typed = log?.typed ?? ""
  React.useLayoutEffect(() => {
    if (box.current) box.current.scrollLeft = box.current.scrollWidth
  }, [typed])
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="w-10 shrink-0 text-[0.6875rem] text-muted-foreground">Held</span>
        <span className="flex min-h-5 min-w-0 items-center gap-1 overflow-hidden" aria-label="Keys held">
          {(log?.held ?? []).length ? (
            log!.held.map((u) => (
              <kbd key={u} className="rounded border bg-muted px-1 font-mono text-[0.6875rem]">
                {keyName(u)}
              </kbd>
            ))
          ) : (
            <span className="text-[0.6875rem] text-muted-foreground">none</span>
          )}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1" title={hasLeds ? "The PC's lock keys: every keyboard is sent its LEDs, as on a PC" : "This keyboard has no LED output report"}>
          {(["num", "caps", "scroll"] as const).map((k) => (
            <Toggle key={k} size="sm" variant="outline" className="h-6 px-2 text-[0.6875rem]" pressed={locks[k]} disabled={!usable} onPressedChange={(on) => onLocks({ [k]: on })} aria-label={`${k === "num" ? "Num" : k === "caps" ? "Caps" : "Scroll"} Lock`}>
              <span className={cn("size-1.5 rounded-full", locks[k] ? "bg-emerald-500" : "bg-muted-foreground/30")} />
              {k === "num" ? "Num" : k === "caps" ? "Caps" : "Scroll"}
            </Toggle>
          ))}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-10 shrink-0 text-[0.6875rem] text-muted-foreground" title="Typed into a text field on the PC (US layout)">Typed</span>
        <pre ref={box} aria-label="Typed text" title="Typed into a text field on the PC (US layout)" className="h-6 min-w-0 flex-1 overflow-x-auto overflow-y-hidden rounded-md border bg-background px-2 font-mono text-xs leading-[22px] whitespace-pre [scrollbar-width:none]">
          {typed ? typed.replace(/\r?\n/g, "⏎") : <span className="font-sans text-muted-foreground">Nothing typed yet.</span>}
        </pre>
        <Button variant="ghost" size="icon-xs" className="shrink-0" onClick={onClear} aria-label="Clear the typed text" disabled={!typed}>
          <EraserIcon />
        </Button>
      </div>
    </>
  )
}

function MouseView({ log }: { log: HidLog | undefined }) {
  const p = log?.pointer ?? { x: POINTER_BOX.w / 2, y: POINTER_BOX.h / 2 }
  const buttons = log?.buttons ?? []
  return (
    <div className="flex items-start gap-3">
      <svg viewBox={`0 0 ${POINTER_BOX.w} ${POINTER_BOX.h}`} className="h-24 w-40 shrink-0 rounded-md border bg-background" role="img" aria-label={`Pointer at ${Math.round(p.x)}, ${Math.round(p.y)}`}>
        <circle cx={p.x} cy={p.y} r={14} className="fill-primary" />
      </svg>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 font-mono text-[0.6875rem]">
        <dt className="text-muted-foreground">Pointer</dt>
        <dd>
          {Math.round(p.x)}, {Math.round(p.y)}
        </dd>
        <dt className="text-muted-foreground">Buttons</dt>
        <dd>{buttons.length ? buttons.map((b) => (b === 1 ? "left" : b === 2 ? "right" : b === 3 ? "middle" : `#${b}`)).join(", ") : "none"}</dd>
        <dt className="text-muted-foreground">Wheel</dt>
        <dd>{log?.wheel ?? 0}</dd>
      </dl>
    </div>
  )
}

function ValuesView({ log }: { log: HidLog | undefined }) {
  const values = [...(log?.values ?? new Map<string, number>())]
  if (!values.length) return <p className="text-muted-foreground">No values reported yet.</p>
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 font-mono text-[0.6875rem]">
      {values.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt className="text-muted-foreground">{k}</dt>
          <dd>{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}

/** A raw output report for a vendor HID (hidapi's hid_write): the report ID first when the device uses IDs. */
function OutputBar({ usable, onSend }: { usable: boolean; onSend: (report: number[]) => void }) {
  const [text, setText] = React.useState("")
  const bytes = parseHex(text)
  const send = () => {
    if (!bytes?.length) return
    onSend(bytes)
    setText("")
  }
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Output report, hex (report ID first): 01 ff 00"
        aria-label="Output report"
        aria-invalid={bytes === null}
        className="h-6 min-w-0 flex-1 rounded-md border bg-background px-2 font-mono text-[0.6875rem] aria-invalid:border-destructive"
      />
      <Button type="submit" size="xs" disabled={!usable || !bytes?.length}>
        Send report
      </Button>
    </form>
  )
}
