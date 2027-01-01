import type { Clocked } from "./clocked"
import { keepBits, RegBlock, type RegDef } from "./regblock"

export type RtcGeneration = "f4" | "f7" | "l4"
export type RtcLine = "alarm" | "wakeup"

const COMMON_REGS: RegDef[] = [
  { name: "TR", offset: 0x00, rw: 0x007f7f7f },
  { name: "DR", offset: 0x04, rw: 0x00ffff3f },
  { name: "ISR", offset: 0x0c },
  { name: "PRER", offset: 0x10, reset: 0x007f00ff, rw: 0x007f7fff },
  { name: "WUTR", offset: 0x14, reset: 0xffff, rw: 0xffff },
  { name: "ALRMAR", offset: 0x1c },
  { name: "ALRMBR", offset: 0x20 },
  { name: "WPR", offset: 0x24, rw: 0 },
  { name: "SSR", offset: 0x28, rw: 0 },
  { name: "SHIFTR", offset: 0x2c, rw: 0 },
  { name: "TSTR", offset: 0x30, rw: 0 },
  { name: "TSDR", offset: 0x34, rw: 0 },
  { name: "TSSSR", offset: 0x38, rw: 0 },
  { name: "CALR", offset: 0x3c, rw: 0xe1ff },
  { name: "ALRMASSR", offset: 0x44, rw: 0x0f007fff },
  { name: "ALRMBSSR", offset: 0x48, rw: 0x0f007fff },
]
const GENERATION_REGS: Record<RtcGeneration, RegDef[]> = {
  f4: [
    { name: "CR", offset: 0x08, rw: 0x00ffffff },
    { name: "CALIBR", offset: 0x18, rw: 0x9f },
    { name: "TAFCR", offset: 0x40, rw: 0x0007ff9f },
  ],
  f7: [
    { name: "CR", offset: 0x08, rw: 0x01ffff7f },
    { name: "TAMPCR", offset: 0x40, rw: 0x01ffffff },
    { name: "OR", offset: 0x4c, rw: 0xe },
  ],
  l4: [
    { name: "CR", offset: 0x08, rw: 0x01ffff7f },
    { name: "TAMPCR", offset: 0x40, rw: 0x01ffffff },
    { name: "OR", offset: 0x4c, rw: 0x3 },
  ],
}

const TR = 0x00
const DR = 0x04
const SSR = 0x28
const CR_WORD = 0x08 >>> 2
const ISR_WORD = 0x0c >>> 2
const PRER_WORD = 0x10 >>> 2
const WUTR_WORD = 0x14 >>> 2
const DR_RESET = 0x2101

const ISR_ALRAWF = 1 << 0
const ISR_ALRBWF = 1 << 1
const ISR_WUTWF = 1 << 2
const ISR_INITS = 1 << 4
const ISR_RSF = 1 << 5
const ISR_INITF = 1 << 6
const ISR_INIT = 1 << 7
const ISR_ALRAF = 1 << 8
const ISR_ALRBF = 1 << 9
const ISR_WUTF = 1 << 10
const ISR_EVENT_FLAGS = 0x0002ff00
const ISR_COMPUTED = ISR_INITS | ISR_ALRAWF | ISR_ALRBWF | ISR_WUTWF

const CR_WUCKSEL = 7
const CR_WUCKSEL_CK_SPRE = 4
const CR_WUCKSEL_17TH_BIT = 2
const CR_REFCKON = 1 << 4
const CR_BYPSHAD = 1 << 5
const CR_FMT = 1 << 6
const CR_DCE = 1 << 7
const CR_ALRAE = 1 << 8
const CR_ALRBE = 1 << 9
const CR_WUTE = 1 << 10
const CR_TSE = 1 << 11
const CR_ADD1H = 1 << 16
const CR_SUB1H = 1 << 17
const CR_OSEL = 3 << 21
const CR_COE = 1 << 23
const CR_ITSE = 1 << 24
const CR_INIT_MODE_ONLY = CR_DCE | CR_FMT | CR_REFCKON
const INTERRUPT_ENABLE_ABOVE_ITS_FLAG = 4

const TAMPER_ENABLES = (1 << 0) | (1 << 3) | (1 << 5)

const CLOCKS_TO_ENTER_INIT = 2
const CLOCKS_TO_RESTART = 4
const CLOCKS_TO_STOP_WAKEUP_TIMER = 2

