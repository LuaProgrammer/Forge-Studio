// Drawing the sequence on the graphics card (WebGL 2), for Program and for export alike: each visible clip is a textured
// quad placed by its Motion values (position, zoom, rotation, crop) with its opacity, its color effects worked out in the
// same pass (exposure, contrast, saturation, white balance, brightness, sharpen, vignette, mirror), a two-pass blur where
// it has one, and transitions as how two clips are drawn over each other. Nothing comes back to the processor: export
// hands this canvas to the encoder as it is.
import { DEFS, FX, fxVal, val, type Effect } from './clipprops';
import type { Clip } from './edit';

/** How a clip is drawn during a transition. */
export interface Mix { opacity?: number; dim?: [number, number, number, number]; wipe?: number; shiftX?: number; zoom?: number }
export interface Layer { src: TexImageSource; w: number; h: number; clip: Clip | null; t: number; mix?: Mix; /** Over the whole output as it is (not laid out in the sequence's frame). */ whole?: boolean }

const VS = `#version 300 es
in vec2 a; uniform mat3 uM; uniform vec4 uCrop; out vec2 vUv;
void main() { vec2 uv = vec2(mix(uCrop.x, 1.0 - uCrop.z, a.x), mix(uCrop.y, 1.0 - uCrop.w, a.y)); vUv = uv; vec3 p = uM * vec3(uv, 1.0); gl_Position = vec4(p.xy, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uT; uniform vec2 uTexel; uniform vec2 uFlip;
uniform float uOpacity, uExposure, uContrast, uSat, uTemp, uTint, uBright, uSharp, uWipe;
uniform vec3 uVig; uniform vec4 uDim;
void main() {
  if (vUv.x > uWipe) discard;
  vec2 uv = mix(vUv, 1.0 - vUv, uFlip);
  vec4 c = texture(uT, uv);
  if (uSharp > 0.0) {
    vec4 n = texture(uT, uv + vec2(uTexel.x, 0.0)) + texture(uT, uv - vec2(uTexel.x, 0.0)) + texture(uT, uv + vec2(0.0, uTexel.y)) + texture(uT, uv - vec2(0.0, uTexel.y));
    c.rgb = clamp(c.rgb + uSharp * (c.rgb - n.rgb * 0.25), 0.0, c.a);
  }
  vec3 col = c.a > 0.0 ? c.rgb / c.a : c.rgb;
  col *= uExposure;
  col += vec3(uTemp * 0.1 + uTint * 0.05, -uTint * 0.1, -uTemp * 0.1 + uTint * 0.05);
  col = (col - 0.5) * uContrast + 0.5 + uBright;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722)); col = mix(vec3(l), col, uSat);
  if (uVig.x > 0.0) { float d = length((vUv - 0.5) * 1.4142); col *= 1.0 - uVig.x * smoothstep(uVig.y, uVig.y + uVig.z, d); }
  col = mix(clamp(col, 0.0, 1.0), uDim.rgb, uDim.a);
  float a = c.a * uOpacity;
  o = vec4(col * a, a);
}`;
const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o; uniform sampler2D uT; uniform vec2 uStep;
void main() { vec4 s = vec4(0.0); float w = 0.0; for (int i = -6; i <= 6; i++) { float k = exp(-float(i * i) / 18.0); s += texture(uT, vUv + uStep * float(i)) * k; w += k; } o = s / w; }`;

export class Compositor {
  readonly gl: WebGL2RenderingContext;
  private prog: WebGLProgram; private blur: WebGLProgram; private u: Record<string, WebGLUniformLocation | null> = {}; private ub: Record<string, WebGLUniformLocation | null> = {};
  private tex: WebGLTexture[] = []; private fbo: { f: WebGLFramebuffer; t: WebGLTexture; w: number; h: number }[] = [];
  private n = 0;
  W = 1; H = 1;
  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas, preserve = true) {
    const gl = canvas.getContext('webgl2', { alpha: false, premultipliedAlpha: true, preserveDrawingBuffer: preserve, antialias: false, desynchronized: false }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('This PC’s graphics card can’t draw with WebGL 2');
    this.gl = gl;
    const make = (fs: string) => { const p = gl.createProgram()!; for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]] as const) { const sh = gl.createShader(type)!; gl.shaderSource(sh, src); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader'); gl.attachShader(p, sh); } gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); return p; };
    this.prog = make(FS); this.blur = make(BLUR_FS);
    for (const n of ['uM', 'uCrop', 'uT', 'uTexel', 'uFlip', 'uOpacity', 'uExposure', 'uContrast', 'uSat', 'uTemp', 'uTint', 'uBright', 'uSharp', 'uWipe', 'uVig', 'uDim']) this.u[n] = gl.getUniformLocation(this.prog, n);
    for (const n of ['uM', 'uCrop', 'uT', 'uStep']) this.ub[n] = gl.getUniformLocation(this.blur, n);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }
  /** Laying the scene out in another frame (the sequence's) and cutting this one out of it: the vertical copy. The
   *  sequence's frame covers this one, `x` (0…1) says where across it the cut is. Null: the scene is laid out in this frame. */
  private view: { LW: number; LH: number; s: number; ox: number; oy: number } | null = null;
  setView(v: { w: number; h: number; x: number } | null) {
    if (!v) { this.view = null; return; }
    const s = Math.max(this.W / v.w, this.H / v.h);
    this.view = { LW: v.w, LH: v.h, s, ox: Math.max(0, Math.min(1, v.x)) * (v.w * s - this.W), oy: (v.h * s - this.H) / 2 };
  }
  /** The frame things are laid out in, in this canvas's pixels (decoding sizes follow it). */
  layoutSize() { const v = this.view; return v ? { w: v.LW * v.s, h: v.LH * v.s } : { w: this.W, h: this.H }; }
  resize(W: number, H: number) { if (this.canvas.width !== W) this.canvas.width = W; if (this.canvas.height !== H) this.canvas.height = H; this.W = W; this.H = H; }
  /** A new frame: black (or `bg`). */
  begin(bg: [number, number, number] = [0, 0, 0]) {
    const gl = this.gl; this.n = 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.W, this.H);
    gl.clearColor(bg[0], bg[1], bg[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  private upload(src: TexImageSource) {
    const gl = this.gl, t = (this.tex[this.n] ??= this.newTex()); this.n++;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    return t;
  }
  private newTex() { const gl = this.gl, t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; }
  private target(i: number, w: number, h: number) {
    const gl = this.gl; let f = this.fbo[i];
    if (!f || f.w !== w || f.h !== h) {
      if (f) { gl.deleteFramebuffer(f.f); gl.deleteTexture(f.t); }
      const t = this.newTex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fb = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      f = this.fbo[i] = { f: fb, t, w, h };
    }
    return f;
  }
  /** A two-pass blur of a texture `w` × `h`, `r` pixels; the blurred texture comes back. */
  private blurred(t: WebGLTexture, w: number, h: number, r: number) {
    const gl = this.gl, a = this.target(0, w, h), b = this.target(1, w, h), step = r / 6;
    gl.useProgram(this.blur); gl.disable(gl.BLEND);
    gl.uniformMatrix3fv(this.ub.uM, false, [2, 0, 0, 0, 2, 0, -1, -1, 1]); gl.uniform4f(this.ub.uCrop, 0, 0, 0, 0); gl.uniform1i(this.ub.uT, 0);
    for (const [from, to, dx, dy] of [[t, a, step / w, 0], [a.t, b, 0, step / h]] as const) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.f); gl.viewport(0, 0, w, h); gl.bindTexture(gl.TEXTURE_2D, from as WebGLTexture); gl.uniform2f(this.ub.uStep, dx, dy); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.W, this.H); gl.enable(gl.BLEND);
    return b.t;
  }
  /** A clip's picture, placed and colored as its values say at its time. */
  draw(L: Layer) {
    const gl = this.gl, c = L.clip, t = L.t, v = (n: string) => (c ? val(c, n, t) : DEFS[n].def), mix = L.mix ?? {};
    let tex = this.upload(L.src);
    // The effects, in their order; several of a kind add up.
    let exposure = 1, contrast = 1, sat = 1, temp = 0, tint = 0, bright = 0, sharp = 0, blur = 0, vig: [number, number, number] = [0, 0.6, 0.5], flip: [number, number] = [0, 0];
    for (const e of (c?.fx ?? []) as Effect[]) {
      if (!e.on || !FX[e.kind]) continue;
      const f = (n: string) => fxVal(c!, e, n, t);
      if (e.kind === 'color') { exposure *= 2 ** f('exposure'); contrast *= f('contrast'); sat *= f('saturation'); temp += f('temp'); tint += f('tint'); }
      else if (e.kind === 'bc') { bright += f('brightness'); contrast *= f('contrast'); }
      else if (e.kind === 'sharpen') sharp += f('amount');
      else if (e.kind === 'blur') blur = Math.hypot(blur, f('amount'));
      else if (e.kind === 'vignette') vig = [Math.min(1, vig[0] + f('amount')), f('size'), f('soft')];
      else if (e.kind === 'mirror') flip = [f('flipX') > 0.5 ? 1 : 0, f('flipY') > 0.5 ? 1 : 0];
    }
    if (blur > 0.001) tex = this.blurred(tex, L.w, L.h, blur * 0.03 * L.h);
    // Where it goes: fitted into the frame, then zoomed, turned and moved; the crop cuts the picture's own edges.
    // Laid out in the sequence's frame (scaled to this canvas: the same unless this is the vertical copy), then cut out.
    const vw = L.whole ? null : this.view, S = vw?.s ?? 1, W = vw ? vw.LW * S : this.W, H = vw ? vw.LH * S : this.H, OX = vw?.ox ?? 0, OY = vw?.oy ?? 0;
    const k = Math.min(W / L.w, H / L.h) * v('zoom') * (mix.zoom ?? 1), dw = L.w * k, dh = L.h * k;
    const cx = (v('posX') + (mix.shiftX ?? 0)) * W - OX, cy = v('posY') * H - OY, a = (v('rot') * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a);
    // clip ← pixels: x' = x / W * 2 − 1, y' = 1 − y / H * 2; pixels ← picture uv: rotate (u − ½, v − ½)·(dw, dh) about the middle.
    const m00 = cs * dw, m01 = -sn * dh, m10 = sn * dw, m11 = cs * dh, tx = cx - 0.5 * (m00 + m01), ty = cy - 0.5 * (m10 + m11);
    gl.useProgram(this.prog);
    const OW = this.W, OH = this.H;
    gl.uniformMatrix3fv(this.u.uM, false, [(2 * m00) / OW, (-2 * m10) / OH, 0, (2 * m01) / OW, (-2 * m11) / OH, 0, (2 * tx) / OW - 1, 1 - (2 * ty) / OH, 1]);
    gl.uniform4f(this.u.uCrop, v('cropL'), v('cropT'), v('cropR'), v('cropB'));
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(this.u.uT, 0);
    gl.uniform2f(this.u.uTexel, 1 / L.w, 1 / L.h); gl.uniform2f(this.u.uFlip, flip[0], flip[1]);
    gl.uniform1f(this.u.uOpacity, Math.max(0, Math.min(1, (v('opacity') / 100) * (mix.opacity ?? 1))));
    gl.uniform1f(this.u.uExposure, exposure); gl.uniform1f(this.u.uContrast, contrast); gl.uniform1f(this.u.uSat, sat);
    gl.uniform1f(this.u.uTemp, temp); gl.uniform1f(this.u.uTint, tint); gl.uniform1f(this.u.uBright, bright); gl.uniform1f(this.u.uSharp, sharp);
    gl.uniform1f(this.u.uWipe, mix.wipe ?? 2); gl.uniform3f(this.u.uVig, vig[0], vig[1], vig[2]);
    const d = mix.dim ?? [0, 0, 0, 0]; gl.uniform4f(this.u.uDim, d[0], d[1], d[2], d[3]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  /** A picture over the whole frame as it is (titles and captions drawn by the 2D canvas). */
  overlay(src: TexImageSource, w: number, h: number) { this.draw({ src, w, h, clip: null, t: 0, whole: true }); }
  /** One pixel of what was drawn (tests). */
  pixel(x: number, y: number) { const gl = this.gl, d = new Uint8Array(4); gl.readPixels(Math.round(x), this.H - 1 - Math.round(y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, d); return [...d]; }
}
