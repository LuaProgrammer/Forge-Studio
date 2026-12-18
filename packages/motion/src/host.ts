// What an app plugs into the shared renderer: its clock, whether it is playing, a few of its settings, and the 3D model
// renderer (three.js lives in the app, so this package needs nothing outside packages/). MotionForge sets all of it in
// app/init.ts; another app that draws MotionForge files (ClipForge) sets its own before drawing.
export interface MotionHost {
  /** The time the app's editing happens at (the playhead), in seconds. */
  time(): number;
  /** While playing, motion blur takes fewer samples. */
  playing(): boolean;
  /** Draw gradients through a warp (Preferences in MotionForge); on by default. */
  warpGradients(): boolean;
  /** A 3D model drawn at `size` px; null when it can't be (no renderer plugged in). */
  renderModel(object: any, size: number, look: any): HTMLCanvasElement | null;
}
export const motionHost: MotionHost = { time: () => 0, playing: () => false, warpGradients: () => true, renderModel: () => null };
export function setMotionHost(h: Partial<MotionHost>) { Object.assign(motionHost, h); }