const ALARMS = [
  { name: "A", enable: CR_ALRAE, flag: ISR_ALRAF, fields: 0x1c >>> 2, subsecond: 0x44 >>> 2 },
  { name: "B", enable: CR_ALRBE, flag: ISR_ALRBF, fields: 0x20 >>> 2, subsecond: 0x48 >>> 2 },
] as const
type Alarm = (typeof ALARMS)[number]

const UNMODELLED_CONTROLS: [number, string][] = [
  [CR_TSE | CR_ITSE, "RTC timestamp"],
  [CR_COE, "RTC calibration output"],
  [CR_OSEL, "RTC alarm output"],
  [CR_REFCKON, "RTC reference clock input"],
  [CR_DCE, "RTC calibration"],
]

const bcd = (n: number) => ((Math.floor(n / 10) & 0xf) << 4) | n % 10
const unbcd = (b: number) => ((b >>> 4) & 0xf) * 10 + (b & 0xf)
const daysInMonth = (y: number, m: number) => [31, y % 4 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]

export class Rtc extends RegBlock implements Clocked {
  private sec = 0
  private min = 0
  private hour = 0
  private day = 1
  private month = 1
  private year = 0
  private weekday = 1
  private hourShift = 0

  private asyncPrescaler = 0
  private subTicks = 0
  private initDelay = 0
  private restartDelay = 0

  private wutCount = 0
  private wutPrescaler = 0
  private wutStopDelay = 0

  private shadow = { SSR: 0, TR: 0, DR: DR_RESET }
  private held = { TR: false, DR: false }
  private lines: Record<RtcLine, boolean> = { alarm: false, wakeup: false }
  private key: "locked" | "half" | "open" = "locked"

  private hclkHz = 16e6
  private rtcHz = 0
  private acc = 0

  powerOn = true

  onActive: (on: boolean) => void = () => {}
  sync: () => void = () => {}
  reschedule: () => void = () => {}
  onLine: (line: RtcLine, level: boolean) => void = () => {}
  onAlarm: (alarm: "A" | "B", level: boolean) => void = () => {}
  onUnsupported: (what: string) => void = () => {}
  clockHz: () => number = () => 0
  backupDomainWritable: () => boolean = () => true
  shadowRegistersClocked: () => boolean = () => true

  private readonly rm0390: boolean
  private shadowPhase = 0
  private prescalerWrites = 0
  private alarmDelay = [0, 0]
  private clearDelays: { flags: number; cycles: number }[] = []
  private apbCycles = 1
  private clocksSinceInit = Infinity

  constructor(backupRegisters = 20, generation: RtcGeneration = "f4", rm0390 = false) {
    super("RTC", 0x40002800, 0x400, [...COMMON_REGS, ...GENERATION_REGS[generation], ...Array.from({ length: backupRegisters }, (_, i) => ({ name: `BKP${i}R`, offset: 0x50 + i * 4 }))])
    this.rm0390 = rm0390
  }

  acceptsSubword() {
    return false
  }

  get running() {
    return this.rtcHz > 0
  }

  requestsWakeup() {
    return this.lines.alarm || this.lines.wakeup
  }

  setClock(hclkHz: number, pclk1Hz = hclkHz) {
    this.apbCycles = hclkHz / pclk1Hz
    this.acc *= hclkHz / this.hclkHz
    this.hclkHz = hclkHz
  }

  refreshClock() {
    const hz = this.clockHz()
    if (hz === this.rtcHz) return
    this.rtcHz = hz
    this.onActive(this.running)
  }

  reset() {
    if (this.shadow === undefined) super.reset()
    else if (this.powerOn) this.resetBackupDomain()
    else this.resetSystemDomain()
  }

  resetBackupDomain() {
    const alarmsUp = ALARMS.filter(({ flag }) => this.isr() & flag)
    super.reset()
    for (const { name } of alarmsUp) this.onAlarm(name, false)
    this.sec = this.min = this.hour = this.hourShift = 0
    this.day = this.month = this.weekday = 1
    this.year = 0
    this.asyncPrescaler = this.subTicks = this.initDelay = this.restartDelay = 0
    this.wutCount = this.wutPrescaler = this.wutStopDelay = 0
    this.alarmDelay.fill(0)
    this.clearDelays.length = 0
    this.acc = 0
    this.key = "locked"
    this.resetShadow()
    this.driveLines()
    if (!this.running) return
    this.rtcHz = 0
    this.onActive(false)
  }

