import { enableMapSet, produce } from 'immer';
import { create } from 'zustand';
import {
  Annotation,
  QaModel,
  QaMoment,
  KeyMoment,
  TComment,
  Experiment,
  ExperimentGraphOption,
  ExperimentType,
  LineChartSettings,
  ScatterChartSettings,
  ProfileChartSettings,
  HistogramChartSettings,
  IsothermSettings,
  ProfileLine,
  TemperatureUnit,
  Thermometer,
  User,
  ViewMode,
  WorkspaceMode,
  DEFAULT_MODEL,
  currentModelKey,
} from '../types';

import {
  lineKind,
  makeProfileLine,
  makeProfileLineAt,
  makeShapedLine,
  MAX_PROFILE_LINES,
  newLineIdentity,
  settleLines,
} from '../utils/lineProfile';
import { newThermometerIdentity, settleThermometers } from '../utils/sensorIdentity';
import type { RulerGeometry } from '../measure/core/probeShapes';
import { cleanSensors, scaleOf } from '../measure/core/virtualSensors';
import type { VirtualSensor } from '../measure/core/virtualSensors';
import { GRID_CHARTS, chartBroughtBy, chartsShown } from '../utils/chartsToDraw';
import { readViewerPref, writeViewerPref } from '../utils/viewerPrefs';
import { TransportClock } from '../utils/frameTime';
import type { FitChoice } from '../utils/curveFit';
import { IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH, validColorIndex } from '../utils/constants';

enableMapSet();

// Which panel fills the analyzer's right-hand workspace column (see workspaceMode); defined beside the
// pinned opening view that records it (types.ts Presentation.tab).
export type { WorkspaceMode };

// What a player snapshot request is for: a Q&A moment attachment (staff, capped at 3), a single-frame
// key moment the owner marks, the start / end of a key-moment SPAN (two-step: mark the start, play to the
// end, mark the end), or re-anchoring an existing key moment's start ('reanchor') or span end
// ('reanchorEnd') to the current frame (its `target` is the moment's recordingIndex). The player builds
// the same frame snapshot; only gate + destination differ.
export type SnapshotPurpose = 'qa' | 'keyMoment' | 'spanStart' | 'spanEnd' | 'reanchor' | 'reanchorEnd';

// Ceiling on owner-marked key moments per experiment (enough to chapter a clip without turning the strip
// into a wall of chips). Enforced in addKeyMoment and re-checked by the player before it snapshots.
export const MAX_KEY_MOMENTS = 12;

// One step of an analyzer or AI Project visit's breadcrumb trail (see navTrails): a page it was reached
// through, as a link back to exactly that URL. `ownerId` marks a user's profile page, so the trail can show
// that user's name when they own the experiment or project on screen (the route only knows "User Profile").
export type NavCrumb = { label: string; to: string; ownerId?: string };
// How many history entries' trails a session keeps.
const NAV_TRAILS_KEPT = 100;
// The trails also live in sessionStorage, so a reload finds its entry's trail again: sessionStorage is per
// tab and survives a reload, just like the history entries (and their location.key) the trails belong to.
const NAV_TRAILS_STORAGE_KEY = 'navTrails';
const loadNavTrails = (): Map<string, NavCrumb[]> => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(NAV_TRAILS_STORAGE_KEY) ?? '[]');
    return new Map(Array.isArray(saved) ? saved : []);
  } catch {
    return new Map();
  }
};
const saveNavTrails = (trails: Map<string, NavCrumb[]>) => {
  try {
    sessionStorage.setItem(NAV_TRAILS_STORAGE_KEY, JSON.stringify([...trails]));
  } catch {
    // Storage blocked or full: the trails still work in memory for this page load.
  }
};

// Chart display defaults (LineChartSettings / ScatterChartSettings live in types.ts — the persisted
// shape). The charts fall back to these when the open experiment has no saved chartSettings, so a
// fresh/legacy clip lands on a sane look; the first edit materialises chartSettings from them.
export const DEFAULT_LINE_CHART_SETTINGS: LineChartSettings = {
  lineWidth: 2,
  symbolCount: 0,
  symbolSize: 3,
  horizontalGrid: true,
  verticalGrid: true,
  frameStats: false, // the whole-frame min/max/mean overlay on T(t) is opt-in from the chart menu
  referenceId: null, // no reference thermometer: T(t) plots the readings, not differences from a control
  referenceZero: false,
  referenceSteady: false, // …and, with one, differences from it rather than temperatures with it held flat
  thermometers: true, // T(t) plots the thermometers…
  rulers: false, // …and not the thermorulers' means…
  protractors: false, // …nor the thermoprotractor rings', until its Show menu says so
};
export const DEFAULT_SCATTER_CHART_SETTINGS: ScatterChartSettings = {
  lineWidth: 1.5,
  errorBars: false,
  traces: false,
  horizontalGrid: true,
  verticalGrid: true,
};
export const DEFAULT_PROFILE_CHART_SETTINGS: ProfileChartSettings = {
  lineWidth: 2,
  traces: false,
  horizontalGrid: true,
  verticalGrid: true,
};
export const DEFAULT_HISTOGRAM_CHART_SETTINGS: HistogramChartSettings = {
  bins: 48,
  horizontalGrid: true,
  verticalGrid: true,
};
// Isotherms default to AUTO (levels re-derived per frame): lockedLevels null.
export const DEFAULT_ISOTHERM_SETTINGS: IsothermSettings = {
  lockedLevels: null,
};

// The Charts panel lays its plots out in a 2×2 grid, so at most this many charts can sit in it at once.
// What renders on the frame instead doesn't count toward — and isn't limited by — this cap: the on-image
// overlays (isotherm / scaleBar / diff), and a chart the user laid over the player (chartsOnPlayer).
export const MAX_VISIBLE_CHARTS = 4;
/** Whether the colour-scale bar is shown: unless it was turned off (ExperimentGraphOption.scaleBarOff). */
export const scaleBarShown = (graphsOptions?: ExperimentGraphOption[]) =>
  !graphsOptions?.includes(ExperimentGraphOption.scaleBarOff);
export const CHART_GRAPH_OPTIONS: ExperimentGraphOption[] = [...GRID_CHARTS];
// How many charts can be moved out of the Charts grid and laid over the player at once (stacked top to
// bottom, each taking half the frame — a third would leave them too short to read).
export const MAX_OVERLAY_CHARTS = 2;
/**
 * The charts actually laid over the player: the experiment's saved list (chartSettings.onPlayer) minus
 * any whose chart is no longer enabled, held to the cap. Every reader goes through this — the grid (to
 * leave them out), the overlay (to draw them) and the buttons — so the three can't disagree.
 */
export const chartsOnPlayer = (graphsOptions?: ExperimentGraphOption[], onPlayer?: ExperimentGraphOption[]) =>
  (onPlayer ?? []).filter((o) => graphsOptions?.includes(o)).slice(0, MAX_OVERLAY_CHARTS);
/**
 * How many charts the Charts GRID holds — what MAX_VISIBLE_CHARTS caps: the enabled graph options that
 * are charts (not on-image overlays), less the ones laid over the player (`onPlayer`, the experiment's
 * chartSettings.onPlayer). So moving a chart onto the player frees its place in the grid.
 */
export const visibleChartCount = (opts?: ExperimentGraphOption[], onPlayer?: ExperimentGraphOption[]) =>
  (opts ?? []).reduce((n, o) => (CHART_GRAPH_OPTIONS.includes(o) ? n + 1 : n), 0) -
  chartsOnPlayer(opts, onPlayer).length;

// ---- What the Charts grid holds ----
// A chart that is on takes a place in the grid only while it has something to draw (utils/chartsToDraw.ts
// chartsShown): the graph options an instrument on the frame is drawn by, and the readings that are charts
// of their own (ChartSettings.readings) that an instrument still takes. One that is on with nothing to
// draw is "idle": not shown, not offered, back with the next instrument it draws. So that their coming
// back never overfills the grid, all that are on — shown and idle together — are held to the cap: turning
// a chart on drops as many idle ones as it takes (withRoomInGrid).

type Thermometers = ReadonlyMap<string, Thermometer>;

const gridOf = (exp: Experiment, thermometerMap: Thermometers) => {
  const thermometers = (exp.thermometersId ?? [])
    .map((id) => thermometerMap.get(id))
    .filter((t): t is Thermometer => !!t);
  const sensors = cleanSensors(exp.sensors);
  const shown = chartsShown(
    { thermometers, profileLines: exp.profileLines ?? [], sensors },
    exp,
    // (Whether the capture kept its visible-light pictures is the player's to find out: a Color or a Hue
    // chart that is on is counted as drawn.)
    { photoSet: exp.sourceType === ExperimentType.Photos, visible: true },
    !!scaleOf(sensors, IR_ARRAY_WIDTH, IR_ARRAY_HEIGHT).cmPerPx,
  );
  const onPlayer = chartsOnPlayer(exp.graphsOptions, exp.chartSettings?.onPlayer);
  const inGrid = (o: ExperimentGraphOption) => CHART_GRAPH_OPTIONS.includes(o) && !onPlayer.includes(o);
  const readings = shown.readings.map((chart) => chart.key);
  return {
    count: shown.options.filter(inGrid).length + readings.length,
    idleOptions: (exp.graphsOptions ?? []).filter((o) => inGrid(o) && !shown.toDraw.has(o)),
    idleReadings: (exp.chartSettings?.readings ?? []).filter((key) => !readings.includes(key)),
  };
};

/** How many charts the Charts grid holds for an experiment as it stands — what MAX_VISIBLE_CHARTS caps. */
export const gridChartCount = (
  state: { experimentMap: ReadonlyMap<string, Experiment>; thermometerMap: Thermometers },
  expId: string,
): number => {
  const exp = state.experimentMap.get(expId);
  return exp ? gridOf(exp, state.thermometerMap).count : 0;
};

/**
 * The experiment with room in its grid for one more chart: itself where there is, with idle charts taken
 * off (the readings' first, the last turned on first) where those and the shown ones would not all fit
 * with the new one — or null where the grid is full of charts that are shown.
 */
