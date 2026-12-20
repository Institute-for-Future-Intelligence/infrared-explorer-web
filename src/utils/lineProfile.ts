import { ProfileLine } from '../types';
import { PRESET_COLORS, seriesColor } from './constants';
import { freeColorIndex, freeNumber, settleSensors } from './sensorIdentity';
import {
  ArcShape,
  FlowArrow,
  FlowShape,
  HeatFlow,
  PATH_MAX_POINTS,
  PathShape,
  RulerGeometry,
  arcPoint,
  arcRingScale,
  arcRings,
  flowPoints,
  flowRegion,
  heatFlow,
  heatFlowArrows,
  pathLengthPx,
  pathPointsAt,
} from '../measure/core/probeShapes';

// Cap on transects per experiment — one per PRESET_COLORS entry so every line gets a distinct colour.
export const MAX_PROFILE_LINES = 8;

// A line's colour — shared by the overlay, the manager chips, and the chart series so a line looks the
// same everywhere: the one kept on it (ProfileLine.colorIndex), or, saved without, its place among the lines.
export const lineColor = (line: Pick<ProfileLine, 'colorIndex'>, index: number) => seriesColor(line, index);
// The colour the next line added will take: the lowest one no line has (see newLineIdentity).
export const nextLineColor = (lines: readonly ProfileLine[]) =>
  PRESET_COLORS[freeColorIndex(lines) % PRESET_COLORS.length];

const newLineId = (): string =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `pl-${Date.now()}-${Math.round(Math.random() * 1e6)}`;

// A new transect: a horizontal line across the middle (A left, B right), staggered down the frame by index
// so successive additions don't stack exactly on top of each other. Spread over the full cap (0.15 → 0.85
// for indices 0..MAX_PROFILE_LINES-1) so every default line gets a distinct row. Fractional [0,1] coords.
export const makeProfileLine = (index: number): ProfileLine => {
  const y = 0.15 + (index % MAX_PROFILE_LINES) * 0.1;
  return { id: newLineId(), x1: 0.2, y1: y, x2: 0.8, y2: y };
};

// ---- The four kinds of line ----------------------------------------------------------------------------
// A profile line is a thermoruler (the segment A→B — or, once it has been folded, the segments of
// `path`: still a thermoruler, but its own kind here, 'path'), a thermoprotractor (its points on `arc`, or
// on several rings of it) or a heat flow arrow (a lattice of points inside `flow`) — the app's line
// probes, kept the same way (types.ts ProfileLine; the geometry is the app's own,
// measure/core/probeShapes.ts).
export type LineKind = 'ruler' | 'arc' | 'flow' | 'path';

const finite = (...values: unknown[]) => values.every((v) => typeof v === 'number' && Number.isFinite(v));

// A line's arc / region, when the document carries a whole one. Anything less (a field missing, a size of
// zero — a document is not validated on the way in) reads as no shape, and the line as a thermoruler.
export const arcOf = (line: Pick<ProfileLine, 'arc'>): ArcShape | null => {
  const a = line.arc;
  return a && finite(a.cx, a.cy, a.rx, a.ry, a.start, a.sweep) && a.rx > 0 && a.ry > 0 && a.sweep > 0 ? a : null;
};
export const flowOf = (line: Pick<ProfileLine, 'arc' | 'flow'>): FlowShape | null => {
  const r = line.flow;
  return !arcOf(line) && r && finite(r.cx, r.cy, r.rx, r.ry) && r.rx > 0 && r.ry > 0 ? r : null;
};
// A folded thermoruler's path: two to PATH_MAX_POINTS points, every coordinate a number.
export const pathOf = (line: Pick<ProfileLine, 'arc' | 'flow' | 'path'>): PathShape | null => {
  const p = line.path;
  return !arcOf(line) &&
    !flowOf(line) &&
    p &&
    Array.isArray(p.points) &&
    p.points.length >= 2 &&
    p.points.length <= PATH_MAX_POINTS &&
    p.points.every((v) => v && finite(v.x, v.y))
    ? p
    : null;
};
export const lineKind = (line: Pick<ProfileLine, 'arc' | 'flow' | 'path'>): LineKind =>
  arcOf(line) ? 'arc' : flowOf(line) ? 'flow' : pathOf(line) ? 'path' : 'ruler';
