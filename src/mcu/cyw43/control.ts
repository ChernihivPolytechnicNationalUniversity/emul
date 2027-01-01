/** Command numbers of the WLAN firmware (cyw43-driver, cyw43_ll.c). */
const WLC = { UP: 2, DOWN: 3, GET_INFRA: 19, SET_INFRA: 20, GET_AUTH: 21, SET_AUTH: 22, SET_CHANNEL: 30, GET_ANTDIV: 63, SET_ANTDIV: 64, SET_DTIMPRD: 78, GET_PM: 85, SET_PM: 86, SET_GMODE: 110, SET_WSEC: 134, SET_BAND: 142, SET_WPA_AUTH: 165, GET_VAR: 262, SET_VAR: 263 } as const
const SETTINGS: ReadonlySet<number> = new Set([WLC.SET_INFRA, WLC.SET_AUTH, WLC.SET_CHANNEL, WLC.SET_ANTDIV, WLC.SET_DTIMPRD, WLC.SET_PM, WLC.SET_GMODE, WLC.SET_WSEC, WLC.SET_BAND, WLC.SET_WPA_AUTH])
const READBACK: ReadonlyMap<number, number> = new Map([[WLC.GET_INFRA, WLC.SET_INFRA], [WLC.GET_AUTH, WLC.SET_AUTH], [WLC.GET_ANTDIV, WLC.SET_ANTDIV], [WLC.GET_PM, WLC.SET_PM]])
const VARIABLES: ReadonlySet<string> = new Set([
  "2g_mrate", "allmulti", "ampdu_ba_wsize", "ampdu_mpdu", "ampdu_rx_factor", "apsta", "assoc_listen", "bcn_li_bcn", "bcn_li_dtim", "bsscfg:event_msgs", "bsscfg:sup_wpa", "bsscfg:sup_wpa2_eapver",
  "bsscfg:sup_wpa_tmo", "sae_max_pwe_loop", "bus:txglom", "country", "cur_etheraddr", "event_msgs", "mcast_list", "mfp", "pm2_sleep_ret", "roam_off", "sup_wpa", "sup_wpa2_eapver", "sup_wpa_tmo",
])
/** Error numbers of the firmware (Linux brcmfmac, bcme_error table of fwil.c). */
const UNSUPPORTED = -23
const BAD_ARGUMENT = -2
const DLOAD = { BEGIN: 2, END: 4 } as const
const CLM_HEADER = 12

export type Reply = { status: number; data: Uint8Array }
/** The side that knows networks; it takes the commands `Control` has no answer for, or returns null. */
export interface WlanCommands {
  command(kind: "get" | "set", number: number, name: string, data: Uint8Array, itf: number): Reply | null
  /** A setting the chip keeps anyway has been made. */
  set(number: number, data: Uint8Array, itf: number): void
}

const NONE = new Uint8Array(0)
export const word = (data: Uint8Array, at: number) => (at + 4 <= data.length ? new DataView(data.buffer, data.byteOffset).getUint32(at, true) : 0)
export const words = (v: number) => new Uint8Array(new Uint32Array([v]).buffer)

/** The settings and the three GPIO lines the WLAN firmware looks after. */
export class Control {
  private readonly numbers = new Map<number, Uint8Array>()
  private readonly variables = new Map<string, Uint8Array>()
  private clm: "none" | "loading" | "loaded" = "none"
  up = false
  onUp: () => void = () => {}
  /** The address in the chip's OTP memory. */
  mac: Uint8Array
  /** Levels the program has put on the lines it drives. */
  outputs = 0
  driven = 0
  inputs = 0
  wlan: WlanCommands | null = null
  onOutputs: () => void = () => {}
  onUnsupported: (what: string) => void = () => {}

  constructor(mac: Uint8Array) {
    this.mac = mac
  }
  reset() {
    this.numbers.clear()
    this.variables.clear()
    this.clm = "none"
    this.up = false
    const moved = this.driven !== 0
    this.outputs = this.driven = 0
    if (moved) this.onOutputs()
  }
  command(kind: "get" | "set", number: number, data: Uint8Array, itf: number): Reply {
    if (number !== WLC.GET_VAR && number !== WLC.SET_VAR) return this.numbered(kind, number, data, itf)
    const end = data.indexOf(0)
    if (end < 0) return { status: BAD_ARGUMENT, data: NONE }
    const name = String.fromCharCode(...data.subarray(0, end))
    const value = data.subarray(end + 1)
    return number === WLC.SET_VAR ? this.set(name, value, itf) : this.get(name, value, itf)
  }
  private numbered(kind: "get" | "set", number: number, data: Uint8Array, itf: number): Reply {
    if (number === WLC.UP || number === WLC.DOWN) {
      this.up = number === WLC.UP
      this.onUp()
      return { status: 0, data: NONE }
    }
    if (SETTINGS.has(number)) {
      this.numbers.set(number, data.slice())
      this.wlan?.set(number, data, itf)
      return { status: 0, data: NONE }
    }
    const from = READBACK.get(number)
    if (from !== undefined) return { status: 0, data: this.numbers.get(from) ?? words(0) }
    return this.beyond(kind, number, `command ${number}`, data, itf)
  }
  /** The address the chip goes by: the program's own, or the one in OTP. */
  get address() {
    return this.variables.get("cur_etheraddr")?.slice(0, 6) ?? this.mac
  }
  /** Whether the program has asked for one of the ways to save power. */
  get saving() {
    return word(this.numbers.get(WLC.SET_PM) ?? words(0), 0) !== 0
  }
  /** A variable the program has set, as bytes. */
  valueOf(name: string) {
    return this.variables.get(name)
  }
  private set(name: string, value: Uint8Array, itf: number): Reply {
    if (name === "gpioout") {
      const mask = word(value, 0)
      this.driven |= mask
      this.outputs = (this.outputs & ~mask) | (word(value, 4) & mask)
      this.onOutputs()
    } else if (name === "clmload") return this.load(value)
    else if (VARIABLES.has(name)) this.variables.set(name, value.slice())
    else return this.beyond("set", WLC.SET_VAR, name, value, itf)
    return { status: 0, data: NONE }
  }
  private get(name: string, value: Uint8Array, itf: number): Reply {
    const from = name === "ccgpioin" ? words((this.outputs & this.driven) | (this.inputs & ~this.driven)) : name === "clmload_status" ? words(this.clm === "loaded" ? 0 : 1) : VARIABLES.has(name) ? (this.variables.get(name) ?? (name === "cur_etheraddr" ? this.mac : words(0))) : null
    return from ? { status: 0, data: from } : this.beyond("get", WLC.GET_VAR, name, value, itf)
  }
  private load(value: Uint8Array): Reply {
    const flags = value.length >= CLM_HEADER ? new DataView(value.buffer, value.byteOffset).getUint16(0, true) : 0
    const known = flags & DLOAD.BEGIN || this.clm === "loading"
    if (!known || word(value, 4) > value.length - CLM_HEADER) {
      this.clm = "none"
      return { status: BAD_ARGUMENT, data: NONE }
    }
    this.clm = flags & DLOAD.END ? "loaded" : "loading"
    return { status: 0, data: NONE }
  }
  private beyond(kind: "get" | "set", number: number, name: string, data: Uint8Array, itf: number): Reply {
    const answer = this.wlan?.command(kind, number, name, data, itf)
    if (answer) return answer
    this.onUnsupported("Wi-Fi of the CYW43439")
    return { status: UNSUPPORTED, data: NONE }
  }
}
