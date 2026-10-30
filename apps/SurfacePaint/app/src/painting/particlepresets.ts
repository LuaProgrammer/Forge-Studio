// Settings and ready-made presets for the physical particle brush (kept free of imports so the app state can use them).
// ---------------------------------------------------------------- settings and presets
export type EmitMode = 'camera' | 'above' | 'normal' | 'surface';
export type Behave = 'flow' | 'stick' | 'bounce' | 'crawl' | 'grow';
export interface ParticleSettings {
  preset: string;
  // physics
  dt: number; max: number; gravity: 'world' | 'screen'; gx: number; gy: number; gz: number; gStrength: number;
  // emitter
  emit: EmitMode; rate: number; speed: number; distance: number; cone: number; dirRand: number; spread: number; flightLife: number;
  turb: number; turbScale: number; drag: number;
  // receiver
  behave: Behave; life: number; friction: number; windX: number; windY: number; windZ: number; surfTurb: number; fallOff: number;
  sizeStart: number; sizeEnd: number; opStart: number; opEnd: number; sizeRand: number; spacing: number; size: number;
  bounces: number; restitution: number; crawlSpeed: number; jitter: number; zigzag: number; branch: number; branchAngle: number; branchScale: number;
}
export const BASE: ParticleSettings = {
  preset: 'leaks', dt: 1 / 60, max: 2500, gravity: 'world', gx: 0, gy: -1, gz: 0, gStrength: 1.5,
  emit: 'surface', rate: 9, speed: 0.6, distance: 0.15, cone: 8, dirRand: 0.3, spread: 1.4, flightLife: 3, turb: 0, turbScale: 1, drag: 0.1,
  behave: 'flow', life: 3, friction: 0.35, windX: 0, windY: 0, windZ: 0, surfTurb: 0.3, fallOff: 0.75,
  sizeStart: 0.6, sizeEnd: 0.2, opStart: 1, opEnd: 1, sizeRand: 0.45, spacing: 0.35, size: 0.4,
  bounces: 0, restitution: 0.4, crawlSpeed: 0.12, jitter: 12, zigzag: 0, branch: 0, branchAngle: 35, branchScale: 0.75,
};
/** Ready-made physical brushes (the names follow Substance Painter's). */
export const PARTICLE_PRESETS: { id: string; name: string; tip: string; s: Partial<ParticleSettings> }[] = [
  { id: 'leaks', name: 'Leaks', tip: 'Drips running down from the brush: rust streaks, water stains', s: {} },
  { id: 'leaksHeavy', name: 'Leaks heavy', tip: 'Thicker, longer runs', s: { rate: 20, sizeStart: 1.1, sizeEnd: 0.5, life: 5, friction: 0.25, surfTurb: 0.45 } },
  { id: 'rain', name: 'Rain', tip: 'Drops fall from above, hit and run down in thin streaks', s: { emit: 'above', rate: 120, speed: 1.2, distance: 0.35, spread: 2.5, behave: 'flow', life: 1.6, friction: 0.5, sizeStart: 0.45, sizeEnd: 0.2, sizeRand: 0.5, surfTurb: 0.15 } },
  { id: 'stream', name: 'Liquid stream', tip: 'A jet from the camera that splashes and runs', s: { emit: 'camera', rate: 160, speed: 2.5, cone: 3, dirRand: 0.05, behave: 'flow', life: 2.2, friction: 0.2, sizeStart: 0.7, sizeEnd: 0.3 } },
  { id: 'splat', name: 'Splat', tip: 'Big blobs shot from the camera that stick where they land', s: { emit: 'camera', rate: 18, speed: 3, cone: 10, dirRand: 0.2, behave: 'stick', sizeStart: 1.6, sizeRand: 0.6, spacing: 1 } },
  { id: 'splatter', name: 'Splatter', tip: 'Droplets flicked off the surface that land around the brush', s: { emit: 'normal', rate: 90, speed: 0.6, dirRand: 0.9, behave: 'stick', sizeStart: 0.35, sizeRand: 0.8, drag: 0.4 } },
  { id: 'sparks', name: 'Sparks', tip: 'Thrown off, they bounce a few times and burn small marks', s: { emit: 'camera', rate: 90, speed: 2.2, cone: 10, dirRand: 0.15, behave: 'bounce', bounces: 4, restitution: 0.55, gStrength: 1.4, sizeStart: 0.2, sizeEnd: 0.1, sizeRand: 0.4 } },
  { id: 'sand', name: 'Sand storm', tip: 'Fine grit blown sideways: builds up on faces turned to the wind', s: { emit: 'camera', rate: 260, speed: 1.4, cone: 25, dirRand: 0.6, behave: 'stick', sizeStart: 0.12, sizeRand: 0.7, windX: 1.6, gStrength: 0.4, turb: 0.6, turbScale: 3 } },
  { id: 'dust', name: 'Dust', tip: 'Drifts down slowly and settles on surfaces facing up', s: { emit: 'above', rate: 220, speed: 0.1, distance: 0.12, spread: 3, behave: 'stick', sizeStart: 0.16, sizeRand: 0.7, gStrength: 0.8, drag: 2, turb: 0.5, turbScale: 4 } },
  { id: 'puddle', name: 'Puddle', tip: 'Pools that spread where the brush rests', s: { emit: 'surface', rate: 6, spread: 0.6, behave: 'grow', life: 2.5, sizeStart: 0.3, sizeEnd: 2.2, sizeRand: 0.4, opStart: 0.9, opEnd: 0.35 } },
  { id: 'burn', name: 'Burn', tip: 'Scorch spreading outward from the brush', s: { emit: 'surface', rate: 45, spread: 0.4, behave: 'crawl', life: 1.4, crawlSpeed: 0.09, jitter: 40, sizeStart: 1.1, sizeEnd: 0.2, opStart: 0.8, opEnd: 0.1, sizeRand: 0.5, spacing: 0.3 } },
  { id: 'veins', name: 'Veins', tip: 'Thin branching veins crawling over the surface', s: { emit: 'surface', rate: 6, spread: 0.2, behave: 'crawl', life: 3.5, crawlSpeed: 0.08, jitter: 18, branch: 7, branchAngle: 38, branchScale: 0.72, sizeStart: 0.28, sizeEnd: 0.1, spacing: 0.25 } },
  { id: 'electric', name: 'Electric lines', tip: 'Jagged branching lightning', s: { emit: 'surface', rate: 5, spread: 0.1, behave: 'crawl', life: 1.8, crawlSpeed: 0.16, jitter: 4, zigzag: 1, branch: 6, branchAngle: 45, branchScale: 0.65, sizeStart: 0.22, sizeEnd: 0.12, spacing: 0.22 } },
  { id: 'fracture', name: 'Fracture', tip: 'Straight cracks splitting away from the brush', s: { emit: 'surface', rate: 4, spread: 0.05, behave: 'crawl', life: 1.6, crawlSpeed: 0.18, jitter: 3, branch: 4, branchAngle: 30, branchScale: 0.8, sizeStart: 0.25, sizeEnd: 0.06, spacing: 0.2 } },
  { id: 'organic', name: 'Organic spread', tip: 'Curling tendrils, like moss or rot creeping out', s: { emit: 'surface', rate: 10, spread: 0.3, behave: 'crawl', life: 2.6, crawlSpeed: 0.07, jitter: 30, branch: 2.5, branchAngle: 50, branchScale: 0.8, sizeStart: 0.6, sizeEnd: 0.25, sizeRand: 0.5, spacing: 0.3 } },
];
export function presetSettings(id: string): ParticleSettings { const p = PARTICLE_PRESETS.find((x) => x.id === id) || PARTICLE_PRESETS[0]; return { ...BASE, ...p.s, preset: p.id } as ParticleSettings; }
/** Fill in missing fields (old projects / brush presets had the simpler particle settings). */
export function normalizeParticle(P: any): ParticleSettings {
  if (!P.preset) {
    const old = { drip: 'leaks', rain: 'rain', dust: 'dust', splatter: 'splatter', sparks: 'sparks' } as Record<string, string>;
    const keep = { gravity: P.gravity, size: P.size };
    for (const k of Object.keys(P)) delete P[k];
    Object.assign(P, presetSettings(old[P.kind] || 'leaks'), keep.gravity ? { gravity: keep.gravity } : {}, keep.size ? { size: keep.size } : {});
  }
  for (const [k, v] of Object.entries(BASE)) if (P[k] === undefined) P[k] = v;
  return P;
}

