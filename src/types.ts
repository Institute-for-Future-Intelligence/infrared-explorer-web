import type { GeoPoint, Timestamp } from 'firebase/firestore';
import type { PhotoPictureAdjustDoc, PictureAdjustDoc } from './pictureAdjust/doc';
import type { ArcShape, FlowShape, PathShape } from './measure/core/probeShapes';
import type { VirtualSensor } from './measure/core/virtualSensors';

export interface User {
  displayName: string | null;
  email: string | null;
  avatar: string | null;
  id: string; // legacy Mongo ObjectId (the `mongoId` identity claim), NOT the Firebase auth.uid
}

/** Source/media discriminator for an experiment (decides which player renders it). */
export enum ExperimentType {
  Video = 'video', // videostore/<name>.{mp4,vir,wrk} -> VideoPlayer
  Recording = 'recording', // recordings/<recordingId>/data_N.* -> ImagePlayer
  // A PHOTO SET: several stills the capture app uploaded together as one experiment. Same Storage
  // layout as a recording (photo k is frame k under recordings/<recordingId>/), so every frame reader
  // serves it unchanged; the doc carries photoCount instead of a time axis and the ImagePlayer opens it
  // as a photo browser (a filmstrip, no playback). See docs/photo-set-experiments.md.
  Photos = 'photos',
}

/** Visibility of an experiment in the merged top-level `experiments` collection. */
export enum Visibility {
  Private = 'private',
  Unlisted = 'unlisted',
  Public = 'public',
}

export type Segment = { start: number; end: number };

export enum TemperatureUnit {
  celsius = 'celsius',
  fahrenheit = 'fahrenheit',
}

export enum ExperimentSubjects {
  NA = 'not available',
  Chemistry = 'chemistry',
  Physics = 'physics',
  Biology = 'biology',
}

/**
 * Per-experiment chart display preferences, persisted on the experiment doc (like graphsOptions) so every
 * viewer sees the same chart appearance the owner configured. Hydrated into the store's chart-settings
 * slices when the experiment opens; the owner's edits auto-save. Canonical shape — the store imports these.
 */
export interface LineChartSettings {
  lineWidth: number;
  symbolCount: number;
  symbolSize: number;
  horizontalGrid: boolean;
  verticalGrid: boolean;
  frameStats: boolean; // overlay the whole-frame min/max/mean envelope (dashed) on T(t)
  // The reference (control) thermometer, by Thermometer id. While set, T(t) plots every series as its
  // difference from this probe at the same instant (ΔT) instead of its reading — which cancels what all
  // the probes share: the camera's calibration drift, the room (utils/referenceSeries). A view only; the
  // readings are untouched. `null` / absent → the readings themselves. An id that names no thermometer on
  // the experiment reads as none (so undoing the reference's delete brings the view back with it). Never
  // undefined — chartSettings is persisted whole.
  referenceId?: string | null;
  // With a reference: also take away each series' difference at its first sample, so every curve starts
  // at 0 and a fixed offset between two probes drops out. Absent means off.
  referenceZero?: boolean;
  // With a reference: hold it steady instead of plotting differences from it. T(t) stays in temperatures —
  // the reference a flat line at its mean over the recording, every other series less the reference's
  // departure from that mean (utils/referenceSeries steadyReference). It assumes the reference's own
  // temperature did not change. Takes the place of referenceZero while on. Absent means off.
  referenceSteady?: boolean;
  // Which sensors T(t) plots (its Show menu's three ticks). `thermometers`: each thermometer's reading —
  // absent means on, as it always was. `rulers`: the mean along each thermoruler, straight or folded;
  // `protractors`: the mean along each ring of each thermoprotractor (utils/lineProfile lineMeanC) —
  // absent means off, for either. Optional so legacy docs stay valid.
  thermometers?: boolean;
  rulers?: boolean;
  protractors?: boolean;
}
export interface ScatterChartSettings {
  lineWidth: number;
  errorBars: boolean;
  // Every sampled frame's points, faint, behind the current frame's — the app's playback "Traces". Optional
  // so legacy docs stay valid; absent means off.
  traces?: boolean;
  horizontalGrid: boolean;
  verticalGrid: boolean;
}
export interface ProfileChartSettings {
  lineWidth: number;
  // Every sampled frame's curves, faint, behind the current frame's — the app's playback "Traces". Optional
  // so legacy docs stay valid; absent means off.
  traces?: boolean;
  // The temperature axis spans the whole recording (every sampled frame, fixed through playback) rather
  // than the current frame (user, 2026-12-10: "默认当前帧"). Optional; absent means the current frame.
  wholeRecordingY?: boolean;
  horizontalGrid: boolean;
  verticalGrid: boolean;
}
export interface HistogramChartSettings {
  bins: number; // number of equal-width temperature buckets the frame's pixels are binned into
  // User-set temperature axis range in Celsius (the bins span exactly this range; pixels outside it are left
  // out). `null` / absent → AUTO: the clip's 0.1–99.9th pixel percentiles. Never undefined — chartSettings is persisted whole.
  tMin?: number | null;
  tMax?: number | null;
  horizontalGrid: boolean;
  verticalGrid: boolean;
  // Whose distribution it draws: the id of a thermometer with a measuring area — that area's pixels, with
  // their median and middle 90% marked — or null / absent for the whole frame's (the chart's Show menu;
  // picking Distribution in a thermometer's Reading sets it). A thermometer that is gone, or is at a point
  // again, reads as the whole frame. Never undefined — chartSettings is persisted whole.
  source?: string | null;
}
export interface IsothermSettings {
  // Locked contour temperatures in Celsius, drawn on every frame regardless of that frame's own range —
  // so a fixed-temperature front can be watched as it propagates. `null` (or the whole field absent) means
  // AUTO: levels are re-derived per frame, evenly between that frame's min and max (the default behaviour).
  lockedLevels: number[] | null;
  // How the contour temperatures are shown while isotherms are on: 'legend' (the corner legend box, the
  // default) or 'line' (no legend — each temperature printed directly on its contour). The toolbar button
  // cycles off → legend → line → off; absent means 'legend'.
  labelMode?: 'legend' | 'line';
}
export interface ChartSettings {
  line: LineChartSettings;
  scatter: ScatterChartSettings;
  profile?: ProfileChartSettings; // T(r) line-profile prefs; optional so legacy docs stay valid
  histogram?: HistogramChartSettings; // N(T) distribution prefs; optional so legacy docs stay valid
  isotherm?: IsothermSettings; // locked/auto contour levels; optional so legacy docs stay valid
  // The charts laid over the player instead of sitting in the Charts grid, in the order they were sent
  // there (top to bottom). Kept here so it is saved, copied and reloaded with the rest of the chart setup.
  // Each must also be enabled in graphsOptions; read it through chartsOnPlayer (stores/common).
  onPlayer?: ExperimentGraphOption[];
  // The readings that are charts of their own and are on, by chart key, in the order they were turned on
  // (utils/readingCharts.ts: one chart for each reading that is not a temperature — σ, ΔT, dT/dx, q … —
  // with a curve for every instrument that takes it). They are not graph options: which of them there are
  // depends on what is on the frame. One whose instruments are all gone stays listed and is back with the
  // next that takes the reading. Absent = none.
  readings?: string[];
  // The kinds of instrument a reading's chart does not draw (its Show menu), each as the chart's key and
  // the kind (an InstrumentKind). Absent = every chart draws every kind.
  readingsHidden?: { chart: string; kind: string }[];
  // The time unit every reading counted per time is written per — a thermometer's dT/dt and a sensor's
  // speed (a front's, a tracked spot's), on its label, in its menu and on its chart: a second (absent), a
  // minute or an hour (instruments/rateUnit.ts). The arithmetic reads per second all the same.
  ratePer?: 's' | 'min' | 'h';
  // Which render of each frame the player shows — infrared / visible / blended (the toolbar's view
  // button; app-captured recordings only). Absent = infrared.
  viewMode?: ViewMode;
  // The colour scale's lock (the padlock on the scale bar; utils/scaleLock.ts): the range, in °C, every
  // frame's Infrared picture — and the infrared half of a Blended picture made here — is painted over
  // from its temperatures, instead of each frame's own coldest to warmest. The shape the capture app
  // keeps in a capture's workspace.json. null / absent = unlocked. Never undefined once written —
  // chartSettings is persisted whole.
  scaleLock?: { min: number; max: number } | null;
  // The palette the capture is looked at in (the toolbar's Palette key; utils/palettePick.ts): a
  // paletteData key the Infrared picture — and the infrared half of a Blended picture made here — is
  // painted through from each frame's temperatures, instead of the palette the camera coloured it in
  // (the document's own `palette`, which this never changes). One for a whole photo set. null / absent =
  // as recorded. Never undefined once written — chartSettings is persisted whole.
  palette?: string | null;
}

