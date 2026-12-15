/*
 * Where a line probe's measure points are.
 *
 * A thermoruler samples N points along a segment — or, once it has been
 * folded, along a line of several straight segments (ThermorulerProbe.path).
 * The thermoprotractor and the heat flow arrow are the same probe with the
 * points somewhere else — on an arc, or on several concentric ones
 * (ThermorulerProbe.arc), and on a lattice inside an ellipse or a rectangle
 * (ThermorulerProbe.flow)
 * — so the series registry, the sampling loops, persistence and the exports
 * carry them unchanged. This module is the one place that knows the shapes:
 * the point positions (shapePoints, which rulerFractions delegates to), the
 * drag geometry the overlay uses, and what a heat flow arrow makes of its
 * points' temperatures.
 *
 * Pure, and it imports nothing: no theme, no React, no native, not even this
 * app's types — the website runs the same file (its scripts/sync-lab-core.mjs
 * copies it to src/measure/core/; edit it here, never there). Coordinates are
 * normalized (0..1 of the picture) unless a name says px.
 *
 * Angles are degrees as a protractor reads them on screen — 0 to the right,
 * counter-clockwise positive — so with the picture's y running DOWN a point at
 * angle a sits at (cx + rx·cos a, cy − ry·sin a).
 */

/**
 * A thermoruler bent into an arc — the thermoprotractor. Centre and radii are
 * normalized like every probe coordinate: `rx` is the radius as a fraction of
 * the image WIDTH and `ry` the same radius as a fraction of its HEIGHT, so the
 * arc is a circle on the picture and no sampler has to know the aspect ratio.
 * Angles are degrees as a protractor reads them on screen: 0 points right,
 * counter-clockwise is positive. The arc runs from `start` (end A) through
 * `sweep` degrees counter-clockwise to end B; a sweep of 360 is a full ring.
 */
export interface ArcShape {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  start: number;
  /** (0, 360]. */
  sweep: number;
  /**
   * How many concentric arcs it reads: this one and `rings` − 1 more inside
   * it, each over the same angle. 1–5; absent = 1, the arc alone. See arcRings.
   */
  rings?: number;
  /**
   * Where the inner rings are, once one has been dragged: the radius of each
   * as a part of the arc's own, from the outermost of them inward (`rings` − 1
   * numbers, each under 1 and under the one before). Absent = evenly spaced
   * toward the centre. See arcRingScale.
   */
  radii?: number[];
}

/** A point of a folded thermoruler — an end or a joint — as fractions of the picture. */
export interface PathPoint {
  x: number;
  y: number;
}

/**
 * A thermoruler folded at joints: straight segments from its end A (the first
 * point) through each joint to its end B (the last), up to PATH_MAX_POINTS
 * points in all. A ruler carries one only while it is folded — with its last
 * joint taken out it is the plain segment again (rulerFromPath) — so a ruler
 * nobody folded is the four numbers it always was. Its measure points are evenly spaced
 * along its length ON SCREEN, which a sampler that knows only fractions finds
 * with `aspect` — the picture's width over its height, set by whatever last
 * edited the shape (absent = 3 / 4, the thermal frame's).
 */
export interface PathShape {
  points: PathPoint[];
  aspect?: number;
}

/** The outline of the region a heat flow arrow reads. */
export type FlowKind = 'ellipse' | 'rect';

/**
 * How the small arrows in a flow region are drawn: 'line' (the default) is a
 * thin stroke with an open V for a head, 'arrow' a shaft with a filled head,
 * 'wedge' a tapered blade, wide at the tail and pointed where the heat goes.
 */
export type FlowArrowStyle = 'arrow' | 'line' | 'wedge';

/**
 * The region a heat flow arrow reads — an ellipse or a rectangle, as a
 * thermometer's measuring area is: its measure points are a lattice inside it
 * (flowLattice), and the plane fitted through their temperatures gives the
 * gradient the arrow shows. `rx` is the half width as a fraction of the
 * picture's width and `ry` the half height as a fraction of its height; the
 * two are set independently (a new arrow is a square).
 */
export interface FlowShape {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Absent = 'ellipse'. */
  kind?: FlowKind;
  /**
   * How closely its measure points — and so its arrows — are set: 3, 5 or 7,
   * the number that puts across a new region. Absent = 5. See flowDensity.
   */
  density?: number;
  /**
   * The lattice of measure points itself: columns across the width and rows
   * down the height, 2–20 each — what the region's size holds at its density
   * (fitFlowGrid sets them whenever either changes). Absent = 5.
   */
  cols?: number;
  rows?: number;
  /** How large the arrows are drawn, as a factor of their usual length. Absent = 1. See flowArrowSize. */
  arrowSize?: number;
  /** Absent = 'line'. */
  arrowStyle?: FlowArrowStyle;
}

const DEG = Math.PI / 180;

/** Just the geometry of a line probe: its ends, and its shape if it has one. */
export interface RulerGeometry {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  arc?: ArcShape;
  flow?: FlowShape;
  path?: PathShape;
}

/** A fractional (0..1) position in the thermal frame (playbackSeries.FramePoint). */
export interface ShapePoint {
  fx: number;
  fy: number;
}

export type RulerKind = 'ruler' | 'arc' | 'flow' | 'path';

/** What tells a line probe's kind: the shape it carries, if any. */
type Shaped = {arc?: unknown; flow?: unknown; path?: unknown};

export const rulerKind = (p: Shaped): RulerKind =>
  p.arc ? 'arc' : p.flow ? 'flow' : p.path ? 'path' : 'ruler';

/**
 * R = thermoruler (folded or not), P = thermoprotractor, H = heat flow arrow:
 * each sensor by its own initial, as T is a thermometer. (The ruler was L, for
 * line, from the legacy app until 2026-11-30. The label is worked out on show,
 * never stored, so an older file reads R too.)
 */
const LABEL_PREFIX: Record<RulerKind, string> = {ruler: 'R', arc: 'P', flow: 'H', path: 'R'};

/**
 * The label a line probe carries when the user has not named it. The number is
 * the probe's place among ALL line probes (`symbol`, which removal keeps equal
 * to the list index), so a file with a ruler and a protractor reads R1, P2.
 */
export const rulerDefaultLabel = (p: Shaped & {symbol: number}): string =>
  `${LABEL_PREFIX[rulerKind(p)]}${p.symbol + 1}`;

/** Thermorulers that are not folded: what the AI's sensor lists and the labProjects tools know. */
export const straightRulers = <T extends Shaped>(list: readonly T[]): T[] =>
  list.filter(p => rulerKind(p) === 'ruler');

/**
 * The line probes a chart draws: T(r) is thermorulers, straight and folded
 * (each against the position along itself); T(θ) and T(ρ) are
 * thermoprotractors — T(θ) along the arc, T(ρ) out from the centre
 * (arcRadialProfile), rings or none; and T(x) / T(y) project all of those onto
 * their axis. A heat flow arrow's lattice is not a profile, so it is on none
 * of them.
 */
export function chartRulers<T extends Shaped>(
  /** The app's ChartType ('r', 'a', 'rho', 'x', 'y'; any other draws no line probe). */
  type: string,
  list: readonly T[],
): T[] {
  switch (type) {
    case 'r':
      return list.filter(p => rulerKind(p) === 'ruler' || rulerKind(p) === 'path');
    case 'a':
    case 'rho':
      return list.filter(p => rulerKind(p) === 'arc');
    case 'x':
    case 'y':
      return list.filter(p => rulerKind(p) !== 'flow');
    default:
      return [];
  }
}

/* ---- arcs ---- */

/** An angle folded into [0, 360). */
export function normDeg(a: number): number {
  const m = a % 360;
  return m < 0 ? m + 360 : m;
}

/** Within this many degrees of closing, an arc snaps to the full ring. */
export const ARC_SNAP_DEG = 8;

/** A sweep in (0, 360]: a nearly closed (or nearly empty) arc is the ring. */
function snapSweep(raw: number): number {
  const s = normDeg(raw);
  return s < ARC_SNAP_DEG || s > 360 - ARC_SNAP_DEG ? 360 : s;
}

/** The point of an arc's circle at angle `deg`. */
export function arcPoint(arc: ArcShape, deg: number): ShapePoint {
  const a = deg * DEG;
  return {fx: arc.cx + arc.rx * Math.cos(a), fy: arc.cy - arc.ry * Math.sin(a)};
}

/** A probe patch for an arc: the shape, and the ends A / B kept in step with it. */
export function withArc(arc: ArcShape): RulerGeometry & {arc: ArcShape} {
  const a = arcPoint(arc, arc.start);
  const b = arcPoint(arc, arc.start + arc.sweep);
  return {arc, x1: a.fx, y1: a.fy, x2: b.fx, y2: b.fy};
}

/**
 * How far an arc of radius 1 reaches from its centre on screen, each way
 * (minX / minY ≤ 0 ≤ maxX / maxY are NOT guaranteed: a short arc can lie
 * wholly to one side). The extremes are at the two ends and at whichever of
 * 0 / 90 / 180 / 270° the arc passes through.
 */