const withRoomInGrid = (exp: Experiment, thermometerMap: Thermometers): Experiment | null => {
  const grid = gridOf(exp, thermometerMap);
  if (grid.count >= MAX_VISIBLE_CHARTS) return null;
  let over = grid.count + grid.idleOptions.length + grid.idleReadings.length + 1 - MAX_VISIBLE_CHARTS;
  if (over <= 0) return exp;
  const dropReadings = grid.idleReadings.slice(Math.max(0, grid.idleReadings.length - over));
  over -= dropReadings.length;
  const dropOptions = over > 0 ? grid.idleOptions.slice(Math.max(0, grid.idleOptions.length - over)) : [];
  const next = { ...exp };
  if (dropOptions.length) next.graphsOptions = (exp.graphsOptions ?? []).filter((o) => !dropOptions.includes(o));
  if (dropReadings.length && exp.chartSettings) {
    next.chartSettings = {
      ...exp.chartSettings,
      readings: (exp.chartSettings.readings ?? []).filter((key) => !dropReadings.includes(key)),
    };
  }
  return next;
};

/**
 * The experiment with a chart turned on because the first instrument it draws was just put on the frame
 * (utils/chartsToDraw.ts chartBroughtBy; `option` null = the instrument brings none), or because a reading
 * picked on an instrument is that chart's to show. Left as it is where the chart is already on, or
 * the grid is full — its chip is there to turn it on once there is room. The workspace tab is not changed,
 * nor a maximized chart put back in the grid: the new instrument on the frame is what the add shows.
 */
export const withChartOpened = (
  exp: Experiment,
  option: ExperimentGraphOption | null,
  thermometerMap: Thermometers,
): Experiment => {
  if (option == null) return exp;
  if (exp.graphsOptions?.includes(option)) return exp;
  const roomy = withRoomInGrid(exp, thermometerMap);
  if (!roomy) return exp;
  return { ...roomy, graphsOptions: [...(roomy.graphsOptions ?? []), option] };
};

// Restore the last-picked Q&A model from localStorage (default model); mirrors the panel's persistence.
// A retired key (the pre-merge DeepSeek pair) carries over to its successor; any other now-removed key
// (e.g. an old Claude pick) falls back to the default.
const readInitialQaModel = (): QaModel => {
  try {
    const saved = localStorage.getItem('qa-model');
    return currentModelKey(saved) ?? DEFAULT_MODEL;
  } catch {
    return DEFAULT_MODEL;
  }
};

// ---- Analyzer frame selection ----
// What's selected on the frame: any mix of thermometers, T(r) profile lines, virtual sensors and annotation
// notes, by id.
// A plain click selects just the item clicked; Shift / Ctrl / ⌘-click adds or removes one, so several
// can be deleted together (see frameItemSelection.ts).
export interface FrameSelection {
  thermometers: string[];
  profileLines: string[];
  sensors: string[];
  annotations: string[];
}
export type FrameItemKind = keyof FrameSelection;
export const emptyFrameSelection = (): FrameSelection => ({
  thermometers: [],
  profileLines: [],
  sensors: [],
  annotations: [],
});
export const frameSelectionSize = (sel: FrameSelection) =>
  sel.thermometers.length + sel.profileLines.length + sel.sensors.length + sel.annotations.length;

// What the player's right-click Hide submenu hides on the frame, kind by kind: thermometers, the three
// line tools (a folded thermoruler is a thermoruler), the virtual sensors and annotations. Hidden items are
// only not drawn — they stay in the experiment, the charts and the AI's data.
export type FrameHideKind = 'thermometers' | 'ruler' | 'arc' | 'flow' | 'sensors' | 'annotations';
export const lineHideKind = (line: ProfileLine): FrameHideKind => {
  const kind = lineKind(line);
  return kind === 'path' ? 'ruler' : kind;
};

// Show (hidden = false) or hide these kinds on an experiment's frame. Hiding takes the kind's items out of
// the frame selection, so a Delete key press can't act on something the user can't see.
function showOrHideOnFrame(state: CommonStoreState, expId: string, kinds: FrameHideKind[], hidden: boolean): void {
  const now = state.hiddenOnFrame[expId] ?? [];
  const next = hidden ? [...new Set([...now, ...kinds])] : now.filter((k) => !kinds.includes(k));
  if (next.length === now.length && next.every((k) => now.includes(k))) return;
  state.hiddenOnFrame[expId] = next;
  if (!hidden) return;
  if (kinds.includes('thermometers')) state.frameSelection.thermometers = [];
  if (kinds.includes('sensors')) state.frameSelection.sensors = [];
  if (kinds.includes('annotations')) state.frameSelection.annotations = [];
  const lines = state.experimentMap.get(expId)?.profileLines ?? [];
  const hiddenLines = new Set(lines.filter((l) => kinds.includes(lineHideKind(l))).map((l) => l.id));
  if (hiddenLines.size) dropFromFrameSelection(state, 'profileLines', hiddenLines);
}

// Remove `ids` from one kind of the frame selection. The array is left as it is when none of them is in
// it, so a component subscribed to it doesn't re-render for nothing.
function dropFromFrameSelection(state: CommonStoreState, kind: FrameItemKind, ids: Iterable<string>): void {
  const drop = new Set(ids);
  const current = state.frameSelection[kind];
  if (current.some((id) => drop.has(id))) state.frameSelection[kind] = current.filter((id) => !drop.has(id));
}

// ---- Analyzer undo/redo (Ctrl+Z) ----
// One immutable snapshot of the experiment's *spatial* analysis edits — the state that Ctrl+Z reverts:
// thermometers (placement / measuring area / name), the T(r) profile lines, the virtual sensors (where they
// are, what they are and what they are set up with) and the on-image annotations.
// Chart/graph/isotherm/key-moment/description edits are deliberately NOT undoable (they have their own UI
// and text fields keep native undo). The selection rides along so undo restores the highlight, but it's
// excluded from the change signature (selecting must never create a history entry).
export interface AnalysisEditSnapshot {
  thermometers: Thermometer[];
  thermometersId: string[];
  profileLines: ProfileLine[];
  /** The experiment's `sensors` as the document has it: an entry of a kind this version does not know rides along. */
  sensors: VirtualSensor[];
  annotations: Annotation[];
  selection: FrameSelection;
}

// Before an experiment's thermometer list changes — one added, one deleted, one's name cleared — every
// thermometer still without a name or a colour of its own is given the ones it shows: from then on it
// keeps them, whatever happens to the others (utils/sensorIdentity). Returns the list, settled. Left alone
// while the list is still loading: a place in half a list is not the thermometer's place.
const settleThermometersOf = (state: CommonStoreState, expId: string): Thermometer[] => {
  const ids = state.experimentMap.get(expId)?.thermometersId ?? [];
  const list = ids.map((id) => state.thermometerMap.get(id)).filter((t): t is Thermometer => !!t);
  if (list.length !== ids.length) return list;
  const settled = settleThermometers(list);
  settled.forEach((t, i) => {
    if (t !== list[i]) state.thermometerMap.set(t.id, t);
  });
  return settled;
};

// Ceiling on the undo stack depth (enough to walk back a long editing session without unbounded memory).
export const MAX_ANALYZER_HISTORY = 50;

// Build the undoable snapshot for `expId` from a store state, deep-copying so later store mutations
// (per-frame value churn, further edits) can't alias into a frozen history entry.
export function buildAnalyzerSnapshot(state: CommonStoreState, expId: string): AnalysisEditSnapshot {
  const exp = state.experimentMap.get(expId);
  const ids = exp?.thermometersId ?? [];
  const thermometers = ids
    .map((id) => state.thermometerMap.get(id))
    .filter((t): t is Thermometer => !!t)
    .map((t) => ({ ...t }));
  return {
    thermometers,
    thermometersId: [...ids],
    profileLines: (exp?.profileLines ?? []).map((l) => ({ ...l })),
    sensors: (exp?.sensors ?? []).map((s) => ({ ...s })),
    annotations: (state.analyzerAnnotations.get(expId) ?? []).map((a) => ({ ...a })),
    selection: {
      thermometers: [...state.frameSelection.thermometers],
      profileLines: [...state.frameSelection.profileLines],
      sensors: [...state.frameSelection.sensors],
      annotations: [...state.frameSelection.annotations],
    },
  };
}

// Change signature for the recorder: thermometer geometry/existence/name (NOT the per-frame `value`),
// profile-line endpoints/name, a sensor whole (it carries no reading), annotation anchor/offset/text/time/colour. Mirrors useAnalysisPersistence's
// `sigOf` "drop value" discipline. Excludes selection — a bare click must not push an undo entry.
export function analyzerSnapshotSig(snap: AnalysisEditSnapshot): string {
  const t = snap.thermometers.map((x) => [
    x.id,
    x.name ?? null,
    x.x,
    x.y,
    x.unit,
    x.measuringAreaType ?? null,
    x.measuringAreaWidth ?? null,
    x.measuringAreaHeight ?? null,
    x.measuringAreaInner ?? null,
    // (Which readings it shows: a pick is an edit, and Ctrl+Z takes it back.)
    x.primary ?? null,
    x.log ?? null,
  ]);
  // (A thermoprotractor's arc / heat flow arrow's region rides along: the ends alone don't say its shape.)
  const p = snap.profileLines.map((l) => [
    l.id,
    l.name ?? null,
    l.x1,
    l.y1,
    l.x2,
    l.y2,
    l.lengthCm ?? null,
    l.arc ?? null,
    l.flow ?? null,
    l.path ?? null,
  ]);
  const a = snap.annotations.map((x) => [
    x.id,
    x.x,
    x.y,
    x.dx ?? null,
    x.dy ?? null,
    x.note ?? '',
    x.time?.start ?? null,
    x.time?.end ?? null,
    x.color ?? null,
  ]);
  // (Left out while there are none, so a recording without sensors signs as it always did.)
  return JSON.stringify(snap.sensors.length ? { t, p, a, s: snap.sensors } : { t, p, a });
}

