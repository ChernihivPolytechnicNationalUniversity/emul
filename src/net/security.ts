import type { CipherName } from "./ciphers"

export type Security = "wep" | "wpa" | "wpa-wpa2" | "wpa2" | "wpa2-wpa3" | "wpa3"
export const SECURITIES: Security[] = ["wep", "wpa", "wpa-wpa2", "wpa2", "wpa2-wpa3", "wpa3"]
export const isSecurity = (v: unknown): v is Security => SECURITIES.includes(v as Security)

const RSN_OUI = [0x00, 0x0f, 0xac]
const WPA_OUI = [0x00, 0x50, 0xf2]
export const SUITE: Record<Exclude<CipherName, "wep">, number> = { tkip: 2, ccmp: 4 }
export const PSK = 2
export const SAE = 8
export const PROTECTED_FRAMES = { none: 0, capable: 0x80, required: 0xc0 } as const

function rsn(group: "tkip" | "ccmp", keys: number[], protection: number) {
  const body = [1, 0, ...RSN_OUI, SUITE[group], 1, 0, ...RSN_OUI, SUITE.ccmp, keys.length, 0, ...keys.flatMap((k) => [...RSN_OUI, k]), protection, 0]
  return [48, body.length, ...body]
}
const WPA_BODY = [...WPA_OUI, 1, 1, 0, ...WPA_OUI, SUITE.tkip, 1, 0, ...WPA_OUI, SUITE.tkip, 1, 0, ...WPA_OUI, PSK]
const WPA = [221, WPA_BODY.length, ...WPA_BODY]

export type Mode = { group: CipherName; rsn: number[] | null; wpa: number[] | null; psk: boolean; sae?: boolean; protection?: number }
export const MODES: Record<Security, Mode> = {
  wep: { group: "wep", rsn: null, wpa: null, psk: false },
  wpa: { group: "tkip", rsn: null, wpa: WPA, psk: true },
  "wpa-wpa2": { group: "tkip", rsn: rsn("tkip", [PSK], PROTECTED_FRAMES.none), wpa: WPA, psk: true },
  wpa2: { group: "ccmp", rsn: rsn("ccmp", [PSK], PROTECTED_FRAMES.none), wpa: null, psk: true },
  "wpa2-wpa3": { group: "ccmp", rsn: rsn("ccmp", [PSK, SAE], PROTECTED_FRAMES.capable), wpa: null, psk: true, sae: true, protection: PROTECTED_FRAMES.capable },
  wpa3: { group: "ccmp", rsn: rsn("ccmp", [SAE], PROTECTED_FRAMES.required), wpa: null, psk: false, sae: true, protection: PROTECTED_FRAMES.required },
}

/** The key management and the capabilities a station asks for in its RSN element (IEEE 802.11-2020, 9.4.2.24). */
export function asked(rsn: Uint8Array): { keys: number; protection: number } {
  const pairs = 8 + 4 * (rsn[6] | (rsn[7] << 8))
  const after = pairs + 2 + 4 * (rsn[pairs] | (rsn[pairs + 1] << 8))
  return { keys: rsn[pairs + 5] ?? PSK, protection: (rsn[after] ?? 0) & PROTECTED_FRAMES.required }
}

export function wepKey(text: string): Uint8Array | null {
  if (/^[0-9a-f]+$/i.test(text) && (text.length === 10 || text.length === 26)) return Uint8Array.from(text.match(/../g)!, (v) => parseInt(v, 16))
  return text.length === 5 || text.length === 13 ? new TextEncoder().encode(text) : null
}
