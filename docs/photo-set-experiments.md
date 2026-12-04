# Photo-set experiments

Status: implemented client-side on 2026-09-09 (with the matching capture-app upload); not yet deployed.
Nothing here needs a rules or index deploy — a photo set uses the recording rules as they stand.

## What a photo set is

The capture app can now upload a GROUP of thermal photos as ONE experiment. Each photo in the app is a
still plus a one-frame thermal bundle (temperatures + the three renders, in the recording contract
layout); a set is several of those sent together, in capture order. On the web a photo set is an
experiment like any other — it has a title, a description, a subject, comments, ratings, a visibility
tier, clones — but the analyzer opens it in a **photo browser** instead of the player: a filmstrip of
the photos to page through, with the same spatial analysis tools (thermometers, line profiles,
isotherms, the scale bar, the Δ view between two photos, the 3D surface,
annotations) working on whichever photo is shown.

## The contract (written by the app, read here)

### Storage — the recording layout, one frame per photo

```
recordings/{recordingId}/data_1.dat, data_1.png, vis_1.jpg, mix_1.jpg   ← photo 1
recordings/{recordingId}/data_2.dat, data_2.png, vis_2.jpg, mix_2.jpg   ← photo 2
…                                                                       ← photo photoCount
```

Exactly the objects a recording puts up, so nothing that reads frames changes: the ImagePlayer's
fetches, `utils/recordingFrame.ts`, thumbnails (`thumbnailURL` is `data_1.png`), `storage.rules`
(create-only, public read), the `recordingOwners` ledger and `beginRecordingUpload` /
`deleteRecording`, `deleteAccount`'s prefix purge (it is keyed by `recordingId`, whatever the
`sourceType`), and clone-by-reference.

### Firestore — `experiments/{expId}`

Same doc as a recording (`ExperimentDoc`, `src/types.ts`), with:

| field | value |
|---|---|
| `sourceType` | `'photos'` (`ExperimentType.Photos`) |
| `recordingId` | the Storage prefix above |
| `photoCount` | number of photos = number of frames (≥ 1) |
| `duration` | **0** — a set has no time axis; nothing should read it for a set |
| `photoCapturedAt` | epoch ms per photo, `0` = unknown; length `photoCount` |
| `photoTitles` | optional caption per photo (`''` = none); present only when some photo has one |
| `palette` + `paletteSource:'app'` | when every photo was baked with the same palette |
| `photoPalettes` | otherwise: the key per photo (`null` = unknown); never together with `palette` |
| `isRaw: true`, `segments: null` | a set is never trimmed |

The create rule is unchanged — it does not look at `sourceType` or `duration`. The app's builder
(`experimentDoc.buildPhotoSetExperimentDoc` in the app repo) mirrors the rule and additionally
refuses arrays that do not line up with `photoCount`.

## What the web does with it

- **`experimentAnalyzer`** routes `'photos'` to `ImagePlayer` (everything not `'video'` goes there).
  Thermometers load from the subcollection, as for a recording.
