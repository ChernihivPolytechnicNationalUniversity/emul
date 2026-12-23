import { linkShapes, zeroPrint } from "@/schematic/fixed-link"
import { FixedLink, type ChipProps } from "./FixedLink"

type Props = ChipProps & { value: boolean }

export function ZeroOhmLink({ value: fitted, print: zero, ...part }: Props) {
  return <FixedLink {...part} data-zero-ohm-link="" action="Fit the 0 Ω link" active={fitted}
    pair={fitted ? "1-2" : "open"} shapes={linkShapes(part, fitted, part.tier)}
    mark={zero && fitted && part.tier === "full" ? zeroPrint(part, undefined, zero) : undefined} />
}
