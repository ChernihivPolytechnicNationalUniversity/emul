import { RC_HZ, SLOW_HZ, XTAL_HZ } from "./soc"

const PLL_HZ = [221.184e6, 442.368e6, 240e6, 320e6]
const MUX_HZ = 160e6
/** AUDIO_PLL_CFG0 to CFG11 after reset (bl616-sdk.svd). */
const AUDIO_PLL = [0x9ff, 0x01100412, 0x741, 0x5a021, 0x111, 3, 0x161e5, 1, 0, 0x400, 0x104640, 0]
const AUDIO_POWERED = 0x600

const CLOCK_MAGIC = 0x47464350
/** SF_CLK_SEL and SF_CLK_SEL2 for the flash clocks a program's header can ask for (Bouffalo SDK, fw_header.h, GLB_Set_SF_CLK). */
const FLASH_SOURCES = [0, 1 << 14, 3 << 14, 1 << 12, 2 << 12, 3 << 12]
/** GLB's flash clock register as the boot ROM sets it by the header of a program; null when the header says nothing. */
export function flashClockOf(header: DataView): number | null {
  if (header.getUint32(0x64, true) !== CLOCK_MAGIC) return null
  const source = FLASH_SOURCES[header.getUint8(0x6f)]
  return source === undefined ? null : source | (1 << 11) | ((header.getUint8(0x70) & 7) << 8)
}

/** The clock tree of BL616 reference manual 0.98 §2.3, from the registers of GLB, PDS and HBN that set it. */
export class Clocks {
  root = 0
  uartSource = 0
  pll = 3
  system = 0x0f
  uart = 0x17
  i2c = 0x01ff0000
  spi = 0x103
  adc = 0x102
  i2s = 0x81
  audio = [...AUDIO_PLL]
  beforeChange: () => void = () => {}
  onChange: () => void = () => {}

  reset() {
    this.root = this.uartSource = 0
    this.pll = 3
    this.system = 0x0f
    this.uart = 0x17
    this.i2c = 0x01ff0000
    this.spi = 0x103
    this.adc = 0x102
    this.i2s = 0x81
    this.audio = [...AUDIO_PLL]
  }
  change(to: Partial<Pick<Clocks, "root" | "uartSource" | "pll" | "system" | "uart" | "i2c" | "spi" | "adc" | "i2s" | "audio">>) {
    this.beforeChange()
    Object.assign(this, to)
    this.onChange()
  }
  get xclk() {
    return this.root & 1 ? XTAL_HZ : RC_HZ
  }
  get cpu() {
    const from = this.root & 2 ? (this.pll < 2 ? this.audioVco / (2 - this.pll) : PLL_HZ[this.pll]) : this.xclk
    return from / (((this.system >> 8) & 255) + 1)
  }
  get bus() {
    return this.cpu / (((this.system >> 16) & 255) + 1)
  }
  get uartHz() {
    const from = this.uartSource & 2 ? this.xclk : this.uartSource & 1 ? MUX_HZ : this.bus
    return this.uart & 0x10 ? from / ((this.uart & 7) + 1) : 0
  }
  get i2cHz() {
    return this.i2c & (1 << 24) ? (this.i2c & (1 << 25) ? this.xclk : this.bus) / (((this.i2c >> 16) & 255) + 1) : 0
  }
  get spiHz() {
    return this.spi & 0x100 ? (this.spi & 0x200 ? this.xclk : MUX_HZ) / ((this.spi & 31) + 1) : 0
  }
  get adcHz() {
    return this.adc & 0x100 ? (this.adc & 0x80 ? this.xclk : PLL_HZ[1] / 13.824) / ((this.adc & 63) + 1) : 0
  }
  /** The audio PLL's oscillator (Bouffalo SDK, bl616_clock.c, Clock_Get_AUPLL_Output). */
  get audioVco() {
    const from = (this.audio[1] >> 16) & 3 ? RC_HZ : XTAL_HZ
    return ((from / Math.max(1, (this.audio[1] >> 8) & 15)) * (this.audio[6] & 0x7ffff)) / 2048
  }
  get i2sHz() {
    const divider = this.audio[1] & 127
    return (this.audio[0] & AUDIO_POWERED) === AUDIO_POWERED && divider ? this.audioVco / divider / ((this.i2s & 63) + 1) : 0
  }
  /** The infrared receiver's clock for its GLB register. */
  infraredHz(v: number) {
    return v & (1 << 23) ? this.xclk / (((v >> 16) & 63) + 1) : 0
  }
  /** The flash's clock for its GLB register (Bouffalo SDK, GLB_Set_SF_CLK). */
  flashHz(v: number) {
    const select = (v >> 12) & 3
    const from = select === 0 ? [120e6, XTAL_HZ, 120e6, this.audioVco / 5][(v >> 14) & 3] : [0, 80e6, this.bus, 96e6][select]
    return v & (1 << 11) ? from / (((v >> 8) & 7) + 1) : 0
  }
  get slow() {
    return SLOW_HZ
  }
}