- **`ImagePlayer`** in photo mode (`isPhotoSet`): `lastFrameIndex = photoCount − 1`, photo *k* is
  frame *k* (no segment mapping), no play loop or scrubber — `PhotoStrip` (prev / next, "Photo k of
  N", the caption, a thumbnail filmstrip) replaces `ControlBar`; ← / → still page. **The frame box is
  the recording frame's box**: the strip is exactly the control bar's height (70px, `.photo-strip` /
  `.control-bar` in `App.css`) and the box's width is pinned to the recording frame's 3:4 (the app's
  120×160 thermal frame) rather than following the shown photo's own shape — a thermal photo fills it
  exactly, a picture of another shape (an imported camera JPEG) is letterboxed on black
  (`object-fit: contain`, `.photo-set` rules). So a set is exactly as wide and tall as a recording, and
  paging through mixed shapes never resizes the column or reflows the workspace. The Clip tool page
  is hidden (nothing to trim); the T(t) chart chip is hidden (no time axis) while T(x) / T(y) / T(r) /
  N(T) stay; annotation windows count photo numbers; the Δ view's reference label says "photo k"; the
  3D surface labels frames by number; the scale bar takes the shown photo's palette from
  `photoPalettes` when the set is mixed.
- **Workspace**: Key moments are left out (they are chapters on a timeline). **AI Report** and **Ask AI**
  both work on a set: they run on the recording AI (`recordingAi/`, since 2026-10-19), which takes a set as
  it takes a recording — see "AI analysis" below. The **Lab Assistant** reads a set the same way since
  2026-11-17 (`read_experiment_data` = the overview the browser computes from the cloud copy, plus
  `run_code`; before that, from 2026-09-22, through `getExperimentData`); it seeks by photo
  number (1-based; the controller's places are 0-based), and refuses key moments and T(t) on a set.
  **Digital Twin** (2026-09-10) opens for a set: the photos are
  taken as several standpoints around ONE building, a vision model writes the building as a small
  three.js scene (its massing, columns, glazing, site) and says where each photo's camera stood; the
  scene runs in a sandboxed frame with a realistic or a simulated-thermal look. Same `twinScene` field
  and rules as a recording's twin, told apart by `kind: 'building'`; see docs/digital-twin-plan.md §17.
- **Cards** (`components/card/card.tsx`) show "N photos" in the corner pill where a clip shows its
  duration; every grid that renders cards passes `sourceType` / `photoCount` through, and the Recent
  page's history snapshots carry `photoCount`.
- **Raw Data** lists photo sets alongside recordings (`useRawExperiments`, the Me hub).
- **Clones** (`cloneExperiment`, `cloneExperimentById`) copy the photo fields by reference like
  `recordingId`, and copy thermometers as they do for a recording.

## AI analysis (2026-09-15)

> **Retired (2026-11-17).** What follows describes the first report engine (`generateLabReport`, its
> photo-axis summary, digest, prompt, figure markers and freshness key), which stopped writing reports on
> 2026-10-19 and was deleted on 2026-11-17 together with `loadThermalAnalysis`, `deepReport.ts`,
> `utils/reportFreshness.ts` and `getExperimentData` (`docs/analyzer-ai-app-flow-plan.md` §11). A set's AI
> Report and Ask AI now run on `recordingAi/`: the browser builds the take from the cloud copy
> (`src/labProjects/cloudTake.ts`, `source: 'photos'`), computes its overview and answers the model's
> `look` / `run_code` calls. Kept here as the record of how the photo axis was reasoned out.

The AI report reads a set on the **photo axis**. Everywhere a recording's summary stamps a time in
seconds, a set's summary stamps the photo's NUMBER — its 1-based place in the viewing order, exactly
what the strip shows as "Photo k of N" — so the whole pipeline that finds a frame "by t" (the shared
`times` axis, `frameGlobal`, `sampleIndex`, the deep tools' nearest-instant lookups, the image attach, the
figure sanitizer, the client's figure rendering) works unchanged, and only what needs a clock is
withheld.

- **Sampling** (`functions/src/photoSet.ts` `planPhotoSamples`, `buildPhotoSetSummary` in index.ts):
  every photo with temperature data (`photoThermal[slot] !== false`), in viewing order, an even spread
  keeping first and last past `REPORT_FRAME_SAMPLES`. No densification (nothing lies between two
  photos). The summary says `medium: 'photos'`, carries an `axis` note, `photoCount` /
  `photosWithThermalData`, and a `photos` catalogue — number, caption, `capturedAt`, `sinceFirstSec`
  (seconds after the earliest shot), `thermal` — so the model knows which photo is which, including the
  picture-only ones it has no numbers for. Per-probe `startTemp` / `endTemp` / `changeC` /
  `secantCPerSec` are null; no AI probes are placed ("where the readings changed most" across separate
  shots is where the camera pointed elsewhere).
- **Digest** (`buildAnalysisDigest({ axis: 'photo' })`): `signal`, `newtonFit`, `peakRate` are null,
  `phases` / `events` empty, `hotspotDrift` null; `maxAt` / `minAt` (which photo), `warmArea` and the
  transect gradients per photo survive. The catalogue's `sinceFirstSec` values are legal times for the
  number verifier — the only real times such a report can cite.
- **Prompt**: `REPORT_PHOTO_SYSTEM_PROMPT` (+ photo vision / deep rules), a separate prompt rather than
  a parametrized clip prompt — nearly every sentence of the clip prompt is about time. Observations go
  photo by photo; no rates or time constants; figure markers are `[figure: photo 2 | caption]` (the
  client regex and the server sanitizer accept both spellings, and the sanitizer rewrites into the axis's
  own). `deepReportTools('photo')` drops `find_events` / `fit_curve` and words every `tSec` as a photo
  number; `sample_frames` decodes a photo by number (`photoAtPlace`: off the end → skipped, never
  clamped).
- **Cache key / freshness**: `analysisInputsHash` and `reportInputsDescriptor` add `photoCount`,
  the normalized `photoOrder` (and, in the hash, `photoThermal`) ONLY for a set — a recording's hash and
  descriptor are byte-identical to before — because a report names photos by place, so a reorder makes
  "photo 2" another photo and the stale banner says so. The client mirror (`utils/reportFreshness.ts`)
  does the same; the parity test covers a set with a broken stored order.
- **Client** (`infoSection/aiReport.tsx`): a photo-axis marker resolves photo k → capture slot
  `photoOrder[k-1]` → frame `slot` / `data_{slot+1}`; captions and the lightbox say "photo k"; the
  annotation overlay is asked for the frame's CAPTURE number (that is what the player hands the layer
  as `currentTime` on a set). A marker on the wrong axis for the experiment renders as an inert pill.
- The same `loadThermalAnalysis` serves Ask AI and `getExperimentData`, but both keep their own
  `sourceType` gates for now: the Q&A prompt and its moments are still written for a clock.

## Not yet

- ~~**Ask AI on a set**~~: done by the move to `recordingAi/` on 2026-10-19 (`aiSupports` admits a
  recording and a photo set alike).
- **T(t) over photos**: same reason — `LinePlot` assumes a uniform frame interval. With per-sample
  times it could plot a time-lapse set; until then the chip is hidden for sets.
- **Classroom submissions** carry `sourceType` but not `photoCount`; a submitted set's card says
  "Photos" without the count.

## Photos without temperature data (2026-09-09, same day)

A set may hold pictures that carry no temperatures — a screenshot-only capture, a chart, a photo
imported from the phone. The doc flags them:

| field | value |
|---|---|
| `photoThermal` | `boolean[]`, one per photo; `false` = picture only. Absent = every photo has data. |

For a picture-only photo *k* only `recordings/{id}/data_k.png` exists — the picture itself, possibly
JPEG bytes under the `.png` name (uploaded with the true content type; the rule allows both) — and
there is no `data_k.dat`, `vis_k.jpg` or `mix_k.jpg`. The app downscales a picture over 3.5 MB to a
1600 px JPEG first, so the object always clears the 5 MB rule.

The player (`ImagePlayer` in photo mode) reads the flags through `hasThermal(index)`: no `.dat` fetch
for the frame, chart sampling skips it, the spotmeter's fetch is refused, and a "No temperature data
for this photo" pill sits over the picture (`.photo-nodata-pill`); the strip caption says "picture
only". Thermometers left on such a photo read 0 — the pill is the explanation for now.

## Reordering the photos (2026-09-11)

The owner drags a thumbnail along the filmstrip to give it a new place (dnd-kit in `photoStrip.tsx`:
mouse after 5 px so a click still shows the photo, a long press on touch so a swipe still scrolls, or
from the keyboard: Space to pick up, ← / → to move, Space to drop, Esc to cancel). Viewers see the
owner's order and cannot drag.

| field | value |
|---|---|
| `photoOrder` | `number[]`, a permutation of `0..photoCount-1`: `photoOrder[p]` is the 0-based capture slot shown at place `p`. Absent = capture order. Written by the web only (`savePhotoOrder`); an ordinary owner-writable field, so no rules change. |

**The photos never move.** Photo *k* stays `data_k.*`, index *k − 1* of every per-photo array, and
frame *k − 1* to the player, so nothing that points at a photo has to follow a reorder: the frame
caches, thermometer readings, annotation windows (stored in capture numbers, so a note stays on its
photo), the twin's `photosSent`. Only what *walks* the set uses the order — the strip, "Photo k of N",
prev / next and ← / →, preloading, the slideshow the 3D surface can play, the 3D surface's timeline, the
Δ view's "photo k" label and the Lab Assistant's seek / playhead. `utils/photoOrder.ts` holds the
mapping (`normalizePhotoOrder` repairs a stored order that is not a permutation — say, written against
another `photoCount` — by dropping strays and appending missed slots); the player's `frameAtPlace` /
`placeOfFrame` are the identity for a recording.

- The set **opens on its first photo in the order**, and the caption's "+m:ss" counts from the set's
  earliest shot rather than from whichever photo is first.
- **The cover follows the first photo**: when the drop changes the first photo and `thumbnailURL` is
  still the old first photo's `data_k.png` (the app writes it as a Storage download URL; older docs hold
  the bare path — both handled), the same write points it at the new first photo's. A cover that is
  anything else is left alone.
- The annotation dialog's "From / To photo #" show and take **places**; they are converted to capture
  numbers on save. Exact for one photo, the whole set, and any unreordered set; a run of photos the
  reorder has scattered cannot be one window of places, so it shows as the places of its two ends and
  is kept as stored when the numbers are left untouched.
- Clones carry `photoOrder` (and the cover as it stands). A failed write reverts the strip and says so.
- Not covered by Ctrl+Z (like the chart settings).

## Uploaded from the website (2026-12-01)

My Recordings › **Upload Thermal Images** takes pictures saved by ANY FLIR camera — radiometric JPEGs,
which carry every pixel's raw sensor reading and the camera's calibration — and puts them up as one photo
set, without the app. Everything is done in the browser; the result is the contract above, so the photo
browser, the thermometers, the charts and the AI take it as they take the app's. No rules or Functions
change: the upload uses the app's own steps (`beginRecordingUpload`, create-only objects, the document
last; `deleteRecording` if it fails on the way).

