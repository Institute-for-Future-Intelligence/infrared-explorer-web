/*
 * Region-average temperature sampling for the thermometer "measuring area"
 * feature (legacy parity, Workstream B): a thermometer probe
 * can measure a single point (default), a rectangle, an ellipse, or a ring —
 * an ellipse with a hole of its own shape in its middle (since 2026-12-22);
 * the reading is the MEAN temperature over the covered thermal-grid cells.
 *
 * Pure + decoupled from the frame source: callers pass a `getCelsius(px,py)`
 * accessor over an integer WxH grid, so the SAME math serves both the live view
 * (ThermalGrid) and playback (the inflated data_N.dat buffer via
 * recordingFormat.readDatValueCelsius). No native pass — the 120x160 grid is
 * tiny, so we sample EVERY covered cell (the legacy "every 10 px" ellipse step
 * was a high-res-sensor optimization; the 10 px MINIMUM SIZE is a UI/drag
 * constraint enforced in the overlay, not here).
 *
 * Coordinates are NORMALIZED (0..1) fractions of the image, matching
 * ThermometerProbe.{x,y}. Area extents {w,h} are the FULL normalized
 * width/height of the box (ellipse and ring: the bounding box of the outline).
 */

/** Thermometer measuring-area shape. `point` = the classic single-pixel read. */
export type MeasureAreaKind = 'point' | 'rect' | 'ellipse' | 'ring';

/** Rectangle/ellipse/ring measuring area: full normalized width/height, centered on the probe. */
export interface MeasureArea {
  kind: MeasureAreaKind;
  /** Full normalized width (0..1); ignored for `point`. */
  w: number;
  /** Full normalized height (0..1); ignored for `point`. */
  h: number;
  /**
   * A ring's hole, as a part of its outline (0..1 of each radius: the hole is
   * the outline's own ellipse, made smaller). Read through {@link ringInner};
   * ignored for every other kind.
   */
  inner?: number;
}

/** The hole of a ring that says nothing of its own: half the outline, each way. */
export const RING_INNER = 0.5;
/** How small and how large a ring's hole may be: there is always a hole, and always a band. */
export const RING_INNER_MIN = 0.1;
export const RING_INNER_MAX = 0.9;

/** A ring's hole as it is read: the one it carries, kept within what a ring may have. */
export const ringInner = (inner: number | null | undefined): number =>
  typeof inner === 'number' && Number.isFinite(inner)
    ? Math.min(RING_INNER_MAX, Math.max(RING_INNER_MIN, inner))
    : RING_INNER;

/**
 * An area's shape for a reader that knows no rings (the AI's sensors, whose
 * sandbox reads a point, a rectangle or an ellipse): a ring is told as the
 * ellipse it is the rim of.
 */
export const outlineKind = (kind: MeasureAreaKind): 'point' | 'rect' | 'ellipse' =>
  kind === 'ring' ? 'ellipse' : kind;

/** The hole of an area as the cell loop tests it: 0 for anything but a ring. */
const holeOf = (area: MeasureArea): number =>
  area.kind === 'ring' ? ringInner(area.inner) : 0;

/** The default (classic) single-point measuring area. */
export const POINT_AREA: MeasureArea = {kind: 'point', w: 0, h: 0};

/**
 * FULL normalized extent seeded when a probe first switches to a rect/ellipse
 * measuring area (via the Measuring Area menu). Well above the 10 px on-screen
 * minimum on any realistic view, so the box + its handles are immediately
 * grabbable. Shared by the live and playback menus so both seed the same size.
 */
export const AREA_SEED_NORM = 0.15;

/**
 * Mean temperature (°C) over a measuring area centered at normalized (cx, cy).
 *
 * - `point`: the single grid cell under (cx, cy).
 * - `rect`: every cell whose center lies within the box (±w/2, ±h/2).
 * - `ellipse`: every cell whose center lies inside the ellipse inscribed in that
 *   box, i.e. (dx/rx)^2 + (dy/ry)^2 <= 1.
 * - `ring`: the cells of that ellipse whose center is not in its hole, i.e.
 *   inner^2 <= (dx/rx)^2 + (dy/ry)^2 <= 1.
 *
 * Cells returning a non-finite temperature (off-image / bad read) are skipped.
 * Returns NaN when the area covers no valid cell (e.g. fully off-grid). Always
 * samples at least the center cell for a rect/ellipse so a probe never reads NaN
 * just because it was dragged tiny.
 */
export function regionAverageCelsius(
  cx: number,
  cy: number,
  area: MeasureArea,
  getCelsius: (px: number, py: number) => number,
  gridW: number,
  gridH: number,
): number {
  const ccx = cx * gridW;
  const ccy = cy * gridH;

  if (area.kind === 'point' || (area.w <= 0 && area.h <= 0)) {
    const px = clampIndex(Math.floor(ccx), gridW);
    const py = clampIndex(Math.floor(ccy), gridH);
    const v = getCelsius(px, py);
    return Number.isFinite(v) ? v : NaN;
  }

  const {halfW, halfH, x0, x1, y0, y1} = regionBox(ccx, ccy, area, gridW, gridH);

  // Guard the ellipse test against a zero half-extent (a line/point drag).
  const rx = halfW > 0 ? halfW : 0.5;
  const ry = halfH > 0 ? halfH : 0.5;
  const round = area.kind === 'ellipse' || area.kind === 'ring';
  const hole = holeOf(area);
  const hole2 = hole * hole;

  let sum = 0;
  let n = 0;
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      if (round) {
        const dx = (px + 0.5 - ccx) / rx;
        const dy = (py + 0.5 - ccy) / ry;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1 || d2 < hole2) {
          continue;
        }
      }
      const v = getCelsius(px, py);
      if (Number.isFinite(v)) {
        sum += v;
        n += 1;
      }
    }
  }
  if (n > 0) {
    return sum / n;
  }
  // Fallback: the center cell, so a valid-but-tiny area still reads a number.
  const cv = getCelsius(
    clampIndex(Math.round(ccx), gridW),
    clampIndex(Math.round(ccy), gridH),
  );
  return Number.isFinite(cv) ? cv : NaN;
}