export function arcUnitExtents(
  start: number,
  sweep: number,
): {minX: number; maxX: number; minY: number; maxY: number} {
  const angles = [start, start + sweep];
  for (const q of [0, 90, 180, 270]) {
    if (normDeg(q - start) <= sweep) {
      angles.push(q);
    }
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const deg of angles) {
    const x = Math.cos(deg * DEG);
    const y = -Math.sin(deg * DEG);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return {minX, maxX, minY, maxY};
}

/** The largest radius (px) at which the arc still lies inside a w × h view. */
function fitRadiusPx(
  cxPx: number,
  cyPx: number,
  start: number,
  sweep: number,
  w: number,
  h: number,
): number {
  const e = arcUnitExtents(start, sweep);
  let r = Infinity;
  if (e.minX < 0) {
    r = Math.min(r, cxPx / -e.minX);
  }
  if (e.maxX > 0) {
    r = Math.min(r, (w - cxPx) / e.maxX);
  }
  if (e.minY < 0) {
    r = Math.min(r, cyPx / -e.minY);
  }
  if (e.maxY > 0) {
    r = Math.min(r, (h - cyPx) / e.maxY);
  }
  return Math.max(0, r);
}

/** lo..hi, or their middle when the range is empty (the shape cannot fit). */
function clampRange(v: number, lo: number, hi: number): number {
  if (lo > hi) {
    return (lo + hi) / 2;
  }
  return v < lo ? lo : v > hi ? hi : v;
}

/** An arc's length on screen, px, in a w × h view. */
export function arcLengthPx(arc: ArcShape, w: number, h: number): number {
  return ((arc.rx * w + arc.ry * h) / 2) * arc.sweep * DEG;
}

/**
 * Move an arc so its centre is at (cxPx, cyPx), stopped where the arc would
 * leave the view (and where the centre itself — the handle — would).
 */
export function moveArc(
  arc: ArcShape,
  cxPx: number,
  cyPx: number,
  w: number,
  h: number,
): ArcShape {
  const e = arcUnitExtents(arc.start, arc.sweep);
  const rxPx = arc.rx * w;
  const ryPx = arc.ry * h;
  const x = clampRange(cxPx, Math.max(0, -e.minX * rxPx), Math.min(w, w - e.maxX * rxPx));
  const y = clampRange(cyPx, Math.max(0, -e.minY * ryPx), Math.min(h, h - e.maxY * ryPx));
  return {...arc, cx: x / w, cy: y / h};
}

/**
 * Drag one end of an arc to (xPx, yPx): the end takes the finger's angle, the
 * other end keeps its own, and the radius becomes the finger's distance from
 * the centre — no smaller than `minRadiusPx`, no larger than still fits.
 *
 * Where it stands there may be no room for even the smallest arc at the new
 * angle — its centre is by an edge of the view and the end was swung toward
 * that edge. The arc is then moved in from the edge at its smallest size; it
 * is never made smaller than the minimum to fit. (It used to be: by the
 * bottom edge, an end dragged a little below level left a protractor a few px
 * across — on the phone its ends then lay inside the centre's own hit circle
 * and could not be grabbed again. User, 2026-12-01: "resize圆规的时候有时候
 * 松手之后会卡", on the app.)
 */
export function dragArcEnd(
  arc: ArcShape,
  end: 1 | 2,
  xPx: number,
  yPx: number,
  w: number,
  h: number,
  minRadiusPx: number,
): ArcShape {
  const cxPx = arc.cx * w;
  const cyPx = arc.cy * h;
  const vx = xPx - cxPx;
  const vy = yPx - cyPx;
  const dist = Math.hypot(vx, vy);
  if (dist < 1e-6) {
    return arc;
  }
  const angle = normDeg(Math.atan2(-vy, vx) / DEG);
  let start = arc.start;
  let sweep: number;
  if (end === 1) {
    const endB = arc.start + arc.sweep;
    start = angle;
    sweep = snapSweep(endB - angle);
  } else {
    sweep = snapSweep(angle - arc.start);
  }
  const fit = fitRadiusPx(cxPx, cyPx, start, sweep, w, h);
  if (fit < minRadiusPx) {
    // No room here: its smallest size, moved in from the edge (moveArc keeps
    // the whole arc inside; a view too small for it gets it centred).
    return moveArc(
      {...arc, rx: minRadiusPx / w, ry: minRadiusPx / h, start: normDeg(start), sweep},
      cxPx,
      cyPx,
      w,
      h,
    );
  }
  const r = Math.min(Math.max(dist, minRadiusPx), fit);
  return {...arc, rx: r / w, ry: r / h, start: normDeg(start), sweep};
}

/**
 * The T(θ) axis's far end for a set of protractors: the widest sweep, rounded
 * up to a quarter turn so the ticks land on round angles.
 */
export function arcAxisMaxDeg(arcs: readonly {arc?: ArcShape}[]): number {
  let widest = 0;
  for (const p of arcs) {
    if (p.arc && p.arc.sweep > widest) {
      widest = p.arc.sweep;
    }
  }
  if (widest <= 0) {
    return 180;
  }
  return Math.min(360, Math.ceil(widest / 90 - 1e-9) * 90);
}

/* ---- a protractor's rings ---- */

/** The numbers of concentric arcs a thermoprotractor can read (the menus' choices). */
export const ARC_RINGS: readonly number[] = [1, 2, 3, 4, 5];

/** How many arcs a protractor reads; 1 unless it carries one of ARC_RINGS. */
export const arcRings = (arc: {rings?: number} | null | undefined): number =>
  arc && typeof arc.rings === 'number' && ARC_RINGS.includes(arc.rings) ? arc.rings : 1;

/** No inner ring is closer to the centre than this part of the radius, or to its neighbours than ARC_RING_GAP. */
const ARC_RING_MIN = 0.15;
const ARC_RING_GAP = 0.08;

/** The inner rings' own radii when the arc carries a whole, ordered set of them; else null. */
function customRadii(arc: {rings?: number; radii?: number[]}): number[] | null {
  const n = arcRings(arc);
  const r = arc.radii;
  if (!Array.isArray(r) || n < 2 || r.length !== n - 1) {
    return null;
  }
  let above = 1;
  for (const v of r) {
    if (typeof v !== 'number' || !Number.isFinite(v) || !(v > 0) || !(v < above)) {
      return null;
    }
    above = v;
  }
  return r;
}

/**
 * A ring's radius as a part of the protractor's own: ring 0 is the arc itself
 * (1); the others are where they were dragged to (`radii`), or step evenly
 * toward the centre — with three rings 1, 2/3 and 1/3 — so none is at the
 * centre, where an arc is a point.
 */
export const arcRingScale = (arc: {rings?: number; radii?: number[]}, ring: number): number => {
  const n = arcRings(arc);
  const k = Math.max(0, Math.min(n - 1, ring));
  if (k === 0) {
    return 1;
  }
  const own = customRadii(arc);
  return own ? own[k - 1] : (n - k) / n;
};

/**
 * The handles of a protractor's inner rings, one each, in ring order (the
 * first is ring 1's): on the ring, half way along its sweep.
 */
export function arcRingHandles(arc: ArcShape): ShapePoint[] {
  const out: ShapePoint[] = [];
  for (let ring = 1; ring < arcRings(arc); ring++) {
    const r = arcRing(arc, ring);
    out.push(arcPoint(r, r.start + r.sweep / 2));
  }
  return out;
}

/**
 * Drag an inner ring (`ring` ≥ 1) to the radius of (xPx, yPx): it goes where
 * the finger is from the centre, staying between its two neighbours (the ring
 * outside it — the arc itself for ring 1 — and the one inside it, or the
 * centre), a gap short of each. The other rings keep their radii.
 */
export function dragArcRing(
  arc: ArcShape,
  ring: number,
  xPx: number,
  yPx: number,
  w: number,
  h: number,
): ArcShape {
  const n = arcRings(arc);
  if (!(ring >= 1 && ring < n)) {
    return arc;
  }
  const rxPx = Math.max(arc.rx * w, 1e-9);
  const ryPx = Math.max(arc.ry * h, 1e-9);
  const at = Math.hypot((xPx - arc.cx * w) / rxPx, (yPx - arc.cy * h) / ryPx);
  const hi = arcRingScale(arc, ring - 1) - ARC_RING_GAP;
  const lo = ring < n - 1 ? arcRingScale(arc, ring + 1) + ARC_RING_GAP : ARC_RING_MIN;
  if (lo > hi) {
    return arc; // no room between its neighbours: it stays
  }
  const radii: number[] = [];
  for (let k = 1; k < n; k++) {
    radii.push(k === ring ? Math.max(lo, Math.min(hi, at)) : arcRingScale(arc, k));
  }
  return {...arc, radii};
}

/** One ring of a protractor as an arc of its own (ring 0 = the arc itself, the outermost). */
export function arcRing(arc: ArcShape, ring: number): ArcShape {
  const s = arcRingScale(arc, ring);
  return {cx: arc.cx, cy: arc.cy, rx: arc.rx * s, ry: arc.ry * s, start: arc.start, sweep: arc.sweep};
}

/** A stretch of a probe's measure points that is one curve of a profile. */
export interface PointRun {
  first: number;
  count: number;
}

/**
 * How a protractor's `pointCount` measure points are dealt to its rings: the
 * same number to each, ring by ring from the outermost, at the same angles —
 * so the curves of two rings are compared angle for angle. (A count that does
 * not divide — another ring count's readings, the frame after the menu changed
 * it — leaves the extra points on the last ring.)
 */
export function arcRingRuns(arc: {rings?: number}, pointCount: number): PointRun[] {
  const n = arcRings(arc);
  const total = Math.max(1, Math.floor(pointCount));
  const per = Math.max(1, Math.floor(total / n));
  const runs: PointRun[] = [];
  for (let k = 0; k < n; k++) {
    const first = Math.min(total, k * per);
    runs.push({first, count: k === n - 1 ? total - first : Math.min(per, total - first)});
  }
  return runs;
}

/**
 * The curves a line probe's measure points make on a profile chart: one for a
 * ruler, one for each ring of a protractor.
 */
export function profileRuns(probe: {arc?: ArcShape}, pointCount: number): PointRun[] {
  return probe.arc ? arcRingRuns(probe.arc, pointCount) : [{first: 0, count: pointCount}];
}

/**
 * A protractor with another number of rings (1 = the arc alone, which is not
 * written down) — evenly spaced again: radii dragged for another count mean
 * nothing for this one.
 */
export function withRings(arc: ArcShape, rings: number): ArcShape {
  const next: ArcShape = {
    cx: arc.cx,
    cy: arc.cy,
    rx: arc.rx,
    ry: arc.ry,
    start: arc.start,
    sweep: arc.sweep,
  };
  const n = arcRings({rings});
  if (n > 1) {
    next.rings = n;
  }
  return next;
}

/**
 * Each ring's mean temperature against its radius, from the centre outward —
 * what T(ρ) plotted until 2026-12-15, and still does where nothing has read
 * the picture between the rings (arcRadialProfile; a recording's traces):
 * `values` are the protractor's readings in shapePoints order, `radius` is the
 * ring's as a part of the protractor's own (arcRingScale). A ring none of
 * whose points has a reading is left out.
 */
export function arcRingMeans(
  arc: {rings?: number; radii?: number[]},
  values: readonly number[],
): {radius: number; mean: number}[] {
  const runs = arcRingRuns(arc, values.length);
  const out: {radius: number; mean: number}[] = [];
  for (let k = runs.length - 1; k >= 0; k--) {
    let sum = 0;
    let n = 0;
    for (let i = runs[k].first; i < runs[k].first + runs[k].count; i++) {
      if (Number.isFinite(values[i])) {
        sum += values[i];
        n++;
      }
    }
    if (n > 0) {
      out.push({radius: arcRingScale(arc, k), mean: sum / n});
    }
  }
  return out;
}

/* ---- T(ρ): the mean round a protractor's centre, radius by radius ---- */

/**
 * T(ρ) reads a protractor at this many steps of its radius: the centre (0),
 * the arc itself (1) and the radii evenly between — whether it has rings or
 * not, and wherever they are.
 */
export const RADIAL_STEPS = 30;

/** A point of T(ρ): the mean temperature round the centre at `radius`, a part of the protractor's own. */
export interface RadialPoint {
  radius: number;
  mean: number;
}

/** A spoke about every this many degrees of the sweep, unless the reader asks for fewer. */
const SPOKE_DEG = 10;

/**
 * How many spokes T(ρ) reads a protractor along (arcSpokes): one about every
 * `everyDeg` degrees — ten, which is 36 round a full ring — and both ends of
 * an open arc, so one more than its steps; a full ring's last would be its
 * first again. A reader that pays for every reading (the live camera) asks
 * for them further apart.
 */
export function arcSpokeCount(arc: {sweep: number}, everyDeg: number = SPOKE_DEG): number {
  const step = Math.max(1, everyDeg);
  const steps = Math.max(1, Math.min(Math.round(360 / step), Math.round(arc.sweep / step)));
  return arc.sweep >= 360 ? steps : steps + 1;
}

/** A straight run of `points` readings, as a line sampler takes one: reading i is i/points of the way from end 1 to end 2. */
export interface SpokeLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  points: number;
}

