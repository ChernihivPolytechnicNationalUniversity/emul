const BIG_ENDIAN = 2
const CLEAR = 1

/** The checksum block: the ones' complement sum of 16-bit halves that IP and TCP use (Bouffalo SDK, bflb_cks.c; BL616 register file, CKS). */
export class Checksum {
  private config = 0
  private sum = 0
  private odd = false

  reset() {
    this.config = this.sum = 0
    this.odd = false
  }
  read(o: number) {
    return o === 0 ? this.config : o === 8 ? ~this.sum & 0xffff : 0
  }
  write(o: number, v: number) {
    if (o === 0) {
      this.config = v & BIG_ENDIAN
      if (v & CLEAR) {
        this.sum = 0
        this.odd = false
      }
    } else if (o === 4) {
      const sum = this.sum + ((v & 255) << (this.odd !== ((this.config & BIG_ENDIAN) !== 0) ? 0 : 8))
      this.sum = (sum & 0xffff) + (sum >> 16)
      this.odd = !this.odd
    }
  }
}
