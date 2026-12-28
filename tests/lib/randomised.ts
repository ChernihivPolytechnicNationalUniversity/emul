/** Numbers from 0 up to 1, the same for the same seed. The recorded drawings depend on this very sequence. */
export function randomised(seed: number) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}
