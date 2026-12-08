# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
`infrared-explorer-app/src/lib/`: the synthesized Blended view's recipe (`msxSynthParams.ts`) — how a
visible frame's lines are laid over the infrared picture, as numbers, as the shaders the app runs, and as
the same arithmetic over plain pixels (`blendPixels`), which is what the website runs. Edit them there,
then run `npm run sync:lab-core` here. A change made here is lost on the next sync.

- Source commit: `89bb6217a8a1c7f782876f5b228a75382d6b81b0`
- Source commit date: 2026-12-07T21:02:30-05:00
- Synced on: 2026-12-08T02:02:43.149Z

Files copied:

- `msxSynthParams.ts`

Website-side files that use them (not synced): `src/utils/msxSynth.ts` (decodes the two frames, reads
their pixels, runs the recipe, encodes the result) and what makes frames with it in workers
(`src/utils/blendedFrameJob.ts`).
