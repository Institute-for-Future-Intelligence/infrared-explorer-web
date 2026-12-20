// The value axis of a sensor's strip under the time chart (sensorRows.tsx).
//
// A strip may be a few dozen pixels tall or the whole chart, and what it draws may be a few degrees, a
// hundredth of a degree a second or tens of thousands of joules. Left to recharts the axis took five round
// values whatever the height and then left out the labels that would not fit, so a short strip read
// "6, 2, 0" (user, 2026-12-20). Here the ticks are chosen FOR the height: evenly spaced, as many as have
// room, every one written.

/** The least a tick's label needs of the axis's height, in px. */
const TICK_ROOM = 22;
const MOST_TICKS = 7;
// What a label may be long and still stand whole in the axis's width (sensorReadings.ts
// STRIP_Y_AXIS_WIDTH): "-0.25", "12000". A finer step that needs more ("-0.035") gives way to a coarser one.
const LABEL_ROOM = 5;
// The room left empty above and below the readings, as a part of their span: the same as on the
// temperature axes (utils/helpers.ts TEMPERATURE_AXIS_MARGIN), so the curve fills the middle 80%.
const MARGIN = 0.125;

export interface StripValueAxis {
  domain: [number, number];
  /** Evenly spaced, in rising order, two at least. */
  ticks: number[];
  /** How many decimals write every tick apart (0 for whole steps). */
  decimals: number;
}

const STEPS = [1, 2, 5];
// The round steps in rising order: 1, 2, 5 times a power of ten. `n` counts them from 1 (n = 0).
const stepAt = (n: number) => STEPS[((n % 3) + 3) % 3] * Math.pow(10, Math.floor(n / 3));

/**
 * The axis for readings between `min` and `max`, drawn `height` px tall: the finest round step — 1, 2 or 5
 * of a power of ten — whose ticks all have room, up the axis and across it (a label is not cut off at the
 * axis's edge where a coarser step writes it shorter), over the readings' span with a little left empty
 * above and below. Where that span would hold fewer than two ticks, it is taken out to the round values about
 * it. Null when there is no reading to make an axis of.
 */
export function stripValueAxis(min: number, max: number, height: number): StripValueAxis | null {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return null;
  if (max === min) {
    // One value throughout: a span about it of its own size (or 1 about zero), so it stands mid-axis.
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  } else {
    const pad = (max - min) * MARGIN;
    min -= pad;
    max += pad;
  }
  const most = Math.min(MOST_TICKS, Math.max(3, Math.floor(height / TICK_ROOM) + 1));
  const span = max - min;
  // Start a little under the step that would give `most` ticks, and go up until they fit.
  let n = Math.floor(Math.log10(span / most) * 3) - 1;
  const inside = (step: number) => {
    const eps = step * 1e-9;
    return Math.floor((max + eps) / step) - Math.ceil((min - eps) / step) + 1;
  };
  while (inside(stepAt(n)) > most) n++;
  // …and, while there is a coarser step that still leaves two ticks and writes them shorter, until the
  // labels have room across the axis as well.
  const decimalsAt = (m: number) => Math.max(0, -Math.floor(m / 3));
  const widest = (m: number) => {
    const s = stepAt(m);
    const lo = Math.ceil((min - s * 1e-9) / s) * s;
    const hi = Math.floor((max + s * 1e-9) / s) * s;
    return Math.max(lo.toFixed(decimalsAt(m)).length, hi.toFixed(decimalsAt(m)).length);
  };
  for (let tries = 0; tries < 2 && widest(n) > LABEL_ROOM; tries++) {
    const coarser = [n + 1, n + 2].find((m) => inside(stepAt(m)) >= 2 && widest(m) < widest(n));
    if (coarser == null) break;
    n = coarser;
  }
  const step = stepAt(n);
  const eps = step * 1e-9;
  let first = Math.ceil((min - eps) / step);
  let last = Math.floor((max + eps) / step);
  let domain: [number, number] = [min, max];
  if (last - first < 1) {
    first = Math.floor((min + eps) / step);
    last = Math.ceil((max - eps) / step);
    if (last === first) last = first + 1;
    domain = [first * step, last * step];
  }
  const decimals = decimalsAt(n);
  const ticks: number[] = [];
  for (let k = first; k <= last; k++) ticks.push(Number((k * step).toFixed(Math.min(20, decimals + 2))));
  return { domain, ticks, decimals };
}

/** A tick as it is written: to the step's decimals, and never "-0". */
export const stripTick = (axis: StripValueAxis | null) => (v: number) => {
  if (!axis) return String(Number(v.toPrecision(4)));
  const text = v.toFixed(axis.decimals);
  return Number(text) === 0 ? text.replace('-', '') : text;
};

// How wide a character of a tick's label is, in parts of the font's size: a digit, and the narrow ones.
const charEm = (c: string) => (c === '.' || c === ',' ? 0.28 : c === '-' || c === '−' ? 0.34 : 0.56);

/**
 * The size the ticks' labels are written at so that the longest stands whole in the axis's width, as a
 * part of the size they would have (1: as they are). A step may have no coarser one to give way to — a
 * short strip with room for three ticks, "-0.005" — and its labels were then cut off at the axis's left
 * edge, the minus sign first (user's screenshot, 2026-12-20). `room` is what the axis has for a label, in
 * px; `fontPx` the size the charts' text is set in.
 */
export function stripTickScale(axis: StripValueAxis | null, room: number, fontPx = 16): number {
  if (!axis || !(room > 0)) return 1;
  const write = stripTick(axis);
  const widest = Math.max(...axis.ticks.map((v) => [...write(v)].reduce((w, c) => w + charEm(c), 0) * fontPx));
  // (Never under two thirds: smaller than that it is not read, and the step's own rule keeps it rare.)
  return widest <= room ? 1 : Math.max(0.66, Math.floor((room / widest) * 100) / 100);
}

/** One line of a strip, as far as its axis's title goes. */
interface TitledCurve {
  /** The reading's symbol: "ΔT", "dT/dt". */
  label: string;
  /** The unit it is shown in; empty for a bare number. */
  unit: string;
}

/**
 * What a strip's axis is of, written at its head: the reading and its unit, "ΔT (°C)" — the unit alone
 * where the strip draws several readings of one unit, and the reading alone where it has no unit.
 */
export function stripAxisTitle(curves: readonly TitledCurve[]): string {
  if (!curves.length) return '';
  const unit = curves[0].unit.trim();
  const label = curves.every((c) => c.label === curves[0].label) ? curves[0].label : '';
  if (!label) return unit;
  return unit ? `${label} (${unit})` : label;
}
