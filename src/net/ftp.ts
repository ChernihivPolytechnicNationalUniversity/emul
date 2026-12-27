import { joined } from "./crypto"
import type { HttpRequest, HttpResponse } from "./http"
import type { Computer } from "./lan"
import { formatIp } from "./packet"
import { cleanName, type Shelf } from "./shelf"
import type { TcpConnection } from "./tcp"
import { escapeHtml } from "./web-server"

export const FTP_PORT = 21
const FIRST_PASSIVE = 50000
const PASSIVE_PORTS = 1000
const MAX_FILE = 8 * 1024 * 1024
const ANSWER_MS = 15000
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const utf8 = (s: string) => new TextEncoder().encode(s)

function lines(connection: TcpConnection, heard: (line: string) => void) {
  let rest = new Uint8Array(0)
  connection.onData = (data) => {
    rest = joined(rest, data) as Uint8Array<ArrayBuffer>
    for (let end = rest.indexOf(10); end >= 0; end = rest.indexOf(10)) {
      const line = text(rest.subarray(0, end)).replace(/\r$/, "")
      rest = rest.slice(end + 1)
      heard(line)
    }
    if (rest.length > 4096) connection.close()
  }
}

let nextPassive = 0
export function serveFtp(computer: Computer, control: TcpConnection, from: number, shelf: Shelf) {
  let folder = ""
  let port = 0
  let data: Promise<TcpConnection> | null = null
  let renamed: string | null = null
  let start = 0
  const say = (line: string) => control.write(utf8(`${line}\r\n`))
  const shut = () => {
    if (port) computer.listeners.delete(port)
    port = 0
    data = null
  }
  const passive = () => {
    shut()
    do port = FIRST_PASSIVE + (nextPassive++ % PASSIVE_PORTS)
    while (computer.listeners.has(port))
    data = new Promise((resolve) => {
      const own = port
      computer.listeners.set(own, (c, who) => {
        if (who !== from) return c.close()
        computer.listeners.delete(own)
        resolve(c)
      })
    })
    data.catch(() => {})
    return port
  }
  const full = (name: string) => cleanName(name.startsWith("/") ? name : `${folder}/${name}`)
  const under = (dir: string) => (dir ? `${dir}/` : "")
  const isFolder = (dir: string) => !dir || shelf.files.some((f) => f.name.startsWith(under(dir)))
  const listed = (dir: string, names: boolean) => {
    const inside = under(dir)
    const folders = new Set<string>()
    const rows: string[] = []
    for (const f of shelf.files) {
      if (!f.name.startsWith(inside)) continue
      const [head, ...more] = f.name.slice(inside.length).split("/")
      if (more.length) {
        if (folders.has(head)) continue
        folders.add(head)
      }
      rows.push(names ? head : `${more.length ? "drwxr-xr-x" : "-rw-r--r--"} 1 bench bench ${String(more.length ? 0 : f.data.length).padStart(10)} Jan 01 00:00 ${head}`)
    }
    return utf8(rows.map((r) => `${r}\r\n`).join(""))
  }
  const transfer = async (act: (c: TcpConnection) => Promise<string> | string) => {
    if (!data) return say("425 Ask for PASV or PORT first.")
    const waiting = data
    data = null
    say("150 Here it comes.")
    say(await act(await waiting))
  }
  const give = (body: Uint8Array) =>
    transfer((c) => {
      c.write(body)
      c.close()
      return "226 Done."
    })
  const receive = (name: string, append: boolean) =>
    transfer(
      (c) =>
        new Promise((resolve) => {
          const parts: Uint8Array[] = append ? [shelf.find(name)?.data ?? new Uint8Array(0)] : []
          let size = 0
          c.onData = (d) => {
            size += d.length
            if (size <= MAX_FILE) parts.push(d)
          }
          c.onClose = (error) => {
            if (error !== null) return resolve("426 Connection closed. Transfer aborted.")
            resolve(size <= MAX_FILE && shelf.put("FTP", name, joined(...parts)) ? "226 Saved." : "552 This computer has no more room.")
          }
        }),
    )
  const commands: Record<string, (arg: string) => unknown> = {
    USER: () => say("331 Any password will do."),
    PASS: () => say("230 Welcome."),
    SYST: () => say("215 UNIX Type: L8"),
    FEAT: () => say("211-Features\r\n EPSV\r\n PASV\r\n SIZE\r\n UTF8\r\n211 End"),
    OPTS: () => say("200 Fine."),
    TYPE: () => say("200 Fine."),
    MODE: () => say("200 Fine."),
    STRU: () => say("200 Fine."),
    NOOP: () => say("200 Fine."),
    ALLO: () => say("202 Not needed."),
    PWD: () => say(`257 "/${folder}"`),
    CDUP: () => commands.CWD(".."),
    CWD: (arg) => {
      const to = full(arg)
      if (to === null || !isFolder(to)) return say("550 There is no such folder.")
      folder = to
      say("250 Moved.")
    },
    PASV: () => {
      const p = passive()
      say(`227 Entering Passive Mode (${formatIp(computer.address!.ip).replaceAll(".", ",")},${p >> 8},${p & 255})`)
    },
    EPSV: () => say(`229 Entering Extended Passive Mode (|||${passive()}|)`),
    PORT: (arg) => {
      const n = arg.split(",").map(Number)
      if (n.length !== 6 || n.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) return say("501 Bad address.")
      shut()
      const c = computer.connect(from, n[4] * 256 + n[5])
      data = Promise.resolve(c)
      say("200 Fine.")
    },
    LIST: (arg) => give(listed(full(arg.replace(/^-\S+\s*/, "")) ?? "", false)),
    NLST: (arg) => give(listed(full(arg.replace(/^-\S+\s*/, "")) ?? "", true)),
    SIZE: (arg) => {
      const file = shelf.find(full(arg) ?? "")
      say(file ? `213 ${file.data.length}` : "550 There is no such file.")
    },
    REST: (arg) => {
      start = Math.max(0, Number(arg) || 0)
      say("350 Fine.")
    },
    RETR: (arg) => {
      const file = shelf.find(full(arg) ?? "")
      const at = start
      start = 0
      return file ? give(file.data.subarray(at)) : say("550 There is no such file.")
    },
    STOR: (arg) => {
      const name = full(arg)
      return name ? receive(name, false) : say("553 Bad name.")
    },
    APPE: (arg) => {
      const name = full(arg)
      return name ? receive(name, true) : say("553 Bad name.")
    },
    DELE: (arg) => say(shelf.drop(full(arg) ?? "") ? "250 Deleted." : "550 Only files saved by a board can be deleted."),
    MKD: (arg) => say(`257 "${arg}" is ready.`),
    RNFR: (arg) => {
      renamed = full(arg)
      say(renamed && shelf.find(renamed) ? "350 And the new name?" : "550 There is no such file.")
    },
    RNTO: (arg) => {
      const file = renamed ? shelf.find(renamed) : null
      const to = full(arg)
      renamed = null
      if (!file || !to) return say("550 There is no such file.")
      if (!shelf.put("FTP", to, file.data)) return say("552 This computer has no more room.")
      shelf.drop(file.name)
      say("250 Renamed.")
    },
    QUIT: () => {
      say("221 Bye.")
      control.close()
    },
  }
  control.onClose = shut
  lines(control, (line) => {
    const [, verb, arg] = /^(\S+)\s*(.*)$/.exec(line) ?? []
    if (!verb) return
    const run = commands[verb.toUpperCase().replace(/^X(?=PWD|CWD|MKD)/, "")]
    if (run) void run(arg)
    else say("502 This server does not know that command.")
  })
  control.onOpen = () => say("220 emul bench")
}

