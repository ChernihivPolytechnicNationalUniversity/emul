import * as React from "react"
import { Trash2Icon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { changed, type NetDoc } from "@/net/doc"
import { bytesOfHex, matches, topicProblem, type HeardMessage, type MqttBroker, type Qos, type Topic } from "@/net/mqtt"
import type { Network } from "@/net/network"

const EDITOR = "You"
const FIELD = "h-6 min-w-0 rounded-md border bg-transparent px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive max-md:h-8 max-md:text-base"
const SLACK_PX = 44
const NOT_HEX = "Type bytes in HEX, such as 01 FF 7A."
const FORMATS = [{ value: "text", label: "Text" }, { value: "hex", label: "HEX" }]
const QOS = ["0", "1", "2"].map((value) => ({ value, label: `QoS ${value}` }))
const SHOWN_BYTES = 64
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })

function shown(payload: Uint8Array): string {
  if (!payload.length) return "(empty)"
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(payload)
    // eslint-disable-next-line no-control-regex
    if (!/[\x00-\x08\x0e-\x1f]/.test(text)) return text
  } catch {
    return hex(payload)
  }
  return hex(payload)
}
const hex = (b: Uint8Array) => `${[...b.subarray(0, SHOWN_BYTES)].map((v) => v.toString(16).padStart(2, "0")).join(" ")}${b.length > SHOWN_BYTES ? ` … ${b.length} bytes` : ""}`

