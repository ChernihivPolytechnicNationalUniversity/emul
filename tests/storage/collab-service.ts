import * as Y from "yjs"

type Status = "connected" | "connecting" | "disconnected"
type Settings = { document: Y.Doc; onSynced: (e: { state: boolean }) => void; onStatus: (e: { status: Status }) => void; onClose: (e: { event: { code: number } }) => void; onAwarenessChange: (e: { states: object[] }) => void }

class Service {
  ydoc = new Y.Doc()
  /** What a change waits for on its way to the server. */
  slow: Promise<void> | null = null
  online = true
  someoneElse: object | null = null
  readonly tabs = new Set<HocuspocusProvider>()

  restart() {
    this.ydoc = new Y.Doc()
    this.slow = null
    this.online = true
    this.someoneElse = null
    this.tabs.clear()
  }

  refuses(code: number) {
    for (const tab of [...this.tabs]) tab.settings.onClose({ event: { code } })
  }

  someoneSays(state: object) {
    this.someoneElse = state
    for (const tab of this.tabs) tab.settings.onAwarenessChange({ states: [{ clientId: 7, ...state }] })
  }

  goOffline() {
    this.online = false
    for (const tab of this.tabs) tab.settings.onStatus({ status: "disconnected" })
  }

  comeBack() {
    this.online = true
    for (const tab of this.tabs) tab.connect()
  }
}

export const service = new Service()

export class HocuspocusProvider {
  readonly said: Record<string, unknown> = {}
  readonly awareness = { clientID: 1, setLocalStateField: (field: string, value: unknown) => void (this.said[field] = value), getStates: () => new Map<number, object>([[1, this.said], ...(service.someoneElse ? [[7, service.someoneElse] as const] : [])]) }
  readonly settings: Settings
  hasUnsyncedChanges = false
  private readonly listeners = new Set<() => void>()
  private readonly server = service.ydoc
  private sending = 0

  constructor(settings: Settings) {
    this.settings = settings
    service.tabs.add(this)
    settings.document.on("update", this.fromTheTab)
    this.server.on("update", this.fromTheServer)
    setTimeout(() => this.connect(), 0)
  }

  connect() {
    if (!service.tabs.has(this)) return
    const { document, onStatus, onSynced } = this.settings
    onStatus({ status: "connected" })
    Y.applyUpdate(document, Y.encodeStateAsUpdate(this.server), this)
    onSynced({ state: true })
    this.send(() => Y.encodeStateAsUpdate(document))
  }

  on(_event: "unsyncedChanges", listener: () => void) {
    this.listeners.add(listener)
  }

  off(_event: "unsyncedChanges", listener: () => void) {
    this.listeners.delete(listener)
  }

  destroy() {
    service.tabs.delete(this)
    this.settings.document.off("update", this.fromTheTab)
    this.server.off("update", this.fromTheServer)
  }

  private readonly fromTheTab = (update: Uint8Array, origin: unknown) => {
    if (origin === this) return
    this.hasUnsyncedChanges = true
    if (service.online) this.send(() => update)
  }

  private readonly fromTheServer = (update: Uint8Array, origin: unknown) => {
    if (origin !== this && service.online) Y.applyUpdate(this.settings.document, update, this)
  }

  private send(update: () => Uint8Array) {
    this.sending += 1
    const arrives = () => {
      this.sending -= 1
      if (!service.online || !service.tabs.has(this)) return
      Y.applyUpdate(this.server, update(), this)
      this.hasUnsyncedChanges = this.sending > 0
      for (const listener of this.listeners) listener()
    }
    if (service.slow) void service.slow.then(arrives)
    else arrives()
  }
}
