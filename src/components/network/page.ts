import type { HttpRequest, HttpResponse } from "@/net/http"

export type Load = (request: HttpRequest) => Promise<HttpResponse>
export type Page = { url: string; title: string; html: string; refresh: { after: number; url: string } | null }

const MAX_REDIRECTS = 5
const MAX_PARTS = 24
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"

const BRIDGE = `((base) => {
  const at = new URL(base)
  const waiting = new Map(); let count = 0
  const send = (m) => parent.postMessage({ emulPage: true, ...m }, "*")
  const packed = async (data) => { const r = new Response(data); return { type: r.headers.get("content-type") || "", body: new Uint8Array(await r.arrayBuffer()) } }
  const form = async (f, by) => {
    const data = new URLSearchParams(); const all = new FormData(f)
    for (const [k, v] of all) data.append(k, typeof v === "string" ? v : v.name)
    if (by && by.name) data.append(by.name, by.value)
    const method = (by && by.getAttribute("formmethod") || f.getAttribute("method") || "GET").toUpperCase()
    const action = by && by.getAttribute("formaction") || f.getAttribute("action") || ""
    const kind = by && by.getAttribute("formenctype") || f.getAttribute("enctype") || ""
    if (method === "POST" && kind.toLowerCase() === "multipart/form-data") {
      if (by && by.name) all.append(by.name, by.value)
      const { type, body } = await packed(all)
      return send({ kind: "submit", method, url: action, data: body, type })
    }
    send({ kind: "submit", method, url: action, data: data.toString() })
  }
  const within = (hash) => {
    if (location.hash !== hash) location.hash = hash
    else document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView()
    if (hash === "#") scrollTo(0, 0)
  }
  addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[href]")
    if (!a || e.defaultPrevented) return
    const url = a.getAttribute("href")
    if (url.startsWith("javascript:")) return
    e.preventDefault()
    if (url.startsWith("#")) return within(url)
    send({ kind: "open", url })
  })
  addEventListener("submit", (e) => { if (!e.defaultPrevented) { e.preventDefault(); form(e.target, e.submitter) } })
  HTMLFormElement.prototype.submit = function () { form(this) }
  const go = (url) => send({ kind: "open", url: String(url) })
  const place = { assign: go, replace: go, reload: () => go(at.href), toString: () => at.href }
  for (const k of ["href", "host", "hostname", "origin", "protocol", "port", "pathname", "search"]) Object.defineProperty(place, k, { get: () => at[k], set: (v) => { const to = new URL(at.href); if (k === "href") return go(v); to[k] = v; go(to.href) } })
  window.emulLocation = place
  const sockets = new Map()
  addEventListener("message", (e) => {
    if (e.source !== parent || !e.data) return
    if (e.data.socket) return sockets.get(e.data.socket)?.heard(e.data)
    if (!waiting.has(e.data.id)) return
    const { ok, no } = waiting.get(e.data.id); waiting.delete(e.data.id)
    e.data.error ? no(new TypeError(e.data.error)) : ok(e.data)
  })
  const ask = (method, url, headers, body) => new Promise((ok, no) => { const id = ++count; waiting.set(id, { ok, no }); send({ kind: "fetch", id, method, url, headers, body }) })
  const loaded = async (b, headers) => {
    if (b === undefined || b === null) return undefined
    if (typeof b === "string") return b
    const { type, body } = await packed(b)
    if (type && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["content-type"] = type
    return body
  }
  window.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url || String(input)
    const headers = Object.fromEntries(new Headers(init.headers)); const body = await loaded(init.body, headers)
    const r = await ask((init.method || "GET").toUpperCase(), url, headers, body)
    return new Response([204, 304].includes(r.status) ? null : r.body, { status: r.status, statusText: r.reason, headers: r.headers })
  }
  const states = { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }
  const bytesOf = (d) => ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d.slice(0))
  window.WebSocket = class extends EventTarget {
    constructor(url, protocols = []) {
      super()
      const to = new URL(url, at)
      to.protocol = { "http:": "ws:", "https:": "wss:" }[to.protocol] || to.protocol
      if (!/^wss?:$/.test(to.protocol) || to.hash) throw new DOMException("The URL '" + url + "' is invalid.", "SyntaxError")
      this.url = to.href; this.readyState = 0; this.protocol = ""; this.extensions = ""; this.binaryType = "blob"; this.bufferedAmount = 0
      this.id = ++count; this.queue = Promise.resolve()
      sockets.set(this.id, this)
      send({ kind: "socket", id: this.id, url: to.href, protocols: [protocols].flat().map(String) })
    }
    send(data) {
      if (this.readyState === 0) throw new DOMException("Still in CONNECTING state.", "InvalidStateError")
      if (this.readyState !== 1) return
      const ready = data instanceof Blob ? data.arrayBuffer().then(bytesOf) : data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? bytesOf(data) : String(data)
      this.then(async () => send({ kind: "socket-send", id: this.id, data: await ready }))
    }
    close(code, reason) {
      if (code !== undefined && code !== 1000 && !(code >= 3000 && code <= 4999)) throw new DOMException("The close code must be 1000 or 3000 to 4999.", "InvalidAccessError")
      if (this.readyState > 1) return
      this.readyState = 2
      this.then(() => send({ kind: "socket-close", id: this.id, code, reason }))
    }
    then(act) { this.queue = this.queue.then(act) }
    fire(e) { const own = this["on" + e.type]; if (typeof own === "function") own.call(this, e); this.dispatchEvent(e) }
    heard(m) {
      if (m.event === "open") { if (this.readyState) return; this.readyState = 1; this.protocol = m.protocol; this.fire(new Event("open")) }
      else if (m.event === "message") { if (this.readyState === 1) this.fire(new MessageEvent("message", { origin: at.origin, data: typeof m.data === "string" ? m.data : this.binaryType === "arraybuffer" ? m.data.buffer : new Blob([m.data]) })) }
      else {
        sockets.delete(this.id); this.readyState = 3
        if (m.problem) { console.error(m.problem); this.fire(new Event("error")) }
        this.fire(new CloseEvent("close", { code: m.code, reason: m.reason, wasClean: m.clean }))
      }
    }
  }
  for (const k in states) Object.defineProperty(WebSocket, k, { value: states[k] }), Object.defineProperty(WebSocket.prototype, k, { value: states[k] })
  window.XMLHttpRequest = class extends EventTarget {
    constructor() { super(); this.upload = new EventTarget(); this.readyState = 0; this.status = 0; this.responseText = ""; this.response = ""; this.responseType = ""; this.sent = {} }
    open(method, url) { this.how = [method.toUpperCase(), String(url)]; this.step(1) }
    setRequestHeader(k, v) { this.sent[k] = v }
    getResponseHeader(k) { return (this.got || {})[k.toLowerCase()] ?? null }
    abort() { this.gone = true }
    step(n) { this.readyState = n; this.fire("readystatechange") }
    fire(name) { const e = new Event(name); this["on" + name] && this["on" + name].call(this, e); this.dispatchEvent(e) }
    send(body) {
      loaded(body, this.sent).then((b) => ask(this.how[0], this.how[1], this.sent, b)).then((r) => {
        if (this.gone) return
        this.status = r.status; this.statusText = r.reason; this.got = r.headers
        this.responseText = new TextDecoder().decode(r.body)
        this.response = this.responseType === "json" ? JSON.parse(this.responseText) : this.responseType === "arraybuffer" ? r.body.buffer : this.responseText
        this.step(4); this.fire("load"); this.fire("loadend")
      }, () => { if (!this.gone) { this.step(4); this.fire("error"); this.fire("loadend") } })
    }
  }
})`

