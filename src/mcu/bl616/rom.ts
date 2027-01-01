import { type Call, type RegisterHost, registerRoutines, type Routines } from "./rom-registers"

export const ROM = 0x90000000
export const ROM_SIZE = 0x20000
const SLOTS = 0x15800
const SLOT_COUNT = 1024
const FUNCTIONS = 0x1000
/** The one version of the ROM the SDK names (bl616_lp.c); it resumes a program at the address in HBN_RSV1. */
const VERSION = 0x06160001
const GLB = 0x20000000
const HBN = 0x2000f000
const PDS = 0x2000e000
const SECTOR = 4096
const BLOCK32 = 0x8000
const BLOCK64 = 0x10000
const PAGE = 256
const FLASH_CONFIG = 12
const FLASH_CONFIG_SIZE = 84
const XTAL_40M = 4
const PLL_LOCK = 120e-6
const AUDIO_PLL = 0x20008750
const AUDIO_PLL_TYPE = 2
const GPIO_FIFO = GLB + 0xafc
const FLASH_BYTE = 1 / 40e6
const SF_CTRL = 0x2000b000
const IMAGE_OFFSET = SF_CTRL + 0xa0
const CIPHER = SF_CTRL + 0x28

const numbered = (first: number, names: string, family = "") => names.split(" ").map((name, n) => [first + n, family + name] as const)
/** The routines that are not modelled: no function of the SDK calls them, or no source tells what they do (bl616_romapi_e907.c). */
const MISSING = new Map<number, string>([
  ...numbered(28, "Audio_ADC_Clock_Get Get_ISP_Clk Get_PSRAMB_Clk", "Clock_"),
  ...numbered(38, "Crc_Result Get_Customer_PIDVID", "EF_Ctrl_"),
  ...numbered(45, "EF_Ctrl_Crc_Is_Busy"),
  ...numbered(50, "Crc_Enable Crc_Set_Golden", "EF_Ctrl_"),
  ...numbered(128, "GLB_Set_Chip_Clock_Out_Sel"),
  ...numbered(230, "Disable Enable HPF_Sel INT_Config LPF_Sel", "HBN_PIR_"),
  ...numbered(256, "Interval Threshold", "HBN_Set_PIR_"),
  ...numbered(270, "Interval Threshold", "HBN_Get_PIR_"),
  ...numbered(404, "AutoBaudDetection ClrRtsValue ClrTxValue DeInit Disable Enable FifoConfig GetBitWidth0X55 Init IntClear IntMask IrConfig RxFifoClear SendData SendDataBlock SetAllowableError0X55 SetBaudrate SetDeglitchCount", "UART_"),
  ...numbered(422, "SetRS485 SetRtsValue SetRxByteCount SetRxDataLength SetRxTimeoutValue SetTxDataLength SetTxValue TxFifoClear TxFreeRun GetIntStatus GetOverflowStatus GetRxBusBusyStatus GetTxBusBusyStatus GetAutoBaudCount GetRxByteCount ReceiveData GetRxFifoCount GetTxFifoCount", "UART_"),
  ...numbered(451, "Clr_GPIO_IntStatus Embedded_Flash_Pad_Enable GPIO_Clr GPIO_Init GPIO_Input_Disable GPIO_Input_Enable GPIO_IntMask GPIO_Int_Init", "MD_"),
  ...numbered(459, "GPIO_Output_Disable GPIO_Output_Enable GPIO_Set GPIO_Set_HZ GPIO_Write Get_GPIO_IntStatus GPIO_Read GPIO_Get_Fun", "MD_"),
])

/** What the boot ROM's routines act on. */
export interface RomHost extends RegisterHost {
  /** Ends the program at a routine the model lacks. */
  lacksRoutine(name: string): never
}