/**
 * Where the owner left the analyzer, saved on the experiment doc (ExperimentDoc.savedView) so the
 * experiment opens the same way for everyone — the owner on a return visit, a viewer following a link, a
 * copy. It sits beside graphsOptions / chartSettings (which charts and overlays are on, the image view);
 * together they are the whole look of the page. Each part is written on its own (saveView), as the owner
 * moves the playhead or toggles the surface — a non-owner's moves are a sandbox and are never written.
 */
export interface SavedView {
  // The player's frame index the playhead rests on (a recording's player index, a photo set's capture
  // slot, a video's .vir frame) — `null` when the clip was played to its end, so it opens from the start.
  // Absent means the same. Clamped to the clip on open; a copy trimmed to a clip drops it.
  frame?: number | null;
  // The 3D surface: whether it's up, and in which presentation — 'modal' is in place over the frame (the
  // name is from when it was a centred modal; kept so no saved view needs rewriting), 'window' the
  // miniplayer. Absent means closed. `view` is kept while closed too — it's sticky, so a closed miniplayer
  // reopens as one.
  surface3d?: { open: boolean; view: 'modal' | 'window' };
  // The temperature unit the readings, charts and overlays are shown in (the toolbar's °C/°F button).
  // Absent (a doc from before this was saved) → the viewer's own browser choice, as it used to be.
  unit?: TemperatureUnit;
}

// Which panel fills the analyzer's right-hand workspace column (the store's workspaceMode). 'info' is the
// experiment's description + facts (the default view); 'charts' is the live-coupled plots; 'twin' is
// the digital twin (a recording's tabletop scene or a photo set's building; shown to every reader
// once built, owner + staff can build — see WorkspacePanel).
export type WorkspaceMode = 'info' | 'charts' | 'askAI' | 'aiReport' | 'twin';
export const WORKSPACE_MODES: readonly WorkspaceMode[] = ['info', 'charts', 'askAI', 'aiReport', 'twin'];

/**
 * The opening view the owner pinned for visitors — the whole look of the analyzer at the moment they
 * set the thumbnail (ExperimentDoc.presentation): the frame, the 3D surface and unit, which charts and
 * overlays are on, the chart appearance and image view, the workspace tab that was open, and the
 * thermometers, transects, virtual sensors and notes as they stood. A visitor opens the experiment on this, not on the
 * owner's working state — so the owner keeps analysing (moving probes, toggling charts, and all of that keeps auto-saving as the working
 * state, savedView / graphsOptions / chartSettings / the subcollections) without changing what the
 * link shows. The owner themself opens on the working state. The AI report, key moments, description
 * and comments are never part of it — those are content, always shown as they are now. Set and
 * replaced whole by "Set as thumbnail" (saveCustomThumbnail); absent → visitors see the working state.
 */
export interface Presentation {
  // When it was pinned (epoch ms) — shown to the owner, so they can tell the pinned view has aged.
  setAt: number;
  // The player's frame the view opens on (same space as SavedView.frame); null → from the start.
  frame: number | null;
  surface3d?: { open: boolean; view: 'modal' | 'window' };
  unit?: TemperatureUnit;
  graphsOptions: ExperimentGraphOption[];
  chartSettings?: ChartSettings;
  profileLines: ProfileLine[];
  // The virtual sensors as they stood (the experiment's `sensors`, entries of a kind this version does
  // not know included). Absent — pinned before 2026-12-17 — → the experiment's own, as visitors saw them
  // then; an empty list is "none were on the frame".
  sensors?: VirtualSensor[];
  // The same fields the thermometer subcollection keeps — never the frame-dependent `value`.
  thermometers: Omit<Thermometer, 'value'>[];
  annotations: Annotation[];
  // The workspace tab that was open (Info / Charts / …), so the experiment opens on the same one — for
  // the owner too, unlike the rest of this: no working-state tab is saved (WorkspacePanel). Which tab is
  // open, not what it holds: the AI report and the rest of the content are shown as they are now. A tab
  // the reader has no access to (Ask AI signed out, a report since cleared) falls back to Info. Absent
  // (pinned before 2026-12-10) → Info, as every experiment opened then.
  tab?: WorkspaceMode;
}

/**
 * A line-profile transect drawn on the image: endpoints A (x1,y1) and B (x2,y2) in fractional
 * [0,1] image coordinates (the same space thermometers/annotations use). The T(r) chart samples
 * temperature along A→B for the current frame. An experiment can hold several (see
 * Experiment.profileLines); `id` keys each one for drag/delete and pairs its overlay with its chart series.
 */
export interface ProfileLine {
  id: string;
  // Optional user-given name shown at the line's midpoint and as its chart-series label. Empty/absent
  // falls back to the positional default "R1", "R2", … (its index in profileLines). A line added here is
  // named at once and keeps that label when another is deleted (utils/sensorIdentity).
  name?: string;
  // Which of the series colours it draws in, kept for the same reason; absent = its place among the lines.
  colorIndex?: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  // Optional real-world length of the transect in centimetres, set by the user to calibrate the T(r)
  // gradient tool (dT/dx): with it the fitted slope reads in °/cm (a physical gradient, e.g. for Fourier's
  // law); without it the tool falls back to °/pixel. Absent/undefined = uncalibrated. Serialized as null
  // (never undefined) for Firestore, like `name`.
  lengthCm?: number;
  // A thermoprotractor: the line's measure points lie on this arc, not on the segment A→B (the T(θ) chart
  // plots temperature against the angle along it). And a heat flow arrow: they are a lattice inside this
  // ellipse or rectangle, and the plane fitted through their temperatures gives the arrow drawn through
  // it. The same two fields the app keeps on its thermoruler (its ThermorulerProbe.arc / .flow; the
  // geometry is the app's own file, src/measure/core/probeShapes.ts). At most one is set; absent / null =
  // a straight thermoruler. x1,y1 / x2,y2 are kept in step with the shape (an arc's ends A and B; a
  // region's centre and resize handle), so a reader that knows neither still has a line to draw.
  arc?: ArcShape | null;
  flow?: FlowShape | null;
  // A thermoruler that has been FOLDED (Add Point in its menu puts a joint on it): the measure points
  // run along these straight segments, from its end A through each joint to its end B (T(r) plots it with
  // the straight thermorulers, against the position along its whole length). The app's
  // ThermorulerProbe.path. x1,y1 / x2,y2 are its first and last points; absent / null = not folded.
  path?: PathShape | null;
  // The reading its label shows, by the key of its kind's channel (measure/core/instruments.ts
  // INSTRUMENT_SPECS; picked in its menu's Reading, utils/lineReadings.ts): a straight thermoruler's `grad`
  // (dT/dx), a thermoprotractor's `range` / `hot` / `max` / `min`, a heat flow arrow's `grad` / `dir` /
  // `mean` / `q`. Absent = what a line always showed (a thermoruler's and a thermoprotractor's lowest –
  // highest and mean, an arrow's drop). The website's own field: the app's upload does not write it.
  primary?: string;
  // A heat flow arrow's: the thermal conductivity of what it lies on, W/(m·K) (its menu's Settings) — what
  // its conducted heat flux, q = k·|∇T|, is worked out with. Absent = not set: no q.
  k?: number;
}

// ---------------------------------------------------------------------------------------------------
// Digital twin (docs/digital-twin-plan.md).

/** Result of the client-side camera-motion gate (utils/twinStability.ts), which decides what frames a
 *  recording's twin is built from (plan §39). */
export interface TwinStability {
  stable: boolean;
  maxShiftPx: number; // largest drift of a sample from the reference frame, thermal px
  p95ShiftPx: number;
  sampled: number; // how many frames were compared
  referenceIndex: number; // the recording frame judged stillest — the one a still camera's twin is built from
  /** Every sample but the reference, in recording order: its drift from the reference, or null when its
   *  picture could not be aligned with the reference's (nothing in common to align — a different scene). */
  samples: TwinStabilitySample[];
}
export interface TwinStabilitySample {
  index: number; // recording frame, 1-based
  shiftPx: number | null;
}

/** A stretch of recording frames (1-based, inclusive) whose picture differs from the reference frame's. */
export interface FrameRange {
  from: number;
  to: number;
}

/** A recording's twin from before 2026-10-02 (plan §42), as the retired analyzeTwinScene Function stored
 *  it: a list of objects the model named in one frame, which the app laid out as stand-in props. Nothing
 *  draws it any more — the panel only says so and offers to rebuild — so only what that takes is typed;
 *  the record is told from a scene program by having no `kind`. */
export interface TwinLegacySceneRecord {
  kind?: undefined;
  version: number;
  model: string; // concrete model id that produced the list
  modelKey?: string; // the key the owner chose it by (twin/twinModels.ts); absent on records before the choice
  instructions?: string; // the owner's request the analysis was given (plan §20); absent when there was none
  analyzedAt?: Timestamp; // server-set
  recordingIndex?: number; // the frame analysed (recording-frame space, 1-based)
  revisions?: TwinRevision[]; // the owner's notes and the model's revisions (plan §24)
}

// ---- The SCENE twin written as a program (docs/digital-twin-plan.md §17–§18): a photo set's subject, or a
// recording's subject walked around (source 'orbit'). Mirrors the server contract in
// functions/src/twinBuilding.ts — keep in step by hand. `kind` stays 'building' for storage compatibility.

