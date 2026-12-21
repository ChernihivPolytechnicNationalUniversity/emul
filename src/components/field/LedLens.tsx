import type { ledAppearance } from "./smd-led-detail"

export function LedLens({ light }: { light: ReturnType<typeof ledAppearance> }) {
  return <>
    <g opacity={0.1 * light.glow + 0.16 * light.level} pointerEvents="none">
      <circle r={24} fill="var(--led-halo)" vectorEffect="non-scaling-stroke" />
    </g>
    <rect x={-8.5} y={-11.5} width={17} height={23} rx={2} fill="var(--led-lens)" stroke="var(--led-edge)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    <g opacity={0.84 * light.level} style={{ filter: light.level > 0 ? "blur(2.25px)" : undefined }} pointerEvents="none">
      <rect x={-5.5} y={-8.5} width={11} height={17} rx={2} fill="var(--color-white)" />
    </g>
  </>
}