// Write a snapshot back into the store (undo/redo). Runs inside an immer draft. Rebuilds this
// experiment's thermometers, its profile lines, and its annotation mirror, restores the selection (only
// if the target still exists), and bumps the two nonces so the annotation overlay reconciles and the
// player re-derives thermometer readings at the restored positions.
function applyAnalyzerSnapshot(state: CommonStoreState, expId: string, snap: AnalysisEditSnapshot): void {
  const exp = state.experimentMap.get(expId);
  (exp?.thermometersId ?? []).forEach((id) => state.thermometerMap.delete(id));
  snap.thermometers.forEach((t) => state.thermometerMap.set(t.id, { ...t }));
  if (exp) {
    state.experimentMap.set(expId, {
      ...exp,
      thermometersId: [...snap.thermometersId],
      profileLines: snap.profileLines.map((l) => ({ ...l })),
      // (A recording that never had any keeps having no list: an empty one would be a change to save.)
      ...(snap.sensors.length || exp.sensors ? { sensors: snap.sensors.map((s) => ({ ...s })) } : {}),
    });
  }
  state.analyzerAnnotations.set(
    expId,
    snap.annotations.map((a) => ({ ...a })),
  );
  state.annotationsRestoreNonce += 1;
  state.thermoRefreshNonce += 1;
  // Drop any selection/hover whose target the restore removed.
  const lineIds = new Set(snap.profileLines.map((l) => l.id));
  const annotationIds = new Set(snap.annotations.map((a) => a.id));
  const sensorIds = new Set(snap.sensors.map((s) => s.id));
  state.frameSelection = {
    thermometers: snap.selection.thermometers.filter((id) => state.thermometerMap.has(id)),
    profileLines: snap.selection.profileLines.filter((id) => lineIds.has(id)),
    sensors: snap.selection.sensors.filter((id) => sensorIds.has(id)),
    annotations: snap.selection.annotations.filter((id) => annotationIds.has(id)),
  };
  if (state.hoveredThermometerId && !state.thermometerMap.has(state.hoveredThermometerId))
    state.hoveredThermometerId = null;
  if (state.hoveredProfileLineId && !snap.profileLines.some((l) => l.id === state.hoveredProfileLineId))
    state.hoveredProfileLineId = null;
}

/** The mounted player's frame timing (CommonStoreState.playerFrameRate). */
export interface PlayerFrameRate {
  secondsPerFrame: number;
  lastFrame: number;
  timeOf?: (playerIndex: number) => number;
  indexAt?: (seconds: number) => number;
}

interface CommonStoreState {
  setStore: (fn: (state: CommonStoreState) => void) => void;
  user: User | null;
  setUser: (user: User | null) => void;
  // True once the auth listener has resolved the initial session (signed in OR out). Pages whose
  // layout depends on "is this me?" (the profile page) wait for it instead of flashing the
  // signed-out view during the async session restore.
  authReady: boolean;
  setAuthReady: (ready: boolean) => void;

  // Left navigation sidebar collapse state (icon-rail when true). Toggled by the header hamburger on
  // desktop (>768px). On mobile the sidebar is an off-canvas drawer instead, driven by mobileDrawerOpen.
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;

  // Mobile (<=768px) off-canvas drawer visibility. On phones the sidebar overlays the content instead
  // of occupying flex space; the header hamburger toggles this, and tapping a nav item / the backdrop
  // closes it. Defaults closed so the content is visible on first load.
  mobileDrawerOpen: boolean;
  toggleMobileDrawer: () => void;
  setMobileDrawerOpen: (open: boolean) => void;

  // True while a page renders the site header itself (<Header inPage />) instead of Layout drawing it
  // across the top. Only the desktop Experiment Analyzer does: the header sits over its player so the
  // workspace card can run the full height beside it. Layout leaves its own header out meanwhile.
  headerInPage: boolean;
  setHeaderInPage: (inPage: boolean) => void;

  // The pages each analyzer / AI Project visit was reached through, by history entry (location.key),
  // for its breadcrumbs: after Home, the page opened from, and when that was another experiment, the
  // list page that chain started on, if any. Recorded by useNavTrailRecorder (Layout) as navigation
  // happens; Back/Forward find their entry's trail again, and so does a reload (kept in sessionStorage).
  navTrails: Map<string, NavCrumb[]>;
  setNavTrail: (key: string, trail: NavCrumb[]) => void;

  // Home-page search, lifted into the store so the search box can live in the global header (shown on
  // the home page only) while the grid that consumes the term stays in HomePage.
  homeSearchTerm: string;
  setHomeSearchTerm: (term: string) => void;
  // Lightweight {id,label} suggestions HomePage publishes for the header search's autocomplete.
  /** The header search's suggestions on the home page; `path` is the page a pick opens (an experiment's `/experiments/{id}` when absent). */
  homeSearchItems: { id: string; label: string; path?: string }[];
  setHomeSearchItems: (items: { id: string; label: string; path?: string }[]) => void;

  // only cache thumbnail for now
  imageCache: Map<string, string | ArrayBuffer>;
  setImageCache: (url: string, res: string | ArrayBuffer) => void;

  showcaseThermalCache: Map<string, ArrayBuffer[]>;
  setShowcaseThermalCache: (id: string, data: ArrayBuffer[]) => void;

  experimentMap: Map<string, Experiment>;
  setExperiment: (id: string, experiment: Experiment) => void;

  thermometerMap: Map<string, Thermometer>;
  setThermometer: (id: string, thermometer: Thermometer) => void;
  updateThermometer: (id: string, fields: Partial<Thermometer>) => void;
  // Name a thermometer. An empty name puts it back on a T-number: its place, or the lowest one free.
  renameThermometer: (expId: string, id: string, name: string | undefined) => void;
  // Add a new thermometer and register its id on the experiment (in-memory; persisted on "Save analysis").
  addThermometer: (expId: string, thermometer: Thermometer) => void;
  // Remove one / all thermometers from an experiment (also clears the selection when affected).
  removeThermometer: (expId: string, id: string) => void;
  removeAllThermometers: (expId: string) => void;

  // What's selected on the frame (see FrameSelection): drives each item's highlight, the Delete key and
  // what the right-click menu acts on.
  frameSelection: FrameSelection;
  // A press on a frame item. 'only' (a plain click) makes it the whole selection; 'toggle' (Shift / Ctrl /
  // ⌘ held) adds or removes it and keeps the rest; 'ensure' (a right-click) keeps a selection it's already
  // part of, so the menu acts on all of them, and otherwise selects just it.
  selectFrameItem: (kind: FrameItemKind, id: string, mode?: 'only' | 'toggle' | 'ensure') => void;
  // Drop ids from the selection — items deleted outside the store (the annotation notes).
  deselectFrameItems: (kind: FrameItemKind, ids: string[]) => void;
  clearFrameSelection: () => void;
  // Delete these thermometers and T(r) lines in a single store write, so with the notes deleted alongside
  // them the whole deletion is one undo step. The notes live in <Annotations>, which removes its own.
  removeFrameItems: (
    expId: string,
    items: Pick<FrameSelection, 'thermometers' | 'profileLines'> & { sensors?: string[] },
  ) => void;

  // Armed when the user clicks the toolbar "Add line" button: the image shows a crosshair and the next
  // press-drag-release on the frame draws the transect (see ProfileLineOverlay). Transient UI state, not
  // persisted / snapshotted. Cleared once a line is drawn, on Escape, or by clicking the button again.
  profileLineDrawMode: boolean;
  setProfileLineDrawMode: (on: boolean) => void;

  // The kinds hidden on each experiment's frame (by expId), from the right-click Hide submenu.
  // Transient UI state — not persisted / snapshotted — so a reload shows everything again. Adding an item
  // of a hidden kind shows that kind again; hiding a kind drops its items from the frame selection.
  hiddenOnFrame: Record<string, FrameHideKind[]>;
  setHiddenOnFrame: (expId: string, kinds: FrameHideKind[], hidden: boolean) => void;

  // The thermometer currently hovered (in the image). Highlights its series in the charts and
  // dims the others. null = none hovered.
  hoveredThermometerId: string | null;
  hoverThermometer: (id: string | null) => void;

  // The profile line (T(r) transect) currently hovered in the image. Highlights its series in the
  // T(r) chart and dims the others — the transect analogue of hoveredThermometerId. null = none.
  hoveredProfileLineId: string | null;
  // Which ring of that line the pointer is on, when it is a thermoprotractor and the pointer is on one of
  // its rings (0 = the arc itself, 1… inward) or on one ring's curve in a chart: that ring's curve alone
  // then stands out on T(t) and T(θ), and the ring on the frame. null = the line as a whole. Read only
  // together with hoveredProfileLineId, which every hover sets with it.
  hoveredProfileRing: number | null;
  hoverProfileLine: (id: string | null, ring?: number | null) => void;

  // The fractional position (0→1 along the shared A→B axis) currently hovered in the T(r) chart, so the
  // image overlay can draw a probe dot at that point on each transect (chart → image coupling). Every line
  // shares the same position axis, so one value places a marker on all of them. null = not over the chart.
  hoveredProfilePos: number | null;
  setHoveredProfilePos: (pos: number | null) => void;
  // The same for the thermoprotractors' two charts. T(θ): the angle hovered, in degrees from end A — a dot
  // at that angle on every ring of every protractor whose arc reaches it. T(ρ): the radius hovered,
  // as a part of the protractor's own (0 = its centre, 1 = the arc itself) — the arc at that radius is
  // drawn on every protractor. null = not over that chart.
  hoveredArcAngle: number | null;
  setHoveredArcAngle: (deg: number | null) => void;
  hoveredArcRadius: number | null;
  setHoveredArcRadius: (radius: number | null) => void;

  // ---- T(r) gradient tool (dT/dx) ----
  // Armed by the gradient button on the T(r) chart: the user drag-selects a position interval on the chart
  // and each transect gets a least-squares fit + slope readout (°/cm when the line's real length is
  // calibrated, else °/pixel). Transient UI state — not persisted / snapshotted, like profileLineDrawMode.
  // profileGradientRange holds the selected [a, b] positions (0→1) or null when nothing is selected.
  // Arming it draws the fitted lines at once, wherever the chart is — a grid cell, the maximized chart, or
  // laid over the player — without resizing anything; the readout strip (slopes, ΔT, length inputs) shows
  // only where there's room for it: on the maximized chart, or the only chart in the grid. It stays armed
  // through a maximize / restore or a move to the player, and ends when the T(r) chart is turned off.
  profileGradientMode: boolean;
  setProfileGradientMode: (on: boolean) => void;
  profileGradientRange: [number, number] | null;
  setProfileGradientRange: (range: [number, number] | null) => void;