/** Where a photo's camera stood in the scene frame, as the model judged it: the viewer looks from there. */
export interface TwinBuildingView {
  photo: number;
  x: number;
  y: number;
  z: number;
  targetX: number;
  targetY: number;
  targetZ: number;
}

/** What the model decided the photos show — its guess, which a revision may change. It orders the measured
 *  view's inference and, for an interior, drops the ground plane and the sky cut; it no longer decides
 *  whether the simulated view is offered (every kind gets it, docs/digital-twin-plan.md §21). */
export type TwinSubjectKind = 'building' | 'interior' | 'apparatus' | 'vehicle' | 'nature' | 'other';

/** A face of a part in the subject's own frame (front = +z, right = +x, top = +y); 'all' for a body
 *  without distinct faces (a cylinder, a tree), which may instead be traced in three height bands. */
export type TwinFace = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'all' | 'upper' | 'middle' | 'lower';

/** One thing the owner selected in a scene twin's viewer for a note (docs §28): a part as a whole (`mesh`
 *  null), one mesh of it (its index among the part's meshes, as the frame numbers them) and, for a boxy
 *  mesh, one face of it (`face` null: the whole mesh). The frame adds what it knows of the mesh — its
 *  kind, whether it is round, its size and centre in metres, the part's mesh count — so the model can find
 *  it in the program, and a label for people ("walls #2 front face"). Mirrors TwinNoteSelection in
 *  functions/src/twinBuilding.ts. */
export interface TwinSelectionItem {
  part: string;
  mesh: number | null;
  face: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | null;
  kind?: string;
  round?: boolean;
  center?: number[];
  size?: number[];
  meshes?: number;
  label: string;
}

/** The camera-relative facing the tracing model reported alongside the world face (mirror check). */
export type TwinFacing = 'toward' | 'camLeft' | 'camRight' | 'up' | 'down';

/** A named part of the scene program (`api.part(name, kind, description)`), the unit temperatures attach to. */
export interface TwinBuildingPart {
  name: string;
  kind: string; // a TWIN_PART_KINDS entry server-side; 'other' when unknown
  description: string;
}

/** A sharp point of the model (a box corner, a gable apex, a window corner) the landmark call found in a
 *  thermal photo's picture (§18.8): where it is in the model, computed from the program, and where it is
 *  in the picture — the 2D–3D pairs the photo's camera is fitted from. Mirrors functions/src/twinCamera.ts. */
export interface TwinLandmark {
  part: string; // the part the model named (canonical parts[].name when it matches one), ≤ 60 chars
  what: string; // a few words, ≤ 80 chars
  x: number; // model coordinates, metres
  y: number;
  z: number;
  u: number; // position in the picture, fractions (x right, y DOWN)
  v: number;
  inlier: boolean; // the fitted camera agrees with it (false everywhere when there is no camera)
}

/** A thermal photo's camera, fitted from its landmarks (§18.8): a pinhole at `position` whose world
 *  rotation is three.js Euler(pitch, yaw, roll, 'YXZ'), looking along its local −z with +y up, onto the
 *  picture the landmarks were placed on (utils/twinProjection.ts states the projection). Mirrors
 *  functions/src/twinCamera.ts. */
export interface TwinPhotoCamera {
  position: number[]; // [x, y, z] metres — flat: Firestore forbids nested arrays
  yaw: number; // radians
  pitch: number;
  roll: number;
  fovV: number; // vertical field of view, degrees
  aspect: number; // picture width / height
  rms: number; // reprojection RMS of the inliers, fraction of the picture HEIGHT
  inliers: number; // how many landmarks it agrees with
}

/** One thermal photo's part in the measured heat map (§18.6 C2/C4, §18.8). */
export interface TwinThermalPhoto {
  photo: number;
  picture: 'vis' | 'render'; // which picture the surfaces were traced on (registration applies to vis only)
  status: 'ok' | 'model-failed' | 'unreadable' | 'no-frame' | 'aspect' | 'incomplete-frame';
  error?: string;
  registration: { dx: number; dy: number; score?: number; method?: string } | null;
  p02?: number; // the frame's scene span, °C (valid pixels only)
  p98?: number;
  /** The registration of the photo to the model (§18.8), absent on records made before it. `landmarks`
   *  is absent too when the landmark call failed or answered nothing; `camera` is null when the fit was
   *  rejected or there were no landmarks, and `cameraNote` then says why ("only 5 of 15 landmarks
   *  agree", "too few landmarks (3)", "landmark model failed: …"), ≤ 200 chars. */
  landmarks?: TwinLandmark[];
  camera?: TwinPhotoCamera | null;
  cameraNote?: string;
  /** Surfaces the tracer outlined that the statistics could not read (§31.6): 'no-pixels' (too narrow once
   *  the margin is taken off), 'too-few', 'excluded' (mostly unreadable pixels). Absent when all were read,
   *  and on records made before. */
  unread?: { part: string; face: TwinFace; reason: string }[];
}

/** One surface the tracing model outlined in one photo, with the statistics of the thermal pixels inside
 *  its (eroded) quad. `quad` is 8 numbers — 4 corners as fractions of the picture — flat because
 *  Firestore forbids nested arrays. Temperatures in °C. */
export interface TwinThermalSurface {
  part: string; // canonical parts[].name
  kind: string;
  face: TwinFace;
  facing?: TwinFacing;
  photo: number;
  quad: number[];
  n: number;
  median: number;
  p10: number;
  p90: number;
  min: number;
  max: number;
  smallSample?: boolean; // 24 ≤ n < 64
  mixed?: boolean; // p90 − p10 too wide for one surface
  apparent?: boolean; // glass / metal / liquid: reflected, low-emissivity reading
  registered: boolean; // false when no visible→thermal registration could be measured (wider erosion)
  note?: string;
  /** Client-side only, never stored: the surface was read by the viewer frame back through the model
   *  (every thermal pixel a registered photo's camera sees of the (part, face), docs §26) rather than
   *  traced by the model; its face is geometric fact and skips the orientation check. `quad` is empty. */
  sampled?: boolean;
  // Records of 2026-09-11 may also carry `tex` (a face texture, since replaced by projection, §18.8):
  // not part of the contract any more, and ignored.
}

/** The measured heat map of a scene twin: per-photo status, every traced surface, the default scale. */
export interface TwinBuildingThermal {
  photos: TwinThermalPhoto[];
  surfaces: TwinThermalSurface[];
  range: number[]; // [lo, hi] °C
  /** When some of its photos were last traced again (§32), ms, the server's clock; absent until then. */
  tracedAt?: number;
}

/** One round of a twin's revision thread (§19): what the owner
 *  said was wrong with the twin, what the AI model says it changed ('' when it said nothing), and when (ms
 *  since the epoch). */
export interface TwinRevision {
  feedback: string;
  changes: string;
  at: number;
  /** The AI model the note went to (twin/twinModels.ts key, §20); absent on rounds from before the choice. */
  modelKey?: string;
  /** What the note was about, selected in the viewer (§28) — labels like "walls #2 front face"; absent when
   *  the note was about the whole twin. */
  selection?: string[];
  /** How many pictures went with the note (§28); the pictures themselves are not kept. */
  images?: number;
}

/** What the analyzeTwinBuilding Function persists on the experiment doc — in the `twinScene` field, where
 *  a recording's twin from before §42 (TwinLegacySceneRecord) may still sit, told apart by `kind`.
 *  The subject is a small three.js program the sandboxed viewer runs (contract v5+; v6 adds named
 *  parts, any subject and the measured heat map); records from the earlier block-based contract
 *  (version < 5) carry a `scene` instead and are shown as stale. */
export interface TwinBuildingRecord {
  kind: 'building';
  version: number; // TWIN_BUILDING_VERSION server-side
  model: string; // concrete model id that wrote the program
  modelKey?: string; // the key the owner chose it by (twin/twinModels.ts); absent on records before the choice
  /** The key of the model that traced the thermal photos onto the scene (their surfaces and landmarks) —
   *  the model that wrote it, since plan §27; absent on records from before, which GPT-5.6 traced
   *  whichever model wrote the scene. */
  surfaceModelKey?: string;
  /** The owner's request the model was written to (plan §20) — what the subject is, what to leave out —
   *  carried through its revisions; absent when there was none. */
  instructions?: string;
  /** The agent's own account of a build (plan §43.5, §44): the measured objects, the assumptions, the
   *  camera it chose, the last score, the camera-motion check. Its presence says the twin was built by the
   *  agent, which traces no surfaces (the heat map is projected frame by frame instead). */
  agent?: Record<string, unknown>;
  analyzedAt?: Timestamp; // server-set
  source?: 'photos' | 'orbit'; // a photo set, or frames sampled from a walk-around recording (v6)
  framesPicked?: boolean; // with source 'orbit': the owner picked the frames in the player (plan §40)
  photosSent: number[]; // the photo numbers (or recording frame indices) the model saw
  renderable?: boolean;
  reason?: string;
  confidence?: number; // 0..1
  name?: string;
  description?: string;
  subject?: string; // v6: what the subject is, in a sentence
  subjectKind?: TwinSubjectKind; // v6
  parts?: TwinBuildingPart[]; // v6: the parts the program declares
  code?: string; // the body of function (THREE, scene, api); absent on version < 5
  views?: TwinBuildingView[];
  /** v6: null when no photo carried temperatures; otherwise per-photo status plus the traced surfaces. */
  thermal?: TwinBuildingThermal | null;
  blocker: string | null;
  /** The owner's notes and the model's rewrites that led to this model, oldest first (§19); absent on a
   *  model nobody has revised since it was built. */
  revisions?: TwinRevision[];
}

