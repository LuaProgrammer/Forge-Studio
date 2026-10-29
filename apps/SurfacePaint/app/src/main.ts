// SurfacePaint entry point.
import { mountAxisGizmo } from './ui/axisgizmo';
import * as PROC from './engine/procbrush';
import * as SYM from './engine/symmetry';
import { applyWorkspace } from './ui/dock';
import * as THREE from 'three';
import { initRenderer, readRT, renderer, canvasBlob, nativeEncode } from './gl/gpu';
import { switchSet } from './engine/sets';
import * as PathShape from './engine/pathshape';
import * as PP from './engine/particlesim';
import { arcPlace } from './engine/viewport';
import { exportMapCanvas } from './io/export';
import { allocResolution, G } from './engine/core';
import { S } from './engine/state';
import { initViewport } from './engine/viewport';
import { beginStroke, endStroke, live, pathDabs } from './engine/stroke';
import { clearHistory, history, H } from './engine/history';
import { materialFromLibrary, syncLayerTextures } from './engine/layers';
import { api } from './io/api';
import { library, loadLibrary } from './io/library';
import { newProjectFromMesh, startWatcher } from './io/meshio';
import { startAutosave } from './io/project';
import { M } from './engine/model';
import { buildApp } from './ui/app';
import { checkRecovery, newProjectDialog } from './ui/dialogs';
import { TS } from './engine/sets';
import * as Paths from './engine/paths';
import * as Stroke from './engine/stroke';
import * as FX from './engine/fxassets';
import * as FXT from './engine/fxthumbs';
import * as Cmd from './ui/commands';
import * as Bake from './engine/bake';
import * as Proj from './io/project';
import * as MeshIO from './io/meshio';
import * as Viewport from './engine/viewport';
import * as Multi from './engine/multi';
import * as Lmod from './engine/layers';
import { DEC, _dbg as DecDbg } from './engine/decals';
import { _decalScreen } from './engine/decaltool';
import * as Geo from './engine/geomask';
import { meshMaps, modelMesh } from './engine/core';
import { bus, h, nextFrame } from './util';

function fatal(msg: string) {
  document.body.appendChild(h('div.fatal', {}, h('div', {}, h('h1', { text: 'SurfacePaint could not start' }), h('p', { text: msg }))));
}

async function boot() {
  const root = document.getElementById('app')!;
  const canvas = buildApp(root);
  try { initRenderer(canvas); } catch (e: any) { fatal('This browser could not start WebGL 2, which SurfacePaint needs. Use a recent Chrome or Edge with hardware acceleration turned on. (' + e.message + ')'); return; }
  allocResolution(1024);
  initViewport(canvas);
  mountAxisGizmo(canvas.parentElement as HTMLElement);
  await nextFrame();
  try { const inf = await api.info(); if ((inf as any).native) { nativeEncode.on = true; document.documentElement.classList.add('native'); } } catch { /* offline: banner via bus */ }
  await loadLibrary();
  const recovered = await checkRecovery();
  if (!recovered) newProjectDialog({ startup: true });
  startWatcher();
  startAutosave(4);
  window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  (window as any).__sp = { S, library, M, history, H, G: () => G, readRT, R: renderer, C: Cmd, Bake, Proj, MeshIO, meshMaps, TS, Paths, Stroke, Viewport, Multi, Lmod, DEC, DecDbg, decalScreen: _decalScreen, Geo, Dock: { applyWorkspace }, Exp: { exportMapCanvas, canvasBlob, nativeEncode }, Sets: { switchSet }, PathShape, arcPlace, PP, FX, FXT, SYM, PROC, THREE, modelMesh, bus };
}
boot().catch((e) => { console.error(e); fatal(e?.message || String(e)); });