/**
 * The spokes T(ρ) reads a protractor along: `count` straight lines from its
 * centre, spread evenly over its sweep, each with RADIAL_STEPS + 1 readings —
 * reading i at i/RADIAL_STEPS of the radius, the same on every spoke, so the
 * mean of the readings i is the mean round the centre at that radius
 * (arcRadialMeans). They are plain lines so that anything that reads a
 * thermoruler reads them: the camera's line sampler, shapePoints. Such a
 * sampler stops one step short of a line's far end, so each spoke runs one
 * step past the arc and its last reading is on it.
 *
 * `count` is the protractor's own (arcSpokeCount) unless the caller holds it
 * fixed — the live camera does through a drag, as it does a ruler's points.
 */
export function arcSpokes(arc: ArcShape, count: number = arcSpokeCount(arc)): SpokeLine[] {
  const n = Math.max(1, Math.floor(count));
  const points = RADIAL_STEPS + 1;
  const reach = points / RADIAL_STEPS;
  const out: SpokeLine[] = [];
  for (let j = 0; j < n; j++) {
    const deg =
      arc.sweep >= 360
        ? arc.start + (360 * j) / n
        : n > 1
        ? arc.start + (arc.sweep * j) / (n - 1)
        : arc.start + arc.sweep / 2;
    out.push({
      x1: arc.cx,
      y1: arc.cy,
      x2: arc.cx + arc.rx * reach * Math.cos(deg * DEG),
      y2: arc.cy - arc.ry * reach * Math.sin(deg * DEG),
      points,
    });
  }
  return out;
}

/**
 * T(ρ) from the spokes' readings (arcSpokes order; each spoke's from the
 * centre outward): at each step of the radius, the mean of every spoke's
 * reading there — the centre's is the one pixel all of them start on. A radius
 * none of whose readings is a number is left out.
 */
export function arcRadialMeans(spokes: readonly (readonly number[])[]): RadialPoint[] {
  const out: RadialPoint[] = [];
  for (let i = 0; i <= RADIAL_STEPS; i++) {
    let sum = 0;
    let n = 0;
    for (const spoke of spokes) {
      const v = spoke[i];
      if (typeof v === 'number' && Number.isFinite(v)) {
        sum += v;
        n++;
      }
    }
    if (n > 0) {
      out.push({radius: i / RADIAL_STEPS, mean: sum / n});
    }
  }
  return out;
}

/**
 * T(ρ) of a protractor on a picture that can be read anywhere: `read` gives
 * the temperature at a fraction of the picture (a decoded frame's). A point
 * off the picture has no reading.
 */
export function arcRadialProfile(
  arc: ArcShape,
  read: (fx: number, fy: number) => number,
): RadialPoint[] {
  return arcRadialMeans(
    arcSpokes(arc).map(line =>
      shapePoints(line, line.points).map(p =>
        p.fx < 0 || p.fx > 1 || p.fy < 0 || p.fy > 1 ? NaN : read(p.fx, p.fy),
      ),
    ),
  );
}

/**
 * T(ρ) at any radius: between the two readings it lies between (the nearest
 * one's beyond either end); NaN when there is none.
 */
export function radialMeanAt(profile: readonly RadialPoint[], radius: number): number {
  let below: RadialPoint | null = null;
  for (const p of profile) {
    if (p.radius > radius) {
      if (!below) {
        return p.mean;
      }
      const t = (radius - below.radius) / (p.radius - below.radius);
      return below.mean + (p.mean - below.mean) * t;
    }
    below = p;
  }
  return below ? below.mean : NaN;
}

/**
 * An arc as a document may hand it over, rebuilt field by field: null when it
 * is not a whole one, and without `rings` when that only says the default
 * (or `radii` that are not a whole, ordered set for its rings).
 */
export function cleanArc(raw: unknown): ArcShape | null {
  const a = raw as Partial<ArcShape> | null | undefined;
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (
    !a ||
    !finite(a.cx) ||
    !finite(a.cy) ||
    !finite(a.rx) ||
    !finite(a.ry) ||
    !finite(a.start) ||
    !finite(a.sweep) ||
    !(a.rx > 0) ||
    !(a.ry > 0) ||
    !(a.sweep > 0)
  ) {
    return null;
  }
  const out: ArcShape = {cx: a.cx, cy: a.cy, rx: a.rx, ry: a.ry, start: a.start, sweep: a.sweep};
  if (arcRings(a) > 1) {
    out.rings = arcRings(a);
    const own = customRadii(a);
    if (own) {
      out.radii = own.slice();
    }
  }
  return out;
}

/* ---- folded thermorulers ---- */

/** The most points a folded thermoruler has: its two ends and ten joints. */
export const PATH_MAX_POINTS = 12;
const PATH_ASPECT_DEFAULT = 0.75;

/** The picture's width over its height, as a path measures its length with it. */
export const pathAspect = (path: {aspect?: number}): number =>
  typeof path.aspect === 'number' && Number.isFinite(path.aspect) && path.aspect > 0
    ? path.aspect
    : PATH_ASPECT_DEFAULT;

/** A view's aspect as a path keeps it: a few decimals, and nothing for the default. */
const aspectOf = (w: number, h: number): {aspect?: number} => {
  const a = h > 0 ? Math.round((w / h) * 1e4) / 1e4 : PATH_ASPECT_DEFAULT;
  return a > 0 && a !== PATH_ASPECT_DEFAULT ? {aspect: a} : {};
};

/**
 * A path as a document may hand it over, rebuilt point by point: null when it
 * is not a whole one (fewer than two points, more than PATH_MAX_POINTS, a
 * coordinate that is not a number).
 */
