// Effects that work pixel by pixel, on the graphics card in one pass: turbulent displace, fractal noise, chromatic split,
// color adjust, gradient map and tint. Everything is worked out from the composition's own coordinates and time, so a
// frame looks the same at any zoom, in the sheet and in an export; the noise is hashed from whole numbers, so it also
// looks the same on every computer. With "Seamless loop" the last frame leads back into the first.
import { P } from '../core/model/project';
import { cx, mkCanvas, scratch } from '../core/util';
import { layerBounds, layerWorld } from './geometry';
import { hasTimeFx } from './timefx';

export const GL_FX = ['displace', 'noise', 'chroma', 'adjust', 'gmap', 'tint'];
export const NOISE_MODES = { paint: 'Paint (gray clouds)', shade: 'Shade (darken)', cut: 'Cut out (holes)', dissolve: 'Dissolve' };
export const NOISE_TYPES = { soft: 'Soft (clouds)', ridged: 'Ridged (veins, fire)', billow: 'Billowy (smoke)' };
export const DISPLACE_DEFAULT = { octaves: 2, seed: 1, loop: true };
export const NOISE_DEFAULT = { mode: 'paint', type: 'soft', octaves: 4, seed: 1, loop: true };

const VERT = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`;
const FRAG = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D T;uniform vec2 size;uniform vec4 inv,fwd;uniform vec2 org;uniform float D;
uniform int on;
uniform vec4 dp;uniform vec3 dpT;uniform ivec2 dpO;
uniform vec4 nz,nzB;uniform vec3 nzT;uniform ivec4 nzO;uniform vec4 nzE;
uniform vec2 ch;uniform vec4 adj;uniform vec4 g0,g1,g2;uniform float gA;uniform vec4 ti;
out vec4 o;
uvec3 pcg(uvec3 v){v=v*1664525u+1013904223u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;v^=v>>16u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;return v;}
float gr(ivec3 c,vec3 f,uint s){uvec3 h=pcg(uvec3(c)+uvec3(s*131u,s*977u,s));vec3 g=vec3(h&0xffffu)/32767.5-1.;return dot(g,f);}
float perlin(vec3 p,uint s){ivec3 i=ivec3(floor(p));vec3 f=p-vec3(i),u=f*f*f*(f*(f*6.-15.)+10.);
 float a=mix(mix(mix(gr(i,f,s),gr(i+ivec3(1,0,0),f-vec3(1,0,0),s),u.x),mix(gr(i+ivec3(0,1,0),f-vec3(0,1,0),s),gr(i+ivec3(1,1,0),f-vec3(1,1,0),s),u.x),u.y),
 mix(mix(gr(i+ivec3(0,0,1),f-vec3(0,0,1),s),gr(i+ivec3(1,0,1),f-vec3(1,0,1),s),u.x),mix(gr(i+ivec3(0,1,1),f-vec3(0,1,1),s),gr(i+ivec3(1,1,1),f-vec3(1,1,1),s),u.x),u.y),u.z);
 return a*1.25;}
float fbm(vec2 q,vec3 k,float t,int oc,uint s,int ty){vec3 p=vec3(q-k.xy*t,k.z*t);float a=1.,sum=0.,n=0.;
 for(int i=0;i<oc;i++){float v=perlin(p,s+uint(i)*17u);if(ty==1)v=.72-abs(v)*2.8;else if(ty==2)v=abs(v)*2.8-.72;sum+=v*a;n+=a;a*=.5;p=p*2.03+vec3(11.3,7.7,3.1);}
 return sum/sqrt(n);}
/* looped: the end of the composition fades into what comes before its start */
float field(vec2 q,vec3 k,float t,int oc,uint s,int ty,bool lp){
 if(!lp||(k.x==0.&&k.y==0.&&k.z==0.))return fbm(q,k,t,oc,s,ty);
 float w=clamp(t/D,0.,1.);
 if(w<=0.)return fbm(q,k,t,oc,s,ty);
 return (fbm(q,k,t,oc,s,ty)*(1.-w)+fbm(q,k,t-D,oc,s,ty)*w)/sqrt((1.-w)*(1.-w)+w*w);}
vec4 tx(vec2 p){vec2 u=p/size;if(u.x<0.||u.y<0.||u.x>1.||u.y>1.)return vec4(0);return texture(T,u);}
void main(){
 vec2 px=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y),d=px-org,c=vec2(inv.x*d.x+inv.z*d.y,inv.y*d.x+inv.w*d.y);
 vec2 p=px;
 if((on&1)!=0){vec2 q=c/dp.y;vec2 m=vec2(field(q,dpT,dp.z,dpO.x,uint(dpO.y&255),0,dp.w>.5),field(q+vec2(53.7,91.3),dpT,dp.z,dpO.x,uint(dpO.y&255)+91u,0,dp.w>.5))*dp.x;p+=vec2(fwd.x*m.x+fwd.z*m.y,fwd.y*m.x+fwd.w*m.y);}
 vec4 s=tx(p);
 if((on&4)!=0){vec2 m=vec2(fwd.x*ch.x+fwd.z*ch.y,fwd.y*ch.x+fwd.w*ch.y);vec4 a=tx(p+m),b=tx(p-m);s=vec4(a.r,s.g,b.b,max(s.a,max(a.a,b.a)));}
 float burn=0.;
 if(s.a<=0.){o=vec4(0);return;}
 vec3 col=s.rgb/s.a;float al=s.a;
 if((on&2)!=0){
  float n=clamp((field(c/nz.y,nzT,nzB.x,nzO.z,uint(nzO.w&255)+7u,nzO.y,nzB.y>.5)*nz.z)*.5+.5+nz.w,0.,1.);
  if(nzO.x==0)col=mix(col,vec3(n),nz.x);
  else if(nzO.x==1)col*=mix(1.,n,nz.x);
  else if(nzO.x==2)al*=mix(1.,n,nz.x);
  else{float so=max(.004,nzB.w),th=mix(-so-.001,1.+so+.001,nzB.z);float k=smoothstep(th-so,th+so,n);al*=k;burn=nzB.z<=0.?0.:(1.-smoothstep(th,th+so*2.+.1,n))*nzE.a;}
 }
 if((on&8)!=0){
  float a=adj.x,cs=cos(a),sn=sin(a);
  col=mat3(.213+cs*.787-sn*.213,.213-cs*.213+sn*.143,.213-cs*.213-sn*.787,.715-cs*.715-sn*.715,.715+cs*.285+sn*.140,.715-cs*.715+sn*.715,.072-cs*.072+sn*.928,.072-cs*.072-sn*.283,.072+cs*.928+sn*.072)*col;
  float l=dot(col,vec3(.2126,.7152,.0722));col=mix(vec3(l),col,adj.y);col=(col-.5)*adj.w+.5;col=clamp(col*adj.z,0.,1.);
 }
 if((on&16)!=0){float l=clamp(dot(col,vec3(.2126,.7152,.0722)),0.,1.);vec4 g=l<.5?mix(g0,g1,l*2.):mix(g1,g2,l*2.-1.);col=mix(col,g.rgb,gA);al*=mix(1.,g.a,gA);}
 if((on&32)!=0)col=mix(col,ti.rgb,ti.a);
 if(burn>0.)col=mix(col,nzE.rgb,burn);
 al=clamp(al,0.,1.);o=vec4(clamp(col,0.,1.)*al,al);
}`;

