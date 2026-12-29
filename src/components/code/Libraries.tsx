import * as React from "react"
import { ExternalLinkIcon, FolderUpIcon, LibraryIcon, LoaderCircleIcon, PlusIcon, SearchIcon, Trash2Icon, UploadIcon } from "lucide-react"
import { toast } from "sonner"
import { languageOf } from "emul-shared/languages"
import { CATALOGUES, catalogueOf, withLibrary, withoutLibrary, type Catalogue, type LibraryBoard, type LibraryHit } from "emul-shared/libraries"
import type { SourceFile } from "emul-shared/source"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { useEvent } from "@/hooks/use-event"
import { crateFor, searchLibraries } from "@/project/api"
import { filesEntries, pickFolder } from "@/project/entries"
import { readLibraries } from "@/project/library-list"
import { ownLibraries, readOwnLibrary, withOwnLibrary, withoutOwnLibrary } from "@/project/own-library"

const TYPING_MS = 300
const ROW = "flex items-center gap-2.5 rounded-md border px-3 py-2"

type Search = { query: string; hits: LibraryHit[] | null; error: string | null }

function useLibrarySearch(catalogue: Catalogue | null, query: string, target: LibraryBoard["target"]): Search & { busy: boolean } {
  const [found, setFound] = React.useState<Search>({ query: "", hits: null, error: null })
  const wanted = query.trim()
  React.useEffect(() => {
    if (!catalogue || !wanted) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      searchLibraries(catalogue, wanted, target, stop.signal).then(
        (hits) => setFound({ query: wanted, hits, error: null }),
        (e: Error) => stop.signal.aborted || setFound({ query: wanted, hits: null, error: e.message }),
      )
    }, TYPING_MS)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [catalogue, wanted, target])
  return wanted ? { ...found, busy: found.query !== wanted } : { query: "", hits: null, error: null, busy: false }
}

type LibrariesProps = {
  files: SourceFile[]
  board: LibraryBoard
  query: string
  onQuery: (query: string) => void
  onFiles: (files: SourceFile[], expected: SourceFile[]) => void
}

export function Libraries({ files, board, query, onQuery, onFiles }: LibrariesProps) {
  const catalogue = catalogueOf(files)
  const language = languageOf(files)
  const { list, error } = readLibraries(files)
  const own = ownLibraries(files)
  const { hits, busy, error: failed } = useLibrarySearch(catalogue, query, board.target)
  const zip = React.useRef<HTMLInputElement>(null)

  const change = (next: () => SourceFile[]) => {
    try {
      onFiles(next(), files)
    } catch (e) {
      toast.error("Libraries were not changed", { description: (e as Error).message })
    }
  }
  const [adding, setAdding] = React.useState<string | null>(null)
  const current = useEvent(() => files)
  const add = async (hit: LibraryHit) => {
    if (catalogue !== "rust") return change(() => withLibrary(files, hit, board))
    setAdding(hit.name)
    try {
      const picks = await crateFor(hit, list, board.target)
      const now = current()
      onFiles(picks.reduce((next, pick) => withLibrary(next, pick, board), now), now)
    } catch (e) {
      toast.error(`${hit.name} was not added`, { description: (e as Error).message })
    } finally {
      setAdding(null)
    }
  }
  const upload = async (picked: File[]) => {
    if (!picked.length) return
    try {
      const library = await readOwnLibrary(await filesEntries(picked), picked[0]!.name.replace(/\.zip$/i, ""), language)
      change(() => withOwnLibrary(files, library))
    } catch (e) {
      toast.error("Cannot add this library", { description: (e as Error).message })
    }
  }

  return (
    <div data-slot="libraries" className="min-h-0 flex-1 overflow-auto p-6 text-sm">
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex-1 text-base font-medium">Libraries</h2>
            <input
              ref={zip}
              type="file"
              accept=".zip"
              aria-label="Library ZIP"
              className="hidden"
              onChange={(e) => {
                const picked = [...(e.target.files ?? [])]
                e.target.value = ""
                void upload(picked)
              }}
            />
            <Button variant="outline" size="sm" onClick={() => zip.current?.click()}>
              <UploadIcon />
              Upload ZIP
            </Button>
            <Button variant="outline" size="sm" onClick={() => void pickFolder().then(upload)}>
              <FolderUpIcon />
              Upload folder
            </Button>
          </div>
          {error && <p className="text-destructive">{error}</p>}
          {!error && !list.length && !own.length && <p className="text-muted-foreground">{catalogue ? "None added yet. Find one below." : "None added yet. Upload one to use it in this project."}</p>}
          {list.map((l) => (
            <div key={l.name} className={ROW}>
              <LibraryIcon className="size-4 shrink-0 text-teal-600" />
              <span className="min-w-0 flex-1 truncate font-medium">{l.name}</span>
              <span className="font-mono text-xs text-muted-foreground">{l.version || "latest"}</span>
              <Button variant="ghost" size="icon-xs" aria-label={`Remove ${l.name}`} title="Remove" onClick={() => change(() => withoutLibrary(files, l.name, board))}>
                <Trash2Icon />
              </Button>
            </div>
          ))}
          {own.map((name) => (
            <div key={name} className={ROW}>
              <FolderUpIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
              <span className="text-xs text-muted-foreground">uploaded</span>
              <Button variant="ghost" size="icon-xs" aria-label={`Remove ${name}`} title="Remove" onClick={() => change(() => withoutOwnLibrary(files, name))}>
                <Trash2Icon />
              </Button>
            </div>
          ))}
        </section>
        {catalogue && (
          <section className="flex flex-col gap-2">
            <InputGroup>
              <InputGroupAddon>{busy ? <LoaderCircleIcon className="animate-spin" /> : <SearchIcon />}</InputGroupAddon>
              <InputGroupInput autoFocus aria-label="Find a library" placeholder={`Search ${CATALOGUES[catalogue].site}`} value={query} onChange={(e) => onQuery(e.target.value)} />
            </InputGroup>
            {failed && !busy && <p className="text-destructive">{failed}</p>}
            {hits?.length === 0 && !busy && <p className="text-muted-foreground">Nothing that runs on this board.</p>}
            {hits?.map((hit) => {
              const added = list.find((l) => l.name === hit.name)
              return (
                <div key={hit.name} className={ROW}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="truncate font-medium">{hit.name}</span>
                      <span className="font-mono text-xs text-muted-foreground">{hit.version}</span>
                      {hit.page && (
                        <a href={hit.page} target="_blank" rel="noreferrer" aria-label={`${hit.name} page`} className="text-muted-foreground hover:text-foreground">
                          <ExternalLinkIcon className="size-3" />
                        </a>
                      )}
                    </div>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{hit.about}</p>
                  </div>
                  <Button size="sm" variant={added ? "ghost" : "outline"} disabled={(!!added && (catalogue === "rust" || added.version === hit.version)) || adding !== null} onClick={() => void add(hit)}>
                    {adding === hit.name ? <LoaderCircleIcon className="animate-spin" /> : !added && <PlusIcon />}
                    {!added ? "Add" : catalogue === "rust" || added.version === hit.version ? "Added" : "Update"}
                  </Button>
                </div>
              )
            })}
          </section>
        )}
      </div>
    </div>
  )
}
