import { guides } from "./component-guides"
import { BookLink } from "./BookLink"
import { restoreSelection } from "./selection"
import { useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ContextType } from "react"
import { Canvas, Controls, DocsContext, useOf } from "@storybook/addon-docs/blocks"
import { RESET_STORY_ARGS, STORY_ARGS_UPDATED, UPDATE_STORY_ARGS } from "storybook/internal/core-events"
import { ArrowUpRight } from "lucide-react"

type Docs = ContextType<typeof DocsContext>
type Story = ReturnType<typeof useOf<"story">>["story"]
type Listener = Parameters<Docs["channel"]["on"]>[1]

function withPromptArgs(context: Docs, story: Story): Docs {
  const { channel } = context
  const early = new Map<Listener, Listener>()
  const prompt: Docs["channel"] = Object.create(channel, {
    on: { value: (event: string, listener: Listener) => {
      channel.on(event, listener)
      if (event !== STORY_ARGS_UPDATED) return
      const answer = ({ storyId }: { storyId: string }) => {
        if (storyId !== story.id) return
        queueMicrotask(() => {
          if (early.has(listener)) listener({ storyId, args: context.getStoryContext(story).unmappedArgs })
        })
      }
      early.set(listener, answer)
      channel.on(UPDATE_STORY_ARGS, answer)
    } },
    off: { value: (event: string, listener: Listener) => {
      channel.off(event, listener)
      const answer = event === STORY_ARGS_UPDATED && early.get(listener)
      if (!answer) return
      early.delete(listener)
      channel.off(UPDATE_STORY_ARGS, answer)
    } },
  })
  return Object.create(context, { channel: { value: prompt } })
}

function Fields({ groups }: { groups: Record<string, string[]> }) {
  const { story } = useOf("story", ["story"])
  const context = useContext(DocsContext)
  const { channel } = context
  const table = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  const pendingSwitches = useRef(new Set<string>())
  const [revision, refresh] = useState(0)
  const id = useId()
  const prompt = useMemo(() => withPromptArgs(context, story), [context, story])
  function reconcileNumber(input: EventTarget | null) {
    if (!(input instanceof HTMLInputElement) || (input.type !== "number" && input.type !== "range")) return
    const { name, valueAsNumber: value, validity } = input
    if (!Number.isFinite(value) || validity.rangeOverflow || validity.rangeUnderflow) return
    queueMicrotask(() => {
      if (!table.current?.contains(input)) return
      const current = context.getStoryContext(story).unmappedArgs[name]
      if (typeof current === "number" && current !== value) {
        channel.emit(UPDATE_STORY_ARGS, { storyId: story.id, updatedArgs: { [name]: value } })
      }
    })
  }
  useLayoutEffect(() => {
    let mounted = true
    const switches = pendingSwitches.current
    function changing({ storyId, updatedArgs }: { storyId: string; updatedArgs: Record<string, unknown> }) {
      if (storyId !== story.id) return
      for (const [key, value] of Object.entries(updatedArgs)) {
        if (typeof value === "boolean") switches.add(key)
      }
    }
    function begin({ storyId, argNames }: { storyId: string; argNames?: string[] }) {
      if (storyId !== story.id || argNames?.length) return
      queueMicrotask(() => {
        if (!mounted) return
        restoreFocus.current = !!table.current?.contains(document.activeElement)
        refresh(n => n + 1)
      })
    }
    function complete({ storyId }: { storyId: string }) {
      if (storyId === story.id) switches.clear()
    }
    channel.on(UPDATE_STORY_ARGS, changing)
    channel.on(RESET_STORY_ARGS, begin)
    channel.on(STORY_ARGS_UPDATED, complete)
    return () => {
      mounted = false
      switches.clear()
      channel.off(UPDATE_STORY_ARGS, changing)
      channel.off(RESET_STORY_ARGS, begin)
      channel.off(STORY_ARGS_UPDATED, complete)
    }
  }, [channel, story.id])
  useLayoutEffect(() => {
    if (!restoreFocus.current) return
    restoreFocus.current = false
    table.current?.querySelector<HTMLButtonElement>('button[aria-label="Reset controls"]')?.focus({ preventScroll: true })
  }, [revision])
  useLayoutEffect(() => {
    const root = table.current!
    const connect = () => {
      root.querySelectorAll<HTMLTableRowElement>("table.docblock-argstable tbody tr").forEach((row, index) => {
        if (row.cells.length < 4) return
        const [name, description, , cell] = Array.from(row.cells)
        name.id = id + "-name-" + index
        description.id = id + "-help-" + index
        const bind = (target: Element) => {
          target.setAttribute("aria-labelledby", name.id)
          target.setAttribute("aria-describedby", description.id)
        }
        const choices = cell.querySelectorAll("input[type=checkbox]").length > 1 ? ":not([type=checkbox])" : ""
        cell.querySelectorAll("input:not([type=radio]):not([type=hidden])" + choices + ",select,textarea,[role=slider],fieldset,[role=radiogroup]").forEach(bind)
        cell.querySelectorAll("label[aria-label]").forEach(label => {
          if (label.querySelector("input[aria-labelledby],textarea[aria-labelledby]")) label.removeAttribute("aria-label")
        })
      })
    }
    connect()
    const observer = new MutationObserver(connect)
    observer.observe(root, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [id])
  return <section className="ref-fields">
    <h2>Controls</h2>
    <div className="field-controls" ref={table}
      onInput={event => reconcileNumber(event.target)}
      onChangeCapture={event => restoreSelection(event.target, story)}
      onBlurCapture={event => {
        const input = event.target
        if (input instanceof HTMLInputElement && input.type === "checkbox" && pendingSwitches.current.has(input.name)) {
          event.stopPropagation()
        }
      }}
      onBlur={({ target }) => {
        if (target instanceof HTMLInputElement && target.type === "number" && !target.value) refresh(n => n + 1)
      }}>
      <DocsContext.Provider value={prompt}>
        <Controls key={revision} include={Object.values(groups).flat()} />
      </DocsContext.Provider>
    </div>
  </section>
}

function PreviewCanvas() {
  const { story } = useOf("story", ["story"])
  const { channel } = useContext(DocsContext)
  const transform = story.parameters.docs?.source?.transform
  const [, refresh] = useState(0)
  useLayoutEffect(() => {
    if (!transform) return
    function update({ storyId }: { storyId: string }) {
      if (storyId === story.id) refresh(n => n + 1)
    }
    channel.on(STORY_ARGS_UPDATED, update)
    return () => { channel.off(STORY_ARGS_UPDATED, update) }
  }, [channel, story.id, transform])
  return <Canvas layout="centered" sourceState="hidden" withToolbar story={{ autoplay: false }} />
}

export function ComponentDocs() {
  const { story } = useOf("story", ["story"])
  const context = useContext(DocsContext)
  const title = story.title.split("/").at(-1)!
  const guide = guides[title]
  const examples = context.componentStories().filter(example => example.id !== story.id)
  return <article className="ref-page sb-unstyled">
    <h1>{title}</h1>
    <p className="ref-intro">{guide.purpose}</p>
    <div className="ref-preview" data-example={title}><PreviewCanvas /></div>
    {guide.controls && <Fields key={title} groups={guide.controls} />}
    <section>
      <h2>Usage</h2>
      <dl>{Object.entries(guide.rules).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    </section>
    <section>
      <h2>Examples</h2>
      <nav aria-label="Examples">{examples.map(example => <BookLink key={example.id} path={"/story/" + example.id}>
        {example.name}<ArrowUpRight size={14} aria-hidden="true" />
      </BookLink>)}</nav>
    </section>
  </article>
}