// The lines T(r) plots: the thermorulers, straight and folded.
export const isRuler = (line: Pick<ProfileLine, 'arc' | 'flow' | 'path'>) =>
  lineKind(line) === 'ruler' || lineKind(line) === 'path';

// The default label: R = thermoruler, folded or not (L, for line, until 2026-11-30), P = thermoprotractor,
// H = heat flow arrow — each by its own initial, as T is a thermometer — numbered by the line's
// place among ALL the lines, as the app numbers its line probes (its rulerDefaultLabel). This is what a
// line saved without a name reads; one added here is named at once and keeps that label (settleLines below).
const LABEL_PREFIX: Record<LineKind, string> = { ruler: 'R', arc: 'P', flow: 'H', path: 'R' };
export const lineDefaultLabel = (line: Pick<ProfileLine, 'arc' | 'flow' | 'path'>, index: number) =>
  `${LABEL_PREFIX[lineKind(line)]}${index + 1}`;
export const lineLabel = (line: ProfileLine, index: number) => line.name?.trim() || lineDefaultLabel(line, index);

// A line keeps its label and its colour, like a thermometer (utils/sensorIdentity): deleting R1 leaves P2
// as P2, in the colour it had. So both are kept on the line — a new line gets them on the way in (the
// lowest number no line of any kind carries, the lowest colour none has), and the ones saved without are
// given them where they stand when the list is about to change. lineLabel's and lineColor's
// place-in-the-list reading is what such a line shows until then.
const LINE_LABEL = /^[RPHL](\d+)$/i;
const numberedLabel = (line: Pick<ProfileLine, 'arc' | 'flow' | 'path'>, n: number) =>
  `${LABEL_PREFIX[lineKind(line)]}${n}`;
export const settleLines = (lines: readonly ProfileLine[]): ProfileLine[] =>
  settleSensors(lines, LINE_LABEL, numberedLabel);
export const newLineIdentity = (
  line: Pick<ProfileLine, 'arc' | 'flow' | 'path'>,
  lines: readonly ProfileLine[],
): { name: string; colorIndex: number } => ({
  name: numberedLabel(line, freeNumber(lines, LINE_LABEL)),
  colorIndex: freeColorIndex(lines),
});

// What a profile line is known to carry here. Anything else on one was put there by a later version — a
// shape this page does not know, which it draws as the segment between its two ends — and is written back
// as it came: it is not this version's to drop (docs/instruments-architecture-plan.md §5).
const PROFILE_LINE_FIELDS = new Set([
  'id',
  'name',
  'colorIndex',
  'x1',
  'y1',
  'x2',
  'y2',
  'lengthCm',
  'arc',
  'flow',
  'path',
  'primary',
  'k',
]);
export const unknownLineFields = (line: object): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(line).filter(([key, value]) => !PROFILE_LINE_FIELDS.has(key) && value !== undefined),
  );

// What a line is called in a sentence ("Delete this …?").
export const LINE_NOUN: Record<LineKind, string> = {
  ruler: 'thermoruler',
  arc: 'thermoprotractor',
  flow: 'heat flow arrow',
  path: 'thermoruler',
};

// A new thermoprotractor / heat flow arrow from the app's own newArcAt / newFlowAt result. Name is omitted
// so the label falls back to P{n} / H{n}.
export const makeShapedLine = (geo: RulerGeometry): ProfileLine => ({
  id: newLineId(),
  x1: geo.x1,
  y1: geo.y1,
  x2: geo.x2,
  y2: geo.y2,
  ...(geo.arc ? { arc: geo.arc } : {}),
  ...(geo.flow ? { flow: geo.flow } : {}),
  ...(geo.path ? { path: geo.path } : {}),
});

