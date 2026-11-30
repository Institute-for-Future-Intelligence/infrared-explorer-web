/*
 * Colour against temperature: for every thermometer, the mean colour of the
 * visible-light picture under it, set beside the temperature it reads. Under
 * the sun a dark surface runs hotter than a light one of the same material,
 * and this is the measurement that shows it — the chart (ColorTempOverlay)
 * plots each thermometer's temperature against the lightness of its patch.
 *
 * A PATCH, never a pixel. The camera's two lenses sit side by side, so the
 * visible picture and the thermal one line up at one subject distance only —
 * at arm's length they are a few percent of the frame apart (docs/DECISIONS.md,
 * "MSX Distance"). A patch wider than that offset still reads the surface the
 * thermometer is on; a pixel would read its neighbour. So a thermometer with a
 * measuring area uses that area, and a point thermometer a small disc around
 * it (COLOR_PATCH_AREA).
 *
 * Pure: the pixels arrive as an RGBA byte grid (colorTempPicture.ts decodes
 * the picture), the regions are regionSample's.
 */

import {regionAverageCelsius, type MeasureArea} from './regionSample';

/** The visible-light picture as a small RGBA grid (row-major, 4 bytes a cell). */
export interface VisibleGrid {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** A patch's mean colour: display sRGB bytes, and CIE lightness L* (0 black … 100 white). */
export interface PatchColor {
  r: number;
  g: number;
  b: number;
  lightness: number;
}

/**
 * The disc a POINT thermometer's colour is read from: about 7 % of the frame's
 * width across — wider than the two lenses' offset at close range, small enough
 * to sit inside a sheet of paper held at arm's length. (Width and height are
 * fractions of the picture's own sides, so on the 3:4 frame it is a circle.)
 */
export const COLOR_PATCH_AREA: MeasureArea = {kind: 'ellipse', w: 0.07, h: 0.0525};

/** sRGB byte → linear light (0..1). Colours are averaged as light, not as bytes. */
const LINEAR = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    t[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  return t;
})();

const toSrgbByte = (linear: number): number => {
  const c = linear <= 0.0031308 ? linear * 12.92 : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(c * 255)));
};

/** CIE L* (0..100) of a relative luminance Y (0..1). */
export function lightnessOf(luminance: number): number {
  const y = Math.max(0, Math.min(1, luminance));
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y;
}

/**
 * The mean colour of the visible picture under a thermometer at normalized
 * (x, y): over its measuring area, or over COLOR_PATCH_AREA when it is a
 * point. The same cells regionAverageCelsius would average on a grid this
 * size, each channel averaged in linear light. Null when the grid is empty.
 */
export function patchColor(
  grid: VisibleGrid,
  x: number,
  y: number,
  area: MeasureArea | undefined,
): PatchColor | null {
  const {width, height, rgba} = grid;
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return null;
  }
  const region = area && area.kind !== 'point' ? area : COLOR_PATCH_AREA;
  const channel = (offset: number): number =>
    regionAverageCelsius(
      x,
      y,
      region,
      (gx, gy) => LINEAR[rgba[(gy * width + gx) * 4 + offset]],
      width,
      height,
    );
  const r = channel(0);
  const g = channel(1);
  const b = channel(2);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return null;
  }
  return {
    r: toSrgbByte(r),
    g: toSrgbByte(g),
    b: toSrgbByte(b),
    lightness: lightnessOf(0.2126 * r + 0.7152 * g + 0.0722 * b),
  };
}

/** One dot of the chart: a thermometer, its temperature, its patch's colour. */
export interface ColorTempPoint {
  id: number;
  label: string;
  /** °C. */
  temperature: number;
  color: PatchColor;
}

/** The least thermometer shape the chart reads. */
export interface ColorTempProbe {
  id: number;
  symbol: number;
  name?: string;
  x: number;
  y: number;
  area?: MeasureArea;
}

/**
 * The chart's dots: every thermometer that has both a temperature in `spots`
 * and a colour in the visible picture.
 */
export function colorTempPoints(
  thermometers: readonly ColorTempProbe[],
  spots: ReadonlyMap<number, number>,
  grid: VisibleGrid | null,
): ColorTempPoint[] {
  if (!grid) {
    return [];
  }
  const out: ColorTempPoint[] = [];
  for (const t of thermometers) {
    const temperature = spots.get(t.id);
    if (temperature == null || !Number.isFinite(temperature)) {
      continue;
    }
    const color = patchColor(grid, t.x, t.y, t.area);
    if (color) {
      out.push({
        id: t.id,
        label: t.name?.trim() ? t.name.trim() : `T${t.symbol + 1}`,
        temperature,
        color,
      });
    }
  }
  return out;
}

/** The straight line through the dots, and how well they keep to it. */
export interface ColorTempFit {
  /** °C per unit of lightness. */
  slope: number;
  /** °C at lightness 0. */
  intercept: number;
  /** Pearson's r, −1 … 1. */
  r: number;
}

/** Dots closer together than this in lightness do not define a slope. */
const MIN_LIGHTNESS_SPREAD = 5;

/**
 * Least-squares line of temperature on lightness. Null with fewer than three
 * dots (two always lie on a line — the fit would say nothing), or when they
 * are all of about the same lightness.
 */
export function fitColorTemp(points: readonly ColorTempPoint[]): ColorTempFit | null {
  const n = points.length;
  if (n < 3) {
    return null;
  }
  let sx = 0;
  let sy = 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of points) {
    sx += p.color.lightness;
    sy += p.temperature;
    lo = Math.min(lo, p.color.lightness);
    hi = Math.max(hi, p.color.lightness);
  }
  if (hi - lo < MIN_LIGHTNESS_SPREAD) {
    return null;
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    const dx = p.color.lightness - mx;
    const dy = p.temperature - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (!(sxx > 0)) {
    return null;
  }
  const slope = sxy / sxx;
  return {
    slope,
    intercept: my - slope * mx,
    r: syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0,
  };
}