  // ---- T(t) curve fit ----
  // Armed from the fit menu on the T(t) chart: the user drag-selects a TIME window and each series is
  // fitted over it with the chosen model (utils/curveFit: a line, one or two exponentials, √t, a smooth
  // trend — or Auto, the simplest law each curve supports), its numbers shown in a readout strip. Transient
  // UI state, mirroring the T(r) gradient tool above. timeFitRange holds the selected [t0, t1] in SECONDS, or
  // null = the whole clip (the default on arm — unlike the profile tool's fixed [0,1], the time axis max
  // varies per clip, so "full span" is expressed as null and the chart fills it in). Like the gradient
  // tool: arming draws the fitted curves at once without maximizing, the readout strip shows only on the
  // maximized chart or the grid's only chart, and the mode ends when the T(t) chart is turned off.
  // timeFitModel is the model last chosen: it outlives the tool being turned off and the window being
  // redrawn, so the next arming fits the same way.
  timeFitMode: boolean;
  setTimeFitMode: (on: boolean) => void;
  timeFitModel: FitChoice;
  setTimeFitModel: (model: FitChoice) => void;
  timeFitRange: [number, number] | null;
  setTimeFitRange: (range: [number, number] | null) => void;

  // ---- Transport clock ----
  // What the control bar's readout, scrub preview and slider tooltips count in (utils/frameTime
  // TransportClock): a time-lapse's real elapsed time (the opening clock), its frames' time of day or the
  // film's own time — and the T(t) chart's axis counts in the same clock. The viewer's choice for the
  // recording that is open, and no longer: every recording opens on real time (the analyzer sets it back
  // when it opens one), so nothing of it is kept. A 'capture' reads as 'recording' on a take without a
  // start, and an ordinary recording has only the film clock (each reader applies that itself).
  transportClock: TransportClock;
  setTransportClock: (clock: TransportClock) => void;

  // ---- AI analyzer bridges (analyzer; recording experiments only) ----
  // Q&A panel / moment-chip -> player: seek to a player-frame index. The nonce makes a repeat request
  // for the same frame still fire.
  keyframeSeek: { playerIndex: number; nonce: number } | null;
  requestKeyframeSeek: (playerIndex: number) => void;

  // Key-moment span -> player: seek to the start frame, play, and pause at the end frame (both in
  // player-frame space). The nonce makes a repeat request for the same span still fire.
  playSpanRequest: { startPlayerIndex: number; endPlayerIndex: number; nonce: number } | null;
  requestPlaySpan: (startPlayerIndex: number, endPlayerIndex: number) => void;

  // Key-moment play button -> player: pause playback. The nonce makes a repeat request still fire.
  pauseRequest: { nonce: number } | null;
  requestPause: () => void;

  // Whether the analyzer player is currently playing (mirrored from the player) + which span (by its
  // recordingIndex) the key-moment strip last started, so that span's button can show pause and toggle.
  // Setting playerPlaying false clears activeSpanStart (playback ended / was paused / seeked away).
  playerPlaying: boolean;
  activeSpanStart: number | null;
  setPlayerPlaying: (playing: boolean) => void;
  setActiveSpanStart: (recordingIndex: number | null) => void;

  // The mounted player's frame timing, published by the player so UI (the key-moment time editor) can
  // convert a typed time to a player-frame index without a round-trip: secondsPerFrame = seconds per
  // player frame (utils/frameTime for a recording — 1/FPS, or a time-lapse's interval;
  // videoDuration/frameCount for a video); lastFrame = max index. A CAMERA-TIMED recording's frames are
  // unevenly spaced (utils/frameTime PlayerClock), so its player also publishes the clock's two lookups
  // and the editor asks them instead of dividing by secondsPerFrame (then only the mean gap).
  playerFrameRate: PlayerFrameRate | null;
  setPlayerFrameRate: (rate: PlayerFrameRate | null) => void;
  // The recording-frame index (1-based) the mounted recording player is showing, published on every
  // frame change so the digital twin can paint the heat map that follows the playhead. Null for a video
  // player or when no player is mounted.
  playerRecordingIndex: number | null;
  setPlayerRecordingIndex: (index: number | null) => void;

  // ---- AI Q&A (analyzer Q&A panel; recording experiments only) ----
  // Moments the user has attached to their next question (frozen frame snapshots), capped at 3, kept in
  // the store (not the panel) so they survive tab switches / a right-click "ask" while the panel is
  // unmounted. Sorted by tSeconds; deduped by recordingIndex. Cleared on leaving the analyzer.
  attachedMoments: QaMoment[];
  addAttachedMoment: (moment: QaMoment) => void;
  // Attach the composited capture of the player (frame + probes + notes) to an already-attached moment.
  // Separate from addAttachedMoment because the capture is asynchronous: the chip appears the instant the
  // user clicks, and the overlay lands on it a moment later (see the players' captureMomentOverlay). A
  // no-op if that moment has since been removed or replaced.
  setAttachedMomentOverlay: (recordingIndex: number, overlay: string, overlayView: ViewMode) => void;
  removeAttachedMoment: (recordingIndex: number) => void;
  clearAttachedMoments: () => void;

  // Q&A panel / key-moment bar -> player: snapshot the current playhead (the player owns the frame
  // index, the on-screen image, and the live probe readings, so only it can build the snapshot). The
  // purpose routes it to the Q&A attachments or the key-moment chapters; the nonce makes a repeat fire.
  // `target` (a moment's recordingIndex) is set only for a 'reanchor' request.
  snapshotMomentRequest: { nonce: number; purpose: SnapshotPurpose; target?: number } | null;
  requestSnapshotMoment: (purpose?: SnapshotPurpose, target?: number) => void;

  // Owner-marked key moments for the experiment open in the analyzer (in memory; hydrated from / persisted
  // to the doc). Deduped by recordingIndex (re-marking a frame replaces it), sorted by tSeconds, capped
  // at MAX_KEY_MOMENTS. Cleared on leaving the analyzer. keyMomentsExpId tags which experiment these
  // belong to, so the persistence subscription only saves genuine edits to the current one (not a reset).
  keyMoments: KeyMoment[];
  keyMomentsExpId: string | null;
  addKeyMoment: (moment: KeyMoment) => void;
  removeKeyMoment: (recordingIndex: number) => void;
  setKeyMomentText: (recordingIndex: number, text: string) => void;
  // Re-anchor an existing moment (found by its old recordingIndex) to a fresh current-frame snapshot,
  // keeping its caption and any span end. Re-sorts by time. The player validates before calling.
  reanchorKeyMoment: (oldRecordingIndex: number, anchor: QaMoment) => void;
  // Move a span's END to a new frame (start unchanged, so no re-sort). The player validates end > start.
  reanchorKeyMomentEnd: (recordingIndex: number, endRecordingIndex: number, endTSeconds: number) => void;
  // Replace all key moments (hydration). `expId` tags whose they are (see keyMomentsExpId).
  setKeyMoments: (moments: KeyMoment[], expId: string) => void;

  // Two-step span marking: the owner marks a start frame (held here with its snapshot), plays to the end,
  // then marks the end — which combines the two into one span key moment and clears this. Cleared on nav.
  pendingSpanStart: KeyMoment | null;
  setPendingSpanStart: (moment: KeyMoment | null) => void;

  // Selected Q&A model (see MODEL_KEYS). Lifted into the store — not just the Q&A panel's local state —
  // so the player and the workspace both read the same selection (it rides along with every attached
  // moment's question). Persisted to localStorage ('qa-model') across reloads.
  qaModel: QaModel;
  setQaModel: (model: QaModel) => void;

  // Which experiment's Ask AI question is being answered right now (null = none). The answer streams into
  // the Q&A panel's own session, which outlives that panel — this flag is how the workspace tab strip can
  // say so from another tab, since by then the panel itself is unmounted.
  qaStreamingExpId: string | null;
  setQaStreaming: (expId: string | null) => void;

  // The same, for the AI report: which experiment's report is being generated right now. The generation
  // already outlives its panel (aiReport's module-level inFlight map); this is what lets the tab strip
  // say so while the user is reading another tab.
  reportStreamingExpId: string | null;
  setReportStreaming: (expId: string | null) => void;

  // Player -> workspace: switch to the Ask AI workspace mode (e.g. after a right-click "Ask about this
  // moment" so the freshly attached chip is visible). The nonce makes a repeat request fire again.
  openAnalysisTabRequest: { nonce: number } | null;
  requestOpenAnalysisTab: () => void;

  // Sandbox banner -> header: open the "Save as" dialog (or the sign-in prompt) from the workspace's
  // sandbox notice, reusing the title row's single dialog (useSaveToMyExperiments) instead of a second copy.
  // The nonce makes a repeat request fire again.
  openSaveCopyRequest: { nonce: number } | null;
  requestOpenSaveCopy: () => void;

  // Header -> player: the ⋮ menu's "Export video…" opens the player's Export video dialog (the player
  // makes the pictures a video is written from, so the dialog is its own). Each nonce is one request.
  saveVideoRequest: { nonce: number } | null;
  requestSaveVideo: () => void;

  // Which panel the analyzer's right-hand workspace shows. 'info' (description + facts) is the default;
  // 'charts' is co-visible with the player for the live probe/playback coupling; Ask AI and AI Report
  // are the wide-panel homes for the staff tools. Not persisted — resets to 'info' on entering an
  // experiment (clearAnalysisCaches).
  workspaceMode: WorkspaceMode;
  setWorkspaceMode: (mode: WorkspaceMode) => void;

  // Add / remove a chart or isotherm option on the experiment's graphsOptions (the persisted set of
  // enabled plots + the isotherm overlay). Pure store surgery — it does NOT flip workspaceMode: the
  // chart toggles now live inside the Charts tab, so the user is already looking at the plots; the
  // isotherm toggle stays on the player toolbar and must not yank the workspace away either.
  toggleGraphOption: (expId: string, option: ExperimentGraphOption) => void;

  // Which chart the Charts tab is showing full-panel (T(t)/T(x)/T(y)), or null for the normal layout.
  // Session-only (never persisted) — a "look closer at this one" affordance, not per-clip data. Cleared
  // when its chart is toggled off and on leaving the analyzer.
  maximizedChart: ExperimentGraphOption | null;
  setMaximizedChart: (option: ExperimentGraphOption | null) => void;
  // The same for a reading's own chart (utils/readingCharts.ts), by its key: one chart fills the panel,
  // so setting either clears the other.
  maximizedReading: string | null;
  setMaximizedReading: (key: string | null) => void;
  // Turn a reading's own chart on or off (ChartSettings.readings), as toggleGraphOption does a graph
  // option: capped with the rest of the grid, and any toggle leaves the maximized view.
  toggleReadingChart: (expId: string, key: string) => void;
  // Whether a reading's chart draws the instruments of one kind (its Show menu; ChartSettings.readingsHidden).
  toggleReadingChartKind: (expId: string, key: string, kind: string) => void;
  // The time unit every reading counted per time — a thermometer's dT/dt, a sensor's speed — is written per
  // (ChartSettings.ratePer).
  setRatePer: (expId: string, per: 's' | 'min' | 'h') => void;
  // The same for a chart laid over the player: it fills the whole frame instead of its half, and any other
  // chart up there steps aside meanwhile. Session-only too; cleared when that chart is turned off, whenever
  // a chart moves to or from the player, and on leaving the analyzer.
  maximizedPlayerChart: ExperimentGraphOption | null;
  setMaximizedPlayerChart: (option: ExperimentGraphOption | null) => void;