const OWNER = "(?<![\\w$.])(?:(?:window|document|self|top|parent)\\s*\\.\\s*)?location"
const PLACE_USE = new RegExp(`${OWNER}(?=\\s*\\.\\s*(?:href|host|hostname|origin|protocol|port|pathname|search|assign|replace|reload|toString)\\b)`, "g")
const PLACE_SET = new RegExp(`${OWNER}(?=\\s*=(?![=>]))`, "g")
const PLACE_OWN = /\b(?:var|let|const)\s[^;\n]*\blocation\b\s*(?:=|,|;|$)|\(([^()]*,)?\s*location\s*(?:,[^()]*)?\)\s*(?:=>|\{)/m
export function relocated(code: string): string {
  if (PLACE_OWN.test(code)) return code
  return code.replace(PLACE_USE, "emulLocation").replace(PLACE_SET, "emulLocation.href")
}
function relocate(dom: Document) {
  for (const s of dom.querySelectorAll("script")) if (s.textContent) s.textContent = relocated(s.textContent)
  for (const e of dom.querySelectorAll("*"))
    for (const { name, value } of [...e.attributes]) if (name.startsWith("on")) e.setAttribute(name, relocated(value))
}

export function addressOf(text: string): string | null {
  const typed = text.trim()
  if (!typed) return null
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `http://${typed}`).href
  } catch {
    return null
  }
}

