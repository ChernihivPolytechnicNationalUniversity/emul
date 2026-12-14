import { composite, type BeamSurface, type Optics } from "./beam-surface"

// Analytic spot adapted from m1el/woscope (vsLine.glsl, fsLine.glsl, MIT,
// see THIRD_PARTY_NOTICES.md) and Neil Thapen's dood.al oscilloscope.
// The bench sends voltage buckets instead of stereo PCM. Use CSS pixels so
// a rectangular sweep and a square XY plot have the same circular spot.
const lineVertex = `#version 300 es
layout(location=0) in vec4 endpoints;
layout(location=1) in float energy;
layout(location=2) in float aged;
flat out float amber;
uniform vec2 viewport;
uniform float sigma;
out vec2 local;
flat out float span;
flat out float power;
void main() {
  vec2 delta = endpoints.zw - endpoints.xy;
  span = length(delta);
  vec2 along = span > 0.0001 ? delta / span : vec2(1., 0.);
  vec2 across = vec2(-along.y, along.x);
  float reach = 4. * sigma;
  local = vec2(gl_VertexID < 2 ? -reach : span + reach, gl_VertexID % 2 == 0 ? -reach : reach);
  vec2 pixel = endpoints.xy + local.x * along + local.y * across;
  gl_Position = vec4((2. * pixel / viewport - 1.) * vec2(1., -1.), 0., 1.);
  power = energy;
  amber = aged;
}`

const lineFragment = `#version 300 es
precision highp float;
uniform float sigma;
uniform vec3 tint;
uniform float intensity;
in vec2 local;
flat in float span;
flat in float power;
flat in float amber;
out vec4 light;

// Approximation of the error function used in woscope's Gaussian integral.
float erf(float v) {
  float a = abs(v);
  float d = 1. + a * (0.278393 + a * (0.230389 + a * (0.000972 + 0.078108 * a)));
  d *= d;
  return sign(v) * (1. - 1. / (d * d));
}
void main() {
  vec2 p = local / sigma;
  float flux;
  if (span < 0.001) {
    flux = exp(-0.5 * dot(p, p)) / (2.506628 * sigma);
  } else {
    // Integrate the moving spot over the interval, not just its end points.
    float a = p.x * 0.70710678;
    float b = (local.x - span) * 0.70710678 / sigma;
    flux = 0.5 * (erf(a) - erf(b)) * exp(-0.5 * p.y * p.y) / span;
  }
  light = vec4(mix(tint,vec3(0.,1.,0.),amber), 1.) * (power * flux * intensity);
}`

const screenVertex = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2(gl_VertexID == 1 ? 2. : 0., gl_VertexID == 2 ? 2. : 0.);
  gl_Position = vec4(uv * 2. - 1., 0., 1.);
}`

const screenFragment = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D source, localBloom, scatter;
uniform vec3 tint, amber;
uniform float intensity;
uniform bool paper;
uniform vec2 weights, textureNoise;
uniform highp uint noiseOffset;
out vec4 pixel;

float noiseAt(highp uint value) {
  highp uint z=(value^(value>>16u))*0x45d9f3bu;
  z=(z^(z>>16u))*0x45d9f3bu;
  return float(z)/2147483648.-1.;
}
vec3 expose(float charge, float halo, vec3 colour) {
  float t = 1. - exp(-intensity * charge);
  float hot = paper ? 0.38*t*t*t*t : 0.065 + 0.935*t*t*t*t;
  vec3 ink = paper ? 1. - colour : colour;
  vec3 core = mix(ink, vec3(1.), hot) * t;
  float h = intensity * halo;
  return core + (1. - core) * ink * (0.72 * h / (0.72 + h));
}
void main() {
  vec2 dose = textureLod(source, uv, 0.).rg;
  vec2 halo = weights.x * texture(localBloom, uv).rg + weights.y * texture(scatter, uv).rg;
  vec3 rgb = expose(dose.r, halo.r, tint);
  rgb += (1. - rgb) * expose(dose.g, halo.g, amber);
  highp uvec2 dims = uvec2(textureSize(source,0));
  highp uint i = uint(gl_FragCoord.x) + (dims.y - 1u - uint(gl_FragCoord.y)) * dims.x;
  float grain = dot(textureNoise,vec2(noiseAt(i),noiseAt(i + noiseOffset)));
  rgb = clamp(rgb * (1. + grain), 0., 1.);
  pixel = vec4(paper ? 1. - rgb : rgb, 1.);
}`

