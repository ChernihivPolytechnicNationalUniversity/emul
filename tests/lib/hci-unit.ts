import { BleAir, type BleLine } from "@/net/ble/air"
import { Controller, HCI } from "@/net/ble/controller"
import { Space } from "@/net/medium"

const POWER = { dbm: 10, needs: -90, needsFast: -87 }
export const two = (v: number) => [v & 255, v >> 8]
const NONE = [0, 0, 0, 0, 0, 0]
const LONGEST = 31
const padded = (data: number[]) => [data.length, ...data, ...Array(LONGEST - data.length).fill(0)]

/** A Bluetooth controller in the air under `name`, with the record of what it told its host. Its address ends in `mark`. */
export function hciUnit(name: string, mark: number, line: BleLine, now: () => number) {
  const told: { kind: number; packet: number[] }[] = []
  const space = new Space(name)
  const address = Uint8Array.of(mark, 0, 0, 0, 0, 0xc0)
  const controller = new Controller({ now, schedule: () => {}, give: (kind, packet) => void told.push({ kind, packet: [...packet] }), vendor: () => null, unsupported: () => {} }, address, { manufacturer: 0, name, power: POWER })
  const seat = new BleAir(name, line, controller, space)
  const order = (opcode: number, ...d: number[]) => controller.take(HCI.COMMAND, Uint8Array.of(...two(opcode), d.length, ...d))
  const send = (handle: number, ...d: number[]) => controller.take(HCI.ACL, Uint8Array.of(...two(handle), ...two(d.length), ...d))
  const events = (code: number, sub?: number) => told.filter((t) => t.kind === HCI.EVENT && t.packet[0] === code && (sub === undefined || t.packet[2] === sub)).map((t) => t.packet.slice(2))
  const data = () => told.filter((t) => t.kind === HCI.ACL).map((t) => t.packet.slice(4))
  const advertise = (advert: number[]) => {
    order(0x2006, ...two(0x30), ...two(0x30), 0, 0, 0, ...NONE, 7, 0)
    order(0x2008, ...padded(advert))
    order(0x200a, 1)
  }
  let answered = 0
  /** Answers the attribute requests that came since the last call; without an answer, that there is no such attribute. */
  const serve = (handle: number, answer: (request: number[]) => number[] | null) => {
    for (const d of data().slice(answered)) {
      answered++
      const request = d.slice(4)
      if (d[2] !== 4 || request[0] % 2) continue
      const reply = answer(request) ?? [1, request[0], ...request.slice(1, 3), 10]
      send(handle, ...two(reply.length), 4, 0, ...reply)
    }
  }
  return { name, controller, order, send, events, data, space, seat, advertise, serve }
}
export type HciUnit = ReturnType<typeof hciUnit>