export type TwinRecord = TwinLegacySceneRecord | TwinBuildingRecord;

export const isTwinBuildingRecord = (r: TwinRecord | null | undefined): r is TwinBuildingRecord =>
  !!r && (r as TwinBuildingRecord).kind === 'building';

/**
 * Persistent Firestore shape at `experiments/{expId}` (the merged showcase + user-clip
 * collection). Aggregates (ratingSum/ratingCount/viewCount) are maintained by Functions
 * and are read-only from the client. See docs/telelab-migration.md §4.
 */
export interface ExperimentDoc {
  sourceType: ExperimentType;
  ownerId: string; // mongoId, or 'system' for showcases
  visibility: Visibility;
  // Staff-curated homepage flag. Staff (@intofuture.org) may set it on their OWN experiments from the
  // UI, or it's set in bulk via the Admin SDK (scripts/feature.mjs); rules enforce staff+owner and the
  // featured⇒public invariant, and freeze it against non-staff owner edits. Decoupled from
  // `visibility`: public = shown on the owner's profile page; featured = shown on the site homepage.
  featured?: boolean;

  displayName: string;
  author: string;
  description: string;
  subject: ExperimentSubjects | null;
  duration: number;
  date: string;
  thumbnailURL: string;

  graphsOptions?: ExperimentGraphOption[];
  // Per-experiment chart display prefs (line width / symbols / grids / error bars / frame overlay),
  // owner-authored so all viewers see the same chart appearance. See ChartSettings.
  chartSettings?: ChartSettings;
  // The line-profile transects for the T(r) chart (fractional [0,1] endpoints). Absent/empty until the
  // owner adds one; carried forward on clone like the other spatial analysis fields. See ProfileLine.
  profileLines?: ProfileLine[];
  // The virtual sensors on the frame — a differential thermometer, a gradient ruler, an isotherm area and
  // the rest (measure/core/virtualSensors.ts, the app's own file): normalized positions, each with its
  // kind and what it is set up with. Absent until the owner adds one; written on its own a moment after a
  // change (sensors/sensorLayer.tsx), and carried forward on clone.
  sensors?: VirtualSensor[];
  // Where the owner left the analyzer — the frame the player stopped on, whether the 3D surface was up,
  // the °C/°F unit — so everyone opens the experiment just as the owner last saw it. See SavedView.
  savedView?: SavedView;
  // The opening view pinned for visitors by "Set as thumbnail" — frame, charts, thermometers, notes as they
  // stood then. Visitors open on it instead of the working state above. See Presentation.
  presentation?: Presentation;
  // The unit the capture app recorded in. Not what the analyzer shows readings in — that's savedView.unit.
  thermalUnit: TemperatureUnit;

  // The FLIR palette the baked false-colour frames (data_N.png / mp4) were rendered with — a
  // PALETTE_COLORS key (lowercase: 'iron' | 'rainbow' | 'rainhc' | …). Lets the scale-bar overlay draw the
  // exact colour↔temperature ramp. `paletteSource` records how we know it: 'app' = frozen at record time
  // by the capture app and written on upload (authoritative), 'detected' = inferred client-side from the
  // rendered pixels. There is no human picker — a palette is a fact of the recording, not a preference.
  // ('manual' may survive on a few docs from the removed owner/staff tagger; still honoured on read.)
  // Absent on legacy docs → the bar falls back to an approximate ramp.
  palette?: string;
  paletteSource?: 'app' | 'detected' | 'manual';

  // The phone's attitude when the recording started, written by the capture app from its fused
  // orientation sensor (app-captured recordings only; absent before the app recorded it). Sensor
  // convention: pitchDeg = camera elevation above the horizon (+ = tilted UP), rollDeg = rotation about
  // the optical axis, azimuthDeg = heading 0..360 clockwise from magnetic north. The digital twin's solver
  // reads the tilt from here instead of guessing it from the photo (docs/digital-twin-plan.md §6.2).
  capturePose?: { pitchDeg: number; rollDeg: number; azimuthDeg: number };
  // App recording: what it was captured with, written by the app at upload (infrared-explorer-app
  // src/lib/experimentDoc.ts). cameraModel is the thermal camera's name without its serial number (e.g.
  // "FLIR ONE Edge Pro"); phoneOs is the phone's OS + version ("Android 14", "iOS 17.5"). Each absent
  // when unknown — older uploads carry neither. Shown in the Info tab.
  cameraModel?: string;
  phoneOs?: string;

  createdAt?: Timestamp; // server-set on create/clone; absent on some legacy docs
  updatedAt?: Timestamp; // server-set on every edit (rename/describe/retag/trash/…); absent until first edit
  trash: boolean;
  // Staff takedown (governance): set when a staff member removes the experiment from the whole site.
  // While set, the owner can't restore it (rules) — only a staff Restore clears it. Audit trail rides
  // along. See services/curation.ts.
  trashedByStaff?: boolean;
  takedownReason?: string;
  takedownAt?: Timestamp;
  takedownBy?: string;
  // Hidden after reports (reportStreetView, Admin SDK): rides with trash == true and, like a takedown,
  // holds the owner to trash == true until staff review it (rules).
  hiddenByReports?: boolean;
  isRaw: boolean; // untrimmed source clip (mirrors segments == null for indexable queries)
  segments: Segment[] | null;