  private resetSystemDomain() {
    if (this.initRequested()) this.restartDelay = CLOCKS_TO_RESTART
    this.regs[ISR_WORD] &= ~(ISR_INIT | ISR_INITF)
    this.resetShadow()
  }

  private resetShadow() {
    this.regs[ISR_WORD] &= ~ISR_RSF
    this.shadowPhase = this.prescalerWrites = 0
    this.shadow = { SSR: 0, TR: 0, DR: DR_RESET }
    this.held = { TR: false, DR: false }
  }

  private cr() {
    return this.regs[CR_WORD]
  }
  private isr() {
    return this.regs[ISR_WORD]
  }
  private predivA() {
    return ((this.regs[PRER_WORD] >>> 16) & 0x7f) + 1
  }
  private predivS() {
    return (this.regs[PRER_WORD] & 0x7fff) + 1
  }
  private initRequested() {
    return (this.isr() & ISR_INIT) !== 0
  }
  private inInit() {
    return (this.isr() & ISR_INITF) !== 0
  }
  private bypassesShadow() {
    return (this.cr() & CR_BYPSHAD) !== 0
  }
  private wakeupWritable() {
    return !(this.cr() & CR_WUTE) && this.wutStopDelay === 0
  }
  private alarmWritable(alarm: Alarm, subsecond = false) {
    if (this.inInit()) return true
    if (this.cr() & alarm.enable) return false
    return subsecond || !this.alarmDelay[alarm.name === "A" ? 0 : 1]
  }

  read(offset: number, size: 1 | 2 | 4): number {
    this.sync()
    const value = super.read(offset, size)
    if (!this.busEnabled || this.busEnabled()) this.holdHigherCalendarRegisters(offset & ~3)
    return value
  }
  peek(offset: number, size: 1 | 2 | 4): number {
    this.sync()
    return super.peek(offset, size)
  }
  write(offset: number, value: number, size: 1 | 2 | 4): void {
    if (!this.backupDomainWritable()) return
    this.sync()
    super.write(offset, value, size)
    this.reschedule()
  }

  private holdHigherCalendarRegisters(justRead: number) {
    if (justRead === DR) this.held = { TR: false, DR: false }
    if (this.bypassesShadow()) return
    if (justRead === SSR) this.held = { TR: true, DR: true }
    if (justRead === TR) this.held.DR = true
  }

  protected onRead(d: RegDef, current: number): number {
    switch (d.name) {
      case "TR":
      case "DR":
      case "SSR":
        return this.bypassesShadow() ? this.counters()[d.name] : this.shadow[d.name]
      case "ISR":
        return this.status(current)
      default:
        return current
    }
  }

  private status(isr: number) {
    let status = isr & ~ISR_COMPUTED
    if (this.year !== 0) status |= ISR_INITS
    if (this.wakeupWritable()) status |= ISR_WUTWF
    if (!this.inInit() && this.alarmWritable(ALARMS[0])) status |= ISR_ALRAWF
    if (!this.inInit() && this.alarmWritable(ALARMS[1])) status |= ISR_ALRBWF
    return status
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    if (d.name === "WPR") return this.turnKey(written & 0xff)
    if (d.name === "ISR") return this.writeStatus(old, written)
    if (d.name.startsWith("BKP") || d.name === "OR") return next
    if (d.name === "TAFCR" || d.name === "TAMPCR") {
      if (next & ~old & TAMPER_ENABLES) this.onUnsupported("RTC tamper detection")
      return next
    }
    if (this.key !== "open") return old
    switch (d.name) {
      case "TR":
        if (this.inInit()) this.setTime(next)
        return old
      case "DR":
        if (this.inInit()) this.setDate(next)
        return old
      case "PRER":
        if (!this.inInit()) return old
        if (this.rm0390) this.prescalerWrites++
        return next
      case "CR":
        return this.writeControl(next, old)
      case "WUTR":
        return this.wakeupWritable() ? next : old
      case "ALRMAR":
      case "ALRMASSR":
        return this.alarmWritable(ALARMS[0], d.name === "ALRMASSR") ? next : old
      case "ALRMBR":
      case "ALRMBSSR":
        return this.alarmWritable(ALARMS[1], d.name === "ALRMBSSR") ? next : old
      case "CALIBR":
        if (!this.inInit()) return old
        if (next !== old) this.onUnsupported("RTC calibration")
        return next
      case "CALR":
        if (next !== old) this.onUnsupported("RTC calibration")
        return next
      case "SHIFTR":
        this.onUnsupported("RTC shift")
        return 0
    }
  }

