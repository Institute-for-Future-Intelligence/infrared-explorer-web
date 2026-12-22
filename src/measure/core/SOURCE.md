# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
`infrared-explorer-app/src/lib/`: where the measure points of a thermoprotractor and a heat flow arrow
are and what the arrow makes of their temperatures (`probeShapes.ts`), and the colour-against-temperature
chart's arithmetic (`colorTemp.ts`, over the region mean in `regionSample.ts`), and the virtual sensors
(`virtualSensors.ts`: what each kind is and reads), and the list of every instrument put on the picture
(`instruments.ts`: the four basic ones and the sensors, as a shape, a reading and a conversion each).
Edit them there, then run `npm run sync:lab-core` here. A change made here is lost on the next sync.

- Source commit: `68faf583c1b92d1f791e82e8afed661af25f0c03`
- Source commit date: 2026-12-22T09:22:12-05:00
- Synced on: 2026-12-22T14:22:23.147Z

Files copied:

- `probeShapes.ts`
- `regionSample.ts`
- `colorTemp.ts`
- `pictureRotation.ts`
- `virtualSensors.ts`
- `instruments.ts`

Website-side files that use them (not synced): `src/utils/lineProfile.ts` (a profile line's kind, label
and samples), `src/pages/experimentAnalyzer/profileLine/` (the markers on the frame) and
`src/pages/experimentAnalyzer/charts/colorTempPlot.tsx`; for the virtual sensors,
`src/pages/experimentAnalyzer/sensors/` (the markers on the frame, the library, the Sensor log chart);
for the list of instruments, `src/pages/experimentAnalyzer/instruments/` (a recording's three stores read
as one list). Tests of the copies: `src/measure/virtualSensors.test.ts`, `src/measure/instruments.test.ts`,
and every instrument's readings held to a baseline in `src/measure/instrumentBaseline.test.ts`.