- **Reading the file** — `src/utils/flirJpeg.ts` (pure): the FLIR APP1 segments → the "FFF" file → the raw
  image (PNG, TIFF or bare uint16s; the byte order is taken from the picture itself, whichever reading of
  it is smooth), the calibration, the visible-light picture and how the two overlap, the palette's name,
  the camera's model and clock. Temperatures by the standard conversion, with the object parameters the
  file carries (emissivity, reflected temperature, distance, humidity). Held to another implementation
  (the Python package `flyr`) over pictures from three cameras — FLIR SC660 640 × 480, FLIR AX8 80 × 60, a
  FLIR ONE 240 × 320: every cell within 0.0001 °C — and to the AX8 picture's own burned-in max / min / avg.
  Not read: other makers' thermal JPEGs (DJI's R-JPEG among them), FLIR's radiometric video (.seq / .csq),
  a visible-light picture stored as bare YCbCr, and EXIF orientation (the thermal picture is taken as the
  file stores it).
- **Onto the grid** — `src/utils/photoGrid.ts`: the site reads a 120 × 160 portrait grid, so a picture is
  fitted to it with its own shape kept, by the nearest cell (as the app's importer resamples). A portrait
  3 : 4 picture fills it. **A landscape picture is turned a quarter clockwise first, and the document says
  which way up it is** (user decision, 2026-12-02 — `photoRotations`, 270 for such a picture; the capture
  app's rule for a capture filed turned, `measure/core/pictureRotation.ts`, and the player stands it back
  up): it then lies in the grid at the grid's full size, a 4 : 3 one filling it. Its card is `thumb.jpg`,
  the first picture standing upright, when that picture is turned. (For a day, 2026-12-01, a landscape
  picture was laid across the middle, not turned: a 4 : 3 one took 120 × 90 cells from row 35 between
  bands of made-up cells. Sets uploaded that day keep that layout and read as before.) A picture of
  another shape still does not fill the grid: the cells beside it hold the
  picture's MEAN temperature — the format has no "nothing here", and the mean leaves the frame's coldest
  and warmest cell inside the picture and its mean the picture's — and are black in the pictures. The doc
  says which cells are the photo:

  | field | value |
  |---|---|
  | `photoGridRects` | one entry a photo: `{ x, y, width, height }` in grid cells, `null` where the photo fills the grid. Absent when every photo does (all the app's do). |

  Only the AI's overview reads it so far (`labProjects/overview.ts`, as `photoAreas`). The player, the
  histogram N(T), the isotherms and the 3D surface still take the bands as cells like any other: a
  thermometer dropped on a band reads the mean, and N(T) has a spike at it.
- **What a frame file cannot hold**: its cells are 16-bit centi-kelvin, so anything above 382.2 °C is
  written as 382.2 °C (the dialog says so for such a picture). And a 640 × 480 camera keeps 120 × 90 of its
  cells: the hottest pixel can fall between them (the sample SC660 picture reads 35.25 °C at full size,
  34.58 °C on the grid).
- **The pictures** — `src/services/thermalImageUpload.ts`: `data_k.png` is painted from the file's
  temperatures AT THEIR OWN SIZE (so the picture keeps the camera's detail) over the grid's coldest to
  warmest (so a colour is the scale bar's), through the camera's palette where the site holds it, else
  iron; 720 × 960. `vis_k.jpg`, where the file has a visible-light picture: the part of it the thermal
  picture covers (the file's Real2IR and offsets), in the same place. No `mix_k.jpg` — Blended is
  synthesized, as for a recording. The doc gets `photoTitles` (the file names), `photoCapturedAt` (the
  camera's clock), `palette` / `photoPalettes`, and `cameraModel` / `emissivity` where the whole set agrees;
  visibility is Link Only.
- **The dialog** — `src/components/uploadThermalImages.tsx`: up to 50 pictures, listed in the order taken
  with size, range and camera; a file that is not one of these is listed with the reason and left out.

Not verified at the time of writing: the upload itself against the live project (it needs a signed-in
browser), and the result opened in the analyzer.
