/*
 * Which way up a picture is.
 *
 * A capture is filed the way the sensor delivered it — the 120 × 160
 * temperature grid, the clips, the per-frame pictures, and every coordinate
 * stored with it (sensors, notes) are all in that frame, whatever way the
 * camera was held. Beside it one number says how the camera WAS held:
 * `rotation`, the clockwise turn in degrees (0 / 90 / 180 / 270) that stands
 * the stored picture upright. Nothing in the file is turned; whatever shows the
 * picture to a person turns it at the last step, and whatever leaves the app
 * as an ordinary file has the turn baked in (docs/DECISIONS.md, "A capture is
 * filed as the sensor saw it, with the way up beside it").
 *
 * Two frames, then, and this module is the one place that converts between
 * them:
 *  - the DATA frame: what is stored and what every sampler reads;
 *  - the UPRIGHT frame: what is on screen, and what a person means by "left".
 * `rotate*` functions take the data frame to the upright one; the way back is
 * the same function with `inverseRotation(r)`.
 *
 * Pure. It imports only probeShapes.ts (itself import-free), so the website
 * can take the file as it is.
 */

import {
  flowGrid,
  flowPoints,
  normDeg,
  pathAspect,
  withArc,
  withFlow,
  withPath,
  type ArcShape,
  type FlowShape,
  type PathShape,
  type RulerGeometry,
} from './probeShapes';

/** Clockwise degrees that stand a stored picture upright. */
export type PictureRotation = 0 | 90 | 180 | 270;

export const PICTURE_ROTATIONS: readonly PictureRotation[] = [0, 90, 180, 270];

/** A stored value as a rotation: anything that is not one of the four is 0. */
export function cleanRotation(raw: unknown): PictureRotation {
  return raw === 90 || raw === 180 || raw === 270 ? raw : 0;
}

/** A quarter turn swaps width and height; a half turn does not. */
export const isQuarterTurn = (r: PictureRotation): boolean => r === 90 || r === 270;

/** The turn that undoes `r` (upright frame → data frame). */
export const inverseRotation = (r: PictureRotation): PictureRotation =>
  ((360 - r) % 360) as PictureRotation;

/** `r` turned a further quarter clockwise — what a Rotate key does. */
export const nextRotation = (r: PictureRotation): PictureRotation =>
  ((r + 90) % 360) as PictureRotation;

/** Two turns one after the other. */
export const addRotation = (a: PictureRotation, b: PictureRotation): PictureRotation =>
  ((a + b) % 360) as PictureRotation;

/** The size of a w × h picture once it stands upright. */
export function uprightSize(
  w: number,
  h: number,
  r: PictureRotation,
): {width: number; height: number} {
  return isQuarterTurn(r) ? {width: h, height: w} : {width: w, height: h};
}

/** A point, as fractions of the picture, from the data frame to the upright one. */
export function rotatePoint(x: number, y: number, r: PictureRotation): {x: number; y: number} {
  switch (r) {
    case 90:
      return {x: 1 - y, y: x};
    case 180:
      return {x: 1 - x, y: 1 - y};
    case 270:
      return {x: y, y: 1 - x};
    default:
      return {x, y};
  }
}

/** An offset (a difference of two points), as fractions of the picture. */
export function rotateVector(
  dx: number,
  dy: number,
  r: PictureRotation,
): {dx: number; dy: number} {
  switch (r) {
    case 90:
      return {dx: -dy, dy: dx};
    case 180:
      return {dx: -dx, dy: -dy};
    case 270:
      return {dx: dy, dy: -dx};
    default:
      return {dx, dy};
  }
}

/** An extent (a width and a height, as fractions of the picture's own). */
export function rotateExtent<T extends {w: number; h: number}>(e: T, r: PictureRotation): T {
  return isQuarterTurn(r) ? {...e, w: e.h, h: e.w} : e;
}

/**
 * A point in view px: from a `w` × `h` view showing the data frame to the view
 * showing the picture upright (which is h × w after a quarter turn).
 */
