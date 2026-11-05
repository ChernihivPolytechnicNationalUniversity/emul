import * as React from "react"
import { CrosshairIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { BUS_ROLES, PROTOCOL_LABEL, REQUIRED, rolesComplete, type BusProtocol, type BusRole, type NetChoice } from "./bus-model"

/** What each signal is, as the roles' rows print it. */
const ROLE_LABEL: Record<BusRole, string> = { sda: "SDA", scl: "SCL", sck: "SCK", mosi: "MOSI", miso: "MISO", cs: "CS", dq: "DQ" }

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  protocol: BusProtocol
  /** The bus being changed ("Signals…"), or none: a new one ("Watch this line as…"). */
  busName?: string
  /** Nets by role, as given so far. */
  roles: Partial<Record<BusRole, string>>
  onRolesChange: (roles: Partial<Record<BusRole, string>>) => void
  choices: readonly NetChoice[]
  /** Close for a moment and take the next wire or pin clicked on the field as this role. */
  onPick: (role: BusRole) => void
  onSubmit: () => void
}

const NONE = ""

/**
 * Which net is which signal of a bus, by hand (B11): a row per signal, a list of the field's nets
 * and "pick on field" for each; the signals a bus cannot be decoded without are marked. Opened
 * from "Watch this line as…" with the net clicked in the role chosen and the rest filled from what
 * the parts and the firmware say (PulseView's way: only empty roles, always changeable), and from
 * a watched bus's "Signals…".
 */
export function BusSignalsDialog({ open, onOpenChange, protocol, busName, roles, onRolesChange, choices, onPick, onSubmit }: Props) {
  const required = new Set<BusRole>(REQUIRED[protocol])
  const items = [{ value: NONE, label: "—" }, ...choices.map((c) => ({ value: c.net, label: c.label }))]
  const set = (role: BusRole, net: string) => {
    const next = { ...roles }
    // One net, one signal: the net given here leaves the role it had.
    for (const r of BUS_ROLES[protocol]) if (r !== role && next[r] === net) delete next[r]
    if (net) next[role] = net
    else delete next[role]
    onRolesChange(next)
  }
  const ready = rolesComplete(protocol, roles)
  const missing = BUS_ROLES[protocol].filter((r) => required.has(r) && !roles[r])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{busName ? `${busName} signals` : `Watch as ${PROTOCOL_LABEL[protocol]}`}</DialogTitle>
          <DialogDescription>Which net is which signal. Pick one from the list or click its wire on the field.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 text-xs">
          {BUS_ROLES[protocol].map((role) => (
            <React.Fragment key={role}>
              <span className="font-mono font-medium">
                {ROLE_LABEL[role]}
                {required.has(role) && (
                  <span className="text-destructive" title="Needed to decode">
                    *
                  </span>
                )}
              </span>
              <Select value={roles[role] ?? NONE} items={items} onValueChange={(v) => set(role, (v as string | null) ?? NONE)}>
                <SelectTrigger size="sm" className="h-7 w-full min-w-0 font-mono text-xs" aria-label={`${ROLE_LABEL[role]} net`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {items.map((it) => (
                    <SelectItem key={it.value} value={it.value} className="font-mono text-xs">
                      {it.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="ghost" size="icon-xs" className="size-7" onClick={() => onPick(role)} aria-label={`Pick ${ROLE_LABEL[role]} on the field`} title="Pick on field">
                <CrosshairIcon />
              </Button>
            </React.Fragment>
          ))}
        </div>
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">{ready ? " " : `Needs ${missing.length ? missing.map((r) => ROLE_LABEL[r]).join(" and ") : "a data line"}`}</span>
          <Button size="sm" disabled={!ready} onClick={onSubmit}>
            {busName ? "Apply" : "Watch"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
