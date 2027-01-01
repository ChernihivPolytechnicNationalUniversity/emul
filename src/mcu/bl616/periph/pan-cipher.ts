import { aesKeySchedule, ccm } from "@/net/crypto"

export type PanMemory = { read(addr: number): number; write(addr: number, v: number): void }

export const CIPHER = 0x800
export const CIPHER_END = 0x890
const RUN = 0x800
const MODE = 0x804
const LENGTHS = 0x808
const HEADER_AT = 0x810
const TEXT_AT = 0x814
const RESULT_AT = 0x818
const NONCE = 0x830
const KEY = 0x840
const CHECK = 0x860
const CLEAR = 0x888
const DONE = 0x88c

const NONCE_BYTES = 13
const KEY_BYTES = 16
const CHECK_BYTES = [4, 8, 16, 12]
const OPENING = 1 << 2
const SEALED = 1 << 0
const OPENED = 1 << 1

/** The AES-CCM unit of the IEEE 802.15.4 MAC at 0x2c000800, by lmac154_runAESCCM and lmac154_encryptPacket of liblmac154_bl616.a. */
export class PanCipher {
  private readonly memory: PanMemory
  private readonly regs = new DataView(new ArrayBuffer(CIPHER_END - CIPHER))

  constructor(memory: PanMemory) {
    this.memory = memory
  }
  reset() {
    new Uint8Array(this.regs.buffer).fill(0)
  }
  read(offset: number) {
    return this.regs.getInt32(offset - CIPHER, true)
  }
  write(offset: number, v: number) {
    if (offset === CLEAR) return this.put(DONE, this.read(DONE) & ~v)
    this.put(offset, offset === RUN ? v & ~1 : v)
    if (offset === RUN && v & 1) this.run()
  }
  private put(offset: number, v: number) {
    this.regs.setInt32(offset - CIPHER, v, true)
  }
  private bytes(offset: number, length: number) {
    return new Uint8Array(this.regs.buffer, offset - CIPHER, length)
  }
  private fetch(at: number, length: number) {
    return Uint8Array.from({ length }, (_, n) => this.memory.read(at + n))
  }
  private run() {
    const lengths = this.read(LENGTHS)
    const opening = (this.read(MODE) & OPENING) !== 0
    const check = CHECK_BYTES[(lengths >>> 28) & 3]
    const header = this.fetch(this.read(HEADER_AT), (lengths >>> 12) & 0x7ff)
    const text = this.fetch(this.read(TEXT_AT), lengths & 0x7ff)
    const out = ccm(aesKeySchedule(this.bytes(KEY, KEY_BYTES)), this.bytes(NONCE, NONCE_BYTES), header, text, check, opening)
    out.subarray(0, text.length).forEach((v, n) => this.memory.write(this.read(RESULT_AT) + n, v))
    this.bytes(CHECK, check).set(out.subarray(text.length))
    this.put(DONE, opening ? OPENED : SEALED)
  }
}