let gl: WebGL2RenderingContext | null = null, canvas: HTMLCanvasElement, program: WebGLProgram | null = null, ready = false, U: Record<string, WebGLUniformLocation | null> = {}, broken = false;
/** Have the shader compiled in the background, so the first effect doesn't wait for it. */
export function warmEffects() {
  if (gl || broken) return;
  canvas = mkCanvas(16, 16);
  gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  if (!gl) { broken = true; return; }
  program = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(program, s); }
  gl.linkProgram(program);
}
function start() {
  if (gl?.isContextLost()) { gl = null; ready = false; }
  if (ready) return true;
  warmEffects();
  if (!gl || broken) return false;
  if (!gl.getProgramParameter(program!, gl.LINK_STATUS)) { console.warn('Graphics effects are off:', gl.getProgramInfoLog(program!)); broken = true; return false; }
  gl.useProgram(program);
  U = {}; for (const n of ['size', 'inv', 'fwd', 'org', 'D', 'on', 'dp', 'dpT', 'dpO', 'nz', 'nzB', 'nzT', 'nzO', 'nzE', 'ch', 'adj', 'g0', 'g1', 'g2', 'gA', 'ti']) U[n] = gl.getUniformLocation(program!, n);
  gl.bindVertexArray(gl.createVertexArray());
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  return ready = true;
}
const rgba = (c, a = c[3]) => [c[0] / 255, c[1] / 255, c[2] / 255, a] as const;