export function rotatePx(
  xPx: number,
  yPx: number,
  w: number,
  h: number,
  r: PictureRotation,
): {x: number; y: number} {
  const p = rotatePoint(w > 0 ? xPx / w : 0, h > 0 ? yPx / h : 0, r);
  const out = uprightSize(w, h, r);
  return {x: p.x * out.width, y: p.y * out.height};
}

// ------------------------------------------------------------------ sensors

/** A thermoprotractor's arc. Its angles are read on screen, so they turn too. */
export function rotateArc(arc: ArcShape, r: PictureRotation): ArcShape {
  if (r === 0) {
    return arc;
  }
  const c = rotatePoint(arc.cx, arc.cy, r);
  const quarter = isQuarterTurn(r);
  return {
    ...arc,
    cx: c.x,
    cy: c.y,
    rx: quarter ? arc.ry : arc.rx,
    ry: quarter ? arc.rx : arc.ry,
    // Counter-clockwise is positive, the picture turns clockwise.
    start: normDeg(arc.start - r),
  };
}

/** A heat flow arrow's region: its lattice's columns become rows on a quarter turn. */
export function rotateFlow(flow: FlowShape, r: PictureRotation): FlowShape {
  if (r === 0) {
    return flow;
  }
  const c = rotatePoint(flow.cx, flow.cy, r);
  const out: FlowShape = {...flow, cx: c.x, cy: c.y};
  if (isQuarterTurn(r)) {
    out.rx = flow.ry;
    out.ry = flow.rx;
    if (flow.cols != null || flow.rows != null) {
      const g = flowGrid(flow);
      out.cols = g.rows;
      out.rows = g.cols;
    }
  }
  return out;
}

/** A folded thermoruler's points; the aspect it measures its length with turns over. */
export function rotatePath(path: PathShape, r: PictureRotation): PathShape {
  if (r === 0) {
    return path;
  }
  const out: PathShape = {points: path.points.map(p => rotatePoint(p.x, p.y, r))};
  const aspect = isQuarterTurn(r)
    ? Math.round((1 / pathAspect(path)) * 1e6) / 1e6
    : pathAspect(path);
  // 3 / 4 is what an absent aspect means (probeShapes.pathAspect).
  if (aspect !== 0.75) {
    out.aspect = aspect;
  }
  return out;
}

/**
 * A line sensor — a thermoruler, or one of the shapes that are thermorulers
 * (probeShapes.ts): its ends, and its shape with the ends kept in step with it
 * the way each shape's own `with…` does.
 */
export function rotateRuler<T extends RulerGeometry>(probe: T, r: PictureRotation): T {
  if (r === 0) {
    return probe;
  }
  if (probe.arc) {
    return {...probe, ...withArc(rotateArc(probe.arc, r))};
  }
  if (probe.flow) {
    return {...probe, ...withFlow(rotateFlow(probe.flow, r))};
  }
  if (probe.path) {
    return {...probe, ...withPath(rotatePath(probe.path, r))};
  }
  const a = rotatePoint(probe.x1, probe.y1, r);
  const b = rotatePoint(probe.x2, probe.y2, r);
  return {...probe, x1: a.x, y1: a.y, x2: b.x, y2: b.y};
}

/** A thermometer: where it is, and its measuring area's width and height. */
export function rotateThermometer<
  T extends {x: number; y: number; area?: {w: number; h: number}},
>(probe: T, r: PictureRotation): T {
  if (r === 0) {
    return probe;
  }
  const p = rotatePoint(probe.x, probe.y, r);
  const out = {...probe, x: p.x, y: p.y};
  if (probe.area) {
    out.area = rotateExtent(probe.area, r);
  }
  return out;
}

/**
 * A note pinned on the picture: its anchor, and where its text stands from
 * the anchor (an offset, absent while the note has its default).
 */
