import { reportError } from "@/lib/telemetry/report"
import * as React from "react"
import { HocuspocusProvider } from "@hocuspocus/provider"
import * as Y from "yjs"
import { toast } from "sonner"
import { COLLAB_PATH, ROOM_META } from "emul-shared/room"
import { useEvent } from "@/hooks/use-event"
import { announceUpgrade } from "@/hooks/use-projects"
import { downloadBlob } from "@/lib/download"
import { fileName, originalFile, projectFile } from "@/project/project-store"
import { holdsNothing, type Point, type Schematic } from "@/schematic/types"
import { checkedDoc } from "@/schematic/use-schematic"
import { SCHEMATIC_VERSION } from "@/schematic/migrate"
import { ensureDefs } from "@/schematic/registry"
import { split } from "./cells"
import { listed } from "@/schematic/upgrade-names"
import { changesBetween, digestOf, newerPeers, olderPeers, onNewerFormat, sameEntries, withChanges, type Entries, type NewerSeen } from "./entries"
import { isUp, whileUpdating } from "@/lib/while-updating"
import { cellsIn, drawn, editedByOlder, formatOf, look, newerThanThis, roomOf, whatChanges, type Room, type Seen } from "./room"
import { RoomSession, type Arrival, type Bench, type Follow } from "./session"
import { anonymousIdentity, withAnimal, type Identity } from "./identity"

export type Move = { ids: string[]; dx: number; dy: number }
export type Peer = Identity & { clientId: number; format?: unknown; cursor: Point | null; moving: Move | null; wire: Point[] | null; selected: string[] }
export type LiveStatus = "off" | "connecting" | "live" | "offline"

export type Live = {
  room: string | null
  status: LiveStatus
  host: boolean
  me: Identity
  peers: Peer[]
  link: string | null
  start: (name: string, doc: Schematic) => Promise<boolean>
  join: (room: string) => Promise<{ name: string; doc: Schematic } | null>
  enter: () => Promise<boolean>
  leave: () => Promise<void>
  onChange: (doc: Schematic, origin: object | null) => void
  onPointer: (point: Point | null) => void
  onMove: (move: Move | null) => void
  onWire: (points: Point[] | null) => void
  /** What this client has selected: the others' field explorers show it. */
  onSelect: (ids: string[]) => void
  linkFor: () => string | null
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
const ROOM_PATH = /^\/r\/([A-Za-z0-9]{10})\/?$/
const HOST_KEY = "emul-live"
const HOST_LEFT_WITH_KEY = "emul-live-left-with"
const HOST_PROJECT_KEY = "emul-live-project"
const CURSOR_MS = 50
const MAX_IDS = 300
const MAX_POINTS = 200
const ANSWER_MS = 15000
const MERGE_MS = 16
const SENT_WITHIN_MS = 2000
const ALONE_AFTER_MS = 5000
const MESSAGE_TOO_BIG = 1009
const HELD_TOAST = "live-held"
const OLDER_TOAST = "live-older-edits"
const LEFT_TOAST = "live-left-behind"
const GAVE_WAY_TOAST = "live-gave-way"
const NEWER_TOAST = "live-newer"
const CROSSED_TOAST = "live-crossed"

export const roomFromPath = (path = location.pathname) => ROOM_PATH.exec(path)?.[1] ?? null
export const roomLink = (room: string) => `${location.origin}/r/${room}`

function newRoomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => ALPHABET[b % ALPHABET.length]).join("")
}

function sessionStorageOrNull(): Storage | null {
  try {
    return sessionStorage
  } catch {
    return null
  }
}

const remembered = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}

export const hostedRoom = () => remembered(HOST_KEY)

export const hostedProject = () => remembered(HOST_PROJECT_KEY)

export function rememberHostedProject(id: string) {
  try {
    sessionStorage.setItem(HOST_PROJECT_KEY, id)
  } catch {
    return
  }
}

export const forgetHostedRoom = () => setHostedRoom(null)

function setHostedRoom(room: string | null) {
  try {
    if (room) sessionStorage.setItem(HOST_KEY, room)
    else {
      sessionStorage.removeItem(HOST_KEY)
      sessionStorage.removeItem(HOST_LEFT_WITH_KEY)
      sessionStorage.removeItem(HOST_PROJECT_KEY)
    }
  } catch {
    return
  }
}

const digestOfDrawing = (doc: Schematic) => digestOf(split(doc))