// A transect from hand-drawn endpoints (fractional [0,1], A = press point, B = release point). Name is
// omitted so the overlay falls back to R{n}. Endpoints are taken as given — the caller clamps to the frame
// and enforces the minimum length before adding.
export const makeProfileLineAt = (e: { x1: number; y1: number; x2: number; y2: number }): ProfileLine => ({
  id: newLineId(),
  x1: e.x1,
  y1: e.y1,
  x2: e.x2,
  y2: e.y2,
});

// Sample-count bounds. Enough points to render a smooth curve on a long diagonal, capped so a full-frame
// line stays cheap to recompute every frame.
const MIN_SAMPLES = 16;
const MAX_SAMPLES = 240;

// Keep the line from collapsing to a point (which would make the T(r) axis meaningless). Fractional units.
export const MIN_PROFILE_LENGTH = 0.05;

export interface ProfileSample {
  pos: number; // position along the line, 0 at A → 1 at B
  tempC: number; // temperature in Celsius (nearest-pixel sample)
}

/**
 * Sample the per-pixel temperature grid along the line A→B for one frame. Nearest-neighbour (no
 * bilinear blend) so a reading names a real pixel's temperature, matching the spotmeter / point-probe
 * semantics rather than reporting an interpolated value. Returns Celsius; the chart converts for display.
 *
 * `temps` is a decoded frame's Celsius plane (row-major, idx = y*width + x) — pass getDecodedFrame(buffer).temps
 * so the expensive inflate is shared with the other overlays, not repeated here. A truncated frame's
 * out-of-range pixels read as the format's -273.15 sentinel, exactly as the isotherm/3D consumers see them.
 */
// On-image pixel length of a transect for a frame of the given dimensions. The gradient tool divides a
// per-position slope by this to report °/pixel when the user hasn't calibrated a real length.
export const linePixelLength = (line: ProfileLine, width: number, height: number): number => {
  const path = pathOf(line);
  // (A folded thermoruler's length is all its segments', not the gap between its ends.)
  return path
    ? pathLengthPx(path, width, height)
    : Math.hypot((line.x2 - line.x1) * width, (line.y2 - line.y1) * height);
};

// Where the fraction `pos` (0 at A → 1 at B) along a thermoruler is on the frame, as fractions of it —
// along all its segments when it is folded.
export const linePointAt = (line: ProfileLine, pos: number): { fx: number; fy: number } => {
  const path = pathOf(line);
  return path
    ? pathPointsAt(path, [pos])[0]
    : { fx: line.x1 + (line.x2 - line.x1) * pos, fy: line.y1 + (line.y2 - line.y1) * pos };
};

export interface LinearFit {
  slope: number; // d(y)/d(x): here temperature (display unit) per unit of normalized position (0→1)
  intercept: number; // y at x = 0
  r2: number; // coefficient of determination, clamped to [0,1] (1 = perfectly linear)
  n: number; // points used
}

/**
 * Ordinary least-squares fit of y vs x over the given points — the maths behind the T(r) gradient tool
 * (y = temperature, x = position along the transect). Returns null when fewer than two finite points
 * remain or x has no spread (a vertical fit has no defined slope). r2 comes from the correlation identity
 * so it needs a single pass; it's clamped to [0,1] and reported as 1 for a perfectly flat series (constant
 * temperature is an exact zero-gradient fit).
 */
export const linearFit = (pts: { x: number; y: number }[]): LinearFit | null => {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const { x, y } of pts) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    n++;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
  }
  if (n < 2) return null;
  const denomX = n * sxx - sx * sx;
  if (denomX < 1e-12) return null; // no spread in x → slope undefined
  const cov = n * sxy - sx * sy;
  const slope = cov / denomX;
  const intercept = (sy - slope * sx) / n;
  const denomY = n * syy - sy * sy;
  const r2 = denomY > 1e-12 ? Math.min(1, Math.max(0, (cov * cov) / (denomX * denomY))) : 1;
  return { slope, intercept, r2, n };
};

