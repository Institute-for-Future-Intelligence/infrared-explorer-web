# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
`infrared-explorer-app/src/lib/`: the Process recipe (the app's Adjust panel) — what its sliders and
effects do to a picture (`pictureAdjustParams.ts`, `pictureEffectParams.ts`) and the order they go one
over the other (`adjustCompose.ts`). Edit them there, then run `npm run sync:lab-core` here. A change
made here is lost on the next sync.

- Source commit: `b0972be0e544b52fbb4fdf7ec882454e5f745d23`
- Source commit date: 2026-12-07T15:50:23-05:00
- Synced on: 2026-12-07T20:50:26.681Z

Files copied:

- `pictureAdjustParams.ts`
- `pictureEffectParams.ts`
- `adjustCompose.ts`

Website-side files beside this folder (not synced): `../adjustFrameJob.ts` runs the recipe on CanvasKit
— the app's `pictureAdjust.ts` (its `rasterKit`, `drawOnce`, `adjustShader`) written against
CanvasKit's API over WebGL; `../adjustFrame.ts` hands frames to it in workers; `../doc.ts` reads the
settings an upload carries (the app's `experimentDoc.ts` `PictureAdjustDoc`).