function rememberHostLeftWith(doc: Schematic | null) {
  try {
    if (doc) sessionStorage.setItem(HOST_LEFT_WITH_KEY, digestOfDrawing(doc))
    else sessionStorage.removeItem(HOST_LEFT_WITH_KEY)
  } catch {
    return
  }
}

const isWhatTheHostLeftWith = (doc: Schematic) => sessionStorageOrNull()?.getItem(HOST_LEFT_WITH_KEY) === digestOfDrawing(doc)

const tellCrossed = (parts: readonly string[]) =>
  void toast.warning("Two people changed the same wires at once", {
    id: CROSSED_TOAST,
    description: `Check the wiring of ${listed(parts)}: it is not as either of them left it.`,
    duration: Infinity,
  })

const everythingIsSent = ({ provider, connected }: Session) =>
  new Promise<boolean>((resolve) => {
    if (!provider.hasUnsyncedChanges || !connected) return resolve(!provider.hasUnsyncedChanges)
    const answer = () => {
      clearTimeout(late)
      provider.off("unsyncedChanges", onChange)
      resolve(!provider.hasUnsyncedChanges)
    }
    const onChange = () => {
      if (!provider.hasUnsyncedChanges) answer()
    }
    const late = setTimeout(answer, SENT_WITHIN_MS)
    provider.on("unsyncedChanges", onChange)
  })

export type LiveField = { settled: () => Promise<void>; follow: (take: Follow) => void; doc: () => Schematic }

type Crossed = { parts: string[]; at: number }

type Session = { id: string; room: Room; provider: HocuspocusProvider; bench: RoomSession; connected: boolean; giveUp: () => void }

type Held = { id: string; digest: string; host: boolean; shows: Entries | null }

type Entering = { session: Session; seen: Seen; shows: Entries }

type Coming = { asHost: boolean; shows: Entries | null; brings?: { doc: Schematic; name: string } }

async function saveCopy(file: Promise<Blob>, name: string) {
  try {
    downloadBlob(await file, fileName(name))
  } catch (e) {
    toast.error("Could not make the file", { description: (e as Error).message })
  }
}

type Offer = { id: string; title: string; description: string; label: string; name: string; copy: () => Schematic | Promise<Schematic> }

const offerCopy = ({ id, title, description, label, name, copy }: Offer) =>
  void toast.warning(title, {
    id,
    description,
    duration: Infinity,
    action: { label, onClick: () => void saveCopy(Promise.resolve(copy()).then((doc) => projectFile(name, doc)), name) },
  })

const offerMine = (id: string, title: string, description: string, doc: Schematic) =>
  offerCopy({ id, title, description, label: "Save my copy", name: "My copy of the session", copy: () => doc })

