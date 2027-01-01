import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { A0, idleChip, put, RESETS, run, SRAM, started, word, XOSC } from "../lib/rp2350"
import { ACK, APB_AP, DP, RP_AP, SwdProbe } from "../lib/swd-probe"

const AHB_AP0 = 0x2000
const CSW = 0xd00
const TAR = 0xd04
const DRW = 0xd0c
const TRR = 0xd24
const IDR = 0xdfc
const DMCONTROL = 0x10
const DMSTATUS = 0x11
const SBCS = 0x38
const SBADDRESS0 = 0x39
const SBDATA0 = 0x3c
const CORESIGHT = 0x40140000
const DBGFORCE = 0x4000800c
const POWMAN = 0x40100000
const PASSWORD = 0x5afe0000
const STICKYERR = 1 << 5
const WDATAERR = 1 << 7
const STICKYORUN = 1 << 1
const NOTHING = 0xffffffff

const probed = (m: Rp2350 = idleChip()) => {
  const p = new SwdProbe(m)
  p.connect()
  p.power()
  return p
}
const identity = (p: SwdProbe, base: number) => [0xfd0, 0xfe0, 0xfe4, 0xfe8, 0xff0, 0xff4, 0xff8, 0xffc].map((o) => p.apRead(base + o))

describe("rp2350 serial wire debug port", () => {
  it("sleeps until the selection alert and the SWD code, and answers after a line reset (RP2350 datasheet, 3.5.1)", () => {
    const p = new SwdProbe(idleChip())
    p.lineReset()
    expect.soft(p.read("dp", DP.DPIDR).ack, "asleep").toBe(ACK.NONE)
    p.wake(0x0a)
    p.lineReset()
    expect.soft(p.read("dp", DP.DPIDR).ack, "the JTAG code").toBe(ACK.NONE)
    p.wake()
    expect.soft(p.read("dp", DP.DPIDR).ack, "no line reset yet").toBe(ACK.NONE)
    p.idle()
    p.lineReset(49)
    expect.soft(p.read("dp", DP.DPIDR).ack, "49 high cycles").toBe(ACK.NONE)
    p.lineReset(50)
    expect.soft(p.read("dp", DP.DPIDR)).toEqual({ ack: ACK.OK, value: 0x4c013477, sound: true })
  })

  it("goes back to sleep on the SWD-to-dormant sequence and on RUN (Arm IHI 0074A, B5.3.3; RP2350 datasheet, 3.5.1)", () => {
    const p = probed()
    p.lineReset(56, 0)
    p.send(0xe3bc, 16)
    p.lineReset()
    expect.soft(p.read("dp", DP.DPIDR).ack).toBe(ACK.NONE)
    expect.soft(p.connect().value).toBe(0x4c013477)
    p.m.reset(2)
    const again = new SwdProbe(p.m)
    again.lineReset()
    expect.soft(again.read("dp", DP.DPIDR).ack).toBe(ACK.NONE)
    expect.soft(again.connect().value).toBe(0x4c013477)
  })

  it("keeps silent after a request with a wrong parity bit until a line reset (Arm IHI 0074A, B4.2.5)", () => {
    const p = probed()
    p.send(0b10000101, 8)
    expect.soft(p.take(5)).toBe(31)
    p.idle(40)
    expect.soft(p.read("dp", DP.DPIDR).ack).toBe(ACK.NONE)
    p.lineReset()
    expect.soft(p.read("dp", DP.CTRL_STAT).ack, "anything but DPIDR first").toBe(ACK.NONE)
    p.lineReset()
    expect.soft(p.read("dp", DP.DPIDR).ack).toBe(ACK.OK)
  })

  it("flags write data with a wrong parity bit and faults until ABORT clears the flag (Arm IHI 0074A, B4.2.4 and B4.2.8)", () => {
    const p = probed()
    expect.soft(p.write("dp", DP.SELECT, 0, 1)).toBe(ACK.OK)
    expect.soft(p.read("dp", DP.CTRL_STAT).value & 0xff).toBe(WDATAERR)
    expect.soft(p.write("dp", DP.SELECT, 0)).toBe(ACK.FAULT)
    expect.soft(p.read("ap", 0).ack).toBe(ACK.FAULT)
    p.write("dp", DP.ABORT, 1 << 3)
    expect.soft(p.write("dp", DP.SELECT, 0)).toBe(ACK.OK)
  })

  it("has the identity, turnaround and target registers of a version 3 port (Arm IHI 0074A, B2.2; Arm 100806, table 9-1)", () => {
    const p = probed()
    const bank = (n: number, reg: number) => {
      p.write("dp", DP.SELECT, n)
      return p.read("dp", reg).value
    }
    expect.soft([0, 1, 2, 3].map((n) => bank(n, DP.DPIDR))).toEqual([0x4c013477, 0x94, 1, 0])
    expect.soft([1, 2, 3].map((n) => bank(n, DP.CTRL_STAT))).toEqual([0x40, 0x00040927, 1])
    p.write("dp", DP.SELECT, 1)
    p.write("dp", DP.CTRL_STAT, 0x240)
    p.turnaround = 3
    expect.soft(p.read("dp", DP.CTRL_STAT)).toEqual({ ack: ACK.OK, value: 0x240, sound: true })
    expect.soft(p.write("dp", DP.SELECT, 0)).toBe(ACK.OK)
    p.lineReset()
    p.turnaround = 1
    expect.soft(p.read("dp", DP.DPIDR).sound, "a line reset brings one cycle back").toBe(true)
  })

  it("is chosen on a shared line by its part and instance number (Arm IHI 0074A, B4.3.4; RP2350 datasheet, table 553)", () => {
    const m = idleChip()
    put(m, POWMAN + 0xac, PASSWORD | 3)
    const p = probed(m)
    const select = (target: number, flip = 0) => {
      p.lineReset()
      p.write("dp", DP.TARGETSEL, target, flip)
      return p.read("dp", DP.DPIDR).ack
    }
    expect.soft(select(NOTHING)).toBe(ACK.NONE)
    expect.soft(select(0x00040927), "instance 0").toBe(ACK.NONE)
    expect.soft(select(0x30040927, 1), "wrong parity").toBe(ACK.NONE)
    expect.soft(select(0x30040927)).toBe(ACK.OK)
    p.write("dp", DP.SELECT, 3)
    expect.soft(p.read("dp", DP.CTRL_STAT).value).toBe(0x30000001)
  })

  it("answers WAIT while the chip's clock stands, and drops the access on DAPABORT (Arm IHI 0074A, B4.2.3)", () => {
    const m = idleChip()
    const p = probed(m)
    put(m, XOSC + 8, 0x636f6d61)
    p.write("dp", DP.SELECT, APB_AP + CSW)
    expect.soft(p.read("ap", CSW).ack, "taken").toBe(ACK.OK)
    expect.soft(p.read("ap", CSW).ack).toBe(ACK.WAIT)
    expect.soft(p.read("dp", DP.CTRL_STAT).ack, "never waits").toBe(ACK.OK)
    p.write("dp", DP.ABORT, 1)
    expect.soft(p.read("dp", DP.RDBUFF).ack).toBe(ACK.OK)
  })

  it("keeps the data phase of a refused access once overrun detection is on (Arm IHI 0074A, B4.2.6)", () => {
    const p = probed()
    p.write("dp", DP.CTRL_STAT, 0x50000001)
    p.write("dp", DP.SELECT, 0, 1)
    p.dataPhaseAlways = true
    expect.soft(p.write("dp", DP.SELECT, 0)).toBe(ACK.FAULT)
    expect.soft(p.read("ap", 0).ack).toBe(ACK.FAULT)
    expect.soft(p.read("dp", DP.CTRL_STAT).value & 0xff).toBe(WDATAERR | STICKYORUN | 1)
    p.write("dp", DP.ABORT, 0x1e)
    expect.soft(p.read("dp", DP.CTRL_STAT).value & 0xff).toBe(1)
  })
})