  private turnKey(written: number) {
    this.key = written === 0xca ? "half" : written === 0x53 && this.key === "half" ? "open" : "locked"
    return 0
  }

  private writeStatus(old: number, written: number) {
    const clear = old & ~written & ISR_EVENT_FLAGS
    const delayed = this.rm0390 ? clear & 0x0f00 : 0
    if (delayed) this.clearDelays.push({ flags: delayed, cycles: 2 * this.apbCycles })
    let isr = (old & ~clear) | delayed
    if (this.key === "open") {
      if (!(written & ISR_RSF)) {
        isr &= ~ISR_RSF
        this.shadowPhase = 0
      }
      if (written & ISR_INIT && !(old & ISR_INIT)) {
        isr |= ISR_INIT
        this.prescalerWrites = 0
        this.initDelay = CLOCKS_TO_ENTER_INIT
        if (this.rm0390 && this.running && this.clocksSinceInit >= 1 && this.clocksSinceInit <= 2) this.onUnsupported("RTC initialization mode entered again 1–2 RTCCLK after leaving it: the calendar may stay wrong (silicon erratum ES0298 2.10.4)")
      }
      if (!(written & ISR_INIT) && old & ISR_INIT) {
        if (this.prescalerWrites === 1) this.onUnsupported("RTC_PRER requires separate synchronous and asynchronous writes (RM0390 pp. 647–648)")
        this.shadowPhase = 0
        isr &= ~(ISR_INIT | ISR_INITF)
        this.restartDelay = CLOCKS_TO_RESTART
        this.clocksSinceInit = 0
      }
    }
    this.regs[ISR_WORD] = isr
    for (const alarm of ALARMS) if (old & alarm.flag && !(isr & alarm.flag)) this.onAlarm(alarm.name, false)
    this.driveLines()
    return isr >>> 0
  }

  private writeControl(next: number, old: number) {
    let cr = next & ~(CR_ADD1H | CR_SUB1H)
    if (!this.inInit()) cr = keepBits(cr, old, CR_INIT_MODE_ONLY)
    if (!this.wakeupWritable()) cr = keepBits(cr, old, CR_WUCKSEL)
    if (!this.rm0390 || !this.inInit()) {
      if (next & CR_ADD1H) this.hourShift = 1
      if (next & CR_SUB1H && this.hour !== 0) this.hourShift = -1
    }
    if (this.rm0390) {
      if (old & ~cr & CR_ALRAE) this.alarmDelay[0] = 2
      if (old & ~cr & CR_ALRBE) this.alarmDelay[1] = 2
      if (cr & CR_BYPSHAD) this.shadowPhase = 0
    }
    for (const [bits, what] of UNMODELLED_CONTROLS) if (cr & ~old & bits) this.onUnsupported(what)
    this.regs[CR_WORD] = cr
    if (cr & CR_WUTE && !(old & CR_WUTE)) this.reloadWakeupTimer()
    if (!(cr & CR_WUTE) && old & CR_WUTE) this.wutStopDelay = CLOCKS_TO_STOP_WAKEUP_TIMER
    if (cr & CR_BYPSHAD) this.regs[ISR_WORD] &= ~ISR_RSF
    this.driveLines()
    return cr >>> 0
  }

  private counters() {
    return { SSR: this.subsecondCounter(), TR: this.time(), DR: this.date() }
  }
  private subsecondCounter() {
    return Math.max(0, this.predivS() - 1 - this.subTicks)
  }
  private time() {
    const twelveHours = (this.cr() & CR_FMT) !== 0
    const pm = twelveHours && this.hour >= 12
    const hour = twelveHours ? this.hour % 12 || 12 : this.hour
    return (Number(pm) << 22) | (bcd(hour) << 16) | (bcd(this.min) << 8) | bcd(this.sec)
  }
  private date() {
    return (bcd(this.year) << 16) | (this.weekday << 13) | (bcd(this.month) << 8) | bcd(this.day)
  }
  private hourOf(register: number) {
    const hour = unbcd((register >>> 16) & 0x3f)
    return this.cr() & CR_FMT ? (hour % 12) + (register & (1 << 22) ? 12 : 0) : hour
  }
  private setTime(register: number) {
    this.sec = Math.min(59, unbcd(register & 0x7f))
    this.min = Math.min(59, unbcd((register >>> 8) & 0x7f))
    this.hour = Math.min(23, this.hourOf(register))
    this.subTicks = this.asyncPrescaler = 0
    this.shadow.TR = this.time()
  }
  private setDate(register: number) {
    this.day = Math.max(1, unbcd(register & 0x3f))
    this.month = Math.max(1, Math.min(12, unbcd((register >>> 8) & 0x1f)))
    this.weekday = Math.max(1, (register >>> 13) & 7)
    this.year = unbcd((register >>> 16) & 0xff)
    this.shadow.DR = this.date()
  }

