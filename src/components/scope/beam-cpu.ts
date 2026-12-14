import { composite, type BeamSurface, type Optics } from "./beam-surface"

// Sparse Gaussian deposits, then two separable blur passes on smaller grids.
// One pair of energy planes is reused across all the probes.
function blur(src: Float32Array, tmp: Float32Array, w: number, h: number) {
  for (let y = 0; y < h; y++) {
    const a = y * w,
      b = a + w - 1
    for (let i = a; i <= b; i++) {
      tmp[i] = (6 * src[i] + 4 * (src[Math.max(a, i - 1)] + src[Math.min(b, i + 1)]) + src[Math.max(a, i - 2)] + src[Math.min(b, i + 2)]) / 16
    }
  }
  for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - 2) * w,
      b = Math.max(0, y - 1) * w
    const c = Math.min(h - 1, y + 1) * w,
      d = Math.min(h - 1, y + 2) * w
    for (let x = 0; x < w; x++) src[y * w + x] = (6 * tmp[y * w + x] + 4 * (tmp[b + x] + tmp[c + x]) + tmp[a + x] + tmp[d + x]) / 16
  }
}

function field(w: number, h: number, bin: number) {
  const width = Math.ceil(w / bin) + 2,
    height = Math.ceil(h / bin) + 2
  const left = new Uint32Array(w),
    fraction = new Float32Array(w)
  for (let x = 0; x < w; x++) {
    const u = (x + 0.5) / bin + 0.5
    left[x] = Math.floor(u)
    fraction[x] = u - left[x]
  }
  return { width, height, bin, values: new Float32Array(width * height), temp: new Float32Array(width * height), left, fraction }
}

// Linear splatting avoids visible jumps in a halo when the spot crosses
// boundaries of the smaller bloom texture.
function splat(field: Field, x: number, y: number, energy: number) {
  const { left, fraction, bin, values, width } = field
  const v = (y + 0.5) / bin + 0.5
  const i = (v | 0) * width + left[x],
    fx = fraction[x],
    fy = v - (v | 0)
  const a = energy * (1 - fx),
    b = energy * fx
  values[i] += a * (1 - fy)
  values[i + 1] += b * (1 - fy)
  values[i + width] += a * fy
  values[i + width + 1] += b * fy
}

function scatter(p: Plane) {
  const a = p.near,
    b = p.far
  a.values.fill(0)
  b.values.fill(0)
  for (let j = 0; j < p.count; j++) {
    const i = p.active[j],
      y = (i / p.w) | 0,
      x = i - p.w * y
    splat(a, x, y, p.core[i] / (a.bin * a.bin))
  }
  blur(a.values, a.temp, a.width, a.height)
  for (let y = 1; y < a.height - 1; y++)
    for (let x = 1; x < a.width - 1; x++) {
      b.values[(1 + ((y - 1) >> 2)) * b.width + 1 + ((x - 1) >> 2)] += a.values[y * a.width + x] / 16
    }
  blur(b.values, b.temp, b.width, b.height)
}

// A table of subpixel Gaussian weights avoids exponential functions in the
// inner loop. Radius in physical pixels tracks the simulated focus.
function gaussian(sigma: number) {
  const radius = Math.ceil(3.5 * sigma)
  const span = radius * 2 + 1,
    kernel = new Float32Array(span * 64)
  for (let u = 0; u < 64; u++)
    for (let i = 0; i < span; i++) {
      const x = i - radius + 0.5 - (u + 0.5) / 64
      kernel[u * span + i] = Math.exp(-0.5 * (x / sigma) ** 2)
    }
  return { sigma, span, radius, kernel }
}

function plane(w: number, h: number, bin: number) {
  return {
    w,
    h,
    core: new Float32Array(w * h),
    active: new Uint32Array(w * h),
    count: 0,
    near: field(w, h, bin),
    far: field(w, h, bin * 4),
  }
}

type Field = ReturnType<typeof field>
type Plane = ReturnType<typeof plane>
type Spot = ReturnType<typeof gaussian>

function deposit(p: Plane, x: number, y: number, dose: number, spot: Spot) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    n = spot.span
  const u = (((x - ix) * 64) | 0) * n,
    v = (((y - iy) * 64) | 0) * n
  const x0 = ix - spot.radius,
    y0 = iy - spot.radius,
    stop = Math.min(n, p.w - x0)
  for (let j = Math.max(-y0, 0); j < n && y0 + j < p.h; j++) {
    const k = spot.kernel[v + j] * dose,
      row = (j + y0) * p.w + x0
    for (let i = Math.max(-x0, 0); i < stop; i++) {
      const index = row + i
      if (!p.core[index]) p.active[p.count++] = index
      const amount = spot.kernel[u + i] * k
      p.core[index] += amount
    }
  }
}

// The same 32-bit hash is used in the WebGL composite. Static grain is
// attached to the glass. Shimmer changes only with simulation time.
function noise(i: number) {
  let z = Math.imul(i ^ (i >>> 16), 0x45d9f3b)
  z = Math.imul(z ^ (z >>> 16), 0x45d9f3b)
  return (z >>> 0) / 2147483648 - 1
}