/**
 * The part of the picture (in pixels: x, y, width, height) the layer can reach with its effects, so the noise is only worked
 * out there. Null when that isn't known: everything.
 */
function reach(L, ev, base: DOMMatrix, t: number, W: number, H: number, on: (n: string) => boolean): [number, number, number, number] | null {
  if (hasTimeFx(L) || L.type === 'null' || L.warpOn || L.rep?.on || L.pathFx?.length || L.fillFx?.length || L.strokeFx?.length || L.arrowStart || L.arrowEnd || L.type === 'particles' && L.pt?.emitter === 'layer') return null;
  let b: { x: number; y: number; w: number; h: number }, pad = 4;
  if (L.type === 'particles') {
    const life = Math.max(0.02, ev.ptLife), r = Math.abs(ev.ptSpeed) * life + Math.abs(ev.ptGravity) * life * life / 2 + Math.abs(ev.ptEmit || 0) * 1.5 + Math.max(ev.ptSize, ev.ptSizeEnd) * 1.6 + (L.pt?.wander || 0) * 1.5;
    b = { x: -r, y: -r, w: r * 2, h: r * 2 };
  } else b = layerBounds(L, ev);
  for (const n in ev) if (/^strokeWidth/.test(n)) pad = Math.max(pad, ev[n] * 4);
  const m = base.multiply(layerWorld(L, t, ev)), k = Math.hypot(base.a, base.b), far = (on('displace') ? Math.abs(ev.dpAmt) * 4 : 0) + (on('chroma') ? Math.abs(ev.chAmt) : 0) + (on('halftone') ? (ev.htRadius ?? 8) * 2 : 0);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of [[b.x - pad, b.y - pad], [b.x + b.w + pad, b.y - pad], [b.x - pad, b.y + b.h + pad], [b.x + b.w + pad, b.y + b.h + pad]]) { const q = m.transformPoint(new DOMPoint(x, y)); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
  x0 = Math.max(0, Math.floor(x0 - far * k - 2)); y0 = Math.max(0, Math.floor(y0 - far * k - 2)); x1 = Math.min(W, Math.ceil(x1 + far * k + 2)); y1 = Math.min(H, Math.ceil(y1 + far * k + 2));
  return isFinite(x0 + y0 + x1 + y1) ? [x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0)] : null;
}