  private nextSecond() {
    this.advanceCalendar()
    this.hour = (this.hour + this.hourShift + 24) % 24
    this.hourShift = 0
    if (this.cr() & CR_WUTE && this.cr() & CR_WUCKSEL_CK_SPRE) this.countWakeup(1)
  }
  private advanceCalendar() {
    if (++this.sec < 60) return
    this.sec = 0
    if (++this.min < 60) return
    this.min = 0
    if (++this.hour < 24) return
    this.hour = 0
    this.weekday = (this.weekday % 7) + 1
    if (++this.day <= daysInMonth(this.year, this.month)) return
    this.day = 1
    if (++this.month <= 12) return
    this.month = 1
    this.year = (this.year + 1) % 100
  }

  private checkAlarms(secondIncremented: boolean) {
    for (const alarm of ALARMS) {
      if (!(this.cr() & alarm.enable)) continue
      const comparedBits = (1 << this.comparedSubsecondBits(alarm)) - 1
      const due = comparedBits === 0 ? secondIncremented : ((this.subsecondCounter() ^ this.regs[alarm.subsecond]) & comparedBits) === 0
      if (due && this.calendarMatches(this.regs[alarm.fields])) this.raise(alarm.flag)
    }
  }
  private comparedSubsecondBits(alarm: Alarm) {
    return (this.regs[alarm.subsecond] >>> 24) & 0xf
  }
  private calendarMatches(fields: number) {
    if (!(fields & (1 << 7)) && unbcd(fields & 0x7f) !== this.sec) return false
    if (!(fields & (1 << 15)) && unbcd((fields >>> 8) & 0x7f) !== this.min) return false
    if (!(fields & (1 << 23)) && this.hourOf(fields) !== this.hour) return false
    if (fields & (1 << 31)) return true
    const byWeekday = (fields & (1 << 30)) !== 0
    return byWeekday ? ((fields >>> 24) & 0xf) === this.weekday : unbcd((fields >>> 24) & 0x3f) === this.day
  }

  private raise(flag: number) {
    if (this.isr() & flag) return
    this.regs[ISR_WORD] |= flag
    for (const alarm of ALARMS) if (alarm.flag === flag) this.onAlarm(alarm.name, true)
    this.driveLines()
  }
  private driveLines() {
    const requests = this.isr() & (this.cr() >>> INTERRUPT_ENABLE_ABOVE_ITS_FLAG)
    this.drive("alarm", (requests & (ISR_ALRAF | ISR_ALRBF)) !== 0)
    this.drive("wakeup", (requests & ISR_WUTF) !== 0)
  }
  private drive(line: RtcLine, level: boolean) {
    if (this.lines[line] === level) return
    this.lines[line] = level
    this.onLine(line, level)
  }

  tick(cycles: number) {
    if (this.clearDelays.length) {
      for (const clear of this.clearDelays) {
        clear.cycles -= cycles
        if (clear.cycles > 0) continue
        for (const alarm of ALARMS) if (this.isr() & clear.flags & alarm.flag) this.onAlarm(alarm.name, false)
        this.regs[ISR_WORD] &= ~clear.flags
        this.driveLines()
      }
      this.clearDelays = this.clearDelays.filter((c) => c.cycles > 0)
    }
    if (!this.running) return
    this.acc += cycles * this.rtcHz
    this.clocksSinceInit += (cycles * this.rtcHz) / this.hclkHz
    const clocks = Math.floor(this.acc / this.hclkHz)
    if (clocks <= 0) return
    this.acc -= clocks * this.hclkHz
    this.wutStopDelay = Math.max(0, this.wutStopDelay - clocks)
    this.clockWakeupPrescaler(clocks)
    const calendar = this.clocksOutsideInitMode(clocks)
    if (!this.rm0390) {
      this.clockCalendar(calendar)
      this.copyToShadow()
      return
    }
    this.alarmDelay[0] = Math.max(0, this.alarmDelay[0] - clocks)
    this.alarmDelay[1] = Math.max(0, this.alarmDelay[1] - clocks)
    if (this.initRequested() || this.bypassesShadow() || !this.shadowRegistersClocked()) {
      this.clockCalendar(calendar)
      return
    }
    const elapsed = this.shadowPhase + clocks
    this.shadowPhase = elapsed % 2
    const tail = Math.min(calendar, this.shadowPhase)
    this.clockCalendar(calendar - tail)
    if (elapsed >= 2) this.copyToShadow()
    this.clockCalendar(tail)
  }