  name?: string; // video-only: videostore slug
  recordingId?: string; // recording + photo set: the recordings/<id>/ Storage prefix
  // Photo set only (sourceType 'photos'). photoCount is the number of frames under the prefix
  // (data_1..data_photoCount); `duration` is written as 0 and never read for a set. The arrays are
  // aligned with the photos (index k-1 ↔ frame k): the capture instant of each (epoch ms, 0 =
  // unknown), an optional caption per photo (absent when none has one), and — when the photos were
  // not all baked with the same palette — each photo's palette key (null = unknown); a uniform set
  // writes the ordinary `palette` instead. Written by the capture app (experimentDoc.ts there).
  photoCount?: number;
  photoCapturedAt?: number[];
  photoTitles?: string[];
  photoPalettes?: (string | null)[];
  // Whether photo k carries temperature data (data_k.dat + renders) or is a picture only (data_k.png
  // holds the photo itself — possibly JPEG bytes — and nothing else). Absent = every photo has data
  // (sets uploaded before the flag existed). The browser switches its thermal tools off on a
  // picture-only photo instead of fetching a .dat that is not there.
  photoThermal?: boolean[];
  // The owner's viewing order, set by dragging the filmstrip: photoOrder[p] is the 0-based capture slot
  // shown p-th. Absent = capture order. Written by the web only; anything but a permutation of
  // 0..photoCount-1 is repaired on read (utils/photoOrder.ts). The photos themselves never move —
  // data_k.*, the arrays above, annotation windows and the twin all keep counting in capture order.
  photoOrder?: number[];
  // Which cells of the 120 × 160 grid are the photo, for a photo that does not fill it: a picture of
  // another shape uploaded from the website (a landscape one sits across the middle, 120 × 90 cells from
  // row 35, not turned on its side) — utils/photoGrid.ts. One entry a photo, null where the photo fills
  // the grid; absent when every photo does (all the capture app's do). The cells outside hold the photo's
  // mean temperature and are black in its pictures. Written by the website's own upload
  // (services/thermalImageUpload.ts); read by the AI's overview (labProjects/overview.ts).
  photoGridRects?: ({ x: number; y: number; width: number; height: number } | null)[];
  // The Process settings the capture was uploaded with (the app's Adjust panel: sliders and effects, a
  // set for each view that was processed) — `pictureAdjust` on a recording, `photoPictureAdjust` on a
  // photo set (one entry a photo, in capture order, null where a photo has none). Absent when nothing was
  // processed. Never in the files: the frames in Storage are the capture as made, and the player draws a
  // processed view from them. Written by the capture app; read through pictureAdjust/doc.ts.
  pictureAdjust?: PictureAdjustDoc;
  photoPictureAdjust?: PhotoPictureAdjustDoc;
  // Which way up the capture is: the clockwise turn (90 / 180 / 270) that stands the stored frames
  // upright — `rotation` on a recording, `photoRotations` on a photo set (one entry a photo, in capture
  // order). The frames, the 120×160 temperature grid and every sensor's and note's coordinates are stored
  // as the sensor saw them, whichever way the camera was held; only what shows the picture turns it
  // (measure/core/pictureRotation.ts). Absent = upright as stored. Written by the capture app.
  rotation?: number;
  photoRotations?: number[];
  // Where a recording's visible picture stands against its infrared one, set after the take — in the
  // capture app (Process ▸ Transform ▸ Align) or with the Process panel's Align sliders here
  // (pictureAdjust/align.ts): fractions of the stored picture, x right and y down. The
  // player draws Blended's outlines there (utils/msxSynth VisibleShift); the Visible view is shown as
  // taken, not moved. Absent = as captured. A photo set says it photo by photo: `photoVisibleShifts`, one
  // entry a photo in capture order, null where a photo was not aligned — a photo with one is shown
  // with Blended made here (its stored blend has the outlines where the camera put them).
  visibleShift?: { x: number; y: number };
  photoVisibleShifts?: ({ x: number; y: number } | null)[];
  // The cloud copy of a photo that belongs to an AI experiment (a lab project), sent up by the capture
  // app because that experiment is on the cloud — not an upload its owner asked for. It is the
  // experiment's alone: the owner's lists (My Recordings, their own profile, the capture picker, the
  // assistant's list_my_experiments, the account's recording count) leave it out — see inLibrary in
  // hooks/useExperimentLists.ts — while the experiment's page still reads it by id. Only recordings are
  // saved to My Recordings (user decision, 2026-11-11). Written by the capture app (experimentDoc.ts
  // there) and, for a copy an older app made, by labProjectEdit. Absent on everything else.
  projectPhoto?: boolean;
  // Recording only (sourceType 'recording'), written by the capture app — see docs/time-lapse-experiments.md.
  // `timelapse` present (intervalSec > 0) means the take was a TIME-LAPSE: frame N (1-based; player index
  // N-1) was taken at (N-1) × intervalSec seconds of RECORDING time (pauses are already excluded from that
  // grid, so the axis is uniform). Playback still paces at FPS — a sped-up film; only the time axis
  // changes. plannedSec is informational; pausedSec is the total the take stood still, and `pauses`
  // (uploads since 2026-11) lists each pause as real seconds since startedAt (startSec < endSec, in
  // order) — with it the capture-time clock dates a frame after a pause exactly (utils/frameTime
  // frameCaptureTimeMs); with pausedSec alone it is approximate.
  timelapse?: {
    intervalSec: number;
    plannedSec?: number;
    pausedSec?: number;
    pauses?: { startSec: number; endSec: number }[];
  };
  // Number of frames uploaded (data_1 … data_frameCount). Present on time-lapse docs (and may appear on
  // ordinary recordings); absent → derived as duration × FPS (utils/frameTime lastFrameIndexOf). `duration`
  // is ALWAYS seconds of recording time — for a time-lapse the real span, round((frameCount − 1) ×
  // intervalSec), at least 1; for an ordinary recording frames / FPS as before — so when both are present
  // neither is derived from the other.
  frameCount?: number;
  // Epoch ms when the take started. A time-lapse's capture-time clock counts from it, and the owner's cards
  // date the experiment by it (utils/captureTime). Every app recording writes it since 2026-10 (a time-lapse
  // always did); older ordinary recordings lack it.
  startedAt?: number;
  // False when the app never got to close the take: it was still recording when the app went away (killed,
  // crashed), so what was uploaded is its last checkpoint — the app's bundle meta `complete: false`. A take
  // the user stops before its planned end is closed like any other and carries nothing. Still fully
  // playable. The website only carries it (a copy keeps it) and shows nothing for it: the Info tab's
  // "Incomplete" flag was removed on 2026-12-08 (user decision — nobody reading the page needs it).
  complete?: boolean;
  // Recording only, written by the capture app since 2026-11 — docs/time-lapse-experiments.md "Camera-timed
  // recordings". `timing: 'camera'` marks a CAMERA-TIMED take: every frame the camera delivered (about 8.3
  // a second, unevenly spaced), each with its own capture time in recordings/<id>/frame-index.bin
  // (utils/frameIndex.ts) and no data_N.png — its infrared picture is painted from data_N.dat through
  // `palette` (utils/thermalPaint.ts). Such a doc always carries `frameCount`; `fps` is the take's MEAN
  // frame rate (the pace until frame-index.bin is read) and `duration` its real whole seconds. Never together
  // with `timelapse`. Absent on every other recording.
  timing?: 'camera';
  fps?: number;
  // What a reader must understand to read this experiment's frames beyond the base contract — names a
  // build from before them does not know (the app repository's src/lib/compat.ts and docs/DECISIONS.md "A
  // build that cannot read something says so"). An app that does not know every name offers its update
  // instead of opening the recording. Written by the capture app; absent on every document so far. The
  // website only carries it: a copy or a clip shares the source's frames, so it must say the same.
  requires?: string[];
  // Set to the source experiment's id when this doc was made by cloning (Save to My Experiments /
  // Save clip / classroom copy). Absent on a genuine original recording. Tells an original capture from a
  // copy, since isRaw alone can't tell an original recording from an untrimmed copy.
  clonedFrom?: string;
  // video-only: set on a clone that was saved with edited thermometers. They then live in the
  // thermometers subcollection and are loaded from there, instead of re-derived from the .wrk preset.
  customThermometers?: boolean;

  // AI lab report (Markdown), written by the analyzer's AI (recordingAi's write_report; owner only) and,
  // before 2026-10-19, by the report engine retired on 2026-11-17.
  aiReport?: string;
  aiReportAt?: Timestamp;
  aiReportModel?: QaModel | RetiredModelKey; // which model produced the saved report (for the UI badge)
  // The owner's optional notes for that generation (focus/length requests, or setup context the numbers
  // can't show). Kept with the report so a steered report is never displayed as an unguided one.
  aiReportInstructions?: string | null;
  // (A report the retired engine wrote also left aiReportInputsHash, aiReportInputs, aiReportVerified,
  // aiReportVision and aiReportSampling on the document. Nothing reads them; clearLabReport removes them.)
  // The report's own document (labReports/{id}): the pictures the report embeds. Function-written; absent
  // on reports from before 2026-10-06.
  labReportId?: string;

  // Owner-marked chapters (index + time + label only; no image — see KeyMoment). Owner-written client-side.
  keyMoments?: StoredKeyMoment[];

  // The digital twin — a TwinBuildingRecord (analyzeTwinBuilding), or a recording's twin from before
  // plan §42 (TwinLegacySceneRecord), told apart by `kind` — written ONLY by Functions (barred from
  // client writes like the aiReport* fields — it is shown to every viewer as machine-derived). See
  // docs/digital-twin-plan.md.
  twinScene?: TwinRecord;

  // Function-maintained aggregates (client read-only).
  ratingSum: number;
  ratingCount: number;
  viewCount: number;
  commentCount: number;
}

// ── Street View (geo-tagged thermal panoramas) ──────────────────────────────
// Read-only on the web: the map browses public `streetviews` docs and a viewer
// opens one. Capture/upload stays in the mobile app. See docs/street-view-web-plan.md.

/** A neighbouring street view the panorama can jump to (legacy `neighbors`). */
export interface StreetViewNeighbor {
  azimuthDeg: number; // bearing TO the neighbour, degrees
  svId: string; // the neighbour's `streetviews` document id
}

/** One shot of an app-uploaded street view (the app's buildStreetViewDoc shape). */
export interface StreetViewShot {
  index: number;
  azimuthDeg: number;
  pitchDeg: number;
}

/**
 * Persistent Firestore shape at `streetviews/{svId}` — a geo-tagged thermal panorama.
 * Two producers write it: (A) the legacy seed (scripts/seedStreetViews.mjs, ownerId
 * 'system', legacy:true, top-level azimuthDeg[]/pitchDeg[]/neighbors + virUrl; later
 * stamped streamUrl/videoDurationSec by streamAll.mjs's all-intra re-encode), and (B)
 * the mobile app (per-shot shots[] + data_N.* frames under streetviews/{svId}/).
 * Aggregates are 0 on create and maintained server-side. toStreetView() flattens both.
 */
export interface StreetViewDoc {
  sourceType: 'single' | 'pano';
  ownerId: string; // mongoId, or 'system' for the legacy seed
  visibility: Visibility;
  location: GeoPoint;
  geohash: string; // geofire precision-9; for future viewport queries
  displayName: string;
  author: string;
  description?: string;
  thermalUnit?: string;
  palette?: string; // FLIR palette key the baked frames were rendered with ('inferno' on the seed)