export function cleanPath(raw: unknown): PathShape | null {
  const p = raw as Partial<PathShape> | null | undefined;
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!p || !Array.isArray(p.points) || p.points.length < 2 || p.points.length > PATH_MAX_POINTS) {
    return null;
  }
  const points: PathPoint[] = [];
  for (const v of p.points as Partial<PathPoint>[]) {
    if (!v || !finite(v.x) || !finite(v.y)) {
      return null;
    }
    points.push({x: v.x, y: v.y});
  }
  const out: PathShape = {points};
  if (finite(p.aspect) && p.aspect > 0 && p.aspect !== PATH_ASPECT_DEFAULT) {
    out.aspect = p.aspect;
  }
  return out;
}

/** A probe patch for a path: the shape, and the ends A / B kept in step with it. */
export function withPath(path: PathShape): RulerGeometry & {path: PathShape} {
  const a = path.points[0];
  const b = path.points[path.points.length - 1];
  return {path, x1: a.x, y1: a.y, x2: b.x, y2: b.y};
}

/** A path's length on screen, px, in a w × h view. */
export function pathLengthPx(path: PathShape, w: number, h: number): number {
  let total = 0;
  for (let i = 1; i < path.points.length; i++) {
    total += Math.hypot(
      (path.points[i].x - path.points[i - 1].x) * w,
      (path.points[i].y - path.points[i - 1].y) * h,
    );
  }
  return total;
}

/**
 * Points at the given fractions of a path's length (each 0..1, in ascending
 * order), measured on screen with the path's own aspect.
 */
export function pathPointsAt(path: PathShape, fractions: readonly number[]): ShapePoint[] {
  const pts = path.points;
  const aspect = pathAspect(path);
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot((pts[i].x - pts[i - 1].x) * aspect, pts[i].y - pts[i - 1].y);
    lengths.push(len);
    total += len;
  }
  const out: ShapePoint[] = [];
  let seg = 0;
  let before = 0; // the length of the segments already passed
  for (const t of fractions) {
    const target = Math.max(0, Math.min(1, t)) * total;
    while (seg < lengths.length - 1 && before + lengths[seg] < target) {
      before += lengths[seg];
      seg++;
    }
    const len = lengths[seg] ?? 0;
    const k = len > 0 ? Math.max(0, Math.min(1, (target - before) / len)) : 0;
    const a = pts[seg];
    const b = pts[Math.min(seg + 1, pts.length - 1)];
    out.push({fx: a.x + k * (b.x - a.x), fy: a.y + k * (b.y - a.y)});
  }
  return out;
}

/** The box a path lies in, as fractions of the picture. */
function pathBounds(path: PathShape): {minX: number; maxX: number; minY: number; maxY: number} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of path.points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  return {minX, maxX, minY, maxY};
}

/**
 * Move a path so the middle of its box is at (cxPx, cyPx), stopped where any of
 * its points would leave the view.
 */
export function movePath(path: PathShape, cxPx: number, cyPx: number, w: number, h: number): PathShape {
  const b = pathBounds(path);
  const halfW = ((b.maxX - b.minX) / 2) * w;
  const halfH = ((b.maxY - b.minY) / 2) * h;
  const dx = clampRange(cxPx, halfW, w - halfW) / w - (b.minX + b.maxX) / 2;
  const dy = clampRange(cyPx, halfH, h - halfH) / h - (b.minY + b.maxY) / 2;
  return {points: path.points.map(p => ({x: p.x + dx, y: p.y + dy})), ...aspectOf(w, h)};
}

/**
 * A folded thermoruler's handles: its points — ends and joints, A to B; a
 * handle's number is its point's. (Points are added and taken out from the
 * probe's menu, never by a handle or a drag: on a phone's picture a handle
 * that made a joint was touched by mistake too easily — user, 2026-12-01.)
 */
export function pathHandles(path: PathShape): ShapePoint[] {
  return path.points.map(pt => ({fx: pt.x, fy: pt.y}));
}

/** Drag one of a path's points (its place in the path) to (xPx, yPx), kept inside the view. */
export function dragPathHandle(
  path: PathShape,
  handle: number,
  xPx: number,
  yPx: number,
  w: number,
  h: number,
): PathShape {
  if (!(handle >= 0 && handle < path.points.length)) {
    return path;
  }
  const points = path.points.slice();
  points[handle] = {
    x: Math.max(0, Math.min(w, xPx)) / w,
    y: Math.max(0, Math.min(h, yPx)) / h,
  };
  return {points, ...aspectOf(w, h)};
}

/**
 * A thermoruler as a path, folded or not: its own, or — a straight one — the
 * two-point path of its ends, which is what Add Point folds.
 */
export function rulerPath(probe: RulerGeometry): PathShape {
  return (
    probe.path ?? {
      points: [
        {x: probe.x1, y: probe.y1},
        {x: probe.x2, y: probe.y2},
      ],
    }
  );
}

/**
 * The ruler a path is, as the patch to store: the path with its ends in step
 * — or, when it has no joint left, the plain segment between its ends and NO
 * path (`path: undefined`, so the patch clears one that was there).
 */
export function rulerFromPath(path: PathShape): RulerGeometry {
  if (path.points.length <= 2) {
    const first = path.points[0];
    const last = path.points[path.points.length - 1];
    return {x1: first.x, y1: first.y, x2: last.x, y2: last.y, path: undefined};
  }
  return withPath(path);
}

/** How near a segment's ends a new point may be put, as a part of the segment. */
const PATH_ADD_MARGIN = 0.2;

/**
 * A ruler with one more point (the menu's Add Point): on the segment nearest
 * (xPx, yPx), at the spot of it nearest there — kept clear of the segment's
 * ends, where their handles are — so the ruler lies as it did until the new
 * point is dragged. The same path when it has all the points it can.
 */
export function addPathPoint(
  path: PathShape,
  xPx: number,
  yPx: number,
  w: number,
  h: number,
): PathShape {
  const pts = path.points;
  if (pts.length >= PATH_MAX_POINTS) {
    return path;
  }
  let seg = 0;
  let nearest = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const d = segmentDistance(
      xPx,
      yPx,
      pts[i - 1].x * w,
      pts[i - 1].y * h,
      pts[i].x * w,
      pts[i].y * h,
    );
    if (d < nearest) {
      nearest = d;
      seg = i - 1;
    }
  }
  const from = pts[seg];
  const to = pts[seg + 1];
  const dx = (to.x - from.x) * w;
  const dy = (to.y - from.y) * h;
  const len2 = dx * dx + dy * dy;
  const along = len2 > 0 ? ((xPx - from.x * w) * dx + (yPx - from.y * h) * dy) / len2 : 0.5;
  const t = Math.max(PATH_ADD_MARGIN, Math.min(1 - PATH_ADD_MARGIN, along));
  const points = pts.slice();
  points.splice(seg + 1, 0, {x: from.x + t * (to.x - from.x), y: from.y + t * (to.y - from.y)});
  return {points, ...aspectOf(w, h)};
}

/**
 * A ruler without the joint nearest (xPx, yPx) (the menu's Delete Point). Its
 * two ends are not joints: the same path when it has none.
 */
export function removePathPoint(
  path: PathShape,
  xPx: number,
  yPx: number,
  w: number,
  h: number,
): PathShape {
  const pts = path.points;
  if (pts.length <= 2) {
    return path;
  }
  let joint = 1;
  let nearest = Infinity;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.hypot(pts[i].x * w - xPx, pts[i].y * h - yPx);
    if (d < nearest) {
      nearest = d;
      joint = i;
    }
  }
  const points = pts.slice();
  points.splice(joint, 1);
  return {...path, points};
}

/** How far a mitred corner of a band may reach, in half widths, before it is cut short. */
const PATH_MITRE_LIMIT = 2.5;

/**
 * The outline of a band `half` wide either side of a line of segments (px), as
 * one closed polygon: up the left side, back down the right, the corners
 * mitred (a sharp fold's corner cut short). Empty for less than a line.
 */
export function pathBandOutline(
  line: readonly (readonly [number, number])[],
  half: number,
): [number, number][] {
  // (Points on one spot have no direction between them: one of them.)
  const pts: (readonly [number, number])[] = [];
  for (const p of line) {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-6) {
      pts.push(p);
    }
  }
  if (pts.length < 2) {
    return [];
  }
  // Each segment's unit normal, to its left on screen.
  const normals: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0];
    const dy = pts[i][1] - pts[i - 1][1];
    const len = Math.hypot(dx, dy);
    normals.push([dy / len, -dx / len]);
  }
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  pts.forEach((p, i) => {
    const before = normals[Math.max(0, i - 1)];
    const after = normals[Math.min(normals.length - 1, i)];
    let mx = before[0] + after[0];
    let my = before[1] + after[1];
    const ml = Math.hypot(mx, my);
    let reach = half;
    if (ml < 1e-6) {
      // Folded straight back on itself: square off across the fold.
      mx = before[0];
      my = before[1];
    } else {
      mx /= ml;
      my /= ml;
      reach = half / Math.max(mx * after[0] + my * after[1], 1 / PATH_MITRE_LIMIT);
    }
    left.push([p[0] + mx * reach, p[1] + my * reach]);
    right.push([p[0] - mx * reach, p[1] - my * reach]);
  });
  return [...left, ...right.reverse()];
}

