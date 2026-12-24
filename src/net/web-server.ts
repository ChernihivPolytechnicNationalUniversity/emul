import { md5 } from "./ciphers"
import { HttpReader } from "./http"
import { cleanName, type Shelf } from "./shelf"
import type { Stream } from "./tcp"

const MAX_REQUEST = 8 * 1024 * 1024
const TYPES: Record<string, string> = { html: "text/html; charset=utf-8", txt: "text/plain; charset=utf-8", csv: "text/csv", json: "application/json", js: "text/javascript", css: "text/css", png: "image/png", jpg: "image/jpeg", svg: "image/svg+xml" }
const utf8 = (s: string) => new TextEncoder().encode(s)
const hex = (bytes: Uint8Array) => Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).join("")
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const plain = (text: string) => ({ type: TYPES.txt, body: utf8(`${text}\n`) })

export function serveWeb(stream: Stream, shelf: Shelf, how: "HTTP" | "HTTPS", owner: string) {
  const reader = new HttpReader()
  stream.onData = (data) => {
    reader.add(data)
    try {
      for (let request = reader.readRequest(MAX_REQUEST); request; request = reader.readRequest(MAX_REQUEST)) {
        const { method, path, headers, body, old } = request
        const answer = respond(shelf, how, owner, method, path, body)
        const last = headers.connection?.toLowerCase() === "close" || (old && headers.connection?.toLowerCase() !== "keep-alive")
        const lines = [
          `HTTP/1.1 ${answer.status}`,
          `Content-Type: ${answer.type}`,
          `Content-Length: ${answer.body.length}`,
          ...(answer.file ? [`x-MD5: ${hex(md5(answer.body))}`] : []),
          `Connection: ${last ? "close" : "keep-alive"}`,
        ]
        stream.write(utf8(`${lines.join("\r\n")}\r\n\r\n`))
        if (method !== "HEAD") stream.write(answer.body)
        if (last) return stream.close()
      }
    } catch {
      stream.write(utf8("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"))
      stream.close()
    }
  }
}

function respond(shelf: Shelf, how: "HTTP" | "HTTPS", owner: string, method: string, path: string, body: Uint8Array): { status: string; type: string; body: Uint8Array; file?: boolean } {
  const missing = { status: "404 Not Found", ...plain("There is no such file on this computer.") }
  let name: string | null
  try {
    name = cleanName(decodeURIComponent(path.split("?")[0]))
  } catch {
    name = null
  }
  if (name === null) return { status: "400 Bad Request", ...plain("Bad address.") }
  if (method === "GET" || method === "HEAD") {
    if (path.includes("?")) shelf.note(how, `${method} ${path}`, new Uint8Array(0))
    const file = shelf.find(name || "index.html")
    if (file) return { status: "200 OK", type: TYPES[file.name.split(".").at(-1)!.toLowerCase()] ?? "application/octet-stream", body: file.data, file: true }
    if (name) return missing
    const items = shelf.files.map((f) => `<li><a href="/${escapeHtml(encodeURI(f.name))}">${escapeHtml(f.name)}</a>, ${f.data.length} bytes</li>`)
    return { status: "200 OK", type: TYPES.html, body: utf8(`<!doctype html><title>${escapeHtml(owner)}</title><h1>${escapeHtml(owner)}</h1><ul>${items.join("")}</ul>`) }
  }
  if (method === "PUT") {
    if (!name) return { status: "400 Bad Request", ...plain("Name the file in the address.") }
    return shelf.put(how, name, body) ? { status: "201 Created", ...plain("Saved.") } : { status: "507 Insufficient Storage", ...plain("This computer has no more room.") }
  }
  if (method === "POST") {
    shelf.note(how, `POST ${path}`, body)
    return { status: "200 OK", ...plain(`Received ${body.length} bytes.`) }
  }
  return { status: "405 Method Not Allowed", ...plain("This server knows GET, HEAD, POST and PUT.") }
}
