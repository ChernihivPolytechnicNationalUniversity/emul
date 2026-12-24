import { selectorShapes, zeroPrint } from "@/schematic/fixed-link"
import { FixedLink, type ChipProps } from "./FixedLink"

type Props = ChipProps & { value: boolean; mirror?: boolean }

export function ZeroOhmSelector({ value: right, print: zero, ...part }: Props) {
  return <FixedLink {...part} data-zero-ohm-selector="" action="Place the 0 Ω link on pads 2 and 3" active={right}
    pair={right ? "2-3" : "1-2"} shapes={selectorShapes(part, right, part.tier)}
    mark={zero && part.tier === "full" ? zeroPrint(part, right, zero) : undefined} />
}
