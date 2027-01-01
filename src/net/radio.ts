import { BoardAir, openAir, type StationRadio } from "./air"
import { AIR_PROP, OBJECT_PROP } from "./air-props"
import { BleAir, bleName, openBle } from "./ble/air"
import type { BleRadio } from "./ble/packet"
import { Space } from "./medium"
import { BoardPan, openPan, type PanRadio } from "./pan"

/** The radios of a board or a module: Wi-Fi, Bluetooth LE and IEEE 802.15.4, which carries Zigbee and Thread. */
export type Radios = { wifi?: StationRadio; ble?: BleRadio; pan?: PanRadio }
export type RadioKind = keyof Radios

/** Where the radios of one object meet the air of the page: taken when the settings name an air, left when they change. */
export class RadioSeat {
  private taken: { close(): void }[] = []
  private key = "/"

  take(props: Record<string, string>, { wifi, ble, pan }: Radios, named?: (object: string) => void) {
    const [air, object] = [props[AIR_PROP] ?? "", props[OBJECT_PROP] ?? ""]
    const key = `${air}/${object}`
    if (key === this.key) return
    this.key = key
    this.leave()
    if (!air || !object) return
    named?.(object)
    const space = new Space(object)
    const line = openAir(air)
    if (wifi) this.taken.push(new BoardAir(object, { ...line, listen: (heard) => line.listen((m) => (space.take(m), heard(m))) }, wifi))
    else {
      line.listen((m) => space.take(m))
      line.post({ t: "hello", board: object })
      this.taken.push(line)
    }
    if (ble) this.taken.push(new BleAir(object, openBle(bleName(air)), ble, space))
    if (pan) this.taken.push(new BoardPan(object, openPan(air), pan, space))
  }
  leave() {
    for (const air of this.taken) air.close()
    this.taken = []
  }
}