export function rotateNote<T extends {x: number; y: number; dx?: number; dy?: number}>(
  note: T,
  r: PictureRotation,
): T {
  if (r === 0) {
    return note;
  }
  const p = rotatePoint(note.x, note.y, r);
  const out = {...note, x: p.x, y: p.y};
  if (note.dx != null && note.dy != null) {
    const v = rotateVector(note.dx, note.dy, r);
    out.dx = v.dx;
    out.dy = v.dy;
  }
  return out;
}

/**
 * What a drag of a note reports — its anchor's new place (x, y) or its text's
 * new offset (dx, dy), each a pair — from one frame to the other.
 */
export function rotateNotePatch(
  patch: {x?: number; y?: number; dx?: number; dy?: number},
  r: PictureRotation,
): {x?: number; y?: number; dx?: number; dy?: number} {
  if (r === 0) {
    return patch;
  }
  const out = {...patch};
  if (patch.x != null && patch.y != null) {
    const p = rotatePoint(patch.x, patch.y, r);
    out.x = p.x;
    out.y = p.y;
  }
  if (patch.dx != null && patch.dy != null) {
    const v = rotateVector(patch.dx, patch.dy, r);
    out.dx = v.dx;
    out.dy = v.dy;
  }
  return out;
}

/**
 * A heat flow arrow's measure points are a lattice read row by row, so the
 * turned region lists the same points in another order. For each point of the
 * UPRIGHT region (`rotateFlow(flow, r)`), the index of that point in the data
 * frame's list — what turns a run of readings taken in the data frame into
 * the run the upright region expects (`reorder`). Null when nothing moves.
 */
export function flowValueOrder(flow: FlowShape, r: PictureRotation): number[] | null {
  if (r === 0) {
    return null;
  }
  const {cols, rows} = flowGrid(flow);
  const dataIndex = new Map<number, number>();
  flowPoints(flow).forEach((p, k) => dataIndex.set(p.j * cols + p.i, k));
  const order: number[] = [];
  for (const p of flowPoints(rotateFlow(flow, r))) {
    // (i', j') in the upright lattice → (i, j) in the data frame's.
    let i: number;
    let j: number;
    if (r === 90) {
      i = p.j;
      j = rows - 1 - p.i;
    } else if (r === 180) {
      i = cols - 1 - p.i;
      j = rows - 1 - p.j;
    } else {
      i = cols - 1 - p.j;
      j = p.i;
    }
    const k = dataIndex.get(j * cols + i);
    if (k == null) {
      return null; // not the lattice this module knows: leave the readings be
    }
    order.push(k);
  }
  return order;
}

/** `values` in the order `order` names (flowValueOrder); as given when there is none. */
export function reorder<T>(values: readonly T[], order: readonly number[] | null): readonly T[] {
  if (order == null || order.length !== values.length) {
    return values;
  }
  return order.map(k => values[k]);
}

// ------------------------------------------------------------------ grids

/** A row-major field of nx × ny cells, as the overlays read temperatures. */
export interface RotatableGrid<A extends ArrayLike<number>> {
  nx: number;
  ny: number;
  data: A;
}

/**
 * A temperature grid stood upright, for the overlays that draw it with words
 * on (isotherm labels): they are given the grid a person sees and draw as they
 * always did.
 */
export function rotateGrid(
  grid: RotatableGrid<Float32Array>,
  r: PictureRotation,
): RotatableGrid<Float32Array> {
  if (r === 0) {
    return grid;
  }
  const {nx, ny, data} = grid;
  const out = uprightSize(nx, ny, r);
  const ox = out.width;
  const oy = out.height;
  const turned = new Float32Array(ox * oy);
  for (let y2 = 0; y2 < oy; y2++) {
    for (let x2 = 0; x2 < ox; x2++) {
      let x: number;
      let y: number;
      if (r === 90) {
        x = y2;
        y = ny - 1 - x2;
      } else if (r === 180) {
        x = nx - 1 - x2;
        y = ny - 1 - y2;
      } else {
        x = nx - 1 - y2;
        y = x2;
      }
      turned[x2 + y2 * ox] = data[x + y * nx];
    }
  }
  return {nx: ox, ny: oy, data: turned};
}