  // Charts moved out of the Charts grid and laid over the player (PlayerChartOverlay), in the order they
  // were sent there — so a chart stays in view beside the frame whatever tab the workspace shows. At most
  // MAX_OVERLAY_CHARTS; a chart is in the grid or on the player, never both. The list lives ON the
  // experiment (chartSettings.onPlayer, read through chartsOnPlayer) like the other chart prefs — so it
  // survives a reload, the owner's auto-save persists it, a viewer opens the experiment as its owner
  // arranged it, and a copy keeps it. The chart's option stays in graphsOptions (its chip stays lit);
  // turning the chip off takes the chart off the player too.
  toggleChartOverlay: (expId: string, option: ExperimentGraphOption) => void;

  // Chart display prefs (line width / symbols / grid / error bars / frame overlay). Stored ON the open
  // experiment (experimentMap[id].chartSettings) exactly like graphsOptions — NOT a global slice — so the
  // cached experiment and the charts stay in sync across a revisit, a viewer sees the owner's saved
  // appearance, and the owner's auto-save (useAnalysisPersistence) persists them. Charts read the current
  // experiment's settings, falling back to DEFAULT_* when unset; these actions patch one plane, materialising
  // the object from the defaults on the first edit.
  setLineChartSetting: (expId: string, patch: Partial<LineChartSettings>) => void;
  setScatterChartSetting: (expId: string, patch: Partial<ScatterChartSettings>) => void;
  setProfileChartSetting: (expId: string, patch: Partial<ProfileChartSettings>) => void;
  setHistogramChartSetting: (expId: string, patch: Partial<HistogramChartSettings>) => void;
  // Isotherm overlay levels (locked/auto). Not a grid chart, but stored in chartSettings so it rides the
  // same owner auto-save / viewer-sandbox path as the other display prefs.
  setIsothermSetting: (expId: string, patch: Partial<IsothermSettings>) => void;
  // The player's image view (infrared / visible / blended) — chartSettings.viewMode, same path.
  setPlayerViewMode: (expId: string, mode: ViewMode) => void;
  // The colour scale's lock (the padlock on the scale bar) — chartSettings.scaleLock, same path: the °C
  // range the frames are painted over, or null to open it.
  setScaleLock: (expId: string, range: { min: number; max: number } | null) => void;
  // The palette the capture is looked at in (the toolbar's Palette key) — chartSettings.palette, same
  // path: a paletteData key, or null for the capture as recorded.
  setPlayerPalette: (expId: string, palette: string | null) => void;

  // The T(r) line-profile transects on the open experiment (experimentMap[id].profileLines), stored like
  // graphsOptions/chartSettings so the owner's auto-save persists them and a viewer edit rides in the session.
  // Append a line (capped at MAX_PROFILE_LINES). Pass endpoints (fractional [0,1]) for a hand-drawn line;
  // omit them to drop the default staggered horizontal line.
  addProfileLine: (expId: string, endpoints?: { x1: number; y1: number; x2: number; y2: number }) => void;
  // Append a thermoprotractor or a heat flow arrow — a line with its measure points on an arc / in a
  // region (the app's newArcAt / newFlowAt result). Same cap, and selected like a new line.
  addShapedProfileLine: (expId: string, geo: RulerGeometry) => void;
  updateProfileLine: (expId: string, line: ProfileLine) => void; // replace one line, matched by id
  renameProfileLine: (expId: string, id: string, name: string | undefined) => void; // undefined clears the name
  removeProfileLine: (expId: string, id: string) => void;
  removeAllProfileLines: (expId: string) => void;

  commentMap: Map<string, TComment>;
  setComment: (id: string, comment: TComment) => void;

  // Live annotations for the experiment open in the analyzer, mirrored here from <Annotations>
  // (whose notes are local component state, not otherwise in this store). Lets a clone — "Save to My
  // Experiments" / "Save clip" — capture the viewer's local sandbox annotation edits, which the
  // Firestore source lacks. Keyed by expId; cleared with the other caches on leaving the analyzer.
  analyzerAnnotations: Map<string, Annotation[]>;
  setAnalyzerAnnotations: (expId: string, annotations: Annotation[]) => void;

  // ---- Analyzer undo/redo (Ctrl+Z) ----
  // Snapshot history for the current experiment's spatial edits (thermometers / profile lines /
  // annotations). `present` is the last-recorded state; undo moves it into `future` and pops `past`.
  // Scoped to one experiment and cleared on leaving the analyzer (clearAnalysisCaches).
  analyzerHistory: {
    expId: string | null;
    present: AnalysisEditSnapshot | null;
    past: AnalysisEditSnapshot[];
    future: AnalysisEditSnapshot[];
  };
  // Bumped when undo/redo restores annotations, so <Annotations> (whose notes are component state)
  // reloads them from analyzerAnnotations and reconciles Firestore for the owner.
  annotationsRestoreNonce: number;
  // Bumped when undo/redo moves thermometers, so the player re-derives their readings from the current
  // frame at the restored positions (value isn't part of the snapshot signature).
  thermoRefreshNonce: number;
  // Establish the baseline (present) for `expId`, clearing past/future. Called once the analysis has
  // loaded (recorder's `ready`).
  initAnalyzerHistory: (expId: string, snapshot: AnalysisEditSnapshot) => void;
  // Replace `present` WITHOUT touching past/future — for the async annotation load landing after the
  // baseline, so it re-baselines instead of registering as an undoable edit.
  rebaselineAnalyzerHistory: (snapshot: AnalysisEditSnapshot) => void;
  // Fold a probe change the SERVER made (a report placing its AI probes, or a cleared report taking them
  // away) into EVERY snapshot — present, past and future alike, so the change is invariant across undo.
  // Rebaselining only `present` is not enough: an entry pushed onto `past` before the change still holds
  // the old probe set, so one Ctrl+Z would restore probes whose documents the server deleted (and the
  // auto-save would then recreate them), or drop probes a saved report cites by name.
  reconcileAnalyzerHistoryProbes: (change: { add?: Thermometer[]; removeIds?: string[] }) => void;
  // Record a settled edit: push the old present onto past (capped), set present = snapshot, clear redo.
  commitAnalyzerHistory: (snapshot: AnalysisEditSnapshot) => void;
  undoAnalyzer: () => void;
  redoAnalyzer: () => void;
  resetAnalyzerHistory: () => void;

  // Clear the per-experiment caches (thermometers + comments + annotations) when leaving the
  // analyzer, so a later clip doesn't accumulate another clip's entries.
  clearAnalysisCaches: () => void;

  // Global temperature display unit (raw readings are Celsius; converted at display time).
  temperatureUnit: TemperatureUnit;
  toggleTemperatureUnit: () => void;
  setTemperatureUnit: (unit: TemperatureUnit) => void;
}

