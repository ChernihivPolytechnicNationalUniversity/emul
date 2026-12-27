import { md5 } from "./ciphers"
import type { Computer } from "./lan"
import { formatIp } from "./packet"
import type { TcpConnection } from "./tcp"

const OTA_PORT = 8266
const FLASH = 0
const AUTH = 200
const ANSWER_MS = 10000
const RESULT_MS = 60000
const FIRST_PORT = 40000
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const utf8 = (s: string) => new TextEncoder().encode(s)
const digest = (data: Uint8Array | string) => Array.from(md5(typeof data === "string" ? utf8(data) : data), (v) => v.toString(16).padStart(2, "0")).join("")

export class PasswordWanted extends Error {}
let next = 0

export async function updateOverAir(computer: Computer, ip: number, image: Uint8Array, password: string, onProgress: (done: number) => void): Promise<void> {
  const local = FIRST_PORT + (next++ % 1000)
  const heard: string[] = []
  let wake = () => {}
  computer.sockets.set(local, (packet, udp) => {
    if (packet.src !== ip) return
    heard.push(text(udp.data))
    wake()
  })
  const ask = async (message: string, silence: string) => {
    computer.send({ dst: ip, udp: { from: local, to: OTA_PORT, data: utf8(message) } })
    if (!heard.length)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ANSWER_MS)
        wake = () => (clearTimeout(timer), resolve())
      })
    const answer = heard.shift()
    if (answer === undefined) throw new Error(silence)
    return answer
  }
  const called = new Promise<TcpConnection>((resolve) => {
    computer.listeners.set(local, (c, from) => {
      if (from !== ip) return c.close()
      computer.listeners.delete(local)
      resolve(c)
    })
  })
  try {
    const sum = digest(image)
    let answer = await ask(`${FLASH} ${local} ${image.length} ${sum}\n`, "The board does not answer. Its sketch has to call ArduinoOTA.begin() in setup and ArduinoOTA.handle() in loop.")
    if (answer.startsWith("AUTH ")) {
      if (!password) {
        computer.send({ dst: ip, udp: { from: local, to: OTA_PORT, data: utf8("0\n") } })
        throw new PasswordWanted("The board wants the password from ArduinoOTA.setPassword().")
      }
      const nonce = answer.slice(5).trim()
      const own = digest(`firmware${image.length}${sum}${formatIp(ip)}`)
      answer = await ask(`${AUTH} ${own} ${digest(`${digest(password)}:${nonce}:${own}`)}\n`, "The board stopped answering after the password.")
      if (answer !== "OK") throw new PasswordWanted("The board did not accept the password.")
    }
    if (answer !== "OK") throw new Error(`The board refused the update: ${answer.replace(/^ERR: /, "").trim()}`)
    const connection = await Promise.race([called, new Promise<null>((resolve) => setTimeout(() => resolve(null), ANSWER_MS))])
    if (!connection) throw new Error("The board agreed to the update but did not come for it.")
    await deliver(connection, image, onProgress)
  } finally {
    computer.sockets.delete(local)
    computer.listeners.delete(local)
  }
}

function deliver(connection: TcpConnection, image: Uint8Array, onProgress: (done: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let told = ""
    let timer: ReturnType<typeof setTimeout>
    const settle = (act: () => void) => {
      clearTimeout(timer)
      connection.onData = connection.onSent = () => {}
      connection.onClose = () => {}
      connection.close()
      act()
    }
    const wait = () => {
      clearTimeout(timer)
      timer = setTimeout(() => settle(() => reject(new Error("The board stopped in the middle of the update."))), RESULT_MS)
    }
    connection.onSent = () => {
      wait()
      onProgress(Math.max(0, image.length - connection.unsent))
    }
    connection.onData = (data) => {
      wait()
      told += text(data)
      if (told.includes("E")) settle(() => reject(new Error(`The board refused the update: ${told.replace(/^\d+/, "").replace(/^ERROR\[\d+\]:\s*/, "").trim()}`)))
      else if (told.includes("OK")) settle(resolve)
      told = told.slice(-200)
    }
    connection.onClose = (error) => settle(() => reject(new Error(error ?? "The board closed the connection before the update ended.")))
    wait()
    connection.write(image)
  })
}