  tickSeconds(seconds: number) {
    if (this.running) this.tick(seconds * this.hclkHz)
  }

  private clocksOutsideInitMode(clocks: number) {
    if (this.initRequested()) {
      const beforeInitf = Math.min(clocks, this.initDelay)
      this.initDelay -= beforeInitf
      if (this.initDelay === 0) this.regs[ISR_WORD] = (this.isr() | ISR_INITF) & ~ISR_RSF
      return beforeInitf
    }
    const beforeRestart = Math.min(clocks, this.restartDelay)
    this.restartDelay -= beforeRestart
    return clocks - beforeRestart
  }

  private clockCalendar(clocks: number) {
    this.asyncPrescaler += clocks
    const perTick = this.predivA()
    while (this.asyncPrescaler >= perTick) {
      this.asyncPrescaler -= perTick
      const secondOver = ++this.subTicks >= this.predivS()
      if (secondOver) {
        this.subTicks = 0
        this.nextSecond()
      }
      this.checkAlarms(secondOver)
    }
  }

  private copyToShadow() {
    if (this.initRequested() || this.bypassesShadow() || !this.shadowRegistersClocked()) return
    const { SSR, TR, DR } = this.counters()
    this.shadow.SSR = SSR
    if (!this.held.TR) this.shadow.TR = TR
    if (!this.held.DR) this.shadow.DR = DR
    this.regs[ISR_WORD] |= ISR_RSF
  }

  private wakeupPrescalerRatio() {
    return 16 >> (this.cr() & CR_WUCKSEL)
  }
  private clockWakeupPrescaler(clocks: number) {
    const cr = this.cr()
    if (!(cr & CR_WUTE) || cr & CR_WUCKSEL_CK_SPRE) return
    const ratio = this.wakeupPrescalerRatio()
    this.wutPrescaler += clocks
    const ticks = Math.floor(this.wutPrescaler / ratio)
    this.wutPrescaler -= ticks * ratio
    this.countWakeup(ticks)
  }
  private countWakeup(ticks: number) {
    for (let left = ticks; left > 0; left--) {
      if (this.wutCount > 0) this.wutCount--
      else {
        this.reloadWakeupCount()
        this.raise(ISR_WUTF)
      }
    }
  }
  private reloadWakeupTimer() {
    this.wutPrescaler = 0
    this.reloadWakeupCount()
  }
  private reloadWakeupCount() {
    const cr = this.cr()
    this.wutCount = this.regs[WUTR_WORD] + (cr & CR_WUCKSEL_CK_SPRE && cr & CR_WUCKSEL_17TH_BIT ? 0x10000 : 0)
  }

  cyclesUntilEvent(): number {
    if (!this.running) return Infinity
    const clocks = Math.min(this.clocksUntilWakeup(), this.clocksUntilCalendarEvent())
    const clear = this.clearDelays[0]?.cycles ?? Infinity
    return Math.max(1, Math.ceil(Math.min(clear, (clocks * this.hclkHz - this.acc) / this.rtcHz)))
  }
  private clocksUntilWakeup() {
    const cr = this.cr()
    if (!(cr & CR_WUTE) || cr & CR_WUCKSEL_CK_SPRE) return Infinity
    return (this.wutCount + 1) * this.wakeupPrescalerRatio() - this.wutPrescaler
  }
  private clocksUntilCalendarEvent() {
    const cr = this.cr()
    const everySecond = (cr & (CR_ALRAE | CR_ALRBE)) !== 0 || ((cr & CR_WUTE) !== 0 && (cr & CR_WUCKSEL_CK_SPRE) !== 0)
    if (!everySecond || this.initRequested()) return Infinity
    const untilTick = this.restartDelay + this.predivA() - this.asyncPrescaler
    const everyTick = ALARMS.some((alarm) => cr & alarm.enable && this.comparedSubsecondBits(alarm) > 0)
    if (everyTick) return untilTick
    return untilTick + Math.max(0, this.predivS() - 1 - this.subTicks) * this.predivA()
  }
}
