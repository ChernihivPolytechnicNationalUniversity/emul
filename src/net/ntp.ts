const SIZE = 48
const EPOCH = 2208988800
const VERSION_SERVER = 0x24
const TRANSMIT = 40

export function ntpAnswer(question: Uint8Array, nowMs: number): Uint8Array | null {
  if (question.length < SIZE || (question[0] & 7) !== 3) return null
  const out = new Uint8Array(SIZE)
  const view = new DataView(out.buffer)
  out.set([VERSION_SERVER, 1, question[2], 0xec])
  out.set(new TextEncoder().encode("EMUL"), 12)
  out.set(question.subarray(TRANSMIT, SIZE), 24)
  const seconds = Math.floor(nowMs / 1000)
  for (const at of [16, 32, TRANSMIT]) {
    view.setUint32(at, seconds + EPOCH)
    view.setUint32(at + 4, Math.floor(((nowMs - seconds * 1000) / 1000) * 2 ** 32))
  }
  return out
}
export const isTimeServer = (name: string) => /(^|\.)ntp\d*\.|^(time|ntp)[-\d]*\.|\.pool\.ntp\.org$/.test(name)
