# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
`infrared-explorer-app/src/lib/`: where the measure points of a thermoprotractor and a heat flow arrow
are and what the arrow makes of their temperatures (`probeShapes.ts`), and the colour-against-temperature
chart's arithmetic (`colorTemp.ts`, over the region mean in `regionSample.ts`), and the virtual sensors
(`virtualSensors.ts`: what each kind is and reads). Edit them there, then
run `npm run sync:lab-core` here. A change made here is lost on the next sync.

- Source commit: `e360f5b35b99ff4fb7adc48575bbb91c25a6ea63`
- Source commit date: 2026-12-16T11:28:03-05:00
- Synced on: 2026-12-16T16:28:06.966Z

Files copied:

- `probeShapes.ts`
- `regionSample.ts`
- `colorTemp.ts`
- `pictureRotation.ts`
- `virtualSensors.ts`

Website-side files that use them (not synced): `src/utils/lineProfile.ts` (a profile line's kind, label
and samples), `src/pages/experimentAnalyzer/profileLine/` (the markers on the frame) and
`src/pages/experimentAnalyzer/charts/colorTempPlot.tsx`; for the virtual sensors,
`src/pages/experimentAnalyzer/sensors/` (the markers on the frame, the library, the Sensor log chart).
Tests of the copies: `src/measure/virtualSensors.test.ts`.
