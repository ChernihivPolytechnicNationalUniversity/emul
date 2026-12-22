import type { NetDoc } from "@/net/doc"
import type { Network } from "@/net/network"

export const browsingComputers = (doc: NetDoc, network: Network) => doc.devices.filter((d) => d.kind === "computer" && network.addressOf(d.id))
export const browsingComputer = (doc: NetDoc, network: Network) => browsingComputers(doc, network).at(0)
