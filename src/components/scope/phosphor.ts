import type { BeamSurface, Optics } from "./beam-surface"
import { createBeamGL } from "./beam-gl"
import { createBeamCPU } from "./beam-cpu"

export const PHOSPHORS = { green: "#3bff81", amber: "#ffb52f", blue: "#38d9ff" }
export const BACKGROUNDS = { paper: "#ffffff", black: "#050d10", graphite: "#22272b", navy: "#09162e" }

export type BeamSettings = {
  colour: keyof typeof PHOSPHORS | "probe" | "custom"
  intensity: number
  /** Half-life in sweeps, independent of the simulation speed and refresh rate. */
  persistence: number
  grid: boolean
  focus: number
  glow: number
  factor: 1 | 4 | 6
  grain: number
  shimmer: number
  amberShift: number
  history: number
  movingDot: boolean
  idleDot: boolean
  dotSize: number
  dotGlow: number
  hue: number
  autoHue: boolean
  background: "theme" | keyof typeof BACKGROUNDS
  opacity: number
  gain: number
  zoom: number
}

export const DEFAULT_BEAM: BeamSettings = {
  colour: "probe",
  intensity: 1,
  persistence: 0.44,
  grid: true,
  focus: 0.78,
  glow: 1,
  factor: 6,
  grain: 0.04,
  shimmer: 0.015,
  amberShift: 0,
  history: 1,
  movingDot: false,
  idleDot: true,
  dotSize: 1,
  dotGlow: 1,
  hue: 140,
  autoHue: false,
  background: "theme",
  opacity: 1,
  gain: 0,
  zoom: 1,
}

export function beamColour(settings: BeamSettings, probe: string, multiple: boolean, position = 0) {
  if (multiple || settings.colour === "probe") return probe
  if (settings.colour !== "custom" && !settings.autoHue) return PHOSPHORS[settings.colour]
  const hue = settings.hue + (settings.autoHue ? position * 60 : 0)
  const channel = (shift: number) => {
    const t = (hue / 60 + shift) % 6
    return Math.round(255 - 231 * Math.max(0, Math.min(1, t, 4 - t)))
  }
  return "#" + (channel(5) * 65536 + channel(3) * 256 + channel(1)).toString(16).padStart(6, "0")
}

export function brightness(age: number, halfLife: number) {
  return 2 ** (-age / halfLife)
}

// On white we accumulate absorption. Limit the luminance of bright probes
// (especially yellow and cyan) while preserving the hue of each channel.
export function inkColour(hex: string, paper: boolean) {
  const rgb = parseInt(hex.slice(1), 16)
  if (!paper) return rgb
  const r = rgb >> 16,
    g = (rgb >> 8) & 255,
    b = rgb & 255
  const k = Math.min(1, 105 / (0.2126 * r + 0.7152 * g + 0.0722 * b))
  return (Math.round(r * k) << 16) | (Math.round(g * k) << 8) | Math.round(b * k)
}

export class Phosphor {
  private surface?: BeamSurface
  private gpu = false
  private settings = DEFAULT_BEAM
  private lens!: Optics
  private showDot = true
  uniform = false
  private focusScale = 1
  private width = 0
  private height = 0

  /** `surface`: what it draws on, for one that has its own. */
  constructor(surface?: BeamSurface) {
    this.surface = surface
  }

  get backend() {
    return this.gpu ? "WebGL 2" : "Canvas 2D"
  }

  begin(w: number, h: number, dpr: number, settings = DEFAULT_BEAM, position = 0, idle = false, moving = true, paper = true, traces = 1) {
    this.width = w
    this.height = h
    this.settings = settings
    this.showDot = idle ? settings.idleDot : settings.movingDot
    this.focusScale = Math.sqrt(DEFAULT_BEAM.focus / settings.focus)
    if (!this.surface) {
      try {
        this.surface = createBeamGL() ?? undefined
      } catch {
        // Some drivers advertise floating-point targets but cannot link the shaders.
      }
      this.gpu = !!this.surface
      this.surface ??= createBeamCPU()
    }
    // In software cap total bloom work when displaying several probes at once.
    const pixelBudget = this.gpu ? 1_200_000 : Math.max(240_000, 950_000 / traces)
    const scale = Math.min(dpr, 2, Math.sqrt(pixelBudget / (w * h)))
    const sigma = Math.hypot(settings.focus, 1 / (Math.sqrt(12) * scale))
    const seed = Math.floor((position % 1) * 60)
    this.lens = {
      paper,
      sigma,
      dot: Math.max(0.45 / scale, sigma * settings.dotSize),
      intensity: settings.intensity,
      grain: settings.grain,
      shimmer: moving ? settings.shimmer : 0,
      noiseOffset: (seed + 1) * 65537,
      amber: inkColour(PHOSPHORS.amber, paper),
      near: settings.glow * (paper ? 0.46 : 0.88),
      far: settings.glow * (paper ? 0.58 : 1.25),
    }
    if (!this.surface.begin(w, h, scale, this.lens)) {
      this.dispose()
      this.surface = createBeamCPU()
      this.surface.begin(w, h, scale, this.lens)
    }
  }

  /** pitch measures elapsed time in units of the nominal trace speed. */
  line(x: number, y: number, u: number, v: number, pitch: number, light: number, age = 0) {
    if (!this.surface) return
    const distance = Math.hypot(u - x, v - y)
    if (!Number.isFinite(distance)) return
    const dose = light * this.focusScale * (this.uniform ? 1.47 * (pitch + distance) : 2.32 * pitch + 0.48 * Math.sqrt(pitch * distance) + 0.14 * distance)
    const aged = this.settings.amberShift * (1 - Math.exp(-3 * age))
    // Manual V/div can project a single edge millions of pixels off screen.
    // Clip before rasterisation and keep the original dose per unit length.
    const pad = 4 * this.lens.sigma
    let start = 0,
      stop = 1
    if (Math.min(x, u) < -pad || Math.max(x, u) > this.width + pad) {
      if (x === u) return
      const a = (-pad - x) / (u - x),
        b = (this.width + pad - x) / (u - x)
      start = Math.max(start, Math.min(a, b))
      stop = Math.min(stop, Math.max(a, b))
    }
    if (Math.min(y, v) < -pad || Math.max(y, v) > this.height + pad) {
      if (y === v) return
      const a = (-pad - y) / (v - y),
        b = (this.height + pad - y) / (v - y)
      start = Math.max(start, Math.min(a, b))
      stop = Math.min(stop, Math.max(a, b))
    }
    if (stop <= start) return
    this.surface.segment(x + (u - x) * start, y + (v - y) * start, x + (u - x) * stop, y + (v - y) * stop, dose * (stop - start), aged, false)
  }

  spot(x: number, y: number) {
    if (!this.surface || !this.showDot || !this.settings.dotGlow) return
    this.surface.segment(x, y, x, y, 20 * this.lens.dot * this.settings.dotGlow, 0, true)
  }

  expose(ctx: CanvasRenderingContext2D, colour: string, intensity = 1) {
    if (!this.surface) return
    this.lens.intensity = this.settings.intensity * intensity
    this.surface.expose(inkColour(colour, this.lens.paper), ctx)
  }

  finish(ctx: CanvasRenderingContext2D) {
    this.surface?.finish(ctx)
  }

  dispose() {
    this.surface?.dispose()
    this.surface = undefined
    this.gpu = false
  }
}
