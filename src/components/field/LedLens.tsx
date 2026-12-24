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

export function RoundLedLens({ radius, well }: { radius: number; well: number }) {
  return <>
    <circle className="led-halo" data-feature="halo" r={24} fill="var(--led-halo)" vectorEffect="non-scaling-stroke" pointerEvents="none" />
    <circle data-feature="lens" r={radius} fill="var(--led-lens)" stroke="var(--led-edge)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    <circle data-feature="well" r={well} fill="none" stroke="var(--led-edge)" strokeOpacity={.5} strokeWidth={1} vectorEffect="non-scaling-stroke" />
    <g className="led-core" pointerEvents="none">
      <circle r={well * .72} fill="var(--color-white)" />
    </g>
  </>
}