  // (A) legacy: per-frame orientation as top-level arrays + neighbour graph + source clip
  azimuthDeg?: number[];
  pitchDeg?: number[];
  frameCount?: number;
  neighbors?: StreetViewNeighbor[];
  virUrl?: string;
  // stamped by streamAll.mjs: a browser-seekable all-intra mp4 + its CONTENT duration
  // (pre-tail-pad) that frame→seek-time maps against. Absent until the re-encode runs.
  streamUrl?: string;
  videoDurationSec?: number;
  // stamped by stitchAll.mjs: a wide equirectangular panorama baked from the per-frame
  // azimuth (0°=North at x=0, full 360°), for the drag-to-pan wide-FOV viewer. Absent
  // until the stitch runs; the viewer then prefers it over the frame-seek video.
  panoUrl?: string;
  panoSpanDeg?: number; // angular width the pano covers (360 for a full sweep)
  // Temperature panorama (stitchAll.mjs, aligned to panoUrl): a lossless PNG with
  // centi-kelvin in the R/G bytes (°C = (R*256+G)/100 − 273.15), A=0 for gaps. Powers
  // the viewer's probe / scale / histogram / isotherm tools. tMin/tMax are °C.
  panoTempUrl?: string;
  panoTempW?: number;
  panoTempH?: number;
  tMin?: number;
  tMax?: number;

  // (B) app-native: per-shot orientation (frames are data_N.dat/.png in Storage)
  shots?: StreetViewShot[];

  legacy?: boolean;
  date?: Timestamp;
  createdAt?: Timestamp;
  trash: boolean;
  ratingSum: number;
  ratingCount: number;
  viewCount: number;
  commentCount: number;
}

/**
 * Normalised street view the web map + viewer consume — the two producer shapes
 * flattened by toStreetView() (utils/streetView.ts). Mirrors the app's StreetViewMarker
 * (lib/streetViewBrowse.ts). `azimuthDeg`/`pitchDeg`/`neighbors` are empty until the full
 * doc is hydrated on marker click; the map only needs lat/lng/title.
 */
/** The views a baked upload can be looked at in (the app's PlaybackMode names). */
export type StreetViewTrack = 'blended' | 'ir' | 'visible';

export interface StreetView {
  svId: string;
  // Governance fields, needed wherever a panorama can be acted on: ownerId is what a block
  // list and a suspension are keyed by ('system' for the seeded map, which is ours, not UGC),
  // and trash/hiddenByReports are how the staff tools tell "the owner put it away" apart from
  // "a report took it down". The map query never returns a hidden doc; the ?sv= deep link and
  // the admin queue do.
  ownerId: string;
  visibility: Visibility;
  trash: boolean;
  hiddenByReports: boolean;
  lat: number;
  lng: number;
  title: string;
  author: string;
  sourceType: 'single' | 'pano';
  frameCount: number;
  palette?: string;
  thermalUnit?: string;
  azimuthDeg: number[];
  pitchDeg: number[];
  neighbors: StreetViewNeighbor[];
  capturedAt?: number; // epoch ms, from the doc's createdAt (shown in the readout)
  virUrl?: string;
  streamUrl?: string;
  videoDurationSec?: number;
  // An upload's bake (functions/src/streetViewBake.ts): one all-intra stream per view the
  // capture carried. streamUrl is the default of these (streamView says which); the viewer's
  // ⋮ menu switches between the rest. Absent on the seeded map and on an unbaked upload.
  streamView?: StreetViewTrack;
  streamMixUrl?: string;
  streamIrUrl?: string;
  streamVisUrl?: string;
  panoUrl?: string; // wide 360° panorama (stitchAll.mjs); preferred by the viewer
  panoSpanDeg?: number;
  panoTempUrl?: string; // aligned temperature panorama (PNG-RG centi-kelvin) for the thermal tools
  panoTempW?: number;
  panoTempH?: number;
  tMin?: number; // global °C range of the temp pano (for the scale bar)
  tMax?: number;
}

/**
 * Hydrated client-side experiment: the persisted doc plus view fields assembled at fetch
 * time (thermometer/comment ids, playback position). New doc fields are optional here so
 * the legacy showcase/JSON construction paths keep compiling until the Phase 1 path
 * migration populates them.
 */
export interface Experiment {
  recordingId?: string;
  segments: { start: number; end: number }[];

  name: string; // file slug (the old MP4-based experiment needs this)
  displayName: string; // the title
  author: string;
  description: string;
  viewCount?: number;
  disallowCopy?: boolean;
  subject: ExperimentSubjects | null;
  duration: number;
  currentPercent?: number; // last viewed frame of a recorded MP4 experiment (in percentage)
  currentFrameNumber?: number;
  currentFrameNumberInJoinedSegments?: number;
  date: string;
  thumbnailURL: string;

  readonly id: string;

  graphsOptions?: ExperimentGraphOption[];
  chartSettings?: ChartSettings; // per-experiment chart display prefs; see ExperimentDoc.chartSettings
  profileLines?: ProfileLine[]; // T(r) transects (fractional endpoints); see ExperimentDoc.profileLines
  sensors?: VirtualSensor[]; // the virtual sensors on the frame; see ExperimentDoc.sensors
  savedView?: SavedView; // where the owner left the analyzer; see ExperimentDoc.savedView
  presentation?: Presentation; // the opening view pinned for visitors; see ExperimentDoc.presentation
  thermometersId: string[];
  commentsId?: string[];
  timeStamp?: string;

  // Merged-collection fields (optional during migration; populated from ExperimentDoc).
  sourceType?: ExperimentType;
  ownerId?: string;
  visibility?: Visibility;
  featured?: boolean; // shown on the site homepage; staff-settable on their own experiments (see ExperimentDoc.featured)
  customThermometers?: boolean; // video-only: thermometers persisted in the subcollection (see ExperimentDoc)
  thermalUnit?: TemperatureUnit;
  palette?: string; // FLIR palette key of the baked frames; see ExperimentDoc.palette
  paletteSource?: 'app' | 'detected' | 'manual';
  capturePose?: { pitchDeg: number; rollDeg: number; azimuthDeg: number }; // phone attitude at record start; see ExperimentDoc.capturePose
  cameraModel?: string; // capture setup; see ExperimentDoc.cameraModel
  phoneOs?: string; // capture setup; see ExperimentDoc.phoneOs
  photoCount?: number; // photo set: number of photos (frames); see ExperimentDoc.photoCount
  photoCapturedAt?: number[]; // photo set: capture instant per photo; see ExperimentDoc.photoCapturedAt
  photoTitles?: string[]; // photo set: caption per photo; see ExperimentDoc.photoTitles
  photoPalettes?: (string | null)[]; // photo set: palette per photo when not uniform; see ExperimentDoc.photoPalettes
  photoThermal?: boolean[]; // photo set: which photos carry temperature data; see ExperimentDoc.photoThermal
  photoOrder?: number[]; // photo set: the owner's viewing order; see ExperimentDoc.photoOrder
  photoGridRects?: ({ x: number; y: number; width: number; height: number } | null)[]; // photo set: the cells a photo fills; see ExperimentDoc.photoGridRects
  pictureAdjust?: PictureAdjustDoc; // recording: the Process settings it was uploaded with; see ExperimentDoc.pictureAdjust
  photoPictureAdjust?: PhotoPictureAdjustDoc; // photo set: the same, a photo each; see ExperimentDoc.pictureAdjust
  rotation?: number; // recording: which way up it is; see ExperimentDoc.rotation
  photoRotations?: number[]; // photo set: the same, a photo each; see ExperimentDoc.rotation
  visibleShift?: { x: number; y: number }; // recording: where its visible picture stands; see ExperimentDoc.visibleShift
  photoVisibleShifts?: ({ x: number; y: number } | null)[]; // photo set: the same, a photo each; see ExperimentDoc.visibleShift
  timelapse?: {
    intervalSec: number;
    plannedSec?: number;
    pausedSec?: number;
    pauses?: { startSec: number; endSec: number }[];
  }; // time-lapse recording: seconds between frames (+ its pauses); see ExperimentDoc.timelapse
  frameCount?: number; // frames uploaded; absent → duration × FPS; see ExperimentDoc.frameCount
  startedAt?: number; // epoch ms the take started; see ExperimentDoc.startedAt
  complete?: boolean; // false = ended before its planned end (display only); see ExperimentDoc.complete
  timing?: 'camera'; // a camera-timed recording (frame-index.bin, no data_N.png); see ExperimentDoc.timing
  fps?: number; // a camera-timed take's mean frame rate; see ExperimentDoc.timing
  requires?: string[]; // what a reader must understand to read the frames; see ExperimentDoc.requires
  trash?: boolean;
  isRaw?: boolean;
  clonedFrom?: string; // id of the source experiment this was cloned from; see ExperimentDoc.clonedFrom
  ratingSum?: number;
  ratingCount?: number;
  commentCount?: number;
  aiReport?: string; // AI-generated lab report (Markdown); see ExperimentDoc.aiReport
  aiReportModel?: QaModel | RetiredModelKey; // model that produced aiReport; see ExperimentDoc.aiReportModel
  aiReportInstructions?: string | null; // owner's notes for that run; see ExperimentDoc.aiReportInstructions
  labReportId?: string; // the report's own document; see ExperimentDoc.labReportId
  aiReportAt?: Timestamp; // when the saved report was generated; see ExperimentDoc.aiReportAt
  keyMoments?: StoredKeyMoment[]; // owner-marked chapters; see ExperimentDoc.keyMoments
  twinScene?: TwinRecord; // digital twin; see ExperimentDoc.twinScene
  createdAt?: Timestamp; // rides along from ExperimentDoc; see its definition
  updatedAt?: Timestamp; // rides along from ExperimentDoc; server-set on every edit
}