export default function MqttTab({ doc, network, onChange }: { doc: NetDoc; network: Network; onChange: (fn: (net: NetDoc) => NetDoc) => void }) {
  const routers = doc.devices.filter((d) => d.kind === "router")
  const [picked, setPicked] = React.useState<string | null>(null)
  const serving = routers.filter((r) => network.brokerOf(r.id))
  const router = serving.find((r) => r.id === picked) ?? serving.at(0)
  const broker = router && network.brokerOf(router.id)
  if (!router || !broker)
    return (
      <div className="flex flex-col items-start gap-2 p-2.5 text-xs text-muted-foreground">
        <p>{routers.length ? "The MQTT broker is off." : "The MQTT broker runs on a router, and this network has none. Add one in the Network tab."}</p>
        {routers.length > 0 && (
          <Button size="xs" className="text-[0.6875rem]" onClick={() => onChange((net) => changed(net, routers[0].id, { mqtt: undefined }))}>
            Turn it on
          </Button>
        )}
      </div>
    )
  return (
    <Topics
      key={router.id}
      broker={broker}
      address={network.addressOf(router.id) ?? ""}
      source={
        serving.length > 1 && (
          <Select value={router.id} items={serving.map((r) => ({ value: r.id, label: r.name }))} onValueChange={(id) => id !== null && setPicked(id)}>
            <SelectTrigger size="sm" className="h-6 max-w-36 shrink-0 text-[0.6875rem] max-md:h-8" aria-label="Broker">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false} className="border shadow-lg">
              {serving.map((r) => (
                <SelectItem key={r.id} value={r.id} className="text-xs">
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      }
    />
  )
}

function Topics({ broker, address, source }: { broker: MqttBroker; address: string; source: React.ReactNode }) {
  const [topic, setTopic] = React.useState("")
  const [text, setText] = React.useState("")
  const [retain, setRetain] = React.useState(false)
  const [qos, setQos] = React.useState("0")
  const [format, setFormat] = React.useState("text")
  const [chosen, setChosen] = React.useState<string | null>(null)
  const [problem, setProblem] = React.useState<string | null>(null)
  const id = React.useId()
  const topics = broker.topics
  const clients = broker.online
  const filters = [...new Set(clients.flatMap((c) => c.filters))].filter((f) => !topics.some((t) => t.name === f))
  const messages = chosen ? broker.messages.filter((m) => m.topic === chosen || matches(chosen, m.topic)) : broker.messages
  const pick = (name: string) => {
    setChosen(chosen === name ? null : name)
    if (!topicProblem(name)) setTopic(name)
    setProblem(null)
  }
  const send = () => {
    const name = topic.trim()
    const payload = format === "hex" ? bytesOfHex(text) : new TextEncoder().encode(text)
    const wrong = topicProblem(name) ?? (payload ? null : NOT_HEX)
    setProblem(wrong)
    if (!wrong) broker.publish(name, payload!, retain, EDITOR, Number(qos) as Qos)
  }
  return (
    <section aria-label="MQTT" className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card text-[0.6875rem] text-card-foreground">
      <form
        className="flex shrink-0 flex-wrap items-center gap-1 border-b p-1"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        {source}
        <input className={cn(FIELD, "w-44 max-md:min-w-32 max-md:flex-1")} aria-label="Topic" aria-invalid={!!problem && problem !== NOT_HEX} value={topic} placeholder="lamp/set" onChange={(e) => (setTopic(e.target.value), setProblem(null))} />
        <input className={cn(FIELD, "min-w-32 flex-1")} aria-label="Message" aria-invalid={problem === NOT_HEX} value={text} placeholder={format === "hex" ? "01 FF 7A" : "Message"} onChange={(e) => (setText(e.target.value), setProblem(null))} />
        <Choice label="Message format" value={format} options={FORMATS} onPick={(v) => (setFormat(v), setProblem(null))} />
        <Choice label="QoS" title="0: at most once. 1: at least once. 2: exactly once. A subscriber gets it at its own QoS if that is lower." value={qos} options={QOS} onPick={setQos} />
        <span className="flex shrink-0 items-center gap-1.5 px-1" title="The broker keeps the message and gives it to everyone who subscribes later.">
          <Switch id={id} size="sm" checked={retain} onCheckedChange={setRetain} />
          <label htmlFor={id}>Retain</label>
        </span>
        <Button type="submit" variant="outline" size="xs" className="text-[0.6875rem] max-md:h-8" disabled={!topic.trim()}>
          Send
        </Button>
        <Button type="button" variant="ghost" size="xs" className="text-[0.6875rem] max-md:h-8" disabled={!broker.messages.length} title="Empties the log. Retained messages stay in the broker." onClick={() => (broker.clearLog(), setChosen(null))}>
          Clear log
        </Button>
      </form>
      {problem && <p role="alert" className="shrink-0 border-b px-2.5 py-1 text-destructive">{problem}</p>}
      {!topics.length && !clients.length ? (
        <p className="p-2.5 text-muted-foreground">
          Messages of your boards show here. A sketch connects to <code className="font-mono text-foreground">{address}</code>, port 1883, or to a public broker by name, such as <code className="font-mono text-foreground">broker.hivemq.com</code>: it leads here too. Any login works.
        </p>
      ) : (
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          <div className="flex w-72 shrink-0 flex-col overflow-y-auto border-r max-md:max-h-[45%] max-md:w-full max-md:border-r-0 max-md:border-b">
            <p className="shrink-0 truncate px-2 py-1 text-muted-foreground" title={clients.map((c) => c.id).join(", ")}>
              {clients.length ? `Connected: ${clients.map((c) => c.id).join(", ")}` : "Nobody is connected"}
            </p>
            {topics.map((t) => (
              <TopicRow key={t.name} topic={t} chosen={chosen === t.name} onPick={() => pick(t.name)} onForget={() => broker.forget(t.name)} />
            ))}
            {filters.map((f) => (
              <button key={f} type="button" aria-pressed={chosen === f} className={cn("flex shrink-0 items-baseline gap-2 px-2 py-1 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", chosen === f && "bg-accent")} onClick={() => pick(f)}>
                <span className="min-w-0 flex-1 truncate font-mono">{f}</span>
                <span className="shrink-0 text-muted-foreground">awaited</span>
              </button>
            ))}
          </div>
          <Messages messages={messages} />
        </div>
      )}
    </section>
  )
}

function Choice({ label, title, value, options, onPick }: { label: string; title?: string; value: string; options: { value: string; label: string }[]; onPick: (value: string) => void }) {
  return (
    <Select value={value} items={options} onValueChange={(v) => v !== null && onPick(v)}>
      <SelectTrigger size="sm" className="h-6 shrink-0 text-[0.6875rem] max-md:h-8" aria-label={label} title={title}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className="border shadow-lg">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value} className="text-xs">
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function TopicRow({ topic, chosen, onPick, onForget }: { topic: Topic; chosen: boolean; onPick: () => void; onForget: () => void }) {
  const value = topic.count ? shown(topic.last.payload) : ""
  const kept = topic.retained && shown(topic.retained)
  return (
    <div className="flex shrink-0 flex-col">
    <button type="button" aria-pressed={chosen} className={cn("flex shrink-0 flex-col px-2 py-1 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", chosen && "bg-accent")} onClick={onPick}>
      <span className="flex w-full items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate font-mono" title={topic.name}>{topic.name}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {topic.count}
        </span>
      </span>
      {value && <span className="w-full truncate font-mono text-muted-foreground" title={value}>{value}</span>}
    </button>
    {kept !== null && (
      <div className={cn("flex items-center gap-1.5 pr-1 pl-2 text-muted-foreground", chosen && "bg-accent")}>
        <span className="shrink-0 rounded border px-1 text-[0.625rem]" title="The broker gives this message to everyone who subscribes later.">retained</span>
        <span className="min-w-0 flex-1 truncate font-mono" title={kept}>{kept}</span>
        <Button type="button" variant="ghost" size="icon-xs" className="size-5" aria-label={`Delete the retained message of ${topic.name}`} title="Delete the retained message from the broker" onClick={onForget}>
          <Trash2Icon />
        </Button>
      </div>
    )}
    </div>
  )
}

function Messages({ messages }: { messages: HeardMessage[] }) {
  const scroller = React.useRef<HTMLDivElement>(null)
  const following = React.useRef(true)
  const newest = messages.at(-1)?.n
  React.useLayoutEffect(() => {
    const el = scroller.current
    if (el && following.current) el.scrollTop = el.scrollHeight
  }, [newest, messages.length])
  return (
    <div
      ref={scroller}
      role="log"
      aria-label="Messages"
      tabIndex={0}
      className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-2 font-mono outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      onScroll={(e) => {
        const el = e.currentTarget
        following.current = el.scrollTop + el.clientHeight >= el.scrollHeight - SLACK_PX
      }}
    >
      {!messages.length && <p className="font-sans text-muted-foreground">No messages yet.</p>}
      {messages.map((m) => (
        <p key={m.n} className="break-words whitespace-pre-wrap">
          <span className="text-muted-foreground tabular-nums">{clock.format(m.at)} </span>
          <span className="text-muted-foreground">{m.from} → </span>
          {m.topic} <span className="text-muted-foreground">=</span> {shown(m.payload)}
        </p>
      ))}
    </div>
  )
}
