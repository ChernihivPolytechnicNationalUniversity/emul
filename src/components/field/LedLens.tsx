export function LedLens({ width = 26 }: { width?: number }) {
  const lens = width * 17 / 26, core = width * 11 / 26
  return <>
    <circle className="led-halo" r={24} fill="var(--led-halo)" vectorEffect="non-scaling-stroke" pointerEvents="none" />
    <rect x={-lens / 2} y={-11.5} width={lens} height={23} rx={2} fill="var(--led-lens)" stroke="var(--led-edge)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    <g className="led-core" pointerEvents="none">
      <rect x={-core / 2} y={-8.5} width={core} height={17} rx={2} fill="var(--color-white)" />
    </g>
  </>
}