/** Where a folded ruler's label goes (pathLabelSpot). */
export interface PathLabelSpot {
  /** The middle of the segment it lies along, px. */
  x: number;
  y: number;
  /** How far the text is turned to lie along that segment, degrees clockwise on screen, in (−90, 90]: never upside down. */
  angleDeg: number;
  /** Which side of the band the block is on, in the turned text's own frame: −1 above it, 1 below. */
  side: -1 | 1;
}

/**
 * Where a folded ruler's label goes, for a line of segments in px: beside the
 * middle of its LONGEST segment and turned to lie along it, as a straight
 * ruler's label lies along the ruler — but always the right way up, and on the
 * side of that segment the rest of the ruler is NOT on (outside the fold), so
 * it neither floats off in the middle of nowhere nor sits on another segment.
 * (A ruler with nothing to either side — its points in a line — has it above.)
 * Null for less than a line.
 */
export function pathLabelSpot(line: readonly (readonly [number, number])[]): PathLabelSpot | null {
  let seg = -1;
  let longest = 0;
  for (let i = 1; i < line.length; i++) {
    const len = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
    if (len > longest) {
      longest = len;
      seg = i - 1;
    }
  }
  if (seg < 0) {
    return null;
  }
  const a = line[seg];
  const b = line[seg + 1];
  const x = (a[0] + b[0]) / 2;
  const y = (a[1] + b[1]) / 2;
  let angleDeg = Math.atan2(b[1] - a[1], b[0] - a[0]) / DEG;
  if (angleDeg > 90) {
    angleDeg -= 180;
  } else if (angleDeg <= -90) {
    angleDeg += 180;
  }
  // "Above" in the turned text's frame, as a direction on screen.
  const upX = Math.sin(angleDeg * DEG);
  const upY = -Math.cos(angleDeg * DEG);
  // Where the rest of the ruler is: the middle of its other points.
  let cx = 0;
  let cy = 0;
  let n = 0;
  line.forEach((p, i) => {
    if (i !== seg && i !== seg + 1) {
      cx += p[0];
      cy += p[1];
      n++;
    }
  });
  const toward = n > 0 ? upX * (cx / n - x) + upY * (cy / n - y) : 0;
  return {x, y, angleDeg, side: toward > 1e-6 ? 1 : -1};
}

/** A spot along a line of segments, and the unit normal of the segment it is on. */
export interface PathMark {
  x: number;
  y: number;
  nx: number;
  ny: number;
}

/**
 * The spots that cut a line of segments (px) into `count` equal lengths — the
 * `count` − 1 between its ends, where a ruler has its ticks and holes — each
 * with the normal of its segment.
 */
export function pathMarks(line: readonly (readonly [number, number])[], count: number): PathMark[] {
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    const len = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
    lengths.push(len);
    total += len;
  }
  const out: PathMark[] = [];
  if (!(total > 0) || count < 2) {
    return out;
  }
  let seg = 0;
  let before = 0;
  for (let i = 1; i < count; i++) {
    const target = (total * i) / count;
    while (seg < lengths.length - 1 && before + lengths[seg] < target) {
      before += lengths[seg];
      seg++;
    }
    const len = lengths[seg];
    if (!(len > 0)) {
      continue;
    }
    const k = Math.max(0, Math.min(1, (target - before) / len));
    const a = line[seg];
    const b = line[seg + 1];
    out.push({
      x: a[0] + k * (b[0] - a[0]),
      y: a[1] + k * (b[1] - a[1]),
      nx: (b[1] - a[1]) / len,
      ny: -(b[0] - a[0]) / len,
    });
  }
  return out;
}

/* ---- heat flow regions ---- */

/** A flow region's outline; a shape saved without one is an ellipse. */
export const flowKind = (flow: {kind?: FlowKind}): FlowKind =>
  flow.kind === 'rect' ? 'rect' : 'ellipse';

/**
 * The densities a flow region can have. A density is how closely its measure
 * points — each with an arrow of its own — are set: FLOW_SPACING apart. The
 * keys are how many points that puts across a new region (3, 5 or 7), which is
 * all a region stores of it (`density`; 5 when absent).
 */
export const FLOW_DENSITIES: readonly number[] = [3, 5, 7];
const FLOW_DENSITY_DEFAULT = 5;

/** A flow region's density; anything that is not one of FLOW_DENSITIES is the default, 5. */
export const flowDensity = (flow: {density?: number}): number =>
  flow.density != null && FLOW_DENSITIES.includes(flow.density) ? flow.density : FLOW_DENSITY_DEFAULT;

/**
 * The distance between neighbouring measure points at each density, in
 * reference px — 1/1080 of the picture's WIDTH on screen, so the same region
 * has the same points on a phone and on the website. A new region is 200
 * reference px across: 3, 5 and 7 points.
 */
const FLOW_SPACING: Record<number, number> = {3: 66, 5: 40, 7: 28};

/**
 * The fewest and the most measure points along one side of a region, and the
 * most in all. Two a side, for a slope needs two readings. The upper bounds
 * are there because a region can be dragged as large as the picture, and every
 * point is a single-pixel read on the live camera and a series kept for every
 * frame of a recording: past them a larger region's points are simply set
 * wider apart. They are High's; the other densities' are smaller in step with
 * their spacing (flowCapScale: 14 a side and 147 in all at Medium, 8 and 54
 * at Low), so a region large enough to reach the caps still has three
 * different lattices — with one cap for all three, Medium and High came out
 * the same on any region that filled much of the picture.
 */
const FLOW_GRID_MIN = 2;
const FLOW_GRID_MAX = 20;
const FLOW_POINTS_MAX = 300;
const FLOW_GRID_DEFAULT = 5;

/** A density's caps as a part of High's: the ratio of High's spacing to its own. */
const flowCapScale = (density: number): number =>
  FLOW_SPACING[FLOW_DENSITIES[FLOW_DENSITIES.length - 1]] / FLOW_SPACING[density];

const gridCount = (n: unknown): number =>
  typeof n === 'number' && Number.isInteger(n) && n >= FLOW_GRID_MIN && n <= FLOW_GRID_MAX
    ? n
    : FLOW_GRID_DEFAULT;

/** A flow region's lattice: columns across its width and rows down its height (5 × 5 unless it says). */
export const flowGrid = (flow: {cols?: number; rows?: number}): {cols: number; rows: number} => ({
  cols: gridCount(flow.cols),
  rows: gridCount(flow.rows),
});

/**
 * The region with the lattice its size and density call for, in a w × h view:
 * as many columns as its width holds at the density's spacing and as many rows
 * as its height does — so a region dragged wider gains columns, one dragged
 * into a strip is a strip of arrows, and a denser one has more of both. To be
 * called whenever the size or the density changes (newFlowAt, resizeFlow and
 * the menus do); the counts are kept on the shape, which is how every sampler
 * finds the same points without knowing the view.
 */
export function fitFlowGrid(flow: FlowShape, w: number, h: number): FlowShape {
  const density = flowDensity(flow);
  const spacing = (FLOW_SPACING[density] * w) / 1080;
  const scale = flowCapScale(density);
  const sideMax = Math.round(FLOW_GRID_MAX * scale);
  const pointsMax = Math.round(FLOW_POINTS_MAX * scale * scale);
  const bound = (n: number): number => Math.max(FLOW_GRID_MIN, Math.min(sideMax, n));
  const count = (extentPx: number): number =>
    spacing > 0 ? bound(Math.round(extentPx / spacing)) : FLOW_GRID_DEFAULT;
  let cols = count(2 * flow.rx * w);
  let rows = count(2 * flow.ry * h);
  if (cols * rows > pointsMax) {
    // Too many in all: fewer of both, in the same proportion.
    const shrink = Math.sqrt(pointsMax / (cols * rows));
    cols = bound(Math.floor(cols * shrink));
    rows = bound(Math.floor(rows * shrink));
  }
  return {...flow, cols, rows};
}

/** The sizes the menus offer for a region's arrows (Small, Medium, Large), as factors of the usual length. */
export const FLOW_ARROW_SIZES: readonly number[] = [0.7, 1, 1.5];

/** A flow region's arrow size: a factor of the usual length, 1 unless it carries a sane one. */
export const flowArrowSize = (flow: {arrowSize?: number}): number =>
  typeof flow.arrowSize === 'number' && Number.isFinite(flow.arrowSize)
    ? Math.min(3, Math.max(0.3, flow.arrowSize))
    : 1;

/** The arrow styles, the default first. */
export const FLOW_ARROW_STYLES: readonly FlowArrowStyle[] = ['line', 'arrow', 'wedge'];

/** A flow region's arrow style; 'line' unless it names another. */
export const flowArrowStyle = (flow: {arrowStyle?: FlowArrowStyle}): FlowArrowStyle =>
  flow.arrowStyle === 'arrow' || flow.arrowStyle === 'wedge' ? flow.arrowStyle : 'line';

/**
 * A measure point: where it is in the region (u, v), and its column and row
 * in the lattice (i, j — from 0 at the left and at the top).
 */
type LatticePoint = {u: number; v: number; i: number; j: number};

/** A lattice: its points row by row, and the step between neighbours across (stepU) and down (stepV). */
type Lattice = {points: LatticePoint[]; stepU: number; stepV: number; cols: number; rows: number};

