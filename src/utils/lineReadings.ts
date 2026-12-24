// What a profile line reads beyond its profile.
//
// A thermoruler, a thermoprotractor and a heat flow arrow each read one frame for a few numbers besides
// the curve or the arrows they draw (user, 2026-12-20: what a gradient ruler, a ring sensor and a heat flux
// sensor read is the thermoruler's, the thermoprotractor's and the heat flow arrow's own):
//
//  · a straight thermoruler — the slope of the temperature along it, dT/dx from A to B, by the gradient
//    ruler's own arithmetic (the core's readSensor over a gradient sensor made on the spot of the ruler's
//    two ends, never kept). A folded thermoruler has no one slope from A to B, and no such reading.
//  · a thermoprotractor — where along its arc (a full circle, or any part of one) it is hottest and
//    coldest: the difference between the two, the angle of each from end A — θ(Tmax), θ(Tmin) — and the
//    two temperatures. Of the arc itself, not of its inner rings; the samples are the protractor's own
//    (lineProfile.ts sampleArcProfile), smoothed 1-2-1 so the two are places and not the two noisiest pixels.
//  · a heat flow arrow — besides its drop, its direction and its mean (lineProfile.ts sampleHeatFlow, the
//    app's plane through its lattice of measure points): the size of the gradient, |∇T|, which is the drop
//    over the length it is taken across, and — on a material (ProfileLine.k) with a length scale on the
//    picture — the heat conducted, q = k·|∇T|. Both are of the arrow's own plane, so they agree with its
//    drop and its direction over an ellipse as over a rectangle.
//
// What each reading is called and how it is written is the core's table (measure/core/instruments.ts
// INSTRUMENT_SPECS: the kind's channels); which of them a line's label shows is the line's own `primary`
// (its menu's Reading), absent for what a line always showed.

import { ProfileLine, TemperatureUnit } from '../types';
import { arcPoint } from '../measure/core/probeShapes';
import type { ArcShape, FlowShape, HeatFlow } from '../measure/core/probeShapes';
import { INSTRUMENT_SPECS } from '../measure/core/instruments';
import { formatSensorValue, readSensor } from '../measure/core/virtualSensors';
import type { SensorCalibration, SensorChannel, VirtualSensor } from '../measure/core/virtualSensors';
import { displayTemp, displayTempDelta, temperatureSymbol } from './helpers';
import { arcOf, flowOf, isRuler, pathOf, sampleArcProfile, sampleHeatFlow } from './lineProfile';

/** A decoded frame's temperatures, °C, row by row. */
export interface LineFrame {
  temps: Float32Array;
  width: number;
  height: number;
}

type Shaped = Pick<ProfileLine, 'arc' | 'flow' | 'path'>;

/** The instrument a line is, as the core's table names it (a folded thermoruler is a thermoruler). */
const kindOf = (line: Shaped) => (arcOf(line) ? 'protractor' : flowOf(line) ? 'heatFlow' : 'ruler');

/** Whether a line is a thermoruler that was not folded: the one that reads a gradient. */
export const isStraightRuler = (line: Shaped) => isRuler(line) && !pathOf(line);

/**
 * The readings a line's label can show, the first the one it always showed: a straight thermoruler's two,
 * a thermoprotractor's six, a heat flow arrow's five. None for a folded thermoruler — it has the one.
 */
export function lineReadingChannels(line: Shaped): SensorChannel[] {
  const kind = kindOf(line);
  if (kind === 'ruler' && !isStraightRuler(line)) return [];
  return INSTRUMENT_SPECS[kind].channels;
}

/** The reading a line's label shows, by key: the one picked for it, else its kind's first. Null for a folded ruler. */
export function lineReading(line: Shaped & Pick<ProfileLine, 'primary'>): string | null {
  const channels = lineReadingChannels(line);
  if (!channels.length) return null;
  return channels.some((c) => c.key === line.primary) ? line.primary! : channels[0].key;
}

/** Whether a line's label shows the reading it always showed. */
export const showsOwnReading = (line: Shaped & Pick<ProfileLine, 'primary'>) => {
  const channels = lineReadingChannels(line);
  return !channels.length || lineReading(line) === channels[0].key;
};

