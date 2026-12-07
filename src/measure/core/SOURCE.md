# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
`infrared-explorer-app/src/lib/`: where the measure points of a thermoprotractor and a heat flow arrow
are and what the arrow makes of their temperatures (`probeShapes.ts`), and the colour-against-temperature
chart's arithmetic (`colorTemp.ts`, over the region mean in `regionSample.ts`). Edit them there, then
run `npm run sync:lab-core` here. A change made here is lost on the next sync.

- Source commit: `b0972be0e544b52fbb4fdf7ec882454e5f745d23`
- Source commit date: 2026-12-07T15:50:23-05:00
- Synced on: 2026-12-07T20:50:26.684Z

Files copied:

- `probeShapes.ts`
- `regionSample.ts`
- `colorTemp.ts`
- `pictureRotation.ts`

Website-side files that use them (not synced): `src/utils/lineProfile.ts` (a profile line's kind, label
and samples), `src/pages/experimentAnalyzer/profileLine/` (the markers on the frame) and
`src/pages/experimentAnalyzer/charts/colorTempPlot.tsx`.