/** The clamped bounding box of a rect/ellipse area, in grid cells. */
function regionBox(
  ccx: number,
  ccy: number,
  area: MeasureArea,
  gridW: number,
  gridH: number,
): {halfW: number; halfH: number; x0: number; x1: number; y0: number; y1: number} {
  const halfW = (area.w * gridW) / 2;
  const halfH = (area.h * gridH) / 2;
  return {
    halfW,
    halfH,
    x0: Math.max(0, Math.floor(ccx - halfW)),
    x1: Math.min(gridW - 1, Math.ceil(ccx + halfW)),
    y0: Math.max(0, Math.floor(ccy - halfH)),
    y1: Math.min(gridH - 1, Math.ceil(ccy + halfH)),
  };
}

/**
 * Every grid cell (row-major index, `py * gridW + px`) that
 * {@link regionAverageCelsius} may read for this area: the one cell of a
 * point, else the whole bounding box plus the centre-cell fallback. A reader
 * that fetches only some pixels of a frame asks for exactly these, and the
 * average it then computes is the one a whole frame would have given.
 */
export function regionCellIndexes(
  cx: number,
  cy: number,
  area: MeasureArea,
  gridW: number,
  gridH: number,
): number[] {
  const ccx = cx * gridW;
  const ccy = cy * gridH;
  if (!Number.isFinite(ccx) || !Number.isFinite(ccy)) {
    return [];
  }
  if (area.kind === 'point' || (area.w <= 0 && area.h <= 0)) {
    return [clampIndex(Math.floor(ccy), gridH) * gridW + clampIndex(Math.floor(ccx), gridW)];
  }
  const {x0, x1, y0, y1} = regionBox(ccx, ccy, area, gridW, gridH);
  const out: number[] = [];
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      out.push(py * gridW + px);
    }
  }
  const centre =
    clampIndex(Math.round(ccy), gridH) * gridW + clampIndex(Math.round(ccx), gridW);
  if (!out.includes(centre)) {
    out.push(centre);
  }
  return out;
}

function clampIndex(v: number, size: number): number {
  return v < 0 ? 0 : v >= size ? size - 1 : v;
}

/**
 * A rect/ellipse area as the loop {@link regionAverageCelsius} runs over it,
 * for a reader that averages the cells somewhere else (the native bulk read,
 * FrameSource.readRegions): the inclusive cell box, whether to keep only the
 * cells inside the ellipse, that ellipse's centre and radii in cells, and the
 * centre cell read when no cell qualifies. A point or a degenerate area has no
 * spec — it reads one pixel, which the pixel read covers.
 *
 * A ring's spec says its hole (`inner`), which the flat form a native reader
 * takes does not carry: a ring is not handed to one ({@link flattenRegionSpecs}).
 *
 * Over the same frame a native reader walking this spec in the same order
 * (rows outward, cells along a row, each value through the one centi-kelvin
 * formula as a 32-bit float, summed as a double) gives the same bits as
 * regionAverageCelsius.
 */
export interface RegionSpec {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  ellipse: boolean;
  ccx: number;
  ccy: number;
  rx: number;
  ry: number;
  /** The centre cell (clamped), read when the box keeps no cell. */
  cx: number;
  cy: number;
  /** A ring's hole, as a part of each radius; 0 (or absent) for no hole. */
  inner?: number;
}

/** Numbers per region in the flat form a bridge call carries ({@link flattenRegionSpecs}). */
export const REGION_SPEC_NUMBERS = 11;

export function regionSpec(
  cx: number,
  cy: number,
  area: MeasureArea,
  gridW: number,
  gridH: number,
): RegionSpec | null {
  if (area.kind === 'point' || (area.w <= 0 && area.h <= 0)) {
    return null;
  }
  const ccx = cx * gridW;
  const ccy = cy * gridH;
  if (!Number.isFinite(ccx) || !Number.isFinite(ccy)) {
    return null;
  }
  const {halfW, halfH, x0, x1, y0, y1} = regionBox(ccx, ccy, area, gridW, gridH);
  const hole = holeOf(area);
  return {
    x0,
    y0,
    x1,
    y1,
    ellipse: area.kind === 'ellipse' || area.kind === 'ring',
    ccx,
    ccy,
    rx: halfW > 0 ? halfW : 0.5,
    ry: halfH > 0 ? halfH : 0.5,
    cx: clampIndex(Math.round(ccx), gridW),
    cy: clampIndex(Math.round(ccy), gridH),
    ...(hole > 0 ? {inner: hole} : {}),
  };
}

/**
 * The specs as one flat number list, {@link REGION_SPEC_NUMBERS} a region, in
 * field order (ellipse as 1 / 0) — what the native call takes. It has no place
 * for a ring's hole: whoever calls a native reader leaves the rings out
 * (playbackSeries.ts sweepRegions) and reads them where the frame is in JS.
 */
export function flattenRegionSpecs(specs: ReadonlyArray<RegionSpec>): number[] {
  const out: number[] = [];
  for (const r of specs) {
    out.push(r.x0, r.y0, r.x1, r.y1, r.ellipse ? 1 : 0, r.ccx, r.ccy, r.rx, r.ry, r.cx, r.cy);
  }
  return out;
}