/** The line with this reading on its label. The one it always showed is kept as no pick at all. */
export function withLineReading<T extends ProfileLine>(line: T, key: string): T {
  const channels = lineReadingChannels(line);
  if (!channels.some((c) => c.key === key)) return line;
  const next: T = { ...line };
  if (key === channels[0].key) delete next.primary;
  else next.primary = key;
  return next;
}

/** The conductivities a heat flow arrow's k is held between, W/(m·K). */
export const K_MIN = 0.01;
export const K_MAX = 500;

/** The line with the conductivity of what it lies on (null: not set). */
export function withConductivity<T extends ProfileLine>(line: T, k: number | null): T {
  const next: T = { ...line };
  if (k == null || !Number.isFinite(k)) delete next.k;
  else next.k = Math.min(K_MAX, Math.max(K_MIN, k));
  return next;
}

/** A heat flow arrow's conductivity, where it has a usable one. */
export const conductivityOf = (line: Pick<ProfileLine, 'k'>): number | null =>
  typeof line.k === 'number' && Number.isFinite(line.k) && line.k > 0 ? line.k : null;

// ---- A thermoruler's gradient ---------------------------------------------------------------------------

/** The gradient sensor a straight thermoruler is read as: its two ends, A to B. */
export const rulerAsGradient = (line: Pick<ProfileLine, 'id' | 'x1' | 'y1' | 'x2' | 'y2'>): VirtualSensor => ({
  id: `${line.id}:gradient`,
  kind: 'gradient',
  x1: line.x1,
  y1: line.y1,
  x2: line.x2,
  y2: line.y2,
});

// ---- A thermoprotractor's hottest and coldest -----------------------------------------------------------

const RAD = Math.PI / 180;

/** What an arc reads on one frame: °C, degrees from end A, and places as fractions of the picture. */
export interface ArcReading {
  range: number;
  hot: number;
  cold: number;
  max: number;
  min: number;
  hotAt: { x: number; y: number };
  coldAt: { x: number; y: number };
}

export function readArc(frame: LineFrame | null, arc: ArcShape): ArcReading | null {
  if (!frame) return null;
  const full = arc.sweep >= 360 - 1e-6;
  const radiusPx = (arc.rx * frame.width + arc.ry * frame.height) / 2;
  const n = Math.min(240, Math.max(16, Math.ceil(arc.sweep * RAD * radiusPx)));
  const raw = sampleArcProfile(frame.temps, frame.width, frame.height, arc, n).map((s) =>
    Number.isFinite(s.tempC) && s.tempC > -273 ? s.tempC : NaN,
  );
  // (A full circle's last sample is its first again: left out, and the smoothing goes round the seam.)
  const count = full ? n - 1 : n;
  const at = (i: number) => (full ? raw[((i % count) + count) % count] : i >= 0 && i < count ? raw[i] : NaN);
  let hot = -1;
  let cold = -1;
  let max = -Infinity;
  let min = Infinity;
  for (let i = 0; i < count; i++) {
    if (!Number.isFinite(raw[i])) continue;
    let sum = 2 * raw[i];
    let weight = 2;
    for (const j of [i - 1, i + 1]) {
      const v = at(j);
      if (Number.isFinite(v)) {
        sum += v;
        weight++;
      }
    }
    const v = sum / weight;
    if (v > max) {
      max = v;
      hot = i;
    }
    if (v < min) {
      min = v;
      cold = i;
    }
  }
  if (hot < 0 || cold < 0) return null;
  const angle = (i: number) => (arc.sweep * i) / (n - 1);
  const place = (i: number) => {
    const p = arcPoint(arc, arc.start + angle(i));
    return { x: p.fx, y: p.fy };
  };
  return { range: max - min, hot: angle(hot), cold: angle(cold), max, min, hotAt: place(hot), coldAt: place(cold) };
}

// ---- A heat flow arrow's gradient and flux --------------------------------------------------------------

/** What an arrow reads on one frame, its region laid out in the frame's own pixels. */
export function readFlow(flow: FlowShape, frame: LineFrame | null): HeatFlow | null {
  if (!frame) return null;
  try {
    return sampleHeatFlow(frame.temps, frame.width, frame.height, flow, frame.width, frame.height);
  } catch {
    return null;
  }
}

