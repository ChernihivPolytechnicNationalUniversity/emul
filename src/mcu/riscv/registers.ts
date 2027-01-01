export const REGISTER_NAMES = ["zero", "ra", "sp", "gp", "tp", "t0", "t1", "t2", "s0", "s1", "a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "t3", "t4", "t5", "t6"] as const

const EXCEPTIONS: Record<number, string> = { 0: "Instruction address misaligned", 1: "Instruction access fault", 2: "Illegal instruction", 3: "Breakpoint", 4: "Load address misaligned", 5: "Load access fault", 6: "Store address misaligned", 7: "Store access fault", 8: "Environment call from U-mode", 11: "Environment call from M-mode" }
const INTERRUPTS: Record<number, string> = { 3: "Software interrupt", 7: "Timer interrupt", 11: "External interrupt" }

/** What a value of mcause means (RISC-V privileged architecture, mcause table). */
export function trapName(mcause: number): string {
  const code = mcause & 0xfff
  return mcause >>> 31 ? (INTERRUPTS[code] ?? `Interrupt ${code}`) : (EXCEPTIONS[code] ?? `Exception ${code}`)
}

/** The number of a register by its ABI name, `fp` or `x0`–`x31`; -1 when there is none. */
export function registerIndex(name: string): number {
  if (name === "fp") return 8
  const n = REGISTER_NAMES.indexOf(name as (typeof REGISTER_NAMES)[number])
  const m = /^x(\d{1,2})$/.exec(name)
  return n >= 0 ? n : m && Number(m[1]) < 32 ? Number(m[1]) : -1
}
