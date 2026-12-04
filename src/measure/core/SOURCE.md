# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
`infrared-explorer-app/src/lib/`: where the measure points of a thermoprotractor and a heat flow arrow
are and what the arrow makes of their temperatures (`probeShapes.ts`), and the colour-against-temperature
chart's arithmetic (`colorTemp.ts`, over the region mean in `regionSample.ts`). Edit them there, then
run `npm run sync:lab-core` here. A change made here is lost on the next sync.

- Source commit: `7a9f5c69610089ff8603556fb425eeb2d1513162`
- Source commit date: 2026-12-03T18:29:19-05:00
- Synced on: 2026-12-04T02:39:47.751Z

Files copied:

- `probeShapes.ts`
- `regionSample.ts`
- `colorTemp.ts`
- `pictureRotation.ts`

Website-side files that use them (not synced): `src/utils/lineProfile.ts` (a profile line's kind, label
and samples), `src/pages/experimentAnalyzer/profileLine/` (the markers on the frame) and
`src/pages/experimentAnalyzer/charts/colorTempPlot.tsx`.