function expose(p: Plane, image: ImageData, bloom: ImageData, rgb: number, lens: Optics) {
  if (!p.count) return
  const { near, far } = p
  const tint = lens.paper ? 0xffffff ^ rgb : rgb
  const r = (tint >> 16) / 255,
    g = ((tint >> 8) & 255) / 255,
    b = (tint & 255) / 255

  // Screen and multiply are associative. Combine the halos at the resolution
  // of the first blur, then let the browser upsample them once for all probes.
  if (lens.near) {
    scatter(p)
    const pixels = bloom.data
    for (let y = 0; y < bloom.height; y++) {
      const v = (y + 0.5) / 4 + 0.5
      const top = (v | 0) * far.width
      const fy = v - (v | 0)
      const row = (y + 1) * near.width + 1
      for (let x = 0; x < bloom.width; x++) {
        const u = (x + 0.5) / 4 + 0.5
        const a = top + (u | 0),
          c = a + far.width
        const fx = u - (u | 0)
        const above = far.values[a] * (1 - fx) + far.values[a + 1] * fx
        const below = far.values[c] * (1 - fx) + far.values[c + 1] * fx
        const wide = above + fy * (below - above)
        const halo = (lens.near * near.values[row + x] + lens.far * wide) * lens.intensity
        if (halo < 0.001) continue
        const glow = (0.72 * halo) / (0.72 + halo)
        const j = 4 * (y * bloom.width + x)
        pixels[j] += (255 - pixels[j]) * r * glow
        pixels[j + 1] += (255 - pixels[j + 1]) * g * glow
        pixels[j + 2] += (255 - pixels[j + 2]) * b * glow
      }
    }
  }
  const pixels = image.data
  for (let k = 0; k < p.count; k++) {
    const i = p.active[k]
    const dose = p.core[i] * lens.intensity
    p.core[i] = 0
    if (dose < 0.001) continue
    const t = 1 - Math.exp(-dose)
    const fourth = t * t * t * t
    const hot = lens.paper ? 0.38 * fourth : 0.065 + 0.935 * fourth
    const light = t * Math.max(0, 1 + lens.grain * noise(i) + lens.shimmer * noise(i + lens.noiseOffset))
    const j = 4 * i
    pixels[j] += (255 - pixels[j]) * (r + (1 - r) * hot) * light
    pixels[j + 1] += (255 - pixels[j + 1]) * (g + (1 - g) * hot) * light
    pixels[j + 2] += (255 - pixels[j + 2]) * (b + (1 - b) * hot) * light
  }
  p.count = 0
}

function present(dest: CanvasRenderingContext2D, ctx: CanvasRenderingContext2D, image: ImageData, paper: boolean, w: number, h: number) {
  const bytes = new Uint32Array(image.data.buffer)
  const mask = paper ? 0x00ffffff : 0
  for (let i = 0; i < bytes.length; i++) bytes[i] = (bytes[i] ^ mask) | 0xff000000
  ctx.putImageData(image, 0, 0)
  composite(dest, ctx.canvas, paper, w, h)
}

export function createBeamCPU(): BeamSurface {
  const canvas = document.createElement("canvas")
  const ctx = canvas.getContext("2d")!
  const glow = document.createElement("canvas").getContext("2d")!
  let bloom: ImageData
  let base: Plane, amber: Plane | undefined, spot: Spot, dot: Spot
  let width: number, height: number, scale: number, bin: number
  let image: ImageData, lens: Optics
  return {
    begin(w, h, density, optics) {
      width = w
      height = h
      lens = optics
      scale = density
      const nw = Math.max(1, Math.round(w * scale)),
        nh = Math.max(1, Math.round(h * scale))
      const step = Math.max(2, Math.round(2.7 * scale))
      if (!base || base.w !== nw || base.h !== nh || bin !== step) {
        canvas.width = nw
        canvas.height = nh
        bin = step
        image = ctx.createImageData(nw, nh)
        base = plane(nw, nh, bin)
        glow.canvas.width = base.near.width - 2
        glow.canvas.height = base.near.height - 2
        bloom = glow.createImageData(glow.canvas.width, glow.canvas.height)
        amber = undefined
      }
      if (spot?.sigma !== scale * lens.sigma) spot = gaussian(scale * lens.sigma)
      if (dot?.sigma !== scale * lens.dot) dot = gaussian(scale * lens.dot)
      image.data.fill(0)
      if (lens.near) bloom.data.fill(0)
      return true
    },
    segment(x, y, u, v, power, aged, isDot) {
      const kernel = isDot ? dot : spot
      const margin = kernel.radius / scale
      if (Math.max(x, u) < -margin || Math.min(x, u) > width + margin || Math.max(y, v) < -margin || Math.min(y, v) > height + margin) return
      const dx = u - x,
        dy = v - y
      const steps = Math.max(1, Math.ceil((Math.hypot(dx, dy) * scale) / (kernel.sigma * 0.92)))
      const dose = (power * scale) / (steps * 2.50662827 * kernel.sigma)
      if (!(dose > 1e-10)) return
      if (aged) amber ??= plane(base.w, base.h, bin)
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps
        const px = (x + t * dx) * scale,
          py = (y + t * dy) * scale
        deposit(base, px, py, dose * (1 - aged), kernel)
        if (aged) deposit(amber!, px, py, dose * aged, kernel)
      }
    },
    expose(rgb) {
      expose(base, image, bloom, rgb, lens)
      if (amber) expose(amber, image, bloom, lens.amber, lens)
    },
    finish(dest) {
      if (lens.near) present(dest, glow, bloom, lens.paper, (width * bin * bloom.width) / base.w, (height * bin * bloom.height) / base.h)
      present(dest, ctx, image, lens.paper, width, height)
    },
    dispose() {
      canvas.width = canvas.height = 0
      glow.canvas.width = glow.canvas.height = 0
    },
  }
}
