import * as React from "react"
import { CopyIcon, DownloadIcon, FilePlusIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { bytesToBase64 } from "@/lib/bytes"
import { downloadBlob } from "@/lib/download"
import { flashImageOf } from "@/mcu/esp8266/image"
import { hostName, MAX_FILE_BYTES, MAX_FILES, type NetDevice, type NetFile } from "@/net/doc"
import { cleanName, type Shelf } from "@/net/shelf"
import { authorityCertificate, pem } from "@/net/tls/certificate"

const SHOWN = 5
const sizeOf = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`)

async function taken(file: File): Promise<NetFile | string> {
  if (file.size > MAX_FILE_BYTES) return `${file.name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`
  let data = new Uint8Array(await file.arrayBuffer())
  let name = cleanName(file.name)
  if (!name) return "The file has a bad name."
  if (/\.elf$/i.test(name)) {
    try {
      data = flashImageOf(data) as Uint8Array<ArrayBuffer>
      name = name.replace(/\.elf$/i, ".bin")
    } catch {
      return `${file.name} is not a sketch for the ESP8266.`
    }
  }
  return { name, data: bytesToBase64(data) }
}

export function ServerSettings({ device, shelf, onPatch }: { device: NetDevice; shelf: Shelf | null; onPatch: (patch: Partial<NetDevice>) => void }) {
  const input = React.useRef<HTMLInputElement>(null)
  const id = React.useId()
  const on = device.server !== false
  const files = device.files ?? []
  const received = (shelf?.received ?? []).slice(-SHOWN).reverse()
  const add = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = [...(e.target.files ?? [])]
    e.target.value = ""
    const next = new Map(files.map((f) => [f.name, f]))
    for (const file of picked) {
      const got = await taken(file)
      if (typeof got === "string") toast.error("Not added", { description: got })
      else if (next.size >= MAX_FILES && !next.has(got.name)) toast.error("Not added", { description: `A computer holds ${MAX_FILES} files.` })
      else next.set(got.name, got)
    }
    onPatch({ files: [...next.values()] })
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pem(authorityCertificate()))
      toast.success("Certificate copied", { description: "Give it to setTrustAnchors() in the sketch." })
    } catch {
      toast.error("Not copied", { description: "The browser did not allow it." })
    }
  }
  return (
    <section aria-label="Server" className="flex flex-col gap-1.5 border-t pt-2">
      <div className="flex h-6 items-center justify-between gap-2">
        <label htmlFor={id}>Web and FTP server</label>
        <Switch id={id} size="sm" checked={on} onCheckedChange={(server) => onPatch({ server: server ? undefined : false })} />
      </div>
      {on && (
        <>
          <p className="text-muted-foreground">
            Sketches reach it as <code className="font-mono text-foreground">{hostName(device) || "bench"}.lan</code> over http, https and ftp.
          </p>
          {files.length > 0 && (
            <ul className="flex flex-col">
              {files.map((f) => (
                <li key={f.name} className="flex items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate" title={f.name}>{f.name}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{sizeOf(Math.floor((f.data.length * 3) / 4))}</span>
                  <Button variant="ghost" size="icon-xs" aria-label={`Remove ${f.name}`} onClick={() => onPatch({ files: files.length > 1 ? files.filter((x) => x !== f) : undefined })}>
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <input ref={input} type="file" multiple className="hidden" aria-label="Files for the server" onChange={add} />
          <div className="grid grid-cols-2 gap-1">
            <Button variant="outline" size="xs" className="text-[0.6875rem] max-md:h-8" onClick={() => input.current?.click()}>
              <FilePlusIcon /> Add files
            </Button>
            <Button variant="outline" size="xs" className="text-[0.6875rem] max-md:h-8" title="The authority behind the server's https, for setTrustAnchors() in a sketch" onClick={() => void copy()}>
              <CopyIcon /> Certificate
            </Button>
          </div>
          {received.length > 0 && (
            <>
              <h4 className="text-muted-foreground">Received from boards</h4>
              <ul className="flex flex-col gap-1">
                {received.map((r) => (
                  <li key={r.n} className="flex items-start gap-1.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate" title={r.what}>{r.what}</span>
                      {r.text && <span className="block truncate font-mono text-muted-foreground" title={r.text}>{r.text}</span>}
                    </span>
                    <span className="shrink-0 text-muted-foreground">{r.how}</span>
                    {r.file && (
                      <Button variant="ghost" size="icon-xs" aria-label={`Download ${r.file.name}`} onClick={() => downloadBlob(new Blob([r.file!.data.slice()]), r.file!.name.split("/").at(-1)!)}>
                        <DownloadIcon />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  )
}