/**
 * A cols × rows lattice laid over a region, row by row, as offsets from the
 * centre in units of the region's half width and half height (u right, v
 * DOWN), pulled in to 0.9 so no point sits on the edge. A rectangle has all of
 * them, out to its corners. An ellipse has the ones that fall inside it —
 * the corners rounded off, keeping the ring of points just outside the
 * inscribed ellipse — spread so the farthest of them is at 0.9 (on a 5 × 5
 * lattice: the 21 points within √5 steps of the centre).
 */
function buildLattice(kind: FlowKind, cols: number, rows: number): Lattice {
  const hx = (cols - 1) / 2;
  const hy = (rows - 1) / 2;
  // How far out, in the lattice's own half extents, an ellipse keeps its points.
  const reach2 = 1 + 1 / Math.max(hx, hy) ** 2;
  const kept: {a: number; b: number; i: number; j: number}[] = [];
  let farthest2 = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = (i - hx) / hx;
      const b = (j - hy) / hy;
      if (kind === 'rect' || a * a + b * b <= reach2 + 1e-9) {
        kept.push({a, b, i, j});
        farthest2 = Math.max(farthest2, a * a + b * b);
      }
    }
  }
  // A rectangle's outermost points at 0.9 of each half extent; an ellipse's farthest at 0.9 of the radius.
  const scale = kind === 'rect' ? 0.9 : 0.9 / Math.sqrt(farthest2);
  const points = kept.map(({a, b, i, j}) => ({u: a * scale, v: b * scale, i, j}));
  return {points, stepU: scale / hx, stepV: scale / hy, cols, rows};
}

const LATTICES = new Map<string, Lattice>();

/** The lattice of an outline with so many columns and rows, built once. */
function latticeOf(kind: FlowKind, grid: {cols?: number; rows?: number}): Lattice {
  const {cols, rows} = flowGrid(grid);
  const key = `${kind}:${cols}x${rows}`;
  let found = LATTICES.get(key);
  if (!found) {
    found = buildLattice(kind, cols, rows);
    LATTICES.set(key, found);
  }
  return found;
}

/**
 * The heat flow arrow's measure points for an outline and a lattice (5 × 5
 * when none is given: 21 points in an ellipse, 25 in a rectangle — about one
 * thermoruler's worth).
 */
export const flowLattice = (
  kind: FlowKind,
  cols?: number,
  rows?: number,
): ReadonlyArray<LatticePoint> => latticeOf(kind, {cols, rows: rows ?? cols}).points;

/** A flow region's own measure points: its outline's lattice, with its columns and rows. */
export const flowPoints = (flow: {
  kind?: FlowKind;
  cols?: number;
  rows?: number;
}): ReadonlyArray<LatticePoint> => latticeOf(flowKind(flow), flow).points;

/**
 * A flow region's resize handles, as a thermometer's measuring area has them:
 * on its bounding box — an ellipse's too — at the four corners and the middle
 * of each side. Each as (right, down) signs, 0 where the handle is midway: the
 * corners first (upper left, upper right, lower right, lower left), then the
 * sides (top, right, bottom, left). A handle's number is its place here; a
 * client that offers corners only (the app, like its thermometer) takes the
 * first four.
 */
export const FLOW_HANDLES: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** A flow region's eight resize handles, as fractions of the view, in FLOW_HANDLES order. */
export function flowHandles(flow: FlowShape): ShapePoint[] {
  return FLOW_HANDLES.map(([sx, sy]) => ({
    fx: flow.cx + sx * flow.rx,
    fy: flow.cy + sy * flow.ry,
  }));
}

/** The lower right corner handle: the one a reader that knows no shapes gets as the line's end B. */
export function flowHandle(flow: FlowShape): ShapePoint {
  return flowHandles(flow)[2];
}

/** A probe patch for a flow region: the shape, its centre, and its lower right handle. */
export function withFlow(flow: FlowShape): RulerGeometry & {flow: FlowShape} {
  const handle = flowHandle(flow);
  return {flow, x1: flow.cx, y1: flow.cy, x2: handle.fx, y2: handle.fy};
}

/** Move a flow region's centre to (cxPx, cyPx), keeping the region inside the view. */
export function moveFlow(
  flow: FlowShape,
  cxPx: number,
  cyPx: number,
  w: number,
  h: number,
): FlowShape {
  const rxPx = flow.rx * w;
  const ryPx = flow.ry * h;
  return {
    ...flow,
    cx: clampRange(cxPx, rxPx, w - rxPx) / w,
    cy: clampRange(cyPx, ryPx, h - ryPx) / h,
  };
}

/**
 * Drag one of a flow region's handles (`handle`, its place in FLOW_HANDLES) to
 * (xPx, yPx). The handle OPPOSITE stays where it is and the region's bounding
 * box is stretched between the two: a corner sets width and height, each on
 * its own, with the far corner held; a side's handle moves that side alone,
 * with the far side held. The centre goes with them — not a resize about the
 * centre, which moves the side one is not touching too. (A thermometer's area
 * IS resized about its centre: it has to stay on its thermometer. A region is
 * on nothing.) Neither half extent goes under `minHalfPx`, and the region does
 * not leave the view. The lattice of measure points is refitted to the new
 * size (fitFlowGrid).
 */
export function resizeFlow(
  flow: FlowShape,
  handle: number,
  xPx: number,
  yPx: number,
  w: number,
  h: number,
  minHalfPx: number,
): FlowShape {
  const [sx, sy] = FLOW_HANDLES[handle] ?? FLOW_HANDLES[2];
  // One axis. The far side of the box is the anchor; the dragged side is
  // 2·half ahead of it and the centre midway. A handle in the middle of a side
  // (s = 0) leaves this axis as it is.
  const axis = (s: number, centrePx: number, halfPx: number, fingerPx: number, viewPx: number) => {
    if (s === 0) {
      return {centre: centrePx, half: halfPx};
    }
    const anchor = centrePx - s * halfPx;
    const room = s > 0 ? viewPx - anchor : anchor; // from the anchor to the view's edge that way
    const half = Math.max(
      1,
      Math.min(Math.max((s * (fingerPx - anchor)) / 2, minHalfPx), room / 2),
    );
    return {centre: anchor + s * half, half};
  };
  const x = axis(sx, flow.cx * w, flow.rx * w, xPx, w);
  const y = axis(sy, flow.cy * h, flow.ry * h, yPx, h);
  // (The lattice follows the size: a wider region has more columns of points.)
  return fitFlowGrid(
    {...flow, cx: x.centre / w, cy: y.centre / h, rx: x.half / w, ry: y.half / h},
    w,
    h,
  );
}

/** Give a flow region another outline, its centre and size kept. */
export function reshapeFlow(flow: FlowShape, kind: FlowKind): FlowShape {
  return {...flow, kind};
}

/**
 * A flow region as heatFlow needs it: its outline and its half extents in any
 * one unit of length ON SCREEN (view px) — the stored `rx` / `ry` are fractions
 * of two different lengths, and a direction on screen needs them in the same.
 */
export interface FlowRegion {
  kind?: FlowKind;
  /** The lattice its readings are of (flowGrid); and how large its arrows are drawn (flowArrowSize). */
  cols?: number;
  rows?: number;
  arrowSize?: number;
  rxPx: number;
  ryPx: number;
}

export const flowRegion = (flow: FlowShape, w: number, h: number): FlowRegion => ({
  kind: flow.kind,
  cols: flow.cols,
  rows: flow.rows,
  arrowSize: flow.arrowSize,
  rxPx: flow.rx * w,
  ryPx: flow.ry * h,
});

/**
 * A flow region as a document may hand it over, rebuilt field by field: null
 * when it is not a whole one (a field missing, a size of zero), and without
 * the optional fields that only say the default — so a region nobody has
 * restyled is the four numbers it always was.
 */
export function cleanFlow(raw: unknown): FlowShape | null {
  const f = raw as Partial<FlowShape> | null | undefined;
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!f || !finite(f.cx) || !finite(f.cy) || !finite(f.rx) || !finite(f.ry) || !(f.rx > 0) || !(f.ry > 0)) {
    return null;
  }
  const out: FlowShape = {cx: f.cx, cy: f.cy, rx: f.rx, ry: f.ry};
  if (f.kind === 'rect') {
    out.kind = 'rect';
  }
  if (flowDensity(f) !== FLOW_DENSITY_DEFAULT) {
    out.density = flowDensity(f);
  }
  const grid = flowGrid(f);
  if (grid.cols !== FLOW_GRID_DEFAULT || grid.rows !== FLOW_GRID_DEFAULT) {
    out.cols = grid.cols;
    out.rows = grid.rows;
  }
  if (flowArrowSize(f) !== 1) {
    out.arrowSize = flowArrowSize(f);
  }
  if (flowArrowStyle(f) !== 'line') {
    out.arrowStyle = flowArrowStyle(f);
  }
  return out;
}

/** What a heat flow arrow shows for one frame. */
export interface HeatFlow {
  /** How far the temperature falls across the region along the flow, °C (≥ 0). */
  drop: number;
  /**
   * Half the length of the line through the region's centre along the flow,
   * from edge to edge, in the region's units: what the drop is taken over, and
   * what the arrow is drawn along.
   */
  reach: number;
  /** Unit vector of the flow on screen (x right, y down): from hot to cold. */
  dirX: number;
  dirY: number;
  /** The same direction as a protractor angle: 0 = right, counter-clockwise, [0, 360). */
  angleDeg: number;
  /** Mean temperature of the points that had one, °C. */
  mean: number;
}