export function useLive(field: () => LiveField | null): Live {
  const [me, setMe] = React.useState(anonymousIdentity)
  const meRef = React.useRef(me)
  const [room, setRoom] = React.useState<string | null>(null)
  const [status, setStatus] = React.useState<LiveStatus>("off")
  const [host, setHost] = React.useState(false)
  const [peers, setPeers] = React.useState<Peer[]>([])
  const session = React.useRef<Session | null>(null)
  const held = React.useRef<Held | null>(null)
  const entering = React.useRef<Entering | null>(null)
  const cursorAt = React.useRef(0)
  const cursorTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const aloneTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const teardown = useEvent(() => {
    const s = session.current
    session.current = null
    entering.current = null
    clearTimeout(cursorTimer.current)
    clearTimeout(aloneTimer.current)
    s?.bench.leave()
    s?.provider.destroy()
    s?.room.ydoc.destroy()
    s?.giveUp()
    setRoom(null)
    setStatus("off")
    setHost(false)
    setPeers([])
  })

  const leave = useEvent(async () => {
    const s = session.current
    if (s?.bench.live && !host && !(await everythingIsSent(s))) {
      if (session.current !== s) return
      const mine = field()?.doc()
      if (mine) offerMine(LEFT_TOAST, "Your last changes did not reach the session", "The connection was gone when you left. Save your copy to a file to keep them.", mine)
    }
    if (session.current !== s) return
    teardown()
    held.current = null
    toast.dismiss(HELD_TOAST)
    setHostedRoom(null)
    if (roomFromPath()) history.replaceState(null, "", "/")
  })

  const detached = useEvent(() => {
    if (!session.current?.bench.live) return
    void leave()
    toast.warning("You are not in the session any more", { description: "Another drawing took its place on your bench. The session goes on without you.", duration: Infinity })
  })

  const benchOf = (room: Room, provider: () => HocuspocusProvider): Bench => ({
    unsent: () => provider().hasUnsyncedChanges,
    crossed: (parts) => {
      tellCrossed(parts)
      provider().awareness?.setLocalStateField("crossed", { parts, at: Date.now() } satisfies Crossed)
    },
    detached: () => queueMicrotask(detached),
    follow: (take) => field()?.follow(take),
    load: ensureDefs,
    later: (run) => void setTimeout(run, MERGE_MS),
    leftBehind: (doc) => offerMine(LEFT_TOAST, "Your last changes are not in this session", "The session went on from another copy of the drawing. Save yours to a file to keep it.", doc),
    gaveWay: (project) => {
      if (holdsNothing(project) || isWhatTheHostLeftWith(project)) return
      offerMine(GAVE_WAY_TOAST, "The session's drawing took the place of yours", "Yours was not the same. Save it to a file if it has something you need.", project)
    },
    editedApart: (holds, copy) =>
      offerCopy({
        id: `live-edited-apart-${holds}`,
        title: "Some changes are not in this session",
        description: "They were made on another copy of the drawing, while two tabs were updating it at once. Save that copy to a file to look at them.",
        label: "Save that copy",
        name: "Another copy of the session",
        copy,
      }),
    olderEdits: (missing) =>
      void (!missing ? toast.dismiss(OLDER_TOAST) : toast.warning("An older εmul has changed this session's old drawing", {
        id: OLDER_TOAST,
        description: "Those changes are not in what you see. Save the old drawing to a file to look at them, and ask whoever has the older tab to reload it.",
        duration: Infinity,
        action: {
          label: "Save the old drawing",
          onClick: () => {
            const late = editedByOlder(room)
            if (late) void saveCopy(originalFile("Session from an older εmul", JSON.stringify(late.version ? { ...late.doc, version: late.version } : late.doc)), "Session from an older εmul")
          },
        },
      })),
    unreadable: (count) => toast.warning(`${count} ${count === 1 ? "element" : "elements"} of this session cannot be read`, { description: "What cannot be read is not shown. It stays in the session as it is.", duration: Infinity }),
    failed: (e) => {
      reportError("live-change", e)
      toast.error("The session's last change could not be shown", { id: "live-failed", description: `${(e as Error)?.message ?? e}. It is kept in the session.` })
    },
  })

  const connect = (id: string) =>
    new Promise<Session | null>((resolve, reject) => {
      teardown()
      const ydoc = new Y.Doc()
      const meta = ydoc.getMap<string>(ROOM_META)
      const room = roomOf(ydoc, meta)
      let first = true
      const warned = new Set<number>()
      const told = new Map<number, number>()
      const newerSeen: NewerSeen = { format: SCHEMATIC_VERSION }
      const newer = async (format: number) => {
        const action = onNewerFormat(sessionStorageOrNull(), id, format, newerSeen)
        if (!action) return
        await field()?.settled()
        if (action === "reload" && (await everythingIsSent(s))) return location.reload()
        if (session.current === s) toast("A newer εmul is in this room", { id: NEWER_TOAST, description: "Reload the page to keep working together: this version cannot read what the newer one writes.", duration: 15000 })
        const mine = field()?.doc()
        if (action === "reload" && mine) offerMine(LEFT_TOAST, "Your last changes did not reach the session", "Save your copy to a file before you reload the page.", mine)
      }
      const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${COLLAB_PATH}`
      const provider = new HocuspocusProvider({
        url,
        name: id,
        document: ydoc,
        onStatus: ({ status: s }) => {
          if (session.current?.provider !== provider) return
          session.current.connected = s === "connected"
          setStatus(s === "connected" ? (first ? "connecting" : "live") : s === "connecting" ? "connecting" : "offline")
        },
        onSynced: ({ state }) => {
          if (!state || !first) return
          first = false
          clearTimeout(answer)
          setStatus("live")
          resolve(s)
        },
        onClose: ({ event }) => {
          if (event.code === MESSAGE_TOO_BIG && session.current === s) void isTooBig()
        },
        onAwarenessChange: ({ states }) => {
          if (session.current?.provider !== provider) return
          const own = provider.awareness?.clientID ?? 0
          const others = states
            .filter((st) => st.clientId !== own && st.user)
            .map((st) => ({
              ...(st.user as Identity),
              clientId: st.clientId,
              cursor: (st.cursor as Point | null) ?? null,
              moving: (st.moving as Move | null) ?? null,
              wire: (st.wire as Point[] | null) ?? null,
              format: st.format,
              selected: Array.isArray(st.selected) ? (st.selected as string[]) : [],
            }))
          setPeers(others)
          for (const { clientId, crossed } of states as { clientId: number; crossed?: Crossed }[]) {
            if (clientId === own || !crossed || told.get(clientId) === crossed.at) continue
            told.set(clientId, crossed.at)
            if (Array.isArray(crossed.parts)) tellCrossed(crossed.parts)
          }
          for (const peer of olderPeers(others)) {
            if (warned.has(peer.clientId)) continue
            warned.add(peer.clientId)
            toast("A tab on an older εmul is in this room", { description: "Its edits don't reach this version, and it doesn't see yours. Ask whoever has it open to reload the page.", duration: 15000 })
          }
          const newest = Math.max(0, ...newerPeers(others).map((p) => Number(p.format)))
          if (newest > SCHEMATIC_VERSION) void newer(newest)
          if (others.some((p) => p.animal === meRef.current.animal && p.clientId < own)) {
            const next = withAnimal(meRef.current, new Set(others.map((p) => p.animal)))
            meRef.current = next
            setMe(next)
            provider.awareness?.setLocalStateField("user", next)
          }
        },
      })
      const answer = setTimeout(() => {
        reject(new Error("The live service did not answer"))
        if (session.current === s) teardown()
      }, ANSWER_MS)
      const giveUp = () => {
        clearTimeout(answer)
        resolve(null)
      }
      const s: Session = { id, room, provider, bench: new RoomSession(room, benchOf(room, () => provider)), connected: false, giveUp }
      session.current = s
      setRoom(id)
      setStatus("connecting")
      provider.awareness?.setLocalStateField("user", meRef.current)
      provider.awareness?.setLocalStateField("format", SCHEMATIC_VERSION)
      meta.observe(() => {
        if (session.current === s && newerThanThis(room)) void newer(formatOf(room))
      })
    })

  const seenIn = async (s: Session | null): Promise<Seen | null> => {
    if (!s) return null
    try {
      const seen = await look(s.room, ensureDefs, whileUpdating)
      return session.current === s ? seen : null
    } catch (e) {
      if (session.current === s) teardown()
      throw e
    }
  }

  const hold = (s: Session, seen: Seen & { is: "older" }, asHost: boolean, shows: Entries | null) => {
    const token: Held = { id: s.id, digest: seen.digest, host: asHost, shows }
    teardown()
    held.current = token
    toast.warning("This session is not updated yet", {
      id: HELD_TOAST,
      description: `It was made with an older εmul, and bringing it up to date ${whatChanges(seen)}. ${seen.notes.join(" ")} Until you update it, your changes stay with you.`,
      duration: Infinity,
      action: { label: "Update the session", onClick: () => void agree(token).catch((e: unknown) => toast.error("Could not update the session", { description: (e as Error).message })) },
    })
  }

  const showBeneathMyChanges = (doc: Schematic, shown: Entries): Entries => {
    const beneath = split(checkedDoc(doc))
    if (sameEntries(beneath, shown)) return shown
    field()?.follow((now) => ({ doc: drawn(withChanges(beneath, changesBetween(shown, split(now.doc, shown)))), origin: null }))
    return beneath
  }

  const giveThePageBack = async (seen: Seen) => {
    await field()?.settled()
    if (seen.is === "older") await isUp(seen.doc)
  }

  const isTooBig = async () => {
    await leave()
    toast.error("This drawing is too big for a live session", { description: "What you see stays here. Take large source files or firmware out of it, then start the session again.", duration: Infinity })
  }

  const tidyWhenAlone = (s: Session) => {
    clearTimeout(aloneTimer.current)
    aloneTimer.current = setTimeout(() => {
      if (session.current === s && s.connected && (s.provider.awareness?.getStates().size ?? 1) < 2) s.bench.tidy()
    }, ALONE_AFTER_MS)
  }

  const isOver = async () => {
    await leave()
    toast.warning("This session has ended", { description: "Nothing you change now reaches anyone else. What you see stays here: save it to keep it.", duration: Infinity })
  }

  const goLive = async (s: Session, first: Seen, { asHost, shows, brings }: Coming): Promise<boolean> => {
    for (let seen: Seen | null = first; seen; seen = await seenIn(s)) {
      if (seen.is === "older" && whatChanges(seen)) {
        hold(s, seen, asHost, shows && showBeneathMyChanges(seen.doc, shows))
        void giveThePageBack(seen)
        return false
      }
      if (seen.is === "new" && !brings) {
        await isOver()
        return false
      }
      const arrival: Arrival = seen.is === "new" ? { shows: split(brings!.doc), brings: brings!.doc, named: { name: brings!.name } } : { shows }
      if (!s.bench.enter(seen, arrival)) continue
      if (seen.is === "older") announceUpgrade(seen)
      void giveThePageBack(seen)
      tidyWhenAlone(s)
      return true
    }
    return false
  }

  const agree = async (token: Held) => {
    if (held.current !== token) return
    const s = await connect(token.id)
    const seen = await seenIn(s)
    if (!s || !seen || held.current !== token) return
    const { host: asHost, shows } = token
    if (seen.is !== "older" || seen.digest !== token.digest) {
      if (await goLive(s, seen, { asHost, shows })) held.current = null
      return
    }
    void giveThePageBack(seen)
    if (!s.bench.enter(seen, { shows })) return hold(s, seen, asHost, shows)
    held.current = null
    setHost(asHost)
  }

  const start = useEvent(async (name: string, doc: Schematic) => {
    const id = hostedRoom() ?? newRoomId()
    const s = await connect(id)
    const seen = await seenIn(s)
    if (!s || !seen) return false
    setHostedRoom(id)
    const entered = await goLive(s, seen, { asHost: true, shows: null, brings: { doc, name } })
    if (entered) setHost(true)
    return entered
  })

  const joinRoom = useEvent(async (id: string) => {
    const s = await connect(id)
    const seen = await seenIn(s)
    if (!s || !seen) return null
    if (seen.is === "new") {
      teardown()
      return null
    }
    const doc = seen.is === "older" ? seen.doc : s.bench.drawing()
    entering.current = { session: s, seen, shows: split(checkedDoc(doc), cellsIn(s.room)) }
    return { name: s.room.meta.get("name") ?? "Live bench", doc }
  })

  const enter = useEvent(async () => {
    const e = entering.current
    entering.current = null
    return e && session.current === e.session ? goLive(e.session, e.seen, { asHost: false, shows: e.shows }) : false
  })

  const onChange = React.useCallback((doc: Schematic, origin: object | null) => session.current?.bench.sent(doc, origin), [])

  const pending = React.useRef<Record<string, unknown>>({})
  const share = React.useCallback((field: string, value: unknown, now: boolean) => {
    const s = session.current
    if (!s?.provider.awareness) return
    pending.current[field] = value
    const send = () => {
      cursorAt.current = performance.now()
      const fields = pending.current
      pending.current = {}
      for (const [k, v] of Object.entries(fields)) s.provider.awareness?.setLocalStateField(k, v)
    }
    clearTimeout(cursorTimer.current)
    const wait = CURSOR_MS - (performance.now() - cursorAt.current)
    if (now || wait <= 0) send()
    else cursorTimer.current = setTimeout(send, wait)
  }, [])

  const onPointer = React.useCallback((point: Point | null) => share("cursor", point, false), [share])
  const onMove = React.useCallback(
    (move: Move | null) => share("moving", move && { ...move, ids: move.ids.slice(0, MAX_IDS) }, move === null),
    [share],
  )
  const onWire = React.useCallback(
    (points: Point[] | null) => share("wire", points && points.slice(0, MAX_POINTS), points === null),
    [share],
  )

  const onSelect = React.useCallback((ids: string[]) => share("selected", ids.slice(0, MAX_IDS), true), [share])

  const onPageHide = useEvent(() => {
    const s = session.current
    if (host && s?.bench.live) rememberHostLeftWith(s.provider.hasUnsyncedChanges ? null : (field()?.doc() ?? null))
  })

  const onBeforeUnload = useEvent((e: BeforeUnloadEvent) => {
    const s = session.current
    if (!host && s?.bench.live && s.provider.hasUnsyncedChanges) e.preventDefault()
  })

  React.useEffect(() => {
    if (!room) return
    window.addEventListener("pagehide", onPageHide)
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => {
      window.removeEventListener("pagehide", onPageHide)
      window.removeEventListener("beforeunload", onBeforeUnload)
    }
  }, [room, onPageHide, onBeforeUnload])

  React.useEffect(() => () => teardown(), [teardown])

  return { room, status, host, me, peers, link: room ? roomLink(room) : null, linkFor: () => (session.current ? roomLink(session.current.id) : null), start, join: joinRoom, enter, leave, onChange, onPointer, onMove, onWire, onSelect }
}
