/**
 * The colour scale's lock — the capture app's padlock on its scale strip (its PlaybackScreen `lockedRange`,
 * docs/DECISIONS.md "The scale lock repaints the synthesized Blended view too"), on the website.
 *
 * Unlocked, every frame is coloured over its own range: the coldest pixel is the ramp's cold end, the
 * warmest its hot end, and the two numbers under the scale bar change from frame to frame. Locked, the
 * range is one the viewer chose and holds for the whole recording: the Infrared picture — and the infrared
 * half of a Blended picture made here — is painted from each frame's temperatures over that range, so a
 * colour means the same temperature on every frame.
 *
 * The range is kept with the experiment (`chartSettings.scaleLock`, °C; null / absent = unlocked), in the
 * shape the app keeps it in a capture's workspace.json. This file is the arithmetic: what a stored value is
 * read as, what closing the padlock pins, and how one end moves. Painting is the player's
 * (pages/experimentAnalyzer/imagePlayer) over utils/thermalPaint.
 */
import { TemperatureUnit } from '../types';
import { displayTemp, fromDisplayTemp } from './helpers';

export interface ScaleRange {
  /** °C. */
  min: number;
  /** °C. */
  max: number;
}

/** The lowest and highest temperature an end can be set to (°C): absolute zero, and past any camera's reach. */
export const SCALE_LOCK_FLOOR_C = -273;
export const SCALE_LOCK_CEILING_C = 2000;
/** How close the two ends may come (°C): a tenth of a degree, the finest the scale bar prints. */
export const SCALE_LOCK_MIN_SPAN_C = 0.1;

/**
 * A stored lock as it is read: two finite numbers, the second above the first — anything else is no lock
 * (the app's rule for workspace.json `scaleLock`).
 */
export function scaleLockOf(raw: unknown): ScaleRange | null {
  if (!raw || typeof raw !== 'object') return null;
  const { min, max } = raw as { min?: unknown; max?: unknown };
  if (typeof min !== 'number' || typeof max !== 'number') return null;
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) return null;
  return { min, max };
}

export const sameScale = (a: ScaleRange | null | undefined, b: ScaleRange | null | undefined): boolean =>
  a == null || b == null ? a == b : a.min === b.min && a.max === b.max;

/** A range as a key: '' for none. */
export const scaleSig = (range: ScaleRange | null | undefined): string => (range ? `${range.min},${range.max}` : '');

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * What closing the padlock pins: the range that was showing, out to whole degrees Celsius (the app's
 * floor / ceil), so the picture does not change as the lock closes and the numbers are round ones to
 * start from. A frame of one temperature gets a degree of span.
 */
export function pinnedScale(shown: ScaleRange): ScaleRange {
  const min = clamp(Math.floor(shown.min), SCALE_LOCK_FLOOR_C, SCALE_LOCK_CEILING_C - 1);
  const max = clamp(Math.ceil(shown.max), min + 1, SCALE_LOCK_CEILING_C);
  // (+ 0: the ceiling of -0.5 is -0, which is not what a document should hold.)
  return { min: min + 0, max: max + 0 };
}

/**
 * `kept` with one end moved to `celsius`. The end is held off the other one (an end moved past it would
 * paint nothing sensible) and inside the limits; `kept` itself comes back when nothing moves.
 */
export function withScaleEnd(kept: ScaleRange, end: 'min' | 'max', celsius: number): ScaleRange {
  if (!Number.isFinite(celsius)) return kept;
  const next =
    end === 'min'
      ? { min: clamp(celsius, SCALE_LOCK_FLOOR_C, kept.max - SCALE_LOCK_MIN_SPAN_C), max: kept.max }
      : { min: kept.min, max: clamp(celsius, kept.min + SCALE_LOCK_MIN_SPAN_C, SCALE_LOCK_CEILING_C) };
  return sameScale(next, kept) ? kept : next;
}

// A value that went through °F carries the conversion's last bits: 69 °F is kept as 20.555556 °C and comes
// back as 69.0000008. So what is kept is held to a millionth of a degree, and what is stepped from to a
// ten-thousandth of the unit shown — 69 again, on its whole degree.
const tidy = (v: number): number => Math.round(v * 1e6) / 1e6;
const tidyShown = (v: number): number => Math.round(v * 1e4) / 1e4;

/**
 * One step of an end, in the unit it is shown in: to the next whole degree up or down (`fine`: the next
 * tenth), back in °C. From 23.4 a step up is 24 and a step down 23 — the first step leaves a round number,
 * and every one after it is a whole degree, as the app's wheels are.
 */
export function steppedScaleEnd(celsius: number, unit: TemperatureUnit, direction: 1 | -1, fine = false): number {
  const shown = tidyShown(displayTemp(celsius, unit));
  const next = fine
    ? (Math.round(shown * 10) + direction) / 10
    : direction > 0
      ? Math.floor(shown) + 1
      : Math.ceil(shown) - 1;
  return tidy(fromDisplayTemp(next, unit));
}

/**
 * What was typed for an end, as °C: a number in the unit shown (a decimal comma is a point; the degree
 * sign and the unit's letter may be there). Null for anything that is not one.
 */
export function typedScaleEnd(text: string, unit: TemperatureUnit): number | null {
  const cleaned = text
    .trim()
    .replace(/\s*(°\s*[cf]?|[cf])$/i, '')
    .replace(',', '.')
    .replace(/^[−–]/, '-');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? tidy(fromDisplayTemp(value, unit)) : null;
}
