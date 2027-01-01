import * as React from "react"
import { ChevronDownIcon, DownloadIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { formatSI } from "@/sim/units"
import { downloadBlob } from "@/lib/download"
import { firmwareAs, firmwareFormats, type FirmwareFormat } from "@/mcu/firmware-file"
import type { PlacedObject } from "@/schematic/types"
import { base64ToBytes } from "@/lib/bytes"

const NOTES: Record<FirmwareFormat, string> = {
  hex: "To flash a real board",
  bin: "Raw image of the flash, from its first byte",
  elf: "With debug information, opens in εmul too",
  uf2: "To copy onto the board's BOOTSEL drive",
}
const nameOf = ({ props }: PlacedObject) => (props?.firmwareBuild ? props.ref || "firmware" : (props?.firmware ?? "firmware").replace(/\.\w+$/, ""))

export function FirmwareDownload({ board }: { board: PlacedObject }) {
  const [formats, setFormats] = React.useState<{ format: FirmwareFormat; bytes: number }[]>([])
  const image = () => base64ToBytes(board.props?.firmwareData ?? "")
  const look = (open: boolean) => {
    if (!open) return
    try {
      const now = image()
      setFormats(firmwareFormats(now).map((format) => ({ format, bytes: firmwareAs(now, format).length })))
    } catch {
      setFormats([{ format: "elf", bytes: image().length }])
    }
  }
  const save = (format: FirmwareFormat) => {
    try {
      downloadBlob(new Blob([firmwareAs(image(), format) as Uint8Array<ArrayBuffer>]), `${nameOf(board)}.${format}`)
    } catch (e) {
      toast.error("Cannot save the firmware", { description: (e as Error).message })
    }
  }
  return (
    <DropdownMenu onOpenChange={look}>
      <DropdownMenuTrigger render={<Button variant="outline" size="xs" className="gap-0.5 px-1.5" aria-label="Download firmware" title="Download firmware: choose a format" />}>
        <DownloadIcon />
        <ChevronDownIcon className="opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Download firmware as</DropdownMenuLabel>
          {formats.map(({ format, bytes }) => (
            <DropdownMenuItem key={format} onClick={() => save(format)} className="items-start gap-3">
              <span className="w-8 shrink-0 font-mono">.{format}</span>
              <span className="min-w-0 flex-1 text-xs text-muted-foreground">{NOTES[format]}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatSI(bytes, "B", 2)}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
