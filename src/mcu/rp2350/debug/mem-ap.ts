export class BusFault extends Error {}

export type Downstream = { read(addr: number, size: 1 | 2 | 4): number; write(addr: number, value: number, size: 1 | 2 | 4): void }
export type MemApSpec = { idr: number; part: number; csw: number; protection: number; narrow: boolean; base?: number }

const CSW_ENABLED = (1 << 23) | (1 << 6)
const ERRSTOP = 1 << 17
const ERRNPASS = 1 << 16
const INCREMENT = 1 << 4
const WORD = 2
const SEGMENT = 0x3ff
const CFG = 0x101a0
const NO_ENTRY = 2
const ENTRY = 3
const CLAIM_TAGS = 3
const ARM = { bank: 4, code: 0x3b }

/** The CoreSight identification registers at 0xfd0 to 0xffc (ADIv6.0, D1.2). */
export function identity(offset: number, part: number, revision: number, designer = ARM, component = 9): number | null {
  switch (offset) {
    case 0xfd0: return designer.bank
    case 0xfe0: return part & 255
    case 0xfe4: return ((designer.code & 15) << 4) | (part >> 8)
    case 0xfe8: return (revision << 4) | 8 | (designer.code >> 4)
    case 0xff0: return 0x0d
    case 0xff4: return component << 4
    case 0xff8: return 0x05
    case 0xffc: return 0xb1
  }
  return null
}

const fresh = (csw: number) => ({ csw, tar: 0, failed: false, integration: 0, claimed: 0 })

/** A memory access port of the CoreSight SoC-600 (Arm 100806, §9.3 and §9.4), whose registers stand twice, for the external debugger and for software. */
export class MemAp {
  private readonly spec: MemApSpec
  private readonly down: Downstream
  private views

  constructor(spec: MemApSpec, down: Downstream) {
    this.spec = spec
    this.down = down
    this.views = [fresh(spec.csw), fresh(spec.csw)]
  }
  reset() {
    this.views = [fresh(this.spec.csw), fresh(this.spec.csw)]
  }
  private place(view: (typeof this.views)[number], offset: number): number | null {
    if (offset < 0x400) return (view.tar & ~SEGMENT) | offset
    if (offset === 0xd0c) return view.tar
    return offset >= 0xd10 && offset < 0xd20 ? (view.tar & ~15) | (offset & 15) : null
  }
  private transfer(n: number, offset: number, value: number | null): number | null {
    const view = this.views[n]
    const at = this.place(view, offset)
    if (at === null) return null
    if (view.csw & ERRSTOP && view.failed) return this.fail(view)
    const addr = at >>> 0
    const size = (1 << (view.csw & 7)) as 1 | 2 | 4
    let read = 0
    try {
      if (addr & (size - 1)) throw new BusFault()
      const lane = 8 * (addr & 3)
      if (value === null) read = this.down.read(addr, size) << lane
      else this.down.write(addr, size === 4 ? value : (value >>> lane) & (2 ** (8 * size) - 1), size)
    } catch (e) {
      if (!(e instanceof BusFault)) throw e
      return this.fail(view)
    }
    if (offset === 0xd0c && view.csw & INCREMENT) view.tar = (view.tar & ~SEGMENT) | ((view.tar + size) & SEGMENT)
    return read
  }
  private fail(view: (typeof this.views)[number]) {
    view.failed = true
    if (view.csw & ERRNPASS) return 0
    throw new BusFault()
  }
  read(offset: number, n: number): number {
    const data = this.transfer(n, offset, null)
    if (data !== null) return data
    const view = this.views[n]
    switch (offset) {
      case 0xd00: return view.csw | CSW_ENABLED
      case 0xd04: return view.tar
      case 0xd24: return view.failed ? 1 : 0
      case 0xdf4: return CFG
      case 0xdf8: return this.spec.base === undefined ? NO_ENTRY : this.spec.base | ENTRY
      case 0xdfc: return this.spec.idr
      case 0xf00: return view.integration
      case 0xfa0: return CLAIM_TAGS
      case 0xfa4: return view.claimed
      case 0xfb8: return 0xff
      case 0xfbc: return 0x47700a17
    }
    return identity(offset, this.spec.part, this.spec.idr >>> 28) ?? 0
  }
  write(offset: number, v: number, n: number) {
    if (this.transfer(n, offset, v) !== null) return
    const view = this.views[n]
    switch (offset) {
      case 0xd00: {
        const size = this.spec.narrow && (v & 7) < WORD ? v & 7 : WORD
        view.csw = (v & (this.spec.protection | ERRSTOP | ERRNPASS)) | ((v & 0x30) === INCREMENT ? INCREMENT : 0) | size
        return
      }
      case 0xd04: view.tar = v; return
      case 0xd24: if (v & 1) view.failed = false; return
      case 0xf00: view.integration = v & 1; return
      case 0xfa0: view.claimed |= v & CLAIM_TAGS; return
      case 0xfa4: view.claimed &= ~v; return
    }
  }
}