describe("rp2350 access ports", () => {
  it("are listed in a ROM table of Raspberry Pi's, the Arm ones absent while the RISC-V cores run (RP2350 datasheet, figure 10)", () => {
    const p = probed()
    expect.soft(Array.from({ length: 8 }, (_, n) => p.apRead(4 * n))).toEqual([0x2002, 0x4002, 0x6003, 0x7003, 0x8003, 0x9003, 0xa003, 0])
    expect.soft(p.apRead(0xfbc)).toBe(0x47700af7)
    expect.soft(identity(p, 0)).toEqual([9, 0x04, 0x30, 0x09, 0x0d, 0x90, 0x05, 0xb1])
  })

  it("reach the debug module through the APB port, whose address steps within 1 KB (Arm 100806, tables 9-18, 9-23 and 9-31)", () => {
    const p = probed()
    expect.soft([p.apRead(APB_AP + IDR), p.apRead(APB_AP + CSW), p.apRead(APB_AP + 0xdf4)]).toEqual([0x24770006, 0x30800042, 0x000101a0])
    expect.soft(identity(p, APB_AP)).toEqual([4, 0xe2, 0xb9, 0x2b, 0x0d, 0x90, 0x05, 0xb1])
    p.dmWrite(DMCONTROL, 1)
    p.apWrite(APB_AP + CSW, 0x30000012)
    p.apWrite(APB_AP + TAR, 0x3f8)
    p.apWrite(APB_AP + DRW, 0)
    expect.soft(p.apRead(APB_AP + TAR)).toBe(0x3fc)
    p.apRead(APB_AP + DRW)
    expect.soft(p.apRead(APB_AP + TAR)).toBe(0)
    p.apWrite(APB_AP + TAR, 0x40)
    expect.soft(p.apRead(APB_AP + 0xd14) & 15, "BD1 is DMSTATUS").toBe(2)
    expect.soft(p.apRead(APB_AP + DMSTATUS * 4) & 15, "and so is a direct register").toBe(2)
  })

  it("fault an Arm core's memory, and only that (RP2350 datasheet, 3.5.2 and 3.5.9.1)", () => {
    const p = probed()
    expect.soft([p.apRead(AHB_AP0 + IDR), p.apRead(AHB_AP0 + CSW)]).toEqual([0x24770005, 0x03800042])
    p.apWrite(AHB_AP0 + TAR, SRAM)
    p.read("ap", DRW)
    expect.soft(p.read("dp", DP.RDBUFF).ack).toBe(ACK.FAULT)
    expect.soft(p.read("dp", DP.CTRL_STAT).value & STICKYERR).toBe(STICKYERR)
    p.write("dp", DP.ABORT, 1 << 2)
    expect.soft(p.apRead(AHB_AP0 + TRR)).toBe(1)
    p.apWrite(AHB_AP0 + TRR, 1)
    expect.soft(p.apRead(AHB_AP0 + TRR)).toBe(0)
    expect.soft(p.apRead(AHB_AP0 + TAR), "not stepped").toBe(SRAM)
  })

  it("let the debugger write and read memory with the program running (RP2350 datasheet, 3.5.3)", () => {
    const p = probed()
    p.dmWrite(DMCONTROL, 1)
    p.dmWrite(SBCS, 2 << 17)
    p.dmWrite(SBADDRESS0, SRAM + 0x100)
    p.dmWrite(SBDATA0, 0xcafef00d)
    expect.soft(word(p.m, SRAM + 0x100)).toBe(0xcafef00d)
    p.dmWrite(SBCS, (2 << 17) | (1 << 20))
    p.dmWrite(SBADDRESS0, 0x40000000)
    expect.soft(p.dmRead(SBDATA0) & 0x0fffffff, "CHIP_ID").toBe(0x00004927)
  })

  it("stop the chip in its boot ROM by a rescue reset, for new code to be started (RP2350 datasheet, 3.5.8)", () => {
    const p = probed()
    put(p.m, RESETS, 0)
    const { resets } = p.m
    p.apWrite(RP_AP, 0x80000000)
    p.apWrite(RP_AP, 0)
    const ran = p.m.cores[0].instructions
    run(p.m, 20e-3)
    expect.soft(p.m.resets).toBe(resets + 1)
    expect.soft(word(p.m, POWMAN + 0x2c), "HAD_RESCUE").toBe(1 << 21)
    expect.soft(p.m.cores[0].instructions, "nothing of the program ran").toBe(ran)
    expect.soft(p.m.problem).toContain("rescue reset")
    expect.soft(p.read("dp", DP.CTRL_STAT).ack, "the port lives through it").toBe(ACK.OK)
    p.dmWrite(DMCONTROL, 1)
    p.dmWrite(DMCONTROL, 0x80000001)
    expect.soft(p.dmRead(DMSTATUS) & 0x300).toBe(0x300)
  })

  it("reset the chip for as long as CDBGRSTREQ is set, which CDBGRSTACK confirms (Arm IHI 0074A, B2.4; RP2350 datasheet, table 515)", () => {
    const p = probed()
    p.write("dp", DP.SELECT, 0)
    p.write("dp", DP.CTRL_STAT, 0x54000000)
    expect.soft(p.read("dp", DP.CTRL_STAT).value).toBe(0xfc000000)
    run(p.m, 20e-3)
    expect.soft(word(p.m, POWMAN + 0x2c), "HAD_DP_RESET_REQ").toBe(1 << 19)
    const still = p.m.cores[0].instructions
    p.write("dp", DP.CTRL_STAT, 0x50000000)
    run(p.m, 20e-3)
    expect.soft(p.m.cores[0].instructions).toBeGreaterThan(still)
  })

  it("leave the page's debugger its breakpoints, and it leaves them a halted core", () => {
    const m = started((a) => {
      a.label("loop")
      a.addi(A0, A0, 1)
      a.addi(A0, A0, 1)
      a.j("loop")
    })
    const p = probed(m)
    p.dmWrite(DMCONTROL, 1)
    p.dmWrite(DMCONTROL, 0x80000001)
    m.debug({ op: "breakpoints", list: [{ id: "b", kind: "address", address: 0x10000004, enabled: true }] })
    run(m, 1e-3)
    expect.soft(m.debugStop, "the probe holds the core").toBeNull()
    p.dmWrite(DMCONTROL, 0x40000001)
    expect.soft(m.debugStop).toMatchObject({ reason: "breakpoint", pc: 0x10000004 })
    m.debug({ op: "breakpoints", list: [] })
    m.debug({ op: "resume" })
    run(m, 1e-3)
    const again = probed(m)
    again.dmWrite(DMCONTROL, 0x80000001)
    expect.soft(again.dmRead(DMSTATUS) & 0x300).toBe(0x300)
  })

  it("wake a chip that has powered its core down, on CDBGPWRUPREQ (RP2350 datasheet, 3.5.4 and table 550)", () => {
    const m = idleChip()
    put(m, POWMAN + 0x38, PASSWORD | 0x80)
    run(m, 1e-3)
    expect.soft(m.powerMode).toBe("off")
    const p = new SwdProbe(m)
    p.connect()
    expect.soft(p.apRead(RP_AP + 8), "the switched core is down").toBe(1)
    expect.soft(p.power() >>> 28).toBe(15)
    run(m, 20e-3)
    expect.soft(m.powerMode).not.toBe("off")
    expect.soft(word(m, POWMAN + 0xa0)).toBe(1 << 5)
    expect.soft(p.apRead(RP_AP + 8)).toBe(0x9fe)
  })
})

