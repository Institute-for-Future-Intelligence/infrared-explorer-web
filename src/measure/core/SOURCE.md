# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
`infrared-explorer-app/src/lib/`: where the measure points of a thermoprotractor and a heat flow arrow
are and what the arrow makes of their temperatures (`probeShapes.ts`), and the colour-against-temperature
chart's arithmetic (`colorTemp.ts`, over the region mean in `regionSample.ts`). Edit them there, then
run `npm run sync:lab-core` here. A change made here is lost on the next sync.

- Source commit: `6ab82e6b3d00fe6d69783a87261f1b2232335d0c`
- Source commit date: 2026-12-04T13:17:36-05:00
- Synced on: 2026-12-04T18:29:36.596Z

Files copied:

- `probeShapes.ts`
- `regionSample.ts`
- `colorTemp.ts`
- `pictureRotation.ts`

Website-side files that use them (not synced): `src/utils/lineProfile.ts` (a profile line's kind, label
and samples), `src/pages/experimentAnalyzer/profileLine/` (the markers on the frame) and
`src/pages/experimentAnalyzer/charts/colorTempPlot.tsx`.
