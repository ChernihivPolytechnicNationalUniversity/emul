import { joined } from "./crypto"

export class ByteQueue {
  private bytes = new Uint8Array(0)
  add(data: Uint8Array) {
    this.bytes = this.bytes.length ? joined(this.bytes, data) : data.slice()
  }
  get view(): Uint8Array {
    return this.bytes
  }
  take(size: number): Uint8Array {
    const out = this.bytes.slice(0, size)
    this.bytes = this.bytes.slice(size)
    return out
  }
}