const blur = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D source;
uniform vec2 stepSize;
uniform float lod;
out vec4 value;
void main() {
  vec4 centre = textureLod(source, uv, lod);
  vec4 pair = textureLod(source, uv + 1.2*stepSize, lod)
            + textureLod(source, uv - 1.2*stepSize, lod);
  value = (6.*centre + 5.*pair) / 16.;
}`

function program(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const p = gl.createProgram()!
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(p, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "Beam shader failed")
  return p
}

/** One half-float pair stores fresh and amber light for each exposure. */
export function createBeamGL(): BeamSurface | null {
  const canvas = document.createElement("canvas")
  const context = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false })
  if (!context) return null
  const gl = context
  // Rasterising the full-screen glow in software costs far more than the
  // sparse Canvas path, especially with the dock maximised.
  const info = gl.getExtension("WEBGL_debug_renderer_info")
  const software = info && /swiftshader|llvmpipe|softpipe|software rasterizer/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
  if (software || !gl.getExtension("EXT_color_buffer_float")) {
    gl.getExtension("WEBGL_lose_context")?.loseContext()
    return null
  }

  function make(vertex: string, fragment: string, names: string) {
    const id = program(gl, vertex, fragment)
    const uniforms: Record<string, WebGLUniformLocation> = {}
    for (const name of names.split(" ")) uniforms[name] = gl.getUniformLocation(id, name)!
    return { id, uniforms }
  }
  const lines = make(lineVertex, lineFragment, "viewport sigma tint intensity")
  const filter = make(screenVertex, blur, "source stepSize lod")
  const screen = make(screenVertex, screenFragment, "source localBloom scatter weights textureNoise noiseOffset intensity paper tint amber")
  const fb = gl.createFramebuffer(),
    buffer = gl.createBuffer()
  const F = gl.FRAMEBUFFER,
    T = gl.TEXTURE_2D
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  for (const i of [0, 1, 2]) {
    gl.vertexAttribPointer(i, i === 0 ? 4 : 1, gl.FLOAT, false, 24, [0, 16, 20][i])
    gl.enableVertexAttribArray(i)
    gl.vertexAttribDivisor(i, 1)
  }
  gl.blendFunc(gl.ONE, gl.ONE)
  const fields = Array.from({ length: 5 }, () => ({ tex: gl.createTexture(), w: 0, h: 0 }))
  const [core, nearX, near, farX, far] = fields
  type Field = typeof core
  const data = new Float32Array(6 * 8192)
  let used = 0,
    width = 0,
    height = 0,
    radius = 0,
    dirty = false
  let lens: Optics
  function bind(target: Field, unit = 0) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(T, target.tex)
  }
  function write(target: Field) {
    gl.bindFramebuffer(F, fb)
    gl.framebufferTexture2D(F, gl.COLOR_ATTACHMENT0, T, target.tex, 0)
    gl.viewport(0, 0, target.w, target.h)
  }
  function flush() {
    if (!used) return
    gl.uniform1f(lines.uniforms.sigma, radius)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW, 0, used)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, used / 6)
    used = 0
  }
  function diffuse(src: Field, tmp: Field, out: Field) {
    const u = filter.uniforms
    gl.useProgram(filter.id)
    gl.uniform1i(u.source, 0)
    write(tmp)
    bind(src)
    gl.generateMipmap(T)
    gl.uniform1f(u.lod, Math.max(0, Math.log2(src.w / tmp.w)))
    gl.uniform2f(u.stepSize, 1 / tmp.w, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    write(out)
    bind(tmp)
    gl.uniform1f(u.lod, 0)
    gl.uniform2f(u.stepSize, 0, 1 / out.h)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  function colour(uniform: WebGLUniformLocation, rgb: number) {
    gl.uniform3f(uniform, (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255)
  }
  return {
    begin(w, h, scale, optics) {
      if (gl.isContextLost()) return false
      width = w
      height = h
      lens = optics
      const nw = Math.max(1, Math.round(w * scale)),
        nh = Math.max(1, Math.round(h * scale))
      if (canvas.width !== nw) canvas.width = nw
      if (canvas.height !== nh) canvas.height = nh
      for (const [i, field] of fields.entries()) {
        const divisor = i === 0 ? 1 : Math.max(2, Math.round(scale * 2.7)) * (i <= 2 ? 1 : 4)
        const fw = Math.max(1, Math.round(nw / divisor)),
          fh = Math.max(1, Math.round(nh / divisor))
        if (field.w === fw && field.h === fh) continue
        field.w = fw
        field.h = fh
        bind(field)
        gl.texImage2D(T, 0, gl.RGBA16F, fw, fh, 0, gl.RGBA, gl.HALF_FLOAT, null)
        gl.texParameteri(T, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(T, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, field === core || field === near ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
        write(field)
        if (gl.checkFramebufferStatus(F) !== gl.FRAMEBUFFER_COMPLETE) return false
      }
      return true
    },
    segment(x, y, u, v, power, aged, dot) {
      if (!dirty) {
        write(core)
        gl.clear(gl.COLOR_BUFFER_BIT)
        gl.enable(gl.BLEND)
        gl.useProgram(lines.id)
        gl.uniform2f(lines.uniforms.viewport, width, height)
        gl.uniform3f(lines.uniforms.tint, 1, 0, 0)
        gl.uniform1f(lines.uniforms.intensity, 1)
        dirty = true
      }
      const next = dot ? lens.dot : lens.sigma
      if (radius !== next || used === data.length) flush()
      radius = next
      data[used++] = x
      data[used++] = y
      data[used++] = u
      data[used++] = v
      data[used++] = power
      data[used++] = aged
    },
    expose(rgb, ctx) {
      if (!dirty) return
      flush()
      dirty = false
      gl.disable(gl.BLEND)
      diffuse(core, nearX, near)
      diffuse(near, farX, far)
      gl.bindFramebuffer(F, null)
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.useProgram(screen.id)
      const u = screen.uniforms
      bind(core)
      bind(near, 1)
      bind(far, 2)
      gl.uniform1i(u.source, 0)
      gl.uniform1i(u.localBloom, 1)
      gl.uniform1i(u.scatter, 2)
      gl.uniform1f(u.intensity, lens.intensity)
      gl.uniform1i(u.paper, Number(lens.paper))
      gl.uniform2f(u.weights, lens.near, lens.far)
      gl.uniform2f(u.textureNoise, lens.grain, lens.shimmer)
      gl.uniform1ui(u.noiseOffset, lens.noiseOffset)
      colour(u.tint, rgb)
      colour(u.amber, lens.amber)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      composite(ctx, canvas, lens.paper, width, height)
    },
    finish() {},
    dispose() {
      for (const field of fields) gl.deleteTexture(field.tex)
      for (const shader of [lines, filter, screen]) gl.deleteProgram(shader.id)
      gl.deleteBuffer(buffer)
      gl.deleteFramebuffer(fb)
      gl.getExtension("WEBGL_lose_context")?.loseContext()
    },
  }
}