const typeOf = (r: HttpResponse) => (r.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase()
const textOf = (r: HttpResponse) => new TextDecoder(/charset=([\w-]+)/i.exec(r.headers["content-type"] ?? "")?.[1]?.toLowerCase() === "iso-8859-1" ? "latin1" : "utf-8").decode(r.body)
const escaped = (text: string) => text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)
function dataUrl(r: HttpResponse) {
  let binary = ""
  for (const b of r.body) binary += String.fromCharCode(b)
  return `data:${typeOf(r) || "application/octet-stream"};base64,${btoa(binary)}`
}

export async function follow(load: Load, request: HttpRequest): Promise<{ url: string; response: HttpResponse }> {
  let now = request
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const response = await load(now)
    const to = response.headers.location
    if (response.status < 300 || response.status >= 400 || !to) return { url: now.url, response }
    const url = new URL(to, now.url).href
    const keeps = response.status === 307 || response.status === 308
    now = keeps ? { ...now, url } : { method: "GET", url }
  }
  throw new Error("The device keeps redirecting.")
}

export type Visits = { urls: string[]; at: number }
export const HOME: Visits = { urls: [], at: -1 }
export function visited(v: Visits, url: string): Visits {
  if (v.urls[v.at] === url) return v
  const urls = [...v.urls.slice(0, v.at + 1), url]
  return { urls, at: urls.length - 1 }
}
export const stepped = (v: Visits, by: 1 | -1): Visits | null => (v.at + by >= 0 && v.at + by < v.urls.length ? { ...v, at: v.at + by } : null)

export async function openPage(load: Load, request: HttpRequest): Promise<Page> {
  const { url, response } = await follow(load, request)
  const type = typeOf(response)
  if (type.startsWith("image/")) return { url, title: url, html: `<img src="${dataUrl(response)}">`, refresh: null }
  if (type && type !== "text/html" && type !== "application/xhtml+xml" && response.body.includes(0)) return { url, title: url, html: `<p>This file is not text: ${response.body.length} bytes.</p>`, refresh: null }
  if (type && type !== "text/html" && type !== "application/xhtml+xml") return { url, title: url, html: `<pre>${escaped(textOf(response))}</pre>`, refresh: null }
  const dom = new DOMParser().parseFromString(textOf(response), "text/html")
  const refresh = refreshOf(dom, url)
  await embed(load, dom, url)
  for (const e of dom.querySelectorAll("base, iframe, object, embed, meta[http-equiv]")) e.remove()
  relocate(dom)
  const policy = dom.createElement("meta")
  policy.httpEquiv = "Content-Security-Policy"
  policy.content = POLICY
  const bridge = dom.createElement("script")
  bridge.textContent = `${BRIDGE}(${JSON.stringify(url).replace(/</g, "\\u003c")})`
  dom.head.prepend(policy, bridge)
  return { url, title: dom.title || new URL(url).host, html: `<!doctype html>${dom.documentElement.outerHTML}`, refresh }
}

function refreshOf(dom: Document, base: string) {
  const content = dom.querySelector('meta[http-equiv="refresh" i]')?.getAttribute("content")
  const m = content && /^\s*(\d+(?:\.\d+)?)\s*(?:[;,]\s*(?:url\s*=\s*)?['"]?([^'"]*)['"]?)?/i.exec(content)
  return m ? { after: Number(m[1]), url: new URL(m[2] || base, base).href } : null
}

async function embed(load: Load, dom: Document, base: string) {
  const host = new URL(base).host
  const parts = [...dom.querySelectorAll('link[rel~="stylesheet"][href], script[src], img[src]')].slice(0, MAX_PARTS)
  for (const e of parts) {
    const from = e.getAttribute("href") ?? e.getAttribute("src")!
    if (/^(data|blob):/i.test(from)) continue
    const url = new URL(from, base)
    if (url.host !== host) continue
    const got = await follow(load, { method: "GET", url: url.href }).catch(() => null)
    if (!got || got.response.status >= 400) continue
    if (e.localName === "img") e.setAttribute("src", dataUrl(got.response))
    else {
      const inline = dom.createElement(e.localName === "link" ? "style" : "script")
      inline.textContent = textOf(got.response).replace(/<\/(script|style)/gi, "<\\/$1")
      e.replaceWith(inline)
    }
  }
}
