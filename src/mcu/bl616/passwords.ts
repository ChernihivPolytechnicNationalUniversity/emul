const NAME = 32
/** wifi_mgmr_sta_connect_params of the Bouffalo SDK: the name, a zero, the password, a zero, both lengths. */
const STATION = { password: 33, nameLength: 98, passwordLength: 99, size: 100 }
/** wifi_mgmr_ap_info_t beside it: the name, its length, the address, the kind of protection, the password. */
const HOTSPOT = { nameLength: 32, password: 40, size: 106 }
const SHORTEST = 8
const LONGEST = 63

function textAt(ram: Uint8Array, at: number, longest: number) {
  let n = 0
  while (n < longest && ram[at + n] >= 32 && ram[at + n] < 127) n++
  return new TextDecoder().decode(ram.subarray(at, at + n))
}
function* placesOf(ram: Uint8Array, ssid: Uint8Array, room: number) {
  for (let at = ram.indexOf(ssid[0]); at >= 0 && at + room <= ram.length; at = ram.indexOf(ssid[0], at + 1)) if (ssid.every((v, i) => ram[at + i] === v) && (ssid.length === NAME || ram[at + ssid.length] === 0)) yield at
}
/** The password the program gives for a network it looks for. */
export function stationPassword(ram: Uint8Array, ssid: Uint8Array): string {
  for (const at of placesOf(ram, ssid, STATION.size)) {
    const length = ram[at + STATION.passwordLength]
    if (ram[at + STATION.nameLength] !== ssid.length || !length) continue
    const secret = textAt(ram, at + STATION.password, length)
    if (secret.length === length) return secret
  }
  return ""
}
/** The password of the network the program runs itself. */
export function hotspotPassword(ram: Uint8Array, ssid: Uint8Array): string {
  for (const at of placesOf(ram, ssid, HOTSPOT.size)) {
    if (ram[at + HOTSPOT.nameLength] !== ssid.length) continue
    const secret = textAt(ram, at + HOTSPOT.password, LONGEST)
    if (secret.length >= SHORTEST && ram[at + HOTSPOT.password + secret.length] === 0) return secret
  }
  return ""
}
