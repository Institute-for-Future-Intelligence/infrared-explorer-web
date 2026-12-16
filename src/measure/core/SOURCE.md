# Synced copies — do not edit here

The TypeScript files in this folder are **verbatim copies** of files in the app repository,
`infrared-explorer-app/src/lib/`: where the measure points of a thermoprotractor and a heat flow arrow
are and what the arrow makes of their temperatures (`probeShapes.ts`), and the colour-against-temperature
chart's arithmetic (`colorTemp.ts`, over the region mean in `regionSample.ts`), and the virtual sensors
(`virtualSensors.ts`: what each kind is and reads). Edit them there, then
run `npm run sync:lab-core` here. A change made here is lost on the next sync.

- Source commit: `22abb91b390333f275020114bafd77bc813b1700`
- Source commit date: 2026-12-10T13:28:45-05:00
- Synced on: 2026-12-10T18:28:46.775Z

Files copied:

- `probeShapes.ts` (copied by hand again on 2026-12-15, as the app has it at its commit `703480e`:
  T(ρ)'s spokes — `arcSpokes`, `arcRadialMeans`, `arcRadialProfile` — which the app reads the
  chart from; the website's own T(ρ) is `utils/lineProfile.ts` `radialMeanC`)
- `regionSample.ts`
- `colorTemp.ts`
- `pictureRotation.ts`
- `virtualSensors.ts` (copied by hand on 2026-12-15 from app commit `a2528bd`)

Website-side files that use them (not synced): `src/utils/lineProfile.ts` (a profile line's kind, label
and samples), `src/pages/experimentAnalyzer/profileLine/` (the markers on the frame) and
`src/pages/experimentAnalyzer/charts/colorTempPlot.tsx`; for the virtual sensors,
`src/pages/experimentAnalyzer/sensors/` (the markers on the frame, the library, the Sensor log chart).
Tests of the copies: `src/measure/virtualSensors.test.ts`.
