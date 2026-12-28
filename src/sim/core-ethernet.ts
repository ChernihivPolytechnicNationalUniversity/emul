import type { RmiiPads } from "@/mcu/periph/eth"
import type { PhyModel } from "@/mcu/periph/lan8742a"
import type { EthernetMac, LinkPartner } from "@/net/wire"
import type { CoreHost } from "./core-host"

/** LED1 of the LAN8742A is lit with the link and blinks with traffic, LED2 is lit at 100 Mbit/s. */
const BLINK_S = 0.05
const ACTIVE_S = 0.1

/** An MCU's own Ethernet MAC with the board's PHY behind it, as the network sees any controller. */
export class CoreEthernet implements EthernetMac {
  readonly core: CoreHost
  private readonly sent: Uint8Array[] = []
  private mbps: number | null = null
  private activeAt = -Infinity

  constructor(core: CoreHost, pads: RmiiPads, model?: PhyModel) {
    this.core = core
    core.ethCommand!({ kind: "phy", pads, model })
  }

  private drain() {
    for (const e of this.core.drainEthEvents!()) {
      if (e.kind === "link") this.mbps = e.mbps
      else {
        this.sent.push(e.frame)
        this.activeAt = this.core.time
      }
    }
  }
  takeTransmitted() {
    this.drain()
    return this.sent.splice(0)
  }
  receive(frame: Uint8Array) {
    if (this.mbps !== null) this.activeAt = this.core.time
    this.core.ethCommand!({ kind: "frame", frame })
  }
  setLink(up: boolean, _time: number, partner: LinkPartner) {
    this.core.ethCommand!({ kind: "link", partner: up ? partner : null })
  }

  lights(): { link: boolean; speed: boolean } {
    this.drain()
    const t = this.core.time
    const busy = t - this.activeAt < ACTIVE_S && t >= this.activeAt
    return { link: this.mbps !== null && !(busy && Math.floor((t - this.activeAt) / BLINK_S) % 2 === 0), speed: this.mbps === 100 }
  }
}
