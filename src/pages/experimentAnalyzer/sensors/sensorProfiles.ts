// The curve under a virtual sensor, for the profile charts: T(r) draws what a gradient ruler, a front, an
// edge and a width sensor read along their line, T(θ) what a ring reads round itself — each with what the
// sensor found on it marked (docs/instruments-architecture-plan.md §4.4). The curve and the finds are the
// core's own (measure/core/virtualSensors.ts sensorProfile: the samples readSensor makes its readings
// of); this is where they are put on a chart's axis.

import { seriesColor } from '../../../utils/constants';
import { SensorFound, SensorProfile, VirtualSensor } from '../../../measure/core/virtualSensors';
import { ProfileChart, SENSORS_ON_PROFILE } from '../../../utils/chartsToDraw';
import { sensorLabel } from './sensorStore';

// Which sensors each profile chart draws is utils/chartsToDraw.ts SENSORS_ON_PROFILE: the Charts tab reads
// the same table to say whether T(r) or T(θ) has anything to draw.
export type { ProfileChart };

/** A sensor a profile chart draws a curve for. */
export interface ProfiledSensor {
  sensor: VirtualSensor;
  /** Its column in the chart's rows. */
  key: string;
  /** "S2" — its name on the frame. */
  name: string;
  color: string;
}

/** The sensors a profile chart plots, in the order they are kept (a sensor's place gives it its name). */
export const profiledSensors = (sensors: readonly VirtualSensor[], chart: ProfileChart): ProfiledSensor[] =>
  sensors.flatMap((sensor, place) =>
    SENSORS_ON_PROFILE[chart].includes(sensor.kind)
      ? [{ sensor, key: `s_${sensor.id}`, name: sensorLabel(sensor, place), color: seriesColor(sensor, place) }]
      : [],
  );

/**
 * A sensor's curve read at any places along its axis — pixels from A, or degrees round a ring — straight
 * across between the two samples about each (round a ring, the last and the first). NaN outside the line,
 * and where a sample about the place has no reading.
 */
export function profileAt(profile: SensorProfile, places: readonly number[]): number[] {
  const { t, span } = profile;
  const n = t.length;
  const round = profile.axis === 'deg';
  const step = round ? span / n : span / (n - 1);
  return places.map((x) => {
    if (!(n > 1) || !Number.isFinite(x) || x < -1e-9 || x > span + 1e-9) return NaN;
    const at = Math.min(Math.max(0, x / step), round ? n : n - 1);
    const lo = Math.floor(at);
    const a = t[lo % n];
    const part = at - lo;
    if (part < 1e-9) return a;
    const b = t[round ? (lo + 1) % n : Math.min(n - 1, lo + 1)];
    return a + (b - a) * part;
  });
}

/** A stroke of a mark: between two places of the chart, in the curve's axis and °C. */
export interface MarkSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** A level the sensor reads against (dashed, thin) — or the find itself (solid, strong). */
  level: boolean;
}
/** A point of a mark. `hollow`: the lesser of two (a ring's coldest beside its hottest). */
export interface MarkDot {
  x: number;
  y: number;
  hollow?: boolean;
}
export interface ProfileMarks {
  segments: MarkSegment[];
  dots: MarkDot[];
}

const finite = (...values: (number | null)[]) => values.every((v) => typeof v === 'number' && Number.isFinite(v));

/**
 * What a sensor found, as strokes and points on its curve's chart:
 *  · a gradient ruler — the line fitted through the curve;
 *  · a front — the temperature it follows, and the point where the curve crosses it;
 *  · an edge — the level before and the level after, and the point between them where the curve is steepest;
 *  · a width — the level the spot stands on, its peak, and the bar across it at half its height;
 *  · a ring — its mean round, its hottest point and (hollow) its coldest.
 * Nothing found leaves only the levels there are.
 */
export function profileMarks(profile: SensorProfile): ProfileMarks {
  const { span } = profile;
  const found: SensorFound = profile.found;
  const segments: MarkSegment[] = [];
  const dots: MarkDot[] = [];
  const level = (y: number | null, from = 0, to = span) => {
    if (finite(y, from, to)) segments.push({ x1: from, y1: y as number, x2: to, y2: y as number, level: true });
  };
  switch (found.kind) {
    case 'gradient':
      if (finite(found.slope, found.intercept))
        segments.push({
          x1: 0,
          y1: found.intercept,
          x2: span,
          y2: found.intercept + found.slope * span,
          level: false,
        });
      break;
    case 'front':
      level(found.level);
      if (finite(found.at, found.level)) dots.push({ x: found.at, y: found.level as number });
      break;
    case 'edge':
      if (finite(found.at, found.before, found.after)) {
        level(found.before, 0, found.at);
        level(found.after, found.at, span);
        dots.push({ x: found.at, y: profileAt(profile, [found.at])[0] });
      }
      break;
    case 'width':
      level(found.base);
      if (finite(found.left, found.right, found.half)) {
        segments.push({ x1: found.left, y1: found.half, x2: found.right, y2: found.half, level: false });
        dots.push({ x: found.left, y: found.half }, { x: found.right, y: found.half });
      }
      if (finite(found.peakAt, found.peak)) dots.push({ x: found.peakAt, y: found.peak, hollow: true });
      break;
    case 'ring':
      level(found.mean);
      if (finite(found.hotAt, found.hot)) dots.push({ x: found.hotAt, y: found.hot });
      if (finite(found.coldAt, found.cold) && found.coldAt !== found.hotAt)
        dots.push({ x: found.coldAt, y: found.cold, hollow: true });
      break;
  }
  return { segments, dots: dots.filter((d) => finite(d.x, d.y)) };
}
