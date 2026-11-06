import { CrosshairIcon, UsbIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import type { SerialSource } from "./sources"

const hex4 = (n: number) => n.toString(16).padStart(4, "0")

/**
 * A board's own USB that is not a serial port (yet): what the PC makes of it, the way Device
 * Manager and `dmesg` would put it, and — what only a simulator knows — why. Unplugged, nothing
 * pulling D+ up (the firmware never started USB, or VBUS sensing waits on a pin with no VBUS),
 * enumerating, a failed enumeration with the kernel's line next to Windows' words, or a device
 * with no serial function (a HID keyboard).
 */
export function UsbDevicePane({ source, onLocate }: { source: SerialSource; onLocate: () => void }) {
  const view = source.usb!
  const st = view.status
  const failed = view.state === "failed"
  const device = st?.device ?? null
  const problems = st?.problems ?? []
  return (
    <div data-slot="usb-device" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-2 text-xs">
        <UsbIcon className="size-4 text-muted-foreground" />
        <span className="font-medium">
          {source.ref} USB
        </span>
        <span className="truncate text-muted-foreground">{source.detail}</span>
        <Button variant="ghost" size="icon-xs" className="ml-auto" onClick={onLocate} aria-label={`Show ${source.ref} on the bench`}>
          <CrosshairIcon />
        </Button>
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 p-3 text-xs">
        <section className="grid gap-1">
          <h3 className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase">The PC sees</h3>
          <p className={cn("text-sm", failed ? "text-destructive" : view.state === "configured" ? "" : "text-muted-foreground")}>{view.title}</p>
          {failed && st?.failure && (
            <div className="grid gap-0.5 font-mono text-[0.6875rem] text-muted-foreground">
              <span>Windows: {st.failure.windows}</span>
              <span>Linux: usb 1-1: {st.failure.linux}</span>
            </div>
          )}
          {view.state === "detached" && (
            <p className="text-muted-foreground">
              The cable is in, but nothing pulls D+ up, so the PC does not know a device is there. The firmware has to start the USB device (USBD_Start, tud_init, USBDevice.attach) with the OTG FS clock and PA11/PA12 set up.
            </p>
          )}
          {view.state === "unpowered" && <p className="text-muted-foreground">{view.cable ? "Run the simulation to see what the PC makes of the board's USB." : "No cable: plug the board's USB in on the bench."}</p>}
        </section>
        {problems.length > 0 && (
          <section className="grid gap-1">
            <h3 className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase">Why</h3>
            <ul className="grid list-disc gap-1 pl-4">
              {problems.map((p) => (
                <li key={p} className="text-amber-800 dark:text-amber-300">
                  {p}
                </li>
              ))}
            </ul>
          </section>
        )}
        {device && (
          <section className="grid gap-1">
            <h3 className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase">Device</h3>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 font-mono text-[0.6875rem]">
              <dt className="text-muted-foreground">ID</dt>
              <dd>
                {hex4(device.vid)}:{hex4(device.pid)}
              </dd>
              {device.manufacturer && (
                <>
                  <dt className="text-muted-foreground">Manufacturer</dt>
                  <dd>{device.manufacturer}</dd>
                </>
              )}
              {device.product && (
                <>
                  <dt className="text-muted-foreground">Product</dt>
                  <dd>{device.product}</dd>
                </>
              )}
              {device.serial && (
                <>
                  <dt className="text-muted-foreground">Serial</dt>
                  <dd>{device.serial}</dd>
                </>
              )}
              <dt className="text-muted-foreground">Power</dt>
              <dd>
                {device.powerMa} mA{device.selfPowered ? ", self-powered" : ""}
              </dd>
              <dt className="text-muted-foreground">Functions</dt>
              <dd>{device.functions.map((f) => (f.kind === "cdc" ? "CDC ACM serial" : f.kind === "hid" ? `HID ${f.usage}` : `class 0x${f.class.toString(16).padStart(2, "0")} (no driver)`)).join(", ") || "none"}</dd>
            </dl>
            {device.warnings.length > 0 && (
              <ul className="grid list-disc gap-0.5 pl-4 text-[0.6875rem] text-amber-800 dark:text-amber-300">
                {device.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
