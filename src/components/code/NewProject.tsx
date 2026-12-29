import * as React from "react"
import { FileCodeIcon, HistoryIcon } from "lucide-react"
import { LANGUAGES, languageOf, type Language } from "emul-shared/languages"
import type { SourceFile } from "emul-shared/source"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs"
import { mainFile } from "@/project/files"
import type { Starter } from "@/project/starters"
import type { Drafts } from "@/schematic/types"

type NewProjectProps = {
  starters: readonly Starter[]
  language?: Language | null
  drafts?: Drafts
  onStart: (files: SourceFile[]) => void
  onDraft: (id: string) => void
}

const ROW = "flex w-full items-start gap-2.5 rounded-md border px-3 py-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
const savedAt = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })

export function NewProject({ starters, language, drafts = {}, onStart, onDraft }: NewProjectProps) {
  const languages = [...new Set(starters.map((s) => s.language))]
  const [shown, setShown] = React.useState<Language>(language && languages.includes(language) ? language : languages[0]!)
  const kept = Object.entries(drafts).sort(([, a], [, b]) => b.at - a.at)
  return (
    <div data-slot="new-project" className="flex flex-col gap-4 text-sm">
      {kept.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">Your code</h3>
          {kept.map(([id, { at, files }]) => {
            const own = languageOf(files)
            return (
              <button key={id} type="button" className={ROW} onClick={() => onDraft(id)}>
                <HistoryIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{mainFile(files)}</span>
                  <span className="block text-xs text-muted-foreground">
                    {[own && LANGUAGES[own].name, files.length > 1 && `${files.length} files`, at > 0 && savedAt(at)].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </button>
            )
          })}
        </section>
      )}
      <Tabs value={shown} onValueChange={(v) => setShown(v as Language)}>
        {languages.length > 1 && (
          <TabsList aria-label="Language">
            {languages.map((l) => (
              <TabsTab key={l} value={l}>
                {LANGUAGES[l].name}
              </TabsTab>
            ))}
          </TabsList>
        )}
        {languages.map((l) => (
          <TabsPanel key={l} value={l} className="flex min-h-40 flex-col gap-1.5">
            {starters
              .filter((s) => s.language === l)
              .map((s) => (
                <button key={s.id} type="button" className={ROW} onClick={() => onStart(s.files)}>
                  <FileCodeIcon className="mt-0.5 size-4 shrink-0 text-sky-600" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{s.name}</span>
                    <span className="block text-xs text-muted-foreground">{s.about}</span>
                  </span>
                </button>
              ))}
          </TabsPanel>
        ))}
      </Tabs>
    </div>
  )
}
