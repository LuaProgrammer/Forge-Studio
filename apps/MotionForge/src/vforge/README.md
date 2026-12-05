# VectorForge code used by MotionForge

`core/` holds files copied unchanged (apart from a header line and type-only imports) from
[VectorForge](https://github.com/LuaProgrammer/VectorForge) `src/core/`, so that a dropped `.vforge` drawing, its
effects and fills, and live corners come out exactly as VectorForge draws them (`src/render/vf-fx.ts` is the bridge). `core/model/store.ts` is MotionForge's own small stand-in
for VectorForge's document store.

To update: copy the same files again from VectorForge and run `npm run typecheck` and `npm test`.