/** Fewer finite points than this and the fitted plane is not worth showing. */
const FLOW_MIN_POINTS = 6;

/**
 * The heat flow through a region from its lattice points' temperatures (in
 * flowLattice order): the least-squares plane T = a + b·u + c·v through the
 * points that have a reading gives the slopes per half width and per half
 * height, and so the gradient on screen, (b / rx, c / ry). Heat runs down it:
 * the arrow points the other way, and the drop is the gradient times the
 * length of the line through the centre that way, edge to edge. Null when too
 * few points have a reading, or they are in a line.
 *
 * `region` defaults to a circle, where the drop is simply 2·|(b, c)|.
 *
 * A plane fit, not a difference of two pixels: every point's noise is averaged
 * into the slope, which is what makes a tenth-of-a-degree gradient readable.
 */
export function heatFlow(values: readonly number[], region?: FlowRegion): HeatFlow | null {
  const kind = flowKind(region ?? {});
  const points = flowPoints(region ?? {});
  const rx = region ? Math.max(region.rxPx, 1e-9) : 1;
  const ry = region ? Math.max(region.ryPx, 1e-9) : 1;
  let n = 0;
  let su = 0;
  let sv = 0;
  let suu = 0;
  let svv = 0;
  let suv = 0;
  let st = 0;
  let sut = 0;
  let svt = 0;
  const count = Math.min(values.length, points.length);
  for (let k = 0; k < count; k++) {
    const t = values[k];
    if (!Number.isFinite(t)) {
      continue;
    }
    const {u, v} = points[k];
    n++;
    su += u;
    sv += v;
    suu += u * u;
    svv += v * v;
    suv += u * v;
    st += t;
    sut += u * t;
    svt += v * t;
  }
  if (n < FLOW_MIN_POINTS) {
    return null;
  }
  // Centre the sums, then solve the 2 × 2 system for the slopes.
  const cuu = suu - (su * su) / n;
  const cvv = svv - (sv * sv) / n;
  const cuv = suv - (su * sv) / n;
  const cut = sut - (su * st) / n;
  const cvt = svt - (sv * st) / n;
  const det = cuu * cvv - cuv * cuv;
  if (!(Math.abs(det) > 1e-9)) {
    return null;
  }
  const b = (cut * cvv - cvt * cuv) / det;
  const c = (cvt * cuu - cut * cuv) / det;
  const mean = st / n;
  // (A flat patch fits to rounding error, not to exactly zero.)
  if (!(Math.hypot(b, c) > 1e-9)) {
    return {drop: 0, reach: rx, dirX: 1, dirY: 0, angleDeg: 0, mean};
  }
  const gx = b / rx;
  const gy = c / ry;
  const mag = Math.hypot(gx, gy);
  const dirX = -gx / mag;
  const dirY = -gy / mag;
  // From the centre along the flow to the edge: an ellipse's radius that way,
  // or whichever side of the box the line meets first.
  const reach =
    kind === 'rect'
      ? Math.min(rx / Math.abs(dirX), ry / Math.abs(dirY))
      : 1 / Math.hypot(dirX / rx, dirY / ry);
  return {
    drop: 2 * mag * reach,
    reach,
    dirX,
    dirY,
    angleDeg: normDeg(Math.atan2(-dirY, dirX) / DEG),
    mean,
  };
}

/** One of the small arrows a heat flow arrow's region is filled with. */
export interface FlowArrow {
  /** Its middle — the measure point it stands on — from the region's centre, in the region's units. */
  x: number;
  y: number;
  /** From its tail to its head, in the same units: along the flow there, as long as the flow is strong. */
  dx: number;
  dy: number;
  /** How far the temperature falls over one lattice step along it, °C. */
  drop: number;
  /** Barely more than the sensor's noise: drawn faint. */
  faint: boolean;
}

/**
 * A fall of temperature over one lattice step (°C) under which a point has no
 * arrow — a single-pixel read's noise, fitted over a point's few neighbours,
 * gives about this much slope on a surface that has none — and under which
 * the arrow it has is drawn faint.
 */
const FLOW_ARROW_NONE_BELOW = 0.05;
const FLOW_ARROW_FAINT_BELOW = 0.1;
/**
 * The longest arrow in a region is the full length, the others in proportion
 * to it — unless even the steepest falls less than this over a step (°C), in
 * which case this is what the full length stands for: a nearly flat region
 * shows short arrows, not noise blown up to fill it.
 */
const FLOW_ARROW_FULL_AT = 0.3;
/**
 * The full length, as a part of the distance between two measure points — at
 * the usual size; a region's own arrow size (flowArrowSize) multiplies it, and
 * past about 1.1 neighbouring arrows may run into each other, which is the
 * look a large size asks for.
 */
const FLOW_ARROW_LENGTH = 0.9;

/**
 * The field of small arrows in a flow region, one per measure point (in no
 * particular order; a point without a reading, or where nothing flows, has
 * none). Each is the flow THERE: the plane fitted through the point and the
 * lattice neighbours beside it (up to eight) gives the gradient at the point,
 * the arrow points down it, from hot to cold, and its length says how steep it
 * is — so a hot spot inside the region has arrows running out of it on every
 * side, where the single plane through all the points (heatFlow, which the
 * label's number still is) would say that nothing flows at all.
 *
 * `values` are the lattice points' temperatures in flowPoints order; a list of
 * another length (another lattice's readings, the moment after the outline,
 * the size or the density changed) gives no arrows. `region` defaults to a circle of radius 1.
 */
export function heatFlowArrows(values: readonly number[], region?: FlowRegion): FlowArrow[] {
  const {points, stepU, stepV, cols, rows} = latticeOf(flowKind(region ?? {}), region ?? {});
  if (values.length !== points.length) {
    return [];
  }
  const rx = region ? Math.max(region.rxPx, 1e-9) : 1;
  const ry = region ? Math.max(region.ryPx, 1e-9) : 1;
  // One lattice step on screen, across and down, and the shorter of the two:
  // what an arrow's length is measured against.
  const stepX = stepU * rx;
  const stepY = stepV * ry;
  const cell = Math.min(stepX, stepY);
  // The readings by lattice cell (row-major), NaN where there is none.
  const at = (i: number, j: number): number => j * cols + i;
  const grid = new Array<number>(cols * rows).fill(NaN);
  points.forEach((p, k) => {
    grid[at(p.i, p.j)] = values[k];
  });
  const local: {p: LatticePoint; gx: number; gy: number; drop: number}[] = [];
  let steepest = 0;
  for (const p of points) {
    if (!Number.isFinite(grid[at(p.i, p.j)])) {
      continue;
    }
    // Least squares for T = a + b·di + c·dj over the point and its neighbours.
    let n = 0;
    let si = 0;
    let sj = 0;
    let sii = 0;
    let sjj = 0;
    let sij = 0;
    let st = 0;
    let sit = 0;
    let sjt = 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const i = p.i + di;
        const j = p.j + dj;
        if (i < 0 || i >= cols || j < 0 || j >= rows) {
          continue;
        }
        const t = grid[at(i, j)];
        if (!Number.isFinite(t)) {
          continue;
        }
        n++;
        si += di;
        sj += dj;
        sii += di * di;
        sjj += dj * dj;
        sij += di * dj;
        st += t;
        sit += di * t;
        sjt += dj * t;
      }
    }
    if (n < 3) {
      continue;
    }
    const cii = sii - (si * si) / n;
    const cjj = sjj - (sj * sj) / n;
    const cij = sij - (si * sj) / n;
    const cit = sit - (si * st) / n;
    const cjt = sjt - (sj * st) / n;
    const det = cii * cjj - cij * cij;
    if (!(Math.abs(det) > 1e-9)) {
      continue; // the neighbours with a reading are in a line: no slope across it
    }
    // Slopes per lattice step, then per unit of length on screen.
    const gx = (cit * cjj - cjt * cij) / det / stepX;
    const gy = (cjt * cii - cit * cij) / det / stepY;
    const drop = Math.hypot(gx, gy) * cell;
    if (drop >= FLOW_ARROW_NONE_BELOW) {
      local.push({p, gx, gy, drop});
      steepest = Math.max(steepest, drop);
    }
  }
  const full = Math.max(steepest, FLOW_ARROW_FULL_AT);
  const size = flowArrowSize(region ?? {});
  return local.map(({p, gx, gy, drop}) => {
    const mag = Math.hypot(gx, gy);
    const length = (FLOW_ARROW_LENGTH * size * cell * drop) / full;
    return {
      x: p.u * rx,
      y: p.v * ry,
      dx: (-gx / mag) * length,
      dy: (-gy / mag) * length,
      drop,
      faint: drop < FLOW_ARROW_FAINT_BELOW,
    };
  });
}

/** One small arrow as shapes to paint: open polylines to stroke, closed polygons to fill. */
export interface FlowArrowDrawing {
  strokes: [number, number][][];
  fills: [number, number][][];
}

