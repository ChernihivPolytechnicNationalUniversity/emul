export function sweptAngle(from: number, to: number) {
  return ((to - from) % 360 + 540) % 360 - 180
}

export function takeSteps(degrees: number, step: number) {
  const steps = Math.trunc(degrees / step) || 0
  return { steps, rest: degrees - steps * step }
}
