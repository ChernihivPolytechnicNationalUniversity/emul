type Point = readonly [x: number, y: number]

function trace(...runs: Point[][]) {
  const vertices = runs.flat()
  const width = Math.max(...vertices.map(([x]) => x))
  const height = Math.max(...vertices.map(([, y]) => y))
  const path = runs.map(run => "M" + run.join(" ")).join(" ")
  return { bounds: { width, height }, path }
}

export const antennaTraces = {
  "D1 mini": trace(
    [[0,5],[0,0],[4.6,0],[4.6,2.7],[7.1,2.7],[7.1,0],[9.6,0],[9.6,2.7],[12.1,2.7],[12.1,0],[14.6,0],[14.6,4.5]],
    [[2.1,0],[2.1,5]],
  ),
  "ESP-12E": trace([
    [7,6],[0,6],[0,0],[1.15,0],[1.15,3.9],[2.3,3.9],[2.3,0],[3.45,0],
    [3.45,3.9],[4.6,3.9],[4.6,0],[5.75,0],[5.75,3.9],[6.9,3.9],[6.9,0],[11.6,0],
  ]),
  "D1 R2": trace(
    [[0,2.3],[5.7,2.3],[5.7,4.6],[2.9,4.6],[2.9,7],[5.7,7],[5.7,9.4],[2.9,9.4],[2.9,11.7],[5.7,11.7],[5.7,14],[1,14]],
    [[1,0],[5.7,0],[5.7,2.3]],
  ),
}

export type AntennaTrace = keyof typeof antennaTraces