/** The layer `A` (in pixels) with its graphics effects. `base`: composition → pixels; `at`: where the layer is in the composition. */
export function glEffects(A: HTMLCanvasElement, L, ev, base: DOMMatrix, t: number, at: [number, number], depth: number, on: (n: string) => boolean): HTMLCanvasElement {
  let bits = 0; GL_FX.forEach((n, i) => { if (on(n)) bits |= [1, 2, 4, 8, 16, 32][i]; });
  if (!bits || !start()) return A;
  const g = gl!, W = A.width, H = A.height;
  if (Math.max(W, H) > g.getParameter(g.MAX_TEXTURE_SIZE)) return A;
  // The canvas only grows: going back and forth between sizes (a mask, the sheet, the view) costs nothing.
  if (canvas.width < W || canvas.height < H) { canvas.width = Math.max(canvas.width, W); canvas.height = Math.max(canvas.height, H); }
  const [rx, ry, rw, rh] = reach(L, ev, base, t, W, H, on) ?? [0, 0, W, H];
  if (!rw || !rh) return A;
  g.viewport(0, 0, W, H); g.enable(g.SCISSOR_TEST); g.scissor(rx, H - ry - rh, rw, rh);
  g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, A);
  const iv = base.inverse(), o = base.transformPoint(new DOMPoint(at[0], at[1])), lt = t - (L.shift || 0), D = Math.max(0.01, P.duration);
  const wrap = (v: number) => ((v % D) + D) % D;
  g.uniform2f(U.size, W, H); g.uniform1i(U.on, bits); g.uniform1f(U.D, D);
  g.uniform4f(U.inv, iv.a, iv.b, iv.c, iv.d); g.uniform4f(U.fwd, base.a, base.b, base.c, base.d); g.uniform2f(U.org, o.x, o.y);
  if (bits & 1) {
    const c = { ...DISPLACE_DEFAULT, ...(L.displace || {}) }, sc = Math.max(0.5, ev.dpScale);
    g.uniform4f(U.dp, ev.dpAmt * 1.6, sc, c.loop ? wrap(lt) : lt, c.loop ? 1 : 0); g.uniform3f(U.dpT, ev.dpDrift[0] / sc, ev.dpDrift[1] / sc, ev.dpSpeed); g.uniform2i(U.dpO, c.octaves, c.seed);
  }
  if (bits & 2) {
    const c = { ...NOISE_DEFAULT, ...(L.noise || {}) }, sc = Math.max(0.5, ev.nzScale);
    g.uniform4f(U.nz, ev.nzAmt / 100, sc, ev.nzContrast / 100 * 1.6, ev.nzBright / 100);
    g.uniform4f(U.nzB, c.loop ? wrap(lt) : lt, c.loop ? 1 : 0, ev.nzLevel / 100, ev.nzSoft / 200);
    g.uniform3f(U.nzT, ev.nzDrift[0] / sc, ev.nzDrift[1] / sc, ev.nzSpeed);
    g.uniform4i(U.nzO, Math.max(0, ['paint', 'shade', 'cut', 'dissolve'].indexOf(c.mode)), Math.max(0, ['soft', 'ridged', 'billow'].indexOf(c.type)), c.octaves, c.seed);
    g.uniform4f(U.nzE, ...rgba(ev.nzEdge));
  }
  if (bits & 4) { const a = ev.chAngle * Math.PI / 180; g.uniform2f(U.ch, Math.cos(a) * ev.chAmt, Math.sin(a) * ev.chAmt); }
  if (bits & 8) g.uniform4f(U.adj, ev.hsHue * Math.PI / 180, 1 + ev.hsSat / 100, 1 + ev.hsBright / 100, 1 + ev.hsContrast / 100);
  if (bits & 16) { g.uniform4f(U.g0, ...rgba(ev.gmLow)); g.uniform4f(U.g1, ...rgba(ev.gmMid)); g.uniform4f(U.g2, ...rgba(ev.gmHigh)); g.uniform1f(U.gA, ev.gmAmt / 100); }
  if (bits & 32) g.uniform4f(U.ti, ...rgba(ev.tiColor, ev.tiAmt / 100));
  g.drawArrays(g.TRIANGLES, 0, 3);
  const R = scratch('glR' + depth, W, H);
  cx(R).drawImage(canvas, rx, canvas.height - H + ry, rw, rh, rx, ry, rw, rh);
  return R;
}
