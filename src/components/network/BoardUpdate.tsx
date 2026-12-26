import * as React from "react"
import { UploadIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { EspFlash } from "@/mcu/esp8266/chip"
import { flashImageOf } from "@/mcu/esp8266/image"
import { PasswordWanted } from "@/net/ota"

export type Update = (image: Uint8Array, password: string, onProgress: (done: number) => void) => Promise<void>
type State = { kind: "idle" } | { kind: "sending"; share: number } | { kind: "locked"; image: Uint8Array; text: string } | { kind: "done" } | { kind: "failed"; text: string }

export function BoardUpdate({ flash, update }: { flash: EspFlash; update: Update }) {
  const [state, setState] = React.useState<State>({ kind: "idle" })
  const [password, setPassword] = React.useState("")
  const input = React.useRef<HTMLInputElement>(null)
  const id = React.useId()
  const send = async (image: Uint8Array) => {
    setState({ kind: "sending", share: 0 })
    try {
      await update(image, password, (done) => setState({ kind: "sending", share: done / image.length }))
      setState({ kind: "done" })
    } catch (e) {
      setState(e instanceof PasswordWanted ? { kind: "locked", image, text: e.message } : { kind: "failed", text: (e as Error).message })
    }
  }
  const picked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    try {
      await send(flashImageOf(new Uint8Array(await file.arrayBuffer()), flash.header))
    } catch {
      setState({ kind: "failed", text: "Pick a sketch built for the ESP8266, a .bin or .elf file." })
    }
  }
  const percent = state.kind === "sending" ? Math.round(state.share * 100) : 0
  return (
    <div className="flex flex-col gap-1.5 border-t pt-2">
      <input ref={input} type="file" accept=".bin,.elf" className="hidden" aria-label="New sketch" onChange={picked} />
      <Button variant="outline" size="xs" className="text-[0.6875rem] max-md:h-8" disabled={state.kind === "sending"} onClick={() => input.current?.click()}>
        <UploadIcon /> Update over Wi-Fi…
      </Button>
      {state.kind === "idle" && <p className="text-muted-foreground">For sketches with ArduinoOTA. After Stop the board starts with its own file again.</p>}
      {state.kind === "sending" && (
        <>
          <progress className="h-1.5 w-full" value={percent} max={100} aria-label="Update" />
          <p className="text-muted-foreground tabular-nums">{percent < 100 ? `Sending, ${percent}%` : "Checking the new sketch…"}</p>
        </>
      )}
      {state.kind === "locked" && (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            void send(state.image)
          }}
        >
          <label htmlFor={id}>{state.text}</label>
          <span className="flex gap-1">
            <input id={id} type="password" autoComplete="off" autoFocus className="h-6 w-full min-w-0 rounded-md border bg-transparent px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-8 max-md:text-base" value={password} onChange={(e) => setPassword(e.target.value)} />
            <Button type="submit" variant="outline" size="xs" className="text-[0.6875rem] max-md:h-8" disabled={!password}>
              Send
            </Button>
          </span>
        </form>
      )}
      {state.kind === "done" && <p role="status" className="text-emerald-700 dark:text-emerald-400">Updated. The board restarts with the new sketch.</p>}
      {state.kind === "failed" && <p role="alert" className="text-destructive">{state.text}</p>}
    </div>
  )
}
