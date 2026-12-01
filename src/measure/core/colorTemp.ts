/*
 * Colour against temperature: for every thermometer, the mean colour of the
 * visible-light picture under it, set beside the temperature it reads. Under
 * the sun a dark surface runs hotter than a light one of the same material,
 * and this is the measurement that shows it — the chart (ColorTempOverlay)
 * plots each thermometer's temperature against the lightness of its patch.
 * The same dots can be set against hue instead, laid out by wavelength
 * (ColorAxis): the way to see that it is how dark a surface is, not which
 * colour, that the temperature follows.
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

/* ---- the chart's x axis: by lightness, or by hue ---- */

/**
 * What of a patch's colour the chart sets the temperature against: how light
 * it is (the chart as first drawn — under the sun, the darker the hotter), or
 * its hue laid out by wavelength, for whoever asks whether it is the KIND of
 * colour or its darkness that sets the temperature.
 */
export type ColorAxis = 'lightness' | 'hue';

/** A colour whose channels are closer together than this (of 255) has no hue to speak of. */
const MIN_HUE_CHROMA = 24;
/** …nor one whose channels differ by less than this share of the largest. */
const MIN_HUE_SATURATION = 0.15;

/**
 * A colour's hue, 0 … 360 (red 0, yellow 60, green 120, blue 240), or null
 * when it has none: black, white, grey, and anything so pale or so dark that
 * the camera's white balance decides its hue more than the surface does.
 */
export function hueOf(color: {r: number; g: number; b: number}): number | null {
  const {r, g, b} = color;
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (chroma < MIN_HUE_CHROMA || chroma < MIN_HUE_SATURATION * max) {
    return null;
  }
  const sixth =
    max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return sixth * 60;
}

/**
 * Where the hue wheel is cut to lay it out by wavelength. A wheel has no
 * ends and a spectrum has two; what joins red back to violet on the wheel is
 * the purples, which no single wavelength makes (they are red and blue light
 * together). From the sRGB primaries and the CIE 1931 locus, the hues a
 * single wavelength can make run from 340 (deep red, 700 nm) down through 0
 * to 274 (violet, 380 nm); the cut is the middle of the purples between.
 */
const HUE_CUT = 307;

/** The spectral part of the axis, as positions: violet's end and red's. Outside them are the purples. */
export const SPECTRAL_POSITIONS: readonly [number, number] = [(HUE_CUT - 274) / 360, (HUE_CUT + 20) / 360];

/**
 * A hue's place along the wavelength axis, 0 … 1: violet (the short end) on
 * the left, through blue, green and yellow to red (the long end) on the
 * right, with half the purples beyond each.
 */
export function huePosition(hue: number): number {
  return ((((HUE_CUT - hue) % 360) + 360) % 360) / 360;
}

/** The hue at a place along the wavelength axis: huePosition's inverse, to paint the axis with. */
export function hueAtPosition(position: number): number {
  return (((HUE_CUT - position * 360) % 360) + 360) % 360;
}

/**
 * Where a patch's colour falls on the chart's x axis: its lightness (0 … 100),
 * or its hue's place by wavelength (0 … 1) — null on the hue axis for a colour
 * with no hue, which that axis has no place for.
 */
export function colorAxisValue(color: PatchColor, axis: ColorAxis): number | null {
  if (axis === 'lightness') {
    return color.lightness;
  }
  const hue = hueOf(color);
  return hue == null ? null : huePosition(hue);
}

/**
 * The x axis's two ends. Lightness is 0 … 100. The hue axis is the wavelength
 * strip, 0 … 1, with room to its left for GREY_SLOT.
 */
export const COLOR_AXIS_DOMAIN: Record<ColorAxis, readonly [number, number]> = {
  lightness: [0, 100],
  hue: [-0.18, 1],
};

/**
 * On the hue axis, the slot the surfaces with no hue stand in — black, grey,
 * white: a spectrum has no place for them and the experiment cannot do
 * without them. Inside it they stand from dark to light.
 */
export const GREY_SLOT: readonly [number, number] = [-0.16, -0.04];
/** How far inside the slot's ends black and white stand, so their dots clear it. */
const GREY_INSET = 0.025;

/**
 * Where a dot stands along the x axis: colorAxisValue, and for a colour with
 * no hue on the hue axis, its place in GREY_SLOT by its lightness. (The fitted
 * line is colorAxisValue's: a dot in the slot is drawn and not fitted.)
 */
export function colorAxisPlace(color: PatchColor, axis: ColorAxis): number {
  return (
    colorAxisValue(color, axis) ??
    GREY_SLOT[0] + GREY_INSET + ((GREY_SLOT[1] - GREY_SLOT[0] - 2 * GREY_INSET) * color.lightness) / 100
  );
}

/**
 * The sRGB byte of the grey whose lightness is L* (0 … 100): lightnessOf's
 * inverse, to paint a black-to-white ramp each slice of which is the grey of
 * the lightness above it.
 */
export function greyOfLightness(lightness: number): number {
  const l = Math.max(0, Math.min(100, lightness));
  return toSrgbByte(l > 8 ? Math.pow((l + 16) / 116, 3) : (l * 27) / 24389);
}

/** A hue at full strength, as sRGB bytes: hueOf's inverse, to paint the spectrum with. */
export function colorOfHue(hue: number): {r: number; g: number; b: number} {
  const sixth = (((hue % 360) + 360) % 360) / 60;
  const rising = Math.round(255 * (1 - Math.abs((sixth % 2) - 1)));
  const [r, g, b] = (
    [
      [255, rising, 0],
      [rising, 255, 0],
      [0, 255, rising],
      [0, rising, 255],
      [rising, 0, 255],
      [255, 0, rising],
    ] as const
  )[Math.min(5, Math.floor(sixth))];
  return {r, g, b};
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
  /** °C per unit of the axis: a unit of lightness, or the whole wavelength axis. */
  slope: number;
  /** °C at the axis's 0. */
  intercept: number;
  /** Pearson's r, −1 … 1. */
  r: number;
}

/** Dots closer together than this along the axis do not define a slope. */
const MIN_SPREAD: Record<ColorAxis, number> = {lightness: 5, hue: 0.05};

/**
 * Least-squares line of temperature on the axis (lightness unless told hue;
 * a dot the axis has no place for is left out). Null with fewer than three
 * dots (two always lie on a line — the fit would say nothing), or when they
 * are all at about the same place.
 */
export function fitColorTemp(
  points: readonly ColorTempPoint[],
  axis: ColorAxis = 'lightness',
): ColorTempFit | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of points) {
    const x = colorAxisValue(p.color, axis);
    if (x != null) {
      xs.push(x);
      ys.push(p.temperature);
    }
  }
  const n = xs.length;
  if (n < 3) {
    return null;
  }
  let sx = 0;
  let sy = 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
    lo = Math.min(lo, xs[i]);
    hi = Math.max(hi, xs[i]);
  }
  if (hi - lo < MIN_SPREAD[axis]) {
    return null;
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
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