// One pixel of a decoded frame at a fractional position (nearest, clamped into the frame — as below).
const pixelAt = (temps: Float32Array, width: number, height: number, fx: number, fy: number) => {
  const px = Math.min(width - 1, Math.max(0, Math.floor(fx * width)));
  const py = Math.min(height - 1, Math.max(0, Math.floor(fy * height)));
  return temps[py * width + px];
};

/**
 * A thermoprotractor's profile for one frame: `samples` nearest-pixel readings evenly spaced in ANGLE from
 * end A (pos 0) round to end B (pos 1) — the reading at pos p is at the angle p·sweep along the arc.
 */
export const sampleArcProfile = (
  temps: Float32Array,
  width: number,
  height: number,
  arc: ArcShape,
  samples: number,
): ProfileSample[] => {
  const n = Math.max(1, samples);
  const out: ProfileSample[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    const p = arcPoint(arc, arc.start + arc.sweep * t);
    out[i] = { pos: t, tempC: pixelAt(temps, width, height, p.fx, p.fy) };
  }
  return out;
};

// The temperatures at a heat flow arrow's measure points (the app's flowPoints: its outline's lattice at
// its density, in the app's order) for one frame. Off-image / truncated pixels (the format's -273.15
// sentinel) are NaN: no reading.
const flowValues = (temps: Float32Array, width: number, height: number, flow: FlowShape) =>
  flowPoints(flow).map((p) => {
    const t = pixelAt(temps, width, height, flow.cx + p.u * flow.rx, flow.cy + p.v * flow.ry);
    return Number.isFinite(t) && t > -273 ? t : NaN;
  });

/**
 * What a heat flow arrow reads in one frame as ONE number: the plane fitted through all its measure
 * points (the app's heatFlow) — the label's "how far the temperature falls across the region".
 * `viewWidth` / `viewHeight` are the frame's size ON SCREEN, in any one unit — the direction of the flow
 * is a direction on the picture, and the region's two half extents are stored as fractions of two
 * different lengths. Null when too few points have a reading.
 */
export const sampleHeatFlow = (
  temps: Float32Array,
  width: number,
  height: number,
  flow: FlowShape,
  viewWidth: number,
  viewHeight: number,
): HeatFlow | null => heatFlow(flowValues(temps, width, height, flow), flowRegion(flow, viewWidth, viewHeight));

/**
 * And what it DRAWS: a small arrow on every measure point, each the flow at that point — its direction
 * and its length from the readings beside it (the app's heatFlowArrows). In the view's units, each from
 * the region's centre.
 */
export const sampleHeatFlowArrows = (
  temps: Float32Array,
  width: number,
  height: number,
  flow: FlowShape,
  viewWidth: number,
  viewHeight: number,
): FlowArrow[] => heatFlowArrows(flowValues(temps, width, height, flow), flowRegion(flow, viewWidth, viewHeight));

export const sampleLineProfile = (
  temps: Float32Array,
  width: number,
  height: number,
  line: ProfileLine,
  // Force a fixed sample count. The multi-line chart passes one so every transect yields the same number of
  // points at the same normalized positions, letting the series share one X-row set; omit for length-scaled.
  samples?: number,
): ProfileSample[] => {
  const dxFrac = line.x2 - line.x1;
  const dyFrac = line.y2 - line.y1;
  // A folded thermoruler is sampled along all its segments: the same evenly spaced positions, of its
  // whole length (the app's pathPointsAt).
  const path = pathOf(line);
  // Point count scales with the line's pixel length (a longer line gets more samples), clamped — unless a
  // fixed count is requested.
  const pixelLength = linePixelLength(line, width, height);
  const n = samples ?? Math.min(MAX_SAMPLES, Math.max(MIN_SAMPLES, Math.ceil(pixelLength)));
  const along = path
    ? pathPointsAt(
        path,
        Array.from({ length: n }, (_, i) => (n === 1 ? 0 : i / (n - 1))),
      )
    : null;

  const out: ProfileSample[] = new Array(n);
  const maxX = width - 1;
  const maxY = height - 1;
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    const fx = along ? along[i].fx : line.x1 + dxFrac * t;
    const fy = along ? along[i].fy : line.y1 + dyFrac * t;
    // Nearest pixel; clamp so an endpoint sitting exactly on the far edge (fraction 1) stays in bounds.
    const px = Math.min(maxX, Math.max(0, Math.floor(fx * width)));
    const py = Math.min(maxY, Math.max(0, Math.floor(fy * height)));
    out[i] = { pos: t, tempC: temps[py * width + px] };
  }
  return out;
};