describe("rp2350 self-hosted debug", () => {
  it("shows software the same ports with registers of their own, but not the Raspberry Pi one (RP2350 datasheet, 3.5.6)", () => {
    const m = idleChip()
    const at = CORESIGHT + APB_AP
    expect.soft(word(m, at + IDR)).toBe(0x24770006)
    put(m, at + TAR, DMCONTROL * 4)
    put(m, at + DRW, 1)
    put(m, at + TAR, DMSTATUS * 4)
    expect.soft(word(m, at + DRW) & 15).toBe(2)
    expect.soft(word(m, at + 0x1000 + TAR), "the second view").toBe(0)
    expect.soft(() => word(m, CORESIGHT + AHB_AP0 + DRW)).toThrow("exception 5")
    expect.soft(() => word(m, CORESIGHT + 0xc000)).toThrow("exception 5")
  })

  it("lets the program take the port off its pads and drive it by DBGFORCE (RP2350 datasheet, 3.5.5 and table 1433)", () => {
    const m = idleChip()
    expect.soft(word(m, DBGFORCE) & 14).toBe(6)
    const cycle = (bit: number) => {
      put(m, DBGFORCE, 8 | (bit << 1))
      const seen = word(m, DBGFORCE) & 1
      put(m, DBGFORCE, 12 | (bit << 1))
      return seen
    }
    const send = (v: number, bits: number) => {
      for (let n = 0; n < bits; n++) cycle((v >>> n) & 1)
    }
    send(0xff, 8)
    for (const w of [0x19bc0ea2, 0xe3ddafe9, 0x86852d95, 0x6209f392]) send(w, 32)
    send(0x1a0, 12)
    for (let n = 0; n < 50; n++) cycle(1)
    send(0, 2)
    send(0xa5, 8)
    cycle(1)
    const answer = Array.from({ length: 35 }, () => cycle(1))
    expect.soft(answer.slice(0, 3)).toEqual([1, 0, 0])
    expect.soft(answer.slice(3).reduce((v, bit, n) => (v | (bit << n)) >>> 0, 0)).toBe(0x4c013477)
    expect.soft(m.serialWire.drive(1), "the pad stays the board's").toBeNull()
  })
})