export enum MeasuringAreaType {
  Point = 'point',
  Rectangle = 'rectangle',
  Ellipse = 'ellipse',
}

export interface Thermometer {
  id: string;
  // Optional user-given name shown on the image overlay and as the line-chart series label.
  // Empty/absent falls back to the positional default "T1", "T2", … (its index in thermometersId).
  // A thermometer added here is named at once — the T-number is kept as its name, so it does not change
  // when another is deleted (utils/sensorIdentity).
  name?: string;
  // Which of the series colours (and marker shapes) it draws in, kept for the same reason. Absent (an
  // older recording, one from the app) = its place in the list; read it through utils/constants seriesColor.
  colorIndex?: number;
  x: number;
  y: number;
  value: number;
  unit: TemperatureUnit;
  // Optional measuring area: the reading becomes the average over the area (default: a point).
  measuringAreaType?: MeasuringAreaType;
  measuringAreaWidth?: number; // fractional [0,1]
  measuringAreaHeight?: number; // fractional [0,1]
  // A measuring area that is a ring: an ellipse (`measuringAreaType` says so) with a hole of its own shape
  // in its middle — this, as a part of the outline each way (0.1 … 0.9, the core's ringInner) — of which
  // the band between the two is read. Absent on every other area: a reader that knows no ring (an app or
  // a page from before 2026-12-23) has the ellipse the ring is the rim of. Ask utils/thermometerSpot.ts
  // `isRing`, never the field.
  measuringAreaInner?: number;
  // Which of its readings it shows beyond its temperature (measure/core/instruments.ts ThermometerPicks):
  // `primary` the one on its label, `log` those the time chart draws — how fast it changes (dT/dt) and,
  // over a measuring area, how uneven the area is (σ) and its hottest and coldest points. Both absent =
  // its temperature alone, as every thermometer was before 2026-12-18 and as the app shows any of them.
  // Read them through instruments/thermometerReadings.ts, never straight off these fields.
  primary?: string;
  log?: string[];
  // True when the Lab Assistant placed this probe (its add_thermometer tool). Displayed distinctly, so a
  // machine-chosen position is never mistaken for a decision the student made — the placement IS part of
  // the experiment, and its provenance should be as visible as the reading.
  aiPlaced?: boolean;
}

export interface Annotation {
  id: string;
  x: number; // [0,1] fractional position of the anchor (subject) on the image
  y: number; // [0,1]
  dx?: number; // [-1,1] note offset from the anchor (fraction of width); default 0
  dy?: number; // [-1,1] note offset from the anchor (fraction of height); default 0
  note: string;
  // Optional playback window in seconds; absent = always visible (telelab parity).
  time?: { start: number; end: number };
  // The callout's colour (a CSS hex); absent or null = the default white. Stored as null, not
  // deleted, when reset, so an update can clear it (see annotations/annotationColor.ts).
  color?: string | null;
}

// Selectable model for the free-form AI Q&A. Every option is a third-party model reached through its
// vendor's OpenAI-compatible API (OpenAI / Google Gemini / xAI Grok / DeepSeek). The key maps to a
// concrete provider + model id server-side (see QA_MODELS in functions/src/index.ts).
export type QaModel = 'gpt6luna' | 'gemini38flash' | 'grok47' | 'deepseek';

// Model key the site-wide Lab Assistant agent sends — same set as the Q&A (all OpenAI-compatible, all
// support the tool loop). Maps to concrete ids server-side (AGENT_MODELS in functions/src/index.ts). The
// widget has no picker today: every turn sends DEFAULT_AGENT_MODEL (see useAgentChat).
export type AgentModel = 'gpt6luna' | 'gemini38flash' | 'grok47' | 'deepseek';

// The Q&A / Agent model keys share the same set today. Single source of truth for the pickers and for the
// runtime guards that validate a persisted / stored value (localStorage, Firestore). Display order matches
// the product's model list.
export const MODEL_KEYS: readonly QaModel[] = ['gpt6luna', 'gemini38flash', 'grok47', 'deepseek'];
export const isModelKey = (v: unknown): v is QaModel => typeof v === 'string' && (MODEL_KEYS as string[]).includes(v);

// DeepSeek was two entries, V4-Pro ('deepseekPro') and V4-Flash ('deepseekFlash'), until 2026-09-11, when
// both were merged into one for DeepSeek's newest model ('deepseek'). The old keys live on in saved data —
// a picker's localStorage value, a stored Q&A turn, a saved report's aiReportModel — so they are still
// recognised: a saved pick carries over to the merged entry instead of silently switching vendor, and a
// stored answer from either keeps the name of the model that actually wrote it. Mirrors RETIRED_MODEL_KEYS
// in functions/src/aiModels.ts. A model replaced by another gets a new key, and the old key is retired here
// with the old label: renaming a label alone would relabel every stored turn with a model that never wrote
// it. GPT-5.6 Luna ('gpt56') and GPT-5.2 ('gpt52') were retired that way on 2026-10-16, both into GPT-6 Luna
// ('gpt6luna'), Grok 4.5 ('grok') into Grok 4.7 ('grok47') the same day, and Gemini 2.5 Pro ('gemini') into
// Gemini 3.8 Flash ('gemini38flash') on 2026-11-02. DeepSeek is the exception: its label names no version
// (see MODEL_LABELS), so the alias moving on to a newer Flash model needs no retirement.
export type RetiredModelKey = 'deepseekPro' | 'deepseekFlash' | 'gpt56' | 'gpt52' | 'grok' | 'gemini';
const RETIRED_MODELS: Record<RetiredModelKey, { successor: QaModel; label: string }> = {
  deepseekPro: { successor: 'deepseek', label: 'DeepSeek V4-Pro' },
  deepseekFlash: { successor: 'deepseek', label: 'DeepSeek V4-Flash' },
  gpt56: { successor: 'gpt6luna', label: 'OpenAI GPT-5.6 Luna' },
  gpt52: { successor: 'gpt6luna', label: 'OpenAI GPT-5.2' },
  grok: { successor: 'grok47', label: 'Grok 4.5' },
  gemini: { successor: 'gemini38flash', label: 'Gemini 2.5 Pro' },
};
// Own-property lookup, not `in`: a stored string like 'constructor' must not match.
export const isRetiredModelKey = (v: unknown): v is RetiredModelKey =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(RETIRED_MODELS, v);

// A saved model pick as a key the pickers still offer: a retired key becomes its successor; anything else
// unknown (e.g. an old Claude pick) is null, for the caller to replace with its default.
export const currentModelKey = (v: unknown): QaModel | null =>
  isModelKey(v) ? v : isRetiredModelKey(v) ? RETIRED_MODELS[v].successor : null;

// Default model, used everywhere a saved/absent Q&A/report value must fall back to a valid current key
// (localStorage, Firestore, server). The first list item (a fast, vision-capable chat model).
export const DEFAULT_MODEL: QaModel = 'gpt6luna';

// The model the site-wide Lab Assistant uses (the widget has no picker; the server mirrors this as its
// fallback) — deliberately separate from DEFAULT_MODEL so the assistant and the Q&A can differ.
export const DEFAULT_AGENT_MODEL: AgentModel = 'gpt6luna';

// Human labels for every selectable model, shared by the model pickers (Q&A, report) and by whatever
// names a stored model key, so the lists never drift. Keyed by the model key.
export const MODEL_LABELS: Record<QaModel, string> = {
  gpt6luna: 'OpenAI GPT-6 Luna',
  gemini38flash: 'Gemini 3.8 Flash',
  grok47: 'Grok 4.7',
  // The server sends DeepSeek's 'deepseek-flash' alias, which DeepSeek moves to each new Flash model on its
  // own. So the name carries no version (2026-10-30): it is true of every answer the key has written.
  deepseek: 'DeepSeek Flash',
};

// The name of the model that produced something saved — a Q&A turn, a report — whether its key is still
// offered or retired. An unrecognised key (e.g. an old Claude pick in localStorage) shows as stored.
export const modelLabel = (k: QaModel | RetiredModelKey): string =>
  isRetiredModelKey(k) ? RETIRED_MODELS[k].label : (MODEL_LABELS[k] ?? k);

// Models that can't see the attached false-colour frames (no vision). Moments can still be attached while
// one is selected — the server sends that frame's probe readings + whole-frame stats as numbers and skips
// the images — so this only drives the "numbers, not the picture" wording in the Q&A panel and the report
// tab. Must mirror the server's `vision` flag (resolveOpenAiProvider). None of the offered models today:
// the GPT / Gemini / Grok models are multimodal, and so is DeepSeek's newest model (the two text-only
// DeepSeek entries it replaced were not).
const TEXT_ONLY_MODELS: readonly QaModel[] = [];
export const isTextOnlyModel = (m: QaModel): boolean => TEXT_ONLY_MODELS.includes(m);

