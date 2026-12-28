/**
 * Solves (re + j·im) · x = b, both matrices row by row, by eliminating with the largest entry left in
 * each column. In place: `bRe` and `bIm` come out as x, and the matrix is used up. A circuit's
 * equations are mostly zeros, which are skipped. Returns the angle of the determinant, or null for
 * a singular matrix.
 */
export function solveComplex(re: Float64Array, im: Float64Array, bRe: Float64Array, bIm: Float64Array): number | null {
  const n = bRe.length
  const order = Int32Array.from({ length: n }, (_, i) => i)
  const cols = new Int32Array(n)
  let angle = 0
  for (let k = 0; k < n; k++) {
    let best = -1
    let largest = 0
    for (let i = k; i < n; i++) {
      const at = order[i] * n + k
      const size = Math.abs(re[at]) + Math.abs(im[at])
      if (size <= largest) continue
      largest = size
      best = i
    }
    if (best < 0) return null
    const pivot = order[best]
    if (best !== k) {
      order[best] = order[k]
      order[k] = pivot
      angle += Math.PI
    }
    const top = pivot * n
    const pr = re[top + k]
    const pi = im[top + k]
    const square = pr * pr + pi * pi
    angle += Math.atan2(pi, pr)
    let filled = 0
    for (let c = k + 1; c < n; c++) if (re[top + c] !== 0 || im[top + c] !== 0) cols[filled++] = c
    for (let i = k + 1; i < n; i++) {
      const r = order[i]
      const row = r * n
      const ar = re[row + k]
      const ai = im[row + k]
      if (ar === 0 && ai === 0) continue
      const fr = (ar * pr + ai * pi) / square
      const fi = (ai * pr - ar * pi) / square
      for (let q = 0; q < filled; q++) {
        const c = cols[q]
        re[row + c] -= fr * re[top + c] - fi * im[top + c]
        im[row + c] -= fr * im[top + c] + fi * re[top + c]
      }
      bRe[r] -= fr * bRe[pivot] - fi * bIm[pivot]
      bIm[r] -= fr * bIm[pivot] + fi * bRe[pivot]
    }
  }
  const xRe = new Float64Array(n)
  const xIm = new Float64Array(n)
  for (let k = n - 1; k >= 0; k--) {
    const top = order[k] * n
    let sr = bRe[order[k]]
    let si = bIm[order[k]]
    for (let c = k + 1; c < n; c++) {
      sr -= re[top + c] * xRe[c] - im[top + c] * xIm[c]
      si -= re[top + c] * xIm[c] + im[top + c] * xRe[c]
    }
    const pr = re[top + k]
    const pi = im[top + k]
    const square = pr * pr + pi * pi
    xRe[k] = (sr * pr + si * pi) / square
    xIm[k] = (si * pr - sr * pi) / square
  }
  bRe.set(xRe)
  bIm.set(xIm)
  return angle
}