/**
 * A small arrow in a style, as shapes about the region's centre (the arrow's
 * own units) — so the app's canvas and the website's SVG paint the same thing
 * from the same points:
 *  - 'arrow': a shaft from the tail to the base of a filled triangular head;
 *  - 'line': a stroke from tail to tip and an open V at the tip;
 *  - 'wedge': one filled blade, wide at the tail, pointed at the tip.
 * Nothing for an arrow of no length.
 */
export function flowArrowDrawing(arrow: FlowArrow, style: FlowArrowStyle): FlowArrowDrawing {
  const len = Math.hypot(arrow.dx, arrow.dy);
  if (!(len > 1e-6)) {
    return {strokes: [], fills: []};
  }
  const ux = arrow.dx / len;
  const uy = arrow.dy / len;
  // Centred on its measure point: tail behind it, tip ahead.
  const tail: [number, number] = [arrow.x - arrow.dx / 2, arrow.y - arrow.dy / 2];
  const tip: [number, number] = [arrow.x + arrow.dx / 2, arrow.y + arrow.dy / 2];
  // A point `back` behind the tip and `side` to its left (negative: right).
  const behind = (back: number, side: number): [number, number] => [
    tip[0] - ux * back - uy * side,
    tip[1] - uy * back + ux * side,
  ];
  if (style === 'wedge') {
    const half = len * 0.2;
    return {strokes: [], fills: [[tip, behind(len, half), behind(len, -half)]]};
  }
  if (style === 'line') {
    const head = len * 0.38;
    const half = head * 0.62;
    return {strokes: [[tail, tip], [behind(head, half), tip, behind(head, -half)]], fills: []};
  }
  const head = len * 0.42;
  const half = head * 0.52;
  return {
    strokes: [[tail, behind(head, 0)]],
    fills: [[tip, behind(head, half), behind(head, -half)]],
  };
}

/* ---- every shape ---- */

/**
 * The `pointCount` measure points of a line probe. A straight ruler's are
 * x1 + i·(x2 − x1)/n for i = 0..n−1 (Thermoruler.getX, and the chart's loop);
 * an arc's are the same i/n fractions of its sweep, so point i reads the angle
 * i·sweep/n from end A — with rings, the count is dealt to them (arcRingRuns)
 * and each has those fractions; a folding ruler's are the i/n fractions of its
 * length; a flow region's are its lattice, whatever the count asked for
 * (measurePointCount returns the lattice's own size).
 */
export function shapePoints(probe: RulerGeometry, pointCount: number): ShapePoint[] {
  if (probe.flow) {
    const f = probe.flow;
    return flowPoints(f).map(p => ({fx: f.cx + p.u * f.rx, fy: f.cy + p.v * f.ry}));
  }
  const out: ShapePoint[] = [];
  const n = Math.max(1, pointCount);
  if (probe.arc) {
    // Ring by ring from the outermost, the same i/per fractions of the sweep on each.
    const runs = arcRingRuns(probe.arc, n);
    const per = runs[0].count;
    runs.forEach((run, k) => {
      const ring = arcRing(probe.arc!, k);
      for (let i = 0; i < run.count; i++) {
        out.push(arcPoint(ring, ring.start + (i * ring.sweep) / per));
      }
    });
    return out;
  }
  if (probe.path) {
    return pathPointsAt(
      probe.path,
      Array.from({length: n}, (_, i) => i / n),
    );
  }
  for (let i = 0; i < n; i++) {
    out.push({
      fx: probe.x1 + (i * (probe.x2 - probe.x1)) / n,
      fy: probe.y1 + (i * (probe.y2 - probe.y1)) / n,
    });
  }
  return out;
}

/** The point a line probe is grabbed and moved by (its handle's centre). */
export function rulerCenter(probe: RulerGeometry): {x: number; y: number} {
  if (probe.arc) {
    return {x: probe.arc.cx, y: probe.arc.cy};
  }
  if (probe.flow) {
    return {x: probe.flow.cx, y: probe.flow.cy};
  }
  if (probe.path) {
    // The middle of its box: what movePath places.
    const b = pathBounds(probe.path);
    return {x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2};
  }
  return {x: (probe.x1 + probe.x2) / 2, y: (probe.y1 + probe.y2) / 2};
}

/** How far (x, y) is from the segment a–b. */
function segmentDistance(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len2)) : 0;
  return Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay)));
}

/**
 * Whether a point of a w × h view (px) is on a line probe's BODY — what a
 * press selects and moves it by, besides its centre and its handles:
 *  - a thermoruler: its band, `bandPx` either side of the segment — of every
 *    segment, for a folded one;
 *  - a thermoprotractor: its fan — everything between its centre and its
 *    band's outer edge, within the angle it spans (the whole disc of a ring);
 *  - a heat flow arrow: its region.
 */
export function onRulerBody(
  probe: RulerGeometry,
  xPx: number,
  yPx: number,
  w: number,
  h: number,
  bandPx: number,
): boolean {
  if (probe.flow) {
    const f = probe.flow;
    const u = (xPx - f.cx * w) / Math.max(f.rx * w, 1e-9);
    const v = (yPx - f.cy * h) / Math.max(f.ry * h, 1e-9);
    return flowKind(f) === 'rect' ? Math.abs(u) <= 1 && Math.abs(v) <= 1 : u * u + v * v <= 1;
  }
  if (probe.arc) {
    const a = probe.arc;
    const dx = xPx - a.cx * w;
    const dy = yPx - a.cy * h;
    const rxPx = Math.max(a.rx * w, 1e-9);
    const ryPx = Math.max(a.ry * h, 1e-9);
    // In radii: 1 on the arc's centreline, a little more at the band's outer edge.
    const reach = 1 + bandPx / Math.min(rxPx, ryPx);
    const out = Math.hypot(dx / rxPx, dy / ryPx);
    if (out > reach) {
      return false;
    }
    if (a.sweep >= 360 - 1e-6 || out * Math.min(rxPx, ryPx) <= bandPx) {
      return true; // a full ring's disc; or at the centre itself, where the angle means nothing
    }
    // The angle as a protractor reads it (y is down), measured on from end A.
    const angle = normDeg(Math.atan2(-dy / ryPx, dx / rxPx) / DEG - a.start);
    return angle <= a.sweep;
  }
  if (probe.path) {
    const pts = probe.path.points;
    for (let i = 1; i < pts.length; i++) {
      if (
        segmentDistance(xPx, yPx, pts[i - 1].x * w, pts[i - 1].y * h, pts[i].x * w, pts[i].y * h) <=
        bandPx
      ) {
        return true;
      }
    }
    return false;
  }
  return (
    segmentDistance(xPx, yPx, probe.x1 * w, probe.y1 * h, probe.x2 * w, probe.y2 * h) <= bandPx
  );
}

/**
 * What of a line probe's shape decides where its measure points are, as plain
 * values for a cache key — beside its ends, which alone do not say. Nothing
 * for a straight ruler, and nothing more than its six numbers for a protractor
 * with one ring, so keys made before rings and paths still match.
 */
export function shapeKey(probe: RulerGeometry): (string | number)[] {
  if (probe.arc) {
    const a = probe.arc;
    const rings = arcRings(a);
    return [
      'a',
      a.cx,
      a.cy,
      a.rx,
      a.ry,
      a.start,
      a.sweep,
      ...(rings > 1 ? [rings, ...(customRadii(a) ?? [])] : []),
    ];
  }
  if (probe.flow) {
    const f = probe.flow;
    const grid = flowGrid(f);
    return ['f', f.cx, f.cy, f.rx, f.ry, flowKind(f), grid.cols, grid.rows];
  }
  if (probe.path) {
    return ['p', pathAspect(probe.path), ...probe.path.points.flatMap(p => [p.x, p.y])];
  }
  return [];
}

/* ---- new probes ---- */

/**
 * A new thermoprotractor centred at (xPx, yPx) in a w × h view: the upper half
 * circle, read from the right (A, 0°) round to the left (B, 180°) as a
 * protractor lies on a desk — nudged inside the view if the touch was near an
 * edge, and smaller than asked on a view too small to hold it.
 */
export function newArcAt(
  xPx: number,
  yPx: number,
  w: number,
  h: number,
  radiusPx: number,
): RulerGeometry & {arc: ArcShape} {
  const r = Math.max(1, Math.min(radiusPx, 0.45 * w, 0.45 * h));
  const arc: ArcShape = {cx: xPx / w, cy: yPx / h, rx: r / w, ry: r / h, start: 0, sweep: 180};
  return withArc(moveArc(arc, xPx, yPx, w, h));
}

/**
 * A new heat flow arrow centred at (xPx, yPx), nudged inside the view: a
 * SQUARE region (user, 2026-12-01 — it was a circle; a shape saved without an
 * outline is still an ellipse, so the ones already placed stay as they are).
 */
export function newFlowAt(
  xPx: number,
  yPx: number,
  w: number,
  h: number,
  radiusPx: number,
): RulerGeometry & {flow: FlowShape} {
  const r = Math.max(1, Math.min(radiusPx, 0.45 * w, 0.45 * h));
  const flow: FlowShape = {cx: xPx / w, cy: yPx / h, rx: r / w, ry: r / h, kind: 'rect'};
  // (Its lattice from its size, and nothing kept that only says the default.)
  return withFlow(cleanFlow(fitFlowGrid(moveFlow(flow, xPx, yPx, w, h), w, h)) ?? flow);
}