// ---- A line as one number a frame: its mean ------------------------------------------------------------
// What T(t) plots against time (LineChartSettings.lines) — and, taken round a thermoprotractor at every
// radius from its centre out to its arc, what T(ρ) plots against the radius (radialMeanC).

// How many readings a mean is taken over: about one per frame pixel of a half circle that fills the frame.
export const MEAN_SAMPLES = 120;

/** The mean of a profile's readings (°C); NaN when none of it has one (the format's -273.15 is no reading). */
export const profileMeanC = (samples: readonly ProfileSample[]): number => {
  let sum = 0;
  let n = 0;
  for (const s of samples) {
    if (Number.isFinite(s.tempC) && s.tempC > -273) {
      sum += s.tempC;
      n++;
    }
  }
  return n ? sum / n : NaN;
};

/**
 * The mean temperature round a thermoprotractor at one radius (°C): along the arc about its centre whose
 * radius is `radius` of its own (1 = the arc it draws; 0 = the centre, where the arc is the one pixel
 * there), over the angle it spans. T(ρ) is this against the radius — a curve for any protractor, with
 * rings or without (user, 2026-12-15) — and a ring's mean is this at the ring's radius.
 */
export const radialMeanC = (
  temps: Float32Array,
  width: number,
  height: number,
  arc: ArcShape,
  radius: number,
): number => {
  const k = Math.max(0, radius);
  return profileMeanC(
    sampleArcProfile(
      temps,
      width,
      height,
      { cx: arc.cx, cy: arc.cy, rx: arc.rx * k, ry: arc.ry * k, start: arc.start, sweep: arc.sweep },
      k > 0 ? MEAN_SAMPLES : 1,
    ),
  );
};

/** The mean temperature along one ring of a thermoprotractor (°C; ring 0 is its own arc). */
export const ringMeanC = (temps: Float32Array, width: number, height: number, arc: ArcShape, ring: number): number =>
  radialMeanC(temps, width, height, arc, arcRingScale(arc, ring));

/**
 * How many means a line has in a frame: one for a thermoruler (along it, every segment of a folded one),
 * one for each ring of a thermoprotractor — and none for a heat flow arrow, whose reading is a direction.
 */
export const lineMeanCount = (line: Pick<ProfileLine, 'arc' | 'flow' | 'path'>): number => {
  const arc = arcOf(line);
  return arc ? arcRings(arc) : flowOf(line) ? 0 : 1;
};

/** A line's mean temperature in one frame (°C): along a thermoruler, or along ring `ring` of a thermoprotractor. */
export const lineMeanC = (temps: Float32Array, width: number, height: number, line: ProfileLine, ring = 0): number => {
  const arc = arcOf(line);
  return arc
    ? ringMeanC(temps, width, height, arc, ring)
    : profileMeanC(sampleLineProfile(temps, width, height, line, MEAN_SAMPLES));
};

// How each ring of a thermoprotractor is stroked on a chart, from its own arc inward: every ring has the
// line's colour, the inner ones a dash of their own — and the further in the ring, the less of a line its
// stroke is (user, 2026-12-08: "从实到虚"): solid, then dashes that shorten as their gaps widen, down to
// dots, so the order of the strokes is the order of the rings. (The app's T(θ) has a list of its own, in
// its components/charts/LineChart.tsx.)
export const RING_DASH: (string | undefined)[] = [undefined, '10 2', '6 3', '3 3', '1 4'];

/** A ring's name on a chart: the protractor's, and the ring's radius as a part of its own ("P1 67%"). */
export const ringLabel = (name: string, arc: ArcShape, ring: number): string =>
  `${name} ${Math.round(arcRingScale(arc, ring) * 100)}%`;