/**
 * One "moment" a user attaches to a free-form AI question (Analysis-tab Q&A). A frozen snapshot of the
 * player's current frame: recordingIndex (recording-frame space, durable across re-trim) + its playback
 * time, a thumbnail (the on-screen frame data URL, for the chip), and the probe readings at that frame
 * (display only — the server recomputes authoritative values from recordingIndex). Capped at 3.
 */
export interface QaMoment {
  recordingIndex: number;
  tSeconds: number;
  thumbnail: string;
  readings: { label: string; value: number }[];
  /**
   * Ask-AI moments only: the PLAYER AS DISPLAYED at that instant, captured to a data URL — the frame
   * with the probe markers, annotation callouts and transect lines drawn on it. Sent with the question
   * so a vision model sees what the student sees, in place of the bare stored render of the same view
   * (`overlayView` says which view it is a capture of, so the server drops the right one and still
   * sends the other). Absent on a key moment, and whenever the capture failed — the server then falls
   * back to the stored renders. Never persisted: it is a session-sized data URL, not a stored field.
   */
  overlay?: string;
  overlayView?: ViewMode;
}

/**
 * A "key moment" the owner marks on the timeline for viewers to jump to — a single frame, or a time span
 * (a range with an end). Built from the player snapshot as a QaMoment (so the START frame carries a
 * thumbnail + readings in memory) plus an optional end and caption. `endRecordingIndex`/`endTSeconds`
 * are set only for a span; clicking a span plays start→end and pauses. Persisted (see keyMoments on
 * ExperimentDoc) as only { recordingIndex, tSeconds, end…, text } — the thumbnail is a full-frame data
 * URL and never goes to Firestore; a hydrated moment renders from its stored fields (image lazily
 * rebuilt for recordings).
 */
export interface KeyMoment extends QaMoment {
  endRecordingIndex?: number; // present iff this is a span (recording-frame space, like recordingIndex)
  endTSeconds?: number; // player time of the span end
  text?: string; // the author's caption for this moment
}

/** A key moment as stored on the experiment doc — indices + times + caption only, no image. */
export interface StoredKeyMoment {
  recordingIndex: number;
  tSeconds: number;
  endRecordingIndex?: number;
  endTSeconds?: number;
  text?: string;
}

// Toolbar pages cycled through with the up/down arrows (telelab ControlBarState parity).
export type ToolPage = 'analyze' | 'clip';

// Which per-frame render the image player shows. 'ir' is the classic palette render
// (every recording has it); app-captured recordings additionally upload a visible-light
// still and the true MSX blend. Temperatures always come from the .dat regardless.
export type ViewMode = 'ir' | 'visible' | 'blended';

export enum ExperimentGraphOption {
  noGraph = 0,
  time = 1,
  spaceX = 2,
  spaceY = 3,
  // T(r): temperature sampled along a user-drawn line on the image (a "line profile" / transect). The
  // value 4 was reserved long ago as `spaceR` (a never-implemented radial plot); it now backs the line
  // profile — no stored doc ever carried 4, so the rename is safe.
  lineProfile = 4,
  isotherm = 5,
  // (6 was a standalone whole-frame min/max/mean chart; it now overlays the T(t) plot via that plot's
  //  menu toggle — a lineChartSettings display option — so it's no longer a graphsOptions value.)
  // An on-image overlay for the current frame, its own player-toolbar toggle (like `isotherm`): the
  // temperature colour-scale bar. Accurate because the capture app auto-gains each frame: this frame's
  // min→max spans the baked palette, so the bar's endpoints match the on-screen colours.
  // Since 2026-12-10 the bar is on unless it was turned off (scaleBarOff, 16): a stored 7 is no longer read.
  scaleBar = 7,
  // (8 was a second overlay, markers on the hottest & coldest pixels, since retired. A stored
  //  graphsOptions may still carry 8; nothing reads it.)
  // N(T): the current frame's temperature distribution — a histogram of all 120×160 pixels binned over a
  // clip-fixed temperature range. Like the scatters it's a whole-frame chart (needs no drawn geometry), so
  // it's a Charts-panel chip; value 9 is the next free slot (6 and 8 were retired, 7 is an on-image overlay).
  histogram = 9,
  // Δ frame-difference imaging: a diverging blue→white→red overlay of (current frame − reference frame)
  // per-pixel temperature, isolating what heated/cooled relative to a chosen frame (default t=0). An
  // on-image overlay like scaleBar (value 10), not a grid chart.
  diff = 10,
  // The shown frame's real CAPTURE time (time of day), a pill at the bottom-left of the image — a
  // time-lapse's own toolbar toggle (value 11; the button is hidden on every other experiment). Its film
  // plays in seconds while the frames are minutes or hours apart, so the pill says when each frame was
  // really taken: startedAt + the frame's recording time (docs/time-lapse-experiments.md).
  captureTime = 11,
  // T(θ): temperature against the angle along each thermoprotractor (a profile line with an `arc`), from
  // its end A. A Charts-panel chip like T(r), which keeps to the straight thermorulers. The app's 'a'.
  angleProfile = 12,
  // Colour against temperature: one dot per thermometer — its reading against the lightness of the
  // frame's visible-light picture under it, the dot filled with that colour. A Charts-panel chip; it needs
  // a capture that kept its visible-light pictures (vis_N.jpg). The app's 'color'.
  colorTemp = 13,
  // T(ρ): a thermoprotractor's mean temperature round its centre against the radius, from the centre out
  // to the arc — a curve for any protractor, sampled from the whole frame, with a dot where each inner ring
  // it has (ArcShape.rings) stands. A Charts-panel chip. The app's 'rho', the same curve read along
  // spokes from the centre (probeShapes.arcSpokes). Until 2026-12-15 both drew the rings' means alone,
  // for a protractor with more than one.
  radialProfile = 14,
  // Hue against temperature: the colour chart's dots (colorTemp, 13) set against the HUE of the surface
  // under each thermometer, laid out by wavelength, instead of its lightness. A chart of its own, so the
  // two can be up side by side — by lightness the dots keep to a line, by hue they scatter. A Charts-panel
  // chip; it needs the visible-light pictures as 13 does. The app's 'hue'.
  hueTemp = 15,
  // The colour-scale bar is turned OFF (user's call, 2026-12-10: the bar is on by default). Absent = shown,
  // whatever the experiment carried before, so every recording opens with its scale; the toolbar's Scale
  // bar key adds and removes this. Read it through scaleBarShown (stores/common). Not a chart, and the app
  // ignores a value it does not know.
  scaleBarOff = 16,
  // What the instruments on the frame read. On a photo set, a Charts-panel chip, "Readings": the table of
  // every instrument's readings on the photo on screen (pages/experimentAnalyzer/instruments/readingsTable.tsx).
  // Where there is a clock it was a chart of its own, the Sensor log, until 2026-12-17; the sensors' rows
  // and strips are part of T(t) since (charts/linePlot.tsx), and a stored 17 there is read as "T(t) on"
  // (utils/chartOptions.ts). Never renumbered or reused. The app ignores a value it does not know.
  sensorLog = 17,
  // dT/dt: how fast every thermometer's temperature changes, against time — T(t)'s companion, each
  // thermometer a curve in its own color on one axis (charts/ratePlot.tsx; user, 2026-12-20: one chart for
  // all of them, with a chip beside T(t), not a strip for each thermometer under T(t)). A Charts-panel
  // chip, offered with a thermometer on anything with a clock. The app ignores a value it does not know.
  rate = 18,
}

export interface ShowcasePreset {
  CurrentPercent: number;
  GraphType: ExperimentGraphOption;
  LineWidth: number;
  LineColor: number;
  SymbolRadius: number;
  SymbolSpacing: number;
  MinimumY: number;
  MaximumY: number;
  ShowIsotherms: boolean;
  LabelBackground: boolean;

  /** thermometers
   * thermometer0.x
   * thermometer0.y
   * ...
   */
  [key: string]: any;
}

export interface ShowcaseData {
  name: string;
  id: string;
  display_name: string;
  author: string;
  description: string;
  subject: ExperimentSubjects;
  duration: number;
  date: string;

  [key: string]: any;
}

export interface Dimension {
  width: number;
  height: number;
  size: number;
}

export interface LineplotData {
  arrayBuffer: ArrayBuffer[];
  step: number;
  secondPerFrame: number;
  /**
   * Epoch ms a PLAYER index was taken (through the clip mapping and the take's pauses) — a time-lapse with
   * a known start; the T(t) chart's time-of-day axis. Absent otherwise.
   */
  captureTimeOf?: (playerIndex: number) => number | null;
  /**
   * A CAMERA-TIMED recording only (utils/frameTime PlayerClock): its frames are unevenly spaced, so a
   * sample's time is not `index × step × secondPerFrame` — the T(t) chart asks these for a player index's
   * recording seconds and for the index at a time. Absent on every evenly-spaced source.
   */
  timeOf?: (playerIndex: number) => number;
  indexAt?: (seconds: number) => number;
}

export interface TRating {
  id: string;
  rating: number;
  userId: string;
}

export interface TComment {
  id: string;
  date: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  content: string;
  replyTo?: string; // parent comment id (flat one-level threading)
}