function routines(h: RomHost): Routines {
  const field = (addr: number, at: number, width: number, v: number) => {
    const mask = (2 ** width - 1) << at
    h.setRegister(addr, (h.register(addr) & ~mask) | ((v << at) & mask))
  }
  const get = (addr: number, at: number, width: number) => (h.register(addr) >>> at) & (2 ** width - 1)
  const done = () => 0
  const nothing = () => {}
  const root = (v: number) => field(HBN + 0x30, 1, 1, v)
  const xclk = (v: number) => field(HBN + 0x30, 0, 1, v)
  const dividers = (cpu: number, bus: number) => {
    field(GLB + 0x90, 8, 8, cpu)
    field(GLB + 0x90, 16, 8, bus)
    field(GLB + 0x94, 0, 1, 1)
  }
  const { nor } = h
  const spend = (seconds: number) => {
    nor.settle()
    h.busy(seconds)
    return seconds ? 0 : -1
  }
  const erase = (kind: "sector" | "block32" | "block64", at: number) => {
    nor.enable()
    return spend(nor.erase(kind, at))
  }
  /** Erases by the largest blocks that fit, as the ROM does. */
  const eraseRange = (from: number, end: number) => {
    let seconds = 0
    for (let at = from & -SECTOR; at <= end; ) {
      const left = end - at + 1
      const kind = !(at & (BLOCK64 - 1)) && left > BLOCK64 - SECTOR ? "block64" : !(at & (BLOCK32 - 1)) && left > BLOCK32 - SECTOR ? "block32" : "sector"
      nor.enable()
      const took = nor.erase(kind, at)
      nor.settle()
      if (!took) return -1
      seconds += took
      at += kind === "block64" ? BLOCK64 : kind === "block32" ? BLOCK32 : SECTOR
    }
    return spend(seconds)
  }
  const program = (to: number, data: number, count: number) => {
    let seconds = 0
    for (let n = 0; n < count; ) {
      const length = Math.min(count - n, PAGE - ((to + n) % PAGE))
      nor.enable()
      const took = nor.program(to + n, Array.from({ length }, (_, k) => h.peek((data + n + k) >>> 0)))
      nor.settle()
      if (!took) return -1
      seconds += took
      n += length
    }
    return spend(seconds || FLASH_BYTE)
  }
  const read = (from: number, to: number, count: number) => {
    nor.command(0x03, from, [], count).forEach((v, n) => h.poke((to + n) >>> 0, v))
    h.busy(count * FLASH_BYTE)
    return 0
  }
  const store = (to: number, bytes: ArrayLike<number>) => {
    for (let n = 0; n < bytes.length; n++) h.poke((to + n) >>> 0, bytes[n])
    return 0
  }
  const jedec = (to: number) => store(to, nor.jedec)
  const word = (addr: number) => [0, 1, 2, 3].reduce((v, n) => v | (h.peek((addr + n) >>> 0) << (8 * n)), 0)
  const audioPll = (reference: number, sum: number, output: number) => {
    field(AUDIO_PLL + 4, 8, 4, reference)
    field(AUDIO_PLL + 24, 0, 19, sum)
    field(AUDIO_PLL + 4, 0, 7, output)
    field(AUDIO_PLL, 9, 2, 3)
    field(AUDIO_PLL + 32, 0, 3, 7)
    field(AUDIO_PLL + 32, 5, 2, 3)
  }
  const clockOf = (addr: number, a: Int32Array, select: number, at: number, width: number, enable: number) => {
    field(addr, select, 1, a[1])
    field(addr, at, width, a[2])
    field(addr, enable, 1, a[0])
    return 0
  }
  const fifoCauses = (kind: number) => [4, 2, 1, 7][kind & 3]
  return {
    ...registerRoutines(h),
    AON_Set_Xtal_CapCode: [14, (a) => {
      field(HBN + 0x884, 22, 6, a[0])
      field(HBN + 0x884, 16, 6, a[1])
      return 0
    }],
    AON_Get_Xtal_CapCode: [20, () => get(HBN + 0x884, 22, 6)],
    GLB_AHB_MCU_Software_Reset: [89, (a) => {
      const at = GLB + 0x540 + 4 * ((a[0] & 255) >> 5)
      const bit = a[0] & 31
      field(at, bit, 1, 0)
      field(at, bit, 1, 1)
      field(at, bit, 1, 0)
      return 0
    }],
    GLB_PER_Clock_Gate: [106, done],
    GLB_PER_Clock_UnGate: [107, done],
    GLB_PLL_CGEN_Clock_Gate: [108, done],
    GLB_PLL_CGEN_Clock_UnGate: [109, done],
    GLB_AUPLL_Ref_Clk_Sel: [90, (a) => (field(AUDIO_PLL + 4, 16, 2, a[0]), 0)],
    GLB_Power_Off_AUPLL: [111, () => (field(AUDIO_PLL, 9, 2, 0), 0)],
    GLB_Power_On_AUPLL: [113, (a) => {
      audioPll(h.peek(word(a[0]) >>> 0), word(a[0] + 4), h.peek((a[0] + 8) >>> 0))
      h.busy(PLL_LOCK)
      return 0
    }],
    GLB_Power_On_WIFIPLL: [114, () => (h.busy(PLL_LOCK), 0)],
    GLB_Power_On_XTAL_And_PLL_CLK: [115, (a) => {
      if (a[1] & AUDIO_PLL_TYPE) audioPll(4, 0x18937, 20)
      h.busy(PLL_LOCK)
      return 0
    }],
    GLB_SPI_Sig_Swap_Set: [116, (a) => (field(GLB + 0x1b0, 16 + (a[0] & 3), 1, a[1]), 0)],
    GLB_SW_CPU_Reset: [117, () => field(GLB + 0x548, 1, 1, 1)],
    GLB_SW_POR_Reset: [118, () => field(GLB + 0x548, 0, 1, 1)],
    GLB_SW_System_Reset: [119, () => field(GLB + 0x548, 2, 1, 1)],
    GLB_Set_DIG_512K_CLK: [131, (a) => {
      field(GLB + 0x250, 24, 1, a[0])
      field(GLB + 0x250, 25, 1, a[1])
      field(GLB + 0x250, 16, 7, a[2])
      return 0
    }],
    GLB_Set_DIG_CLK_Sel: [132, (a) => (field(GLB + 0x250, 28, 2, a[0]), 0)],
    GLB_Set_EM_Sel: [134, done],
    GLB_Set_MCU_System_CLK: [144, (a) => {
      const to = a[0] & 255
      if (to > 5) return 1
      root(0)
      xclk(1)
      if (to < 2) {
        dividers(0, 0)
        xclk(to)
        return 0
      }
      dividers(0, to === 5 ? 3 : to === 3 ? 5 : 2)
      field(PDS + 0x114, 4, 2, to - 2)
      root(1)
      return 0
    }],
    GLB_Set_MCU_System_CLK_Div: [145, (a) => (dividers(a[0] & 255, a[1] & 255), 0)],
    GLB_Set_I2C_CLK: [137, (a) => clockOf(GLB + 0x180, a, 25, 16, 8, 24)],
    GLB_Set_I2S_CLK: [138, (a) => {
      field(GLB + 0x190, 0, 6, a[1])
      field(GLB + 0x190, 6, 1, a[2])
      field(GLB + 0x190, 7, 1, a[0])
      field(GLB + 0x190, 8, 1, a[3])
      return 0
    }],
    GLB_Set_MCU_SPI_0_ACT_MOD_Sel: [143, (a) => (field(GLB + 0x510, 12, 1, a[0]), 0)],
    GLB_Set_SPI_CLK: [155, (a) => clockOf(GLB + 0x1b0, a, 9, 0, 5, 8)],
    GLB_GPIO_Fifo_Clear: [180, () => (field(GPIO_FIFO + 4, 2, 1, 1), 0)],
    GLB_GPIO_Fifo_Init: [181, (a) => {
      const at = a[0] >>> 0
      const [first0, first1, , , phase0, phase1, idle, threshold, dma, latch] = Array.from({ length: 10 }, (_, n) => h.peek(at + n))
      field(GPIO_FIFO + 4, 0, 2, (dma & 1) | ((latch & 1) << 1))
      field(GPIO_FIFO + 4, 16, 7, threshold)
      field(GPIO_FIFO + 4, 7, 1, idle)
      field(GPIO_FIFO + 4, 2, 1, 1)
      field(GPIO_FIFO, 16, 8, first0)
      field(GPIO_FIFO, 24, 8, first1)
      field(GPIO_FIFO, 7, 9, word(at) >>> 16)
      field(GPIO_FIFO, 1, 2, (phase0 & 1) | ((phase1 & 1) << 1))
      field(GPIO_FIFO, 0, 1, 1)
      return 0
    }],
    GLB_GPIO_Fifo_IntClear: [182, (a) => (field(GPIO_FIFO + 4, 2, 2, [1, 0, 2, 3][a[0] & 3]), 0)],
    GLB_GPIO_Fifo_IntMask: [183, (a) => {
      const now = get(GPIO_FIFO + 4, 23, 3)
      field(GPIO_FIFO + 4, 23, 3, a[1] & 255 ? now | fifoCauses(a[0]) : now & ~fifoCauses(a[0]))
      return 0
    }],
    GLB_GPIO_Fifo_Disable: [196, () => (field(GPIO_FIFO, 0, 1, 0), 0)],
    GLB_GPIO_Fifo_Enable: [197, () => (field(GPIO_FIFO, 0, 1, 1), 0)],
    GLB_GPIO_Fifo_GetIntStatus: [198, (a) => (get(GPIO_FIFO + 4, 26, 3) & fifoCauses(a[0]) ? 1 : 0)],
    GLB_GPIO_Fifo_GetCount: [200, () => get(GPIO_FIFO + 4, 8, 8)],
    GLB_Set_PKA_CLK_Sel: [147, (a) => (field(GLB + 0x548, 24, 1, a[0]), 0)],
    GLB_Set_PWM1_IO_Sel: [149, (a) => (field(GLB + 0x1c0, 0, 1, a[0]), 0)],
    GLB_Set_SF_CLK: [152, (a) => {
      field(GLB + 0x170, 8, 3, a[2])
      field(GLB + 0x170, 11, 1, a[0])
      return 0
    }],
    GLB_Set_UART_CLK: [161, (a) => {
      field(HBN + 0x30, 2, 1, a[1] & 1)
      field(HBN + 0x30, 15, 1, a[1] >> 1)
      field(GLB + 0x150, 0, 3, a[2])
      field(GLB + 0x150, 4, 1, a[0])
      return 0
    }],
    GLB_Set_USB_CLK_From_WIFIPLL: [162, done],
    GLB_Swap_MCU_SPI_0_MOSI_With_MISO: [163, (a) => (field(GLB + 0x510, 13, 1, a[0]), 0)],
    HBN_Enable_RTC_Counter: [219, () => (field(HBN, 0, 1, 1), 0)],
    HBN_Clear_RTC_Counter: [211, () => (field(HBN, 0, 1, 0), 0)],
    HBN_Get_Xtal_Type: [227, (a) => (h.poke(a[0] >>> 0, XTAL_40M), 0)],
    HBN_Power_Off_Xtal_32K: [237, done],
    HBN_Power_On_Xtal_32K: [238, done],
    HBN_Set_MCU_Root_CLK_Sel: [253, (a) => (root(a[0] ? 1 : 0), 0)],
    HBN_Set_MCU_XCLK_Sel: [254, (a) => (xclk(a[0]), 0)],
    HBN_Set_User_Boot_Config: [261, (a) => (field(HBN + 0x108, 0, 8, a[0]), 0)],
    HBN_Set_Xtal_Type: [263, done],
    HBN_Get_MCU_Root_CLK_Sel: [268, () => get(HBN + 0x30, 1, 1)],
    HBN_Get_MCU_XCLK_Sel: [269, () => get(HBN + 0x30, 0, 1)],
    HBN_Get_User_Boot_Config: [276, () => get(HBN + 0x108, 0, 8)],
    SF_Cfg_Get_Flash_Cfg_Need_Lock: [320, (a) => {
      for (let n = 0; n < FLASH_CONFIG_SIZE; n++) h.poke((a[1] + n) >>> 0, nor.data[FLASH_CONFIG + n])
      return 0
    }],
    SF_Ctrl_Is_Sbus2_Enable: [328, done],
    SF_Ctrl_Get_Flash_Image_Offset: [329, () => h.register(IMAGE_OFFSET)],
    SF_Ctrl_Sbus2_Replace: [358, nothing],
    SF_Ctrl_Sbus2_Revoke_replace: [359, nothing],
    SF_Ctrl_Select_Pad: [362, nothing],
    SF_Ctrl_Set_Flash_Image_Offset: [365, (a) => h.setRegister(IMAGE_OFFSET + (a[1] & 255 ? 4 : 0), a[0])],
    SF_Ctrl_Set_IO_Delay: [366, nothing],
    SFlash_Blk32_Erase: [368, (a) => erase("block32", a[1] * BLOCK32)],
    SFlash_Blk64_Erase: [369, (a) => erase("block64", a[1] * BLOCK64)],
    SFlash_Chip_Erase: [370, () => (nor.enable(), spend(nor.eraseAll()))],
    SFlash_Erase: [371, (a) => eraseRange(a[1], a[2])],
    SFlash_Program: [374, (a) => program(a[2], a[3], a[4])],
    SFlash_Qspi_Disable: [376, done],
    SFlash_Qspi_Enable: [377, done],
    SFlash_Read: [379, (a) => read(a[3], a[4], a[5])],
    SFlash_Sector_Erase: [384, (a) => erase("sector", a[1] * SECTOR)],
    SFlash_Set32BitsAddrMode: [385, done],
    SFlash_SetSPIMode: [386, nothing],
    SFlash_DisableBurstWrap: [393, nothing],
    SFlash_GetJedecId: [395, (a) => void jedec(a[1])],
    SFlash_Init: [398, nothing],
    SFlash_Reset_Continue_Read: [401, nothing],
    SFlash_SetBurstWrap: [402, nothing],
    XIP_SFlash_State_Restore: [446, (a) => (h.setRegister(IMAGE_OFFSET, a[1]), 0)],
    XIP_SFlash_State_Save: [447, (a) => {
      const offset = h.register(IMAGE_OFFSET)
      store(a[1], [0, 8, 16, 24].map((s) => (offset >>> s) & 255))
      h.setRegister(IMAGE_OFFSET, 0)
      return 0
    }],
    XIP_SFlash_Opt_Enter: [449, (a) => {
      h.poke(a[0] >>> 0, get(CIPHER, 0, 1))
      field(CIPHER, 0, 1, 0)
    }],
    XIP_SFlash_Opt_Exit: [450, (a) => void (a[0] & 255 && field(CIPHER, 0, 1, 1))],
    XIP_SFlash_GetJedecId_Need_Lock: [442, (a) => jedec(a[1])],
    XIP_SFlash_Erase_Need_Lock: [440, (a) => (a[2] > 0 ? eraseRange(a[1], a[1] + a[2] - 1) : 0)],
    XIP_SFlash_Write_Need_Lock: [448, (a) => program(a[1], a[2], a[3])],
  }
}

/** The BL616 boot ROM's routines, written anew after their public interface (Bouffalo SDK, bl616_romdriver_e907.h). */
export class Rom {
  readonly image = new Uint8Array(ROM_SIZE)
  private readonly calls = new Map<number, Call>()

  constructor(host: RomHost) {
    const v = new DataView(this.image.buffer)
    const names = new Map(Object.entries(routines(host)).map(([name, [slot, call]]) => [slot, { name, call }]))
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      const at = ROM + FUNCTIONS + 4 * slot
      v.setUint32(SLOTS + 4 * slot, slot ? at : VERSION, true)
      this.calls.set(at, names.get(slot)?.call ?? (() => host.lacksRoutine(MISSING.get(slot) ?? `number ${slot}`)))
    }
  }
  at(pc: number) {
    return this.calls.get(pc)
  }
}