const useCommonStore = create<CommonStoreState>()((set, get) => {
  const immerSet: CommonStoreState['setStore'] = (fn) => set(produce(fn));

  return {
    setStore: immerSet,
    user: null,
    setUser(user: User | null) {
      immerSet((state) => {
        state.user = user;
      });
    },
    authReady: false,
    setAuthReady(ready) {
      immerSet((state) => {
        state.authReady = ready;
      });
    },

    sidebarCollapsed: false,
    toggleSidebar() {
      immerSet((state) => {
        state.sidebarCollapsed = !state.sidebarCollapsed;
      });
    },
    setSidebarCollapsed(collapsed) {
      immerSet((state) => {
        state.sidebarCollapsed = collapsed;
      });
    },

    mobileDrawerOpen: false,
    toggleMobileDrawer() {
      immerSet((state) => {
        state.mobileDrawerOpen = !state.mobileDrawerOpen;
      });
    },
    setMobileDrawerOpen(open) {
      immerSet((state) => {
        state.mobileDrawerOpen = open;
      });
    },

    headerInPage: false,
    setHeaderInPage(inPage) {
      immerSet((state) => {
        state.headerInPage = inPage;
      });
    },

    navTrails: loadNavTrails(),
    setNavTrail(key, trail) {
      immerSet((state) => {
        state.navTrails.set(key, trail);
        // A long session keeps only its latest entries (a Map iterates oldest first).
        if (state.navTrails.size > NAV_TRAILS_KEPT) state.navTrails.delete(state.navTrails.keys().next().value!);
      });
      saveNavTrails(get().navTrails);
    },

    homeSearchTerm: '',
    setHomeSearchTerm(term) {
      immerSet((state) => {
        state.homeSearchTerm = term;
      });
    },
    homeSearchItems: [],
    setHomeSearchItems(items) {
      immerSet((state) => {
        state.homeSearchItems = items;
      });
    },

    imageCache: new Map(),
    setImageCache(url, res) {
      immerSet((state) => {
        state.imageCache.set(url, res);
      });
    },

    showcaseThermalCache: new Map(),
    setShowcaseThermalCache(id, data) {
      immerSet((state) => {
        state.showcaseThermalCache.set(id, data);
      });
    },

    experimentMap: new Map(),
    setExperiment(id, experiment) {
      immerSet((state) => {
        state.experimentMap.set(id, experiment);
      });
    },
    thermometerMap: new Map(),
    setThermometer(id, thermometer) {
      immerSet((state) => {
        state.thermometerMap.set(id, thermometer);
      });
    },
    updateThermometer(id, fields) {
      immerSet((state) => {
        const t = state.thermometerMap.get(id);
        if (t) state.thermometerMap.set(id, { ...t, ...fields });
      });
    },
    renameThermometer(expId, id, name) {
      immerSet((state) => {
        const t = state.thermometerMap.get(id);
        if (!t) return;
        state.thermometerMap.set(id, { ...t, name: name?.trim() || undefined });
        // A cleared name goes back to a T-number — its place, or the lowest one free.
        settleThermometersOf(state, expId);
      });
    },
    addThermometer(expId, thermometer) {
      immerSet((state) => {
        showOrHideOnFrame(state, expId, ['thermometers'], false);
        // Its label and colour on the way in — the lowest T-number and the lowest colour not in use —
        // and it keeps them.
        const others = settleThermometersOf(state, expId).filter((t) => t.id !== thermometer.id);
        const fresh = newThermometerIdentity(others);
        state.thermometerMap.set(thermometer.id, {
          ...thermometer,
          name: thermometer.name?.trim() ? thermometer.name : fresh.name,
          colorIndex: validColorIndex(thermometer.colorIndex) ? thermometer.colorIndex : fresh.colorIndex,
        });
        const experiment = state.experimentMap.get(expId);
        if (experiment) {
          const ids = experiment.thermometersId ?? [];
          if (!ids.includes(thermometer.id)) {
            state.experimentMap.set(expId, { ...experiment, thermometersId: [...ids, thermometer.id] });
          }
        }
      });
    },
    removeThermometer(expId, id) {
      immerSet((state) => {
        // The ones that stay keep the labels and colours they had: T2 gone leaves T1, T3, T4.
        settleThermometersOf(state, expId);
        state.thermometerMap.delete(id);
        const experiment = state.experimentMap.get(expId);
        if (experiment) {
          state.experimentMap.set(expId, {
            ...experiment,
            thermometersId: (experiment.thermometersId ?? []).filter((t) => t !== id),
          });
        }
        dropFromFrameSelection(state, 'thermometers', [id]);
        if (state.hoveredThermometerId === id) state.hoveredThermometerId = null;
      });
    },
    removeAllThermometers(expId) {
      immerSet((state) => {
        const experiment = state.experimentMap.get(expId);
        (experiment?.thermometersId ?? []).forEach((id) => state.thermometerMap.delete(id));
        if (experiment) {
          state.experimentMap.set(expId, { ...experiment, thermometersId: [] });
        }
        if (state.frameSelection.thermometers.length) state.frameSelection.thermometers = [];
        state.hoveredThermometerId = null;
      });
    },
    frameSelection: emptyFrameSelection(),
    selectFrameItem(kind, id, mode = 'only') {
      immerSet((state) => {
        const sel = state.frameSelection;
        const has = sel[kind].includes(id);
        if (mode === 'toggle') {
          sel[kind] = has ? sel[kind].filter((x) => x !== id) : [...sel[kind], id];
          return;
        }
        // Nothing to change: already part of the selection a right-click acts on, or already all of it.
        if (has && (mode === 'ensure' || frameSelectionSize(sel) === 1)) return;
        const next = emptyFrameSelection();
        next[kind] = [id];
        state.frameSelection = next;
      });
    },
    deselectFrameItems(kind, ids) {
      immerSet((state) => {
        dropFromFrameSelection(state, kind, ids);
      });
    },
    clearFrameSelection() {
      immerSet((state) => {
        if (frameSelectionSize(state.frameSelection) > 0) state.frameSelection = emptyFrameSelection();
      });
    },
    removeFrameItems(expId, { thermometers, profileLines, sensors = [] }) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const dropT = new Set(thermometers);
        const dropL = new Set(profileLines);
        const dropS = new Set(sensors);
        // What stays keeps its label and colour (see removeThermometer / removeProfileLine).
        if (dropT.size) settleThermometersOf(state, expId);
        const lines = dropL.size ? settleLines(exp.profileLines ?? []) : (exp.profileLines ?? []);
        thermometers.forEach((id) => state.thermometerMap.delete(id));
        state.experimentMap.set(expId, {
          ...exp,
          thermometersId: (exp.thermometersId ?? []).filter((id) => !dropT.has(id)),
          profileLines: lines.filter((l) => !dropL.has(l.id)),
          // (The list as the document has it: an entry of a kind this version does not know is never one
          // of those selected, and stays.)
          ...(dropS.size && exp.sensors ? { sensors: exp.sensors.filter((s) => !dropS.has(s?.id)) } : {}),
        });
        dropFromFrameSelection(state, 'thermometers', dropT);
        dropFromFrameSelection(state, 'profileLines', dropL);
        dropFromFrameSelection(state, 'sensors', dropS);
        if (state.hoveredThermometerId && dropT.has(state.hoveredThermometerId)) state.hoveredThermometerId = null;
        if (state.hoveredProfileLineId && dropL.has(state.hoveredProfileLineId)) state.hoveredProfileLineId = null;
      });
    },
    profileLineDrawMode: false,
    setProfileLineDrawMode(on) {
      immerSet((state) => {
        state.profileLineDrawMode = on;
      });
    },
    hiddenOnFrame: {},
    setHiddenOnFrame(expId, kinds, hidden) {
      immerSet((state) => {
        showOrHideOnFrame(state, expId, kinds, hidden);
      });
    },
    hoveredThermometerId: null,
    hoverThermometer(id) {
      immerSet((state) => {
        state.hoveredThermometerId = id;
      });
    },
    hoveredProfileLineId: null,
    hoveredProfileRing: null,
    hoverProfileLine(id, ring = null) {
      immerSet((state) => {
        state.hoveredProfileLineId = id;
        state.hoveredProfileRing = id == null ? null : ring;
      });
    },
    profileGradientMode: false,
    setProfileGradientMode(on) {
      immerSet((state) => {
        if (on === state.profileGradientMode) return;
        state.profileGradientMode = on;
        // On: the full span, so every line's whole-transect fit draws immediately; a drag then narrows it
        // (and a bare click resets back to full). Off: leaving the mode drops the selection.
        state.profileGradientRange = on ? [0, 1] : null;
      });
    },
    profileGradientRange: null,
    setProfileGradientRange(range) {
      immerSet((state) => {
        state.profileGradientRange = range;
      });
    },

    timeFitMode: false,
    setTimeFitMode(on) {
      immerSet((state) => {
        if (on === state.timeFitMode) return;
        state.timeFitMode = on;
        // The whole clip (null) either way: on, every series shows its whole-curve fit immediately and a
        // drag then narrows the window (a bare click resets back to full); off, the selection is dropped.
        state.timeFitRange = null;
      });
    },
    timeFitModel: 'auto',
    setTimeFitModel(model) {
      immerSet((state) => {
        state.timeFitModel = model;
      });
    },
    timeFitRange: null,
    setTimeFitRange(range) {
      immerSet((state) => {
        state.timeFitRange = range;
      });
    },

    hoveredProfilePos: null,
    setHoveredProfilePos(pos) {
      immerSet((state) => {
        state.hoveredProfilePos = pos;
      });
    },
    hoveredArcAngle: null,
    setHoveredArcAngle(deg) {
      immerSet((state) => {
        state.hoveredArcAngle = deg;
      });
    },
    hoveredArcRadius: null,
    setHoveredArcRadius(radius) {
      immerSet((state) => {
        state.hoveredArcRadius = radius;
      });
    },

    keyframeSeek: null,
    requestKeyframeSeek(playerIndex) {
      immerSet((state) => {
        state.keyframeSeek = { playerIndex, nonce: (state.keyframeSeek?.nonce ?? 0) + 1 };
      });
    },

    playSpanRequest: null,
    requestPlaySpan(startPlayerIndex, endPlayerIndex) {
      immerSet((state) => {
        state.playSpanRequest = {
          startPlayerIndex,
          endPlayerIndex,
          nonce: (state.playSpanRequest?.nonce ?? 0) + 1,
        };
      });
    },
    pauseRequest: null,
    requestPause() {
      immerSet((state) => {
        state.pauseRequest = { nonce: (state.pauseRequest?.nonce ?? 0) + 1 };
      });
    },
    playerPlaying: false,
    activeSpanStart: null,
    setPlayerPlaying(playing) {
      immerSet((state) => {
        state.playerPlaying = playing;
        // Playback stopping (end / pause / seek) ends the "this span is playing" state.
        if (!playing) state.activeSpanStart = null;
      });
    },
    setActiveSpanStart(recordingIndex) {
      immerSet((state) => {
        state.activeSpanStart = recordingIndex;
      });
    },
    playerFrameRate: null,
    setPlayerFrameRate(rate) {
      immerSet((state) => {
        state.playerFrameRate = rate;
      });
    },
    playerRecordingIndex: null,
    setPlayerRecordingIndex(index) {
      // Called per frame at 5 fps: skip the store write when nothing changed.
      if (get().playerRecordingIndex === index) return;
      immerSet((state) => {
        state.playerRecordingIndex = index;
      });
    },

    attachedMoments: [],
    addAttachedMoment(moment) {
      immerSet((state) => {
        // Dedupe by frame (re-attaching the same frame replaces it), cap at 3, keep time-ordered.
        const rest = state.attachedMoments.filter((m) => m.recordingIndex !== moment.recordingIndex);
        if (rest.length >= 3) return; // already at the cap with distinct frames — ignore the new one
        state.attachedMoments = [...rest, moment].sort((a, b) => a.tSeconds - b.tSeconds);
      });
    },
    setAttachedMomentOverlay(recordingIndex, overlay, overlayView) {
      immerSet((state) => {
        const moment = state.attachedMoments.find((m) => m.recordingIndex === recordingIndex);
        if (!moment) return; // detached (or replaced) while the capture was in flight
        moment.overlay = overlay;
        moment.overlayView = overlayView;
        // The chip and its lightbox show the capture too, so what the user sees attached is what the
        // model is sent — probe markers, notes and all.
        moment.thumbnail = overlay;
      });
    },
    removeAttachedMoment(recordingIndex) {
      immerSet((state) => {
        state.attachedMoments = state.attachedMoments.filter((m) => m.recordingIndex !== recordingIndex);
      });
    },
    clearAttachedMoments() {
      immerSet((state) => {
        state.attachedMoments = [];
      });
    },
    snapshotMomentRequest: null,
    requestSnapshotMoment(purpose = 'qa', target) {
      immerSet((state) => {
        state.snapshotMomentRequest = { nonce: (state.snapshotMomentRequest?.nonce ?? 0) + 1, purpose, target };
      });
    },

    keyMoments: [],
    keyMomentsExpId: null,
    addKeyMoment(moment) {
      immerSet((state) => {
        // Dedupe by frame (re-marking replaces it), cap, keep time-ordered.
        const rest = state.keyMoments.filter((m) => m.recordingIndex !== moment.recordingIndex);
        if (rest.length >= MAX_KEY_MOMENTS) return;
        state.keyMoments = [...rest, moment].sort((a, b) => a.tSeconds - b.tSeconds);
      });
    },
    removeKeyMoment(recordingIndex) {
      immerSet((state) => {
        state.keyMoments = state.keyMoments.filter((m) => m.recordingIndex !== recordingIndex);
      });
    },
    setKeyMomentText(recordingIndex, text) {
      immerSet((state) => {
        const m = state.keyMoments.find((km) => km.recordingIndex === recordingIndex);
        if (m) m.text = text;
      });
    },
    reanchorKeyMoment(oldRecordingIndex, anchor) {
      immerSet((state) => {
        const m = state.keyMoments.find((km) => km.recordingIndex === oldRecordingIndex);
        if (!m) return;
        m.recordingIndex = anchor.recordingIndex;
        m.tSeconds = anchor.tSeconds;
        m.thumbnail = anchor.thumbnail;
        m.readings = anchor.readings;
        state.keyMoments.sort((a, b) => a.tSeconds - b.tSeconds);
      });
    },
    reanchorKeyMomentEnd(recordingIndex, endRecordingIndex, endTSeconds) {
      immerSet((state) => {
        const m = state.keyMoments.find((km) => km.recordingIndex === recordingIndex);
        if (!m) return;
        m.endRecordingIndex = endRecordingIndex;
        m.endTSeconds = endTSeconds;
      });
    },
    setKeyMoments(moments, expId) {
      immerSet((state) => {
        state.keyMoments = [...moments].sort((a, b) => a.tSeconds - b.tSeconds);
        state.keyMomentsExpId = expId;
      });
    },
    pendingSpanStart: null,
    setPendingSpanStart(moment) {
      immerSet((state) => {
        state.pendingSpanStart = moment;
      });
    },
    qaStreamingExpId: null,
    setQaStreaming(expId) {
      immerSet((state) => {
        state.qaStreamingExpId = expId;
      });
    },
    reportStreamingExpId: null,
    setReportStreaming(expId) {
      immerSet((state) => {
        state.reportStreamingExpId = expId;
      });
    },
    qaModel: readInitialQaModel(),
    setQaModel(model) {
      immerSet((state) => {
        state.qaModel = model;
      });
      try {
        localStorage.setItem('qa-model', model);
      } catch {
        // Ignore storage failures (private mode / quota) — the in-memory value still drives the UI.
      }
    },
    openAnalysisTabRequest: null,
    requestOpenAnalysisTab() {
      immerSet((state) => {
        state.openAnalysisTabRequest = { nonce: (state.openAnalysisTabRequest?.nonce ?? 0) + 1 };
      });
    },
    saveVideoRequest: null,
    requestSaveVideo() {
      immerSet((state) => {
        state.saveVideoRequest = { nonce: (state.saveVideoRequest?.nonce ?? 0) + 1 };
      });
    },
    openSaveCopyRequest: null,
    requestOpenSaveCopy() {
      immerSet((state) => {
        state.openSaveCopyRequest = { nonce: (state.openSaveCopyRequest?.nonce ?? 0) + 1 };
      });
    },

    workspaceMode: 'info',
    setWorkspaceMode(mode) {
      immerSet((state) => {
        state.workspaceMode = mode;
      });
    },

    toggleGraphOption(expId, option) {
      immerSet((state) => {
        let experiment = state.experimentMap.get(expId);
        if (!experiment) return;
        let options = experiment.graphsOptions ? [...experiment.graphsOptions] : [];
        const idx = options.indexOf(option);
        if (idx === -1) {
          // The Charts grid holds at most MAX_VISIBLE_CHARTS plots; refuse to enable a further chart beyond
          // that (overlays render on the image, not the grid, so they're never capped — nor is a chart laid
          // over the player). The chip UI disables inactive chips at the cap and the add-line handlers
          // warn, so this is the last-line invariant.
          // (Charts that are on with nothing to draw take no place, and give theirs up where the new one
          // needs it: withRoomInGrid.)
          if (CHART_GRAPH_OPTIONS.includes(option)) {
            const roomy = withRoomInGrid(experiment, state.thermometerMap);
            if (!roomy) return;
            if (roomy !== experiment) {
              experiment = roomy;
              options = [...(roomy.graphsOptions ?? [])];
            }
          }
          options.push(option);
        } else {
          options.splice(idx, 1);
          // The line overlay is independent of the T(r) chart (it renders whenever a line exists), so
          // turning the chart off leaves the lines — and any selection — untouched on the image.
          // A chart's drag-select tool goes with the chart.
          if (option === ExperimentGraphOption.lineProfile) {
            state.profileGradientMode = false;
            state.profileGradientRange = null;
          }
          if (option === ExperimentGraphOption.time) {
            state.timeFitMode = false;
            state.timeFitRange = null;
          }
        }
        // Any chip toggle exits the maximized single-chart view. While one chart is expanded it fills the
        // whole panel, so enabling another plot — or turning one off — would otherwise leave the maximized
        // chart in place and the change invisible, which reads as a dead button. Drop back to the grid so
        // the result shows. (Turning off the maximized chart itself lands here too.)
        if (state.maximizedChart !== null) state.maximizedChart = null;
        if (state.maximizedReading !== null) state.maximizedReading = null;
        // On the player only the chart's own toggle matters: a chart turned on lands in the grid, and one
        // turned off behind a maximized player chart was out of sight anyway.
        if (state.maximizedPlayerChart === option) state.maximizedPlayerChart = null;
        const next = { ...experiment, graphsOptions: options };
        // A chart turned off while it sits on the player leaves the player too — so turning it back on
        // later puts it in the grid, not straight back over the frame. (Only then is chartSettings
        // touched: an experiment without any keeps the key absent, never undefined.)
        const onPlayer = experiment.chartSettings?.onPlayer;
        if (experiment.chartSettings && onPlayer?.includes(option)) {
          next.chartSettings = { ...experiment.chartSettings, onPlayer: onPlayer.filter((o) => o !== option) };
        }
        state.experimentMap.set(expId, next);
      });
    },

    maximizedChart: null,
    setMaximizedChart(option) {
      immerSet((state) => {
        state.maximizedChart = option;
        if (option !== null) state.maximizedReading = null;
      });
    },

    maximizedReading: null,
    setMaximizedReading(key) {
      immerSet((state) => {
        state.maximizedReading = key;
        if (key !== null) state.maximizedChart = null;
      });
    },
    toggleReadingChart(expId, key) {
      immerSet((state) => {
        let exp = state.experimentMap.get(expId);
        if (!exp) return;
        const on = exp.chartSettings?.readings ?? [];
        let readings: string[];
        if (on.includes(key)) readings = on.filter((k) => k !== key);
        else {
          // The chips are disabled at the cap; this is the last-line invariant.
          const roomy = withRoomInGrid(exp, state.thermometerMap);
          if (!roomy) return;
          exp = roomy;
          readings = [...(exp.chartSettings?.readings ?? []), key];
        }
        // (Any chip pressed leaves the maximized view, as with the other charts: the change must show.)
        state.maximizedChart = null;
        state.maximizedReading = null;
        const prev = exp.chartSettings;
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter, readings } });
      });
    },
    toggleReadingChartKind(expId, key, kind) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const prev = exp.chartSettings;
        const now = prev?.readingsHidden ?? [];
        const same = (h: { chart: string; kind: string }) => h.chart === key && h.kind === kind;
        const readingsHidden = now.some(same) ? now.filter((h) => !same(h)) : [...now, { chart: key, kind }];
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter, readingsHidden } });
      });
    },
    setRatePer(expId, per) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp || (exp.chartSettings?.ratePer ?? 's') === per) return;
        const prev = exp.chartSettings;
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter, ratePer: per } });
      });
    },

    maximizedPlayerChart: null,
    setMaximizedPlayerChart(option) {
      immerSet((state) => {
        state.maximizedPlayerChart = option;
      });
    },

    toggleChartOverlay(expId, option) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const prev = exp.chartSettings;
        // Rebuilt from the effective list, so an entry whose chart is no longer enabled is pruned here
        // rather than counting toward the cap.
        const current = chartsOnPlayer(exp.graphsOptions, prev?.onPlayer);
        let onPlayer: ExperimentGraphOption[];
        if (current.includes(option)) {
          // Back into the grid — which a chart on the player doesn't count against, so it may have filled
          // up meanwhile. The return button warns; this is the last-line invariant.
          if (gridOf(exp, state.thermometerMap).count >= MAX_VISIBLE_CHARTS) return;
          onPlayer = current.filter((o) => o !== option);
        } else {
          // The chart buttons warn at the cap; this is the last-line invariant.
          if (current.length >= MAX_OVERLAY_CHARTS) return;
          onPlayer = [...current, option];
          // The chart leaves the panel, so a maximized view of it drops back to the grid. (Its drag-select
          // tool, if armed, goes along: the fitted lines still draw on the player.)
          if (state.maximizedChart === option) state.maximizedChart = null;
        }
        // Whichever way a chart moved, the player drops back to its stacked halves: a chart arriving there
        // would otherwise land hidden behind a maximized one, and a maximized one leaving takes its
        // full-frame view along.
        if (state.maximizedPlayerChart !== null) state.maximizedPlayerChart = null;
        // Same materialise-line+scatter discipline as the chart-setting patchers below. `onPlayer` is
        // always a concrete array (chartSettings is persisted whole, and Firestore rejects undefined).
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter, onPlayer } });
      });
    },

    // The three chart-setting patchers all spread the previous chartSettings FIRST, then re-assert the
    // required line + scatter planes, so editing one plane never drops a sibling plane (profile — or any
    // key added later). Each plane materialises from its defaults the first time it's touched.
    setLineChartSetting(expId, patch) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const prev = exp.chartSettings;
        const line = { ...(prev?.line ?? DEFAULT_LINE_CHART_SETTINGS), ...patch };
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter } });
      });
    },
    setScatterChartSetting(expId, patch) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const prev = exp.chartSettings;
        const scatter = { ...(prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS), ...patch };
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter } });
      });
    },
    setProfileChartSetting(expId, patch) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const prev = exp.chartSettings;
        const profile = { ...(prev?.profile ?? DEFAULT_PROFILE_CHART_SETTINGS), ...patch };
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter, profile } });
      });
    },
    setHistogramChartSetting(expId, patch) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const prev = exp.chartSettings;
        const histogram = { ...(prev?.histogram ?? DEFAULT_HISTOGRAM_CHART_SETTINGS), ...patch };
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter, histogram } });
      });
    },
    setIsothermSetting(expId, patch) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const prev = exp.chartSettings;
        // `lockedLevels` is always concrete (array or null) — never undefined — so nothing undefined reaches
        // Firestore (chartSettings is persisted whole). Same materialise-line+scatter discipline as siblings.
        const isotherm = { ...(prev?.isotherm ?? DEFAULT_ISOTHERM_SETTINGS), ...patch };
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter, isotherm } });
      });
    },
    setPlayerViewMode(expId, mode) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp || (exp.chartSettings?.viewMode ?? 'ir') === mode) return;
        const prev = exp.chartSettings;
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter, viewMode: mode } });
      });
    },
    setScaleLock(expId, range) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const prev = exp.chartSettings;
        const was = prev?.scaleLock ?? null;
        if (was === null ? range === null : range !== null && was.min === range.min && was.max === range.max) return;
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        // (null, not a missing key: nothing undefined reaches Firestore.)
        const scaleLock = range ? { min: range.min, max: range.max } : null;
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter, scaleLock } });
      });
    },
    setPlayerPalette(expId, palette) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const prev = exp.chartSettings;
        if ((prev?.palette ?? null) === palette) return;
        const line = prev?.line ?? DEFAULT_LINE_CHART_SETTINGS;
        const scatter = prev?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS;
        // (null, not a missing key: nothing undefined reaches Firestore.)
        state.experimentMap.set(expId, { ...exp, chartSettings: { ...prev, line, scatter, palette } });
      });
    },
    addProfileLine(expId, endpoints) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const lines = settleLines(exp.profileLines ?? []);
        if (lines.length >= MAX_PROFILE_LINES) return;
        // Hand-drawn add supplies the endpoints; the (legacy) default add drops a staggered horizontal line.
        const made = endpoints ? makeProfileLineAt(endpoints) : makeProfileLine(lines.length);
        // Its label and colour on the way in, like a thermometer: kept when other lines are deleted.
        const line = { ...made, ...newLineIdentity(made, lines) };
        // The first thermoruler on the frame brings T(r) with it (withChartOpened).
        const brought = chartBroughtBy({ line }, { profileLines: lines, sensors: exp.sensors ?? [] });
        state.experimentMap.set(
          expId,
          withChartOpened({ ...exp, profileLines: [...lines, line] }, brought, state.thermometerMap),
        );
        showOrHideOnFrame(state, expId, [lineHideKind(line)], false);
        // Select the new line so it's highlighted on the image — the visible feedback for the add, now
        // that adding a line no longer opens the Charts panel.
        const sel = emptyFrameSelection();
        sel.profileLines = [line.id];
        state.frameSelection = sel;
      });
    },
    addShapedProfileLine(expId, geo) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const lines = settleLines(exp.profileLines ?? []);
        if (lines.length >= MAX_PROFILE_LINES) return;
        const made = makeShapedLine(geo);
        const line = { ...made, ...newLineIdentity(made, lines) };
        // The first thermoprotractor brings T(θ) with it; a heat flow arrow has no chart of its own.
        const brought = chartBroughtBy({ line }, { profileLines: lines, sensors: exp.sensors ?? [] });
        state.experimentMap.set(
          expId,
          withChartOpened({ ...exp, profileLines: [...lines, line] }, brought, state.thermometerMap),
        );
        showOrHideOnFrame(state, expId, [lineHideKind(line)], false);
        const sel = emptyFrameSelection();
        sel.profileLines = [line.id];
        state.frameSelection = sel;
      });
    },
    updateProfileLine(expId, line) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const lines = exp.profileLines ?? [];
        state.experimentMap.set(expId, { ...exp, profileLines: lines.map((l) => (l.id === line.id ? line : l)) });
      });
    },
    renameProfileLine(expId, id, name) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        const lines = exp.profileLines ?? [];
        state.experimentMap.set(expId, {
          ...exp,
          // A cleared name goes back to a numbered label — the line's place, or the lowest number free.
          profileLines: settleLines(lines.map((l) => (l.id === id ? { ...l, name: name?.trim() || undefined } : l))),
        });
      });
    },
    removeProfileLine(expId, id) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        // The lines that stay keep the labels and colours they had: R1 gone leaves P2 as P2.
        const lines = settleLines(exp.profileLines ?? []);
        state.experimentMap.set(expId, { ...exp, profileLines: lines.filter((l) => l.id !== id) });
        dropFromFrameSelection(state, 'profileLines', [id]);
        if (state.hoveredProfileLineId === id) state.hoveredProfileLineId = null;
      });
    },
    removeAllProfileLines(expId) {
      immerSet((state) => {
        const exp = state.experimentMap.get(expId);
        if (!exp) return;
        state.experimentMap.set(expId, { ...exp, profileLines: [] });
        if (state.frameSelection.profileLines.length) state.frameSelection.profileLines = [];
        state.hoveredProfileLineId = null;
      });
    },

    commentMap: new Map(),
    setComment(id, comment) {
      immerSet((state) => {
        state.commentMap.set(id, comment);
      });
    },
    analyzerAnnotations: new Map(),
    setAnalyzerAnnotations(expId, annotations) {
      immerSet((state) => {
        state.analyzerAnnotations.set(expId, annotations);
      });
    },
    analyzerHistory: { expId: null, present: null, past: [], future: [] },
    annotationsRestoreNonce: 0,
    thermoRefreshNonce: 0,
    initAnalyzerHistory(expId, snapshot) {
      immerSet((state) => {
        state.analyzerHistory = { expId, present: snapshot, past: [], future: [] };
      });
    },
    rebaselineAnalyzerHistory(snapshot) {
      immerSet((state) => {
        if (state.analyzerHistory.present) state.analyzerHistory.present = snapshot;
      });
    },
    reconcileAnalyzerHistoryProbes({ add = [], removeIds = [] }) {
      if (add.length === 0 && removeIds.length === 0) return;
      immerSet((state) => {
        const h = state.analyzerHistory;
        if (!h.present) return;
        const drop = new Set(removeIds);
        const fold = (snap: AnalysisEditSnapshot): AnalysisEditSnapshot => {
          const thermometers = snap.thermometers.filter((t) => !drop.has(t.id));
          const ids = snap.thermometersId.filter((id) => !drop.has(id));
          for (const t of add) {
            if (!ids.includes(t.id)) {
              thermometers.push({ ...t });
              ids.push(t.id);
            }
          }
          return {
            ...snap,
            thermometers,
            thermometersId: ids,
            // A snapshot that selected a probe the server removed must not restore a dangling selection.
            selection: { ...snap.selection, thermometers: snap.selection.thermometers.filter((id) => !drop.has(id)) },
          };
        };
        h.present = fold(h.present);
        h.past = h.past.map(fold);
        h.future = h.future.map(fold);
      });
    },
    commitAnalyzerHistory(snapshot) {
      immerSet((state) => {
        const h = state.analyzerHistory;
        if (!h.present) {
          h.present = snapshot;
          return;
        }
        if (analyzerSnapshotSig(h.present) === analyzerSnapshotSig(snapshot)) return;
        h.past.push(h.present);
        if (h.past.length > MAX_ANALYZER_HISTORY) h.past.shift();
        h.present = snapshot;
        h.future = [];
      });
    },
    undoAnalyzer() {
      immerSet((state) => {
        const h = state.analyzerHistory;
        if (!h.expId || !h.present || h.past.length === 0) return;
        h.future.unshift(h.present);
        const prev = h.past.pop() as AnalysisEditSnapshot;
        h.present = prev;
        applyAnalyzerSnapshot(state, h.expId, prev);
      });
    },
    redoAnalyzer() {
      immerSet((state) => {
        const h = state.analyzerHistory;
        if (!h.expId || !h.present || h.future.length === 0) return;
        h.past.push(h.present);
        const next = h.future.shift() as AnalysisEditSnapshot;
        h.present = next;
        applyAnalyzerSnapshot(state, h.expId, next);
      });
    },
    resetAnalyzerHistory() {
      immerSet((state) => {
        state.analyzerHistory = { expId: null, present: null, past: [], future: [] };
      });
    },
    clearAnalysisCaches() {
      immerSet((state) => {
        state.analyzerHistory = { expId: null, present: null, past: [], future: [] };
        state.thermometerMap.clear();
        state.commentMap.clear();
        state.analyzerAnnotations.clear();
        state.keyframeSeek = null;
        state.playSpanRequest = null;
        state.pauseRequest = null;
        state.playerPlaying = false;
        state.activeSpanStart = null;
        state.playerFrameRate = null;
        state.playerRecordingIndex = null;
        state.attachedMoments = [];
        state.keyMoments = [];
        // Null the owner id so the persistence subscription treats this reset (which may fire while the
        // subscription is still live on analyzer unmount) as "not this experiment's edit" and skips the
        // save — otherwise it would write [] over the doc and wipe the saved moments.
        state.keyMomentsExpId = null;
        state.pendingSpanStart = null;
        state.snapshotMomentRequest = null;
        state.openAnalysisTabRequest = null;
        state.openSaveCopyRequest = null;
        state.saveVideoRequest = null;
        state.workspaceMode = 'info';
        state.maximizedChart = null;
        state.maximizedReading = null;
        state.maximizedPlayerChart = null;
        state.frameSelection = emptyFrameSelection();
        state.profileGradientMode = false;
        state.profileGradientRange = null;
        state.timeFitMode = false;
        state.timeFitRange = null;
      });
    },
    transportClock: 'recording',
    setTransportClock(clock) {
      immerSet((state) => {
        state.transportClock = clock;
      });
    },

    // The °C / °F the analyzer shows. An open experiment sets it to its saved unit (savedView.unit, see
    // useTemperatureUnitMemory — the owner's choice, which everyone then sees); this browser's last choice
    // (viewerPrefs) is the opening value for an experiment saved before that existed.
    temperatureUnit:
      readViewerPref<string>('temperatureUnit', TemperatureUnit.celsius) === TemperatureUnit.fahrenheit
        ? TemperatureUnit.fahrenheit
        : TemperatureUnit.celsius,
    toggleTemperatureUnit() {
      immerSet((state) => {
        state.temperatureUnit =
          state.temperatureUnit === TemperatureUnit.celsius ? TemperatureUnit.fahrenheit : TemperatureUnit.celsius;
        writeViewerPref('temperatureUnit', state.temperatureUnit);
      });
    },
    setTemperatureUnit(unit) {
      immerSet((state) => {
        state.temperatureUnit = unit;
      });
    },
  };
});

export default useCommonStore;
