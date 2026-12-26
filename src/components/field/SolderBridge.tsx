import { bridgeShapes } from "@/schematic/fixed-link"
import { FixedLink, type FixedLinkProps } from "./FixedLink"

type Props = FixedLinkProps & { pads: 2 | 3; value: boolean; mirror?: boolean }

export function SolderBridge({ pads, value: active, ...part }: Props) {
  const pair = pads === 3 ? active ? "2-3" : "1-2" : active ? "1-2" : "open"
  return <FixedLink {...part} data-solder-bridge={pads} active={active} pair={pair}
    action={pads === 3 ? "Bridge pads 2 and 3" : "Close the solder bridge"} shapes={bridgeShapes(part, pads, active, part.tier)} />
}
