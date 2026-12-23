export function LedLens() {
  return <>
    <circle className="led-halo" r={24} fill="var(--led-halo)" vectorEffect="non-scaling-stroke" pointerEvents="none" />
    <rect x={-8.5} y={-11.5} width={17} height={23} rx={2} fill="var(--led-lens)" stroke="var(--led-edge)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    <g className="led-core" pointerEvents="none">
      <rect x={-5.5} y={-8.5} width={11} height={17} rx={2} fill="var(--color-white)" />
    </g>
  </>
}
