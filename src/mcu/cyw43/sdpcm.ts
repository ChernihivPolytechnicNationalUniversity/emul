const HEADER = 12
const COMMAND = 16
export const CHANNEL = { CONTROL: 0, EVENT: 1, DATA: 2 } as const
const CREDITS = 8
const LOW = 4
const SET = 2
const FAILED = 1

export type Command = { kind: "get" | "set"; number: number; itf: number; data: Uint8Array; answer: (status: number, data: Uint8Array) => void }

/** The frames of the WLAN function: SDPCM round a command, an event or a packet (cyw43-driver, cyw43_ll.c, sdpcm_header_t and ioctl_header_t). */
export class Sdpcm {
  private sequence = 0
  private last = -1
  private told = 0
  /** How many more frames the chip has room for. */
  room: () => number = () => CREDITS
  onCommand: (command: Command) => void = () => {}
  /** An Ethernet frame the host sends, still in its BDC header. */
  onPacket: (data: Uint8Array) => void = () => {}
  onFrame: (frame: Uint8Array) => void = () => {}

  reset() {
    this.sequence = this.told = 0
    this.last = -1
  }
  receive(frame: Uint8Array) {
    if (frame.length < HEADER) return
    const v = new DataView(frame.buffer, frame.byteOffset)
    const size = v.getUint16(0, true)
    if ((size ^ v.getUint16(2, true)) !== 0xffff || size > frame.length || size < frame[7]) return
    this.last = frame[4]
    const body = frame.subarray(frame[7], size)
    const channel = frame[5] & 15
    if (channel === CHANNEL.DATA) return this.onPacket(body.slice())
    if (channel !== CHANNEL.CONTROL || body.length < COMMAND) return
    const c = new DataView(body.buffer, body.byteOffset)
    const number = c.getUint32(0, true)
    const length = c.getUint32(4, true) & 0xffff
    const flags = c.getUint32(8, true)
    this.onCommand({
      kind: flags & SET ? "set" : "get", number, itf: (flags >> 12) & 15, data: body.slice(COMMAND, COMMAND + length),
      answer: (status, data) => this.answer(number, flags, status, data.subarray(0, length), flags & SET ? 0 : length),
    })
  }
  private get credit() {
    return (this.last + 1 + Math.min(CREDITS, this.room())) & 255
  }
  /** A bare header, once the host is about to run out of frames it may send. */
  refill() {
    if (((this.told - this.last - 1) & 255) < LOW && this.room() >= LOW) this.send(CHANNEL.CONTROL, new Uint8Array(0))
  }
  private answer(number: number, flags: number, status: number, data: Uint8Array, length: number) {
    const body = new Uint8Array(COMMAND + length)
    const v = new DataView(body.buffer)
    v.setUint32(0, number, true)
    v.setUint32(4, length, true)
    v.setUint32(8, status ? flags | FAILED : flags, true)
    v.setInt32(12, status, true)
    body.set(data.subarray(0, length), COMMAND)
    this.send(CHANNEL.CONTROL, body)
  }
  /** Two bytes before a packet or an event put what is in it on a word's boundary, which the driver counts on (cyw43_ll_parse_async_event). */
  send(channel: number, body: Uint8Array) {
    const from = channel === CHANNEL.CONTROL ? HEADER : HEADER + 2
    const frame = new Uint8Array(from + body.length)
    const v = new DataView(frame.buffer)
    v.setUint16(0, frame.length, true)
    v.setUint16(2, ~frame.length & 0xffff, true)
    frame[4] = this.sequence
    frame[5] = channel
    frame[7] = from
    this.told = frame[9] = this.credit
    this.sequence = (this.sequence + 1) & 255
    frame.set(body, from)
    this.onFrame(frame)
  }
}