/** |∇T| of that reading, K per pixel of the frame: the drop over the length it is taken across. */
export const flowGradient = (hf: HeatFlow | null): number => (hf && hf.reach > 0 ? hf.drop / (2 * hf.reach) : NaN);

/** q = k·|∇T| in W/m²: only with a conductivity and a length scale on the picture. */
export const conductedFlux = (gradient: number, k: number | null | undefined, cal: SensorCalibration): number =>
  k != null && cal.cmPerPx ? (k * Math.abs(gradient)) / (cal.cmPerPx / 100) : NaN;

/** What an arrow's q waits for, in words — null when it waits for nothing. */
export const fluxWaitsFor = (k: number | null | undefined, cal: SensorCalibration): string | null =>
  k == null
    ? 'Say what the surface is made of first: Settings, in this menu'
    : !cal.cmPerPx
      ? 'q needs a length scale on the picture'
      : null;

// ---- Every reading of a line on one frame ---------------------------------------------------------------

const finite = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

/**
 * What a line reads on one frame beyond its profile, by its kind's channel keys, in the core's units (°C,
 * K per frame pixel, degrees, W/m²) — NaN where there is no reading. Its mean is not here: that is the
 * profile's own (lineProfile.ts lineMeanC, ring by ring for a thermoprotractor), except a heat flow
 * arrow's, which is its plane's.
 */
export function lineValues(line: ProfileLine, frame: LineFrame | null, cal: SensorCalibration): Record<string, number> {
  const arc = arcOf(line);
  if (arc) {
    const read = readArc(frame, arc);
    return {
      range: finite(read?.range),
      hot: finite(read?.hot),
      cold: finite(read?.cold),
      max: finite(read?.max),
      min: finite(read?.min),
    };
  }
  const flow = flowOf(line);
  if (flow) {
    const hf = readFlow(flow, frame);
    const grad = flowGradient(hf);
    return {
      drop: finite(hf?.drop),
      grad,
      dir: finite(hf?.angleDeg),
      mean: finite(hf?.mean),
      q: conductedFlux(grad, conductivityOf(line), cal),
    };
  }
  if (!isStraightRuler(line) || !frame) return { grad: NaN };
  try {
    return { grad: finite(readSensor(rulerAsGradient(line), frame, cal).values.grad) };
  } catch {
    return { grad: NaN };
  }
}

// ---- A reading as it is written ---------------------------------------------------------------------------

/**
 * One reading's number as a line writes it, without its symbol: "3.2 °C", "135°", "+0.84 °C/cm",
 * "120 W/m²" — "—" where there is none. (A thermoprotractor writes a temperature with a space before its
 * unit and a heat flow arrow without: each as its label always did.)
 */
export function lineValueText(
  line: Shaped,
  key: string,
  values: Record<string, number>,
  cal: SensorCalibration,
  unit: TemperatureUnit,
): string {
  const channel = lineReadingChannels(line).find((c) => c.key === key);
  const v = values[key];
  if (!channel || !Number.isFinite(v)) return '—';
  const gap = flowOf(line) ? '' : ' ';
  switch (channel.quantity) {
    case 'angle':
      return `${Math.round(v)}°`;
    case 'temp':
      return `${displayTemp(v, unit).toFixed(1)}${gap}${temperatureSymbol(unit)}`;
    case 'dtemp':
      // A temperature DIFFERENCE: the unit's scale converts it, its offset does not.
      return `${displayTempDelta(v, unit).toFixed(1)}${gap}${temperatureSymbol(unit)}`;
    default:
      return formatSensorValue(channel, v, cal, unit === TemperatureUnit.fahrenheit);
  }
}

/**
 * A reading as a line's label writes it, under its symbol: "ΔT 3.2 °C", "θ(Tmax) 135°", "dT/dx +0.84 °C/cm",
 * "q 120 W/m²" — and a heat flow arrow's drop as it always was, "Δ1.2°C".
 */
export function lineReadingText(
  line: Shaped,
  key: string,
  values: Record<string, number>,
  cal: SensorCalibration,
  unit: TemperatureUnit,
): string {
  const channel = lineReadingChannels(line).find((c) => c.key === key);
  if (!channel) return '';
  const value = lineValueText(line, key, values, cal, unit);
  return flowOf(line) && key === 'drop' ? `Δ${value}` : `${channel.label} ${value}`;
}