class FtpClient {
  private readonly computer: Computer
  private readonly control: TcpConnection
  private readonly heard: { code: number; text: string }[] = []
  private wake: () => void = () => {}
  private ended: string | null = null
  private open = ""

  constructor(computer: Computer, ip: number, port: number) {
    this.computer = computer
    this.control = computer.connect(ip, port)
    this.control.onClose = (error) => {
      this.ended = error ?? "The device closed the FTP connection."
      this.wake()
    }
    lines(this.control, (line) => {
      const m = /^(\d{3})([ -]?)(.*)$/.exec(line)
      if (this.open) {
        if (!line.startsWith(`${this.open} `)) return
        this.open = ""
      } else if (m?.[2] === "-") return void (this.open = m[1])
      if (!m) return
      this.heard.push({ code: Number(m[1]), text: m[3] })
      this.wake()
    })
  }
  private async answer(): Promise<{ code: number; text: string }> {
    const until = Date.now() + ANSWER_MS
    while (!this.heard.length) {
      if (this.ended) throw new Error(this.ended)
      const left = until - Date.now()
      if (left <= 0) throw new Error("The device's FTP server does not answer.")
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left)
        this.wake = () => (clearTimeout(timer), resolve())
      })
    }
    return this.heard.shift()!
  }
  private async say(line: string, ...fine: number[]) {
    this.control.write(utf8(`${line}\r\n`))
    const a = await this.answer()
    if (!fine.includes(Math.floor(a.code / 100))) throw new FtpRefusal(a.code, a.text)
    return a
  }
  async enter(user: string, password: string) {
    const hello = await this.answer()
    if (hello.code !== 220) throw new FtpRefusal(hello.code, hello.text)
    const a = await this.say(`USER ${user}`, 2, 3)
    if (a.code >= 300) await this.say(`PASS ${password}`, 2)
    await this.say("TYPE I", 2)
  }
  private async passive(ip: number): Promise<TcpConnection> {
    const { text: told } = await this.say("PASV", 2)
    const n = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(told)
    if (!n) throw new Error("The device's FTP server gave no data port.")
    return this.computer.connect(ip, Number(n[5]) * 256 + Number(n[6]))
  }
  async fetch(ip: number, command: string): Promise<Uint8Array> {
    const c = await this.passive(ip)
    const parts: Uint8Array[] = []
    let size = 0
    let failed: string | null = null
    const done = new Promise<void>((resolve) => {
      c.onData = (d) => {
        size += d.length
        if (size > MAX_FILE) c.close()
        else parts.push(d)
      }
      c.onClose = (error) => ((failed = error), resolve())
    })
    try {
      await this.say(command, 1, 2)
    } catch (e) {
      c.close()
      throw e
    }
    await done
    if (failed) throw new Error(failed)
    if (size > MAX_FILE) throw new Error("The file is too large.")
    await this.answer()
    return joined(...parts)
  }
  async store(ip: number, name: string, data: Uint8Array) {
    const c = await this.passive(ip)
    const sent = new Promise<void>((resolve, reject) => (c.onClose = (error) => (error ? reject(new Error(error)) : resolve())))
    sent.catch(() => {})
    await this.say(`STOR ${name}`, 1)
    c.write(data)
    c.close()
    await sent
    const end = await this.answer()
    if (end.code >= 300) throw new FtpRefusal(end.code, end.text)
  }
  leave() {
    if (this.ended) return
    this.control.write(utf8("QUIT\r\n"))
    this.control.close()
  }
}
class FtpRefusal extends Error {
  readonly code: number
  constructor(code: number, told: string) {
    super(code === 530 ? "The device's FTP server wants a name and a password. Put them in the address: ftp://name:password@192.168.1.101/" : `The device's FTP server refused: ${told || code}`)
    this.code = code
  }
}

type Row = { name: string; folder: boolean; size: number }
export function ftpRows(listing: string): Row[] {
  return listing.split(/\r?\n/).flatMap((line): Row[] => {
    const unix = /^([d-])\S{9}\s+\d+\s+\S+\s+(?:\S+\s+)?(\d+)\s+[A-Za-z]{3}\s+\d+\s+[\d:]+\s+(.+)$/.exec(line)
    if (unix) return unix[3] === "." || unix[3] === ".." ? [] : [{ name: unix[3], folder: unix[1] === "d", size: Number(unix[2]) }]
    const facts = /^((?:[\w.-]+=[^;]*;)+) (.+)$/.exec(line)
    if (!facts) return []
    const type = /type=([^;]*)/i.exec(facts[1])?.[1].toLowerCase()
    return type === "cdir" || type === "pdir" ? [] : [{ name: facts[2], folder: type === "dir", size: Number(/size=(\d+)/i.exec(facts[1])?.[1] ?? 0) }]
  })
}
const page = (title: string, body: string): HttpResponse => ({ status: 200, reason: "OK", headers: { "content-type": "text/html; charset=utf-8" }, body: utf8(`<!doctype html><title>${escapeHtml(title)}</title><style>body{font:14px system-ui;margin:16px}li{margin:4px 0}</style>${body}`) })

export async function browseFtp(computer: Computer, ip: number, target: URL, request: HttpRequest, upload: { name: string; data: Uint8Array } | null): Promise<HttpResponse> {
  const client = new FtpClient(computer, ip, Number(target.port || FTP_PORT))
  const path = decodeURIComponent(target.pathname)
  try {
    await client.enter(decodeURIComponent(target.username) || "anonymous", decodeURIComponent(target.password) || "bench")
    if (request.method === "POST") {
      if (!upload?.name) throw new Error("Pick a file first.")
      await client.store(ip, `${path.replace(/\/?$/, "/")}${upload.name.split(/[\\/]/).at(-1)}`, upload.data)
    } else if (!path.endsWith("/")) return { status: 200, reason: "OK", headers: { "content-type": path.endsWith(".html") ? "text/html" : "text/plain; charset=utf-8" }, body: await client.fetch(ip, `RETR ${path}`) }
    const rows = ftpRows(text(await client.fetch(ip, `LIST ${path}`)))
    const items = rows.map((r) => `<li><a href="${escapeHtml(encodeURIComponent(r.name))}${r.folder ? "/" : ""}">${escapeHtml(r.name)}${r.folder ? "/" : ""}</a>${r.folder ? "" : `, ${r.size} bytes`}</li>`)
    const up = path === "/" ? "" : '<p><a href="../">Up</a></p>'
    return page(`Files on ${target.hostname}`, `<h2>Files on ${escapeHtml(target.hostname)}</h2>${up}${rows.length ? `<ul>${items.join("")}</ul>` : "<p>No files here.</p>"}<form method="post" enctype="multipart/form-data"><input type="file" name="file" required> <button>Send to the board</button></form>`)
  } finally {
    client.leave()
  }
}
