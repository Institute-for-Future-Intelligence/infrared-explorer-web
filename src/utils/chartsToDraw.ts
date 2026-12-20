// Which charts have something to draw on a recording, and which one a new instrument brings with it.
//
// The Charts tab offers a chart only while it has something to draw on this recording (user, 2026-12-20):
// a chip for a chart that would open empty is one more thing to read past. What each chart draws is said
// here once — the chips (charts/chartToggles.tsx), the grid (charts/chartManager.tsx), the count the grid
// is capped by and the stores' own adds read it.
//
//  · T(t) and N(T) are always offered: T(t) is where a recording's readings go (and draws the whole frame's
//    min / max / mean with no instrument at all), N(T) reads the whole frame.
//  · T(x), T(y): the thermometers. dT/dt: the thermometers too, where there is a clock.
//  · T(r): the thermorulers, and the sensors that read along a line. T(θ): the thermoprotractors, and the
//    ring. T(ρ): the thermoprotractors.
//  · Color, Hue: the thermometers, on a capture that kept its visible-light pictures — one that kept none
//    can never draw them.
//  · Readings (a photo set's, in T(t)'s place): any instrument.
//
// A chart that is on and has nothing left to draw is neither shown nor offered (user, 2026-12-20: "删掉
// 温度计之后对应图表的标签也应该消失") — and takes no place in the grid. It stays on in graphsOptions, so it is
// back with the next instrument it draws. The readings that are charts of their own (readingCharts.ts)
// go the same way: there is one while an instrument takes its reading.

import { ChartSettings, ExperimentGraphOption, ProfileLine } from '../types';
import { isRuler, lineKind } from './lineProfile';
import { FrameInstruments, ReadingChart, readingCharts } from './readingCharts';
import type { SensorKind } from '../measure/core/virtualSensors';

/** Which profile chart: T(r), along a line; T(θ), round a ring. */
export type ProfileChart = 'ruler' | 'arc';

/** The sensors a profile chart draws the temperature under (sensors/sensorProfiles.ts draws them). */
export const SENSORS_ON_PROFILE: Record<ProfileChart, readonly SensorKind[]> = {
  ruler: ['gradient', 'front', 'edge', 'width'],
  arc: ['ring'],
};

type Line = Pick<ProfileLine, 'arc' | 'flow' | 'path'>;
/** A sensor as far as a chart is concerned: its kind. (A kind this version does not know draws nothing.) */
interface Sensor {
  kind?: unknown;
}

/** What is on the frame, as far as the charts are concerned. */
export interface OnTheFrame {
  /** How many thermometers. */
  thermometers: number;
  profileLines: readonly Line[];
  sensors: readonly Sensor[];
}

/** What the recording itself is. */
export interface RecordingKind {
  /** A set of photos: no clock, so no T(t) — the Readings table stands in its place. */
  photoSet: boolean;
  /** The capture kept its visible-light pictures (vis_N.jpg), which Color and Hue read. */
  visible: boolean;
}

const onProfile = (chart: ProfileChart, sensors: readonly Sensor[]) =>
  sensors.some((s) => (SENSORS_ON_PROFILE[chart] as readonly unknown[]).includes(s.kind));

/** The charts that have something to draw on this recording, with what is on its frame now. */
export function chartsToDraw(frame: OnTheFrame, recording: RecordingKind): Set<ExperimentGraphOption> {
  const G = ExperimentGraphOption;
  const out = new Set<ExperimentGraphOption>([G.histogram]);
  if (!recording.photoSet) out.add(G.time);
  else if (frame.thermometers > 0 || frame.profileLines.length > 0 || frame.sensors.length > 0) out.add(G.sensorLog);
  if (frame.thermometers > 0) {
    out.add(G.spaceX).add(G.spaceY);
    if (!recording.photoSet) out.add(G.rate);
    if (recording.visible) out.add(G.colorTemp).add(G.hueTemp);
  }
  if (frame.profileLines.some(isRuler) || onProfile('ruler', frame.sensors)) out.add(G.lineProfile);
  const protractor = frame.profileLines.some((l) => lineKind(l) === 'arc');
  if (protractor || onProfile('arc', frame.sensors)) out.add(G.angleProfile);
  if (protractor) out.add(G.radialProfile);
  return out;
}

/** The charts that take a place in the Charts grid (the on-image overlays are not among them). */
export const GRID_CHARTS: readonly ExperimentGraphOption[] = [
  ExperimentGraphOption.time,
  ExperimentGraphOption.rate,
  ExperimentGraphOption.spaceX,
  ExperimentGraphOption.spaceY,
  ExperimentGraphOption.lineProfile,
  ExperimentGraphOption.angleProfile,
  ExperimentGraphOption.radialProfile,
  ExperimentGraphOption.histogram,
  ExperimentGraphOption.colorTemp,
  ExperimentGraphOption.hueTemp,
  ExperimentGraphOption.sensorLog,
];

/** What is shown of an experiment's charts, with what is on its frame now. */
export interface ChartsShown {
  /** The charts that have something to draw (chartsToDraw): the ones a chip is offered for. */
  toDraw: Set<ExperimentGraphOption>;
  /** Of those, the ones that are on — in the grid or over the player — in graphsOptions' order. */
  options: ExperimentGraphOption[];
  /** The readings that are charts of their own, one for every reading an instrument takes. None on a photo set. */
  readingCharts: ReadingChart[];
  /** Of those, the ones that are on, in the order they were turned on. */
  readings: ReadingChart[];
}

/**
 * Which charts an experiment shows: its graph options that have something to draw, and its reading charts
 * that an instrument still takes the reading of. `hasScale`: the picture carries a length scale.
 */
export function chartsShown(
  frame: FrameInstruments,
  exp: { graphsOptions?: readonly ExperimentGraphOption[]; chartSettings?: Pick<ChartSettings, 'readings'> },
  recording: RecordingKind,
  hasScale: boolean,
): ChartsShown {
  const toDraw = chartsToDraw(
    { thermometers: frame.thermometers.length, profileLines: frame.profileLines, sensors: frame.sensors },
    recording,
  );
  const options = (exp.graphsOptions ?? []).filter((o) => GRID_CHARTS.includes(o) && toDraw.has(o));
  const all = recording.photoSet ? [] : readingCharts(frame, hasScale);
  const on = exp.chartSettings?.readings ?? [];
  const readings = on.flatMap((key) => all.filter((chart) => chart.key === key));
  return { toDraw, options, readingCharts: all, readings };
}

/** An instrument being put on the frame: a profile line, or a sensor of a kind. */
export type NewInstrument = { line: Line } | { sensor: SensorKind };

/**
 * The chart an instrument is put on the frame FOR: T(r) for what reads along a line, T(θ) for what reads
 * round a circle. Null for the rest — a thermometer is on several charts and is put down for none of them
 * (T(t) is offered anyway), a thermoprotractor's second chart, T(ρ), is offered and not opened, and a
 * heat flow arrow or a sensor of a point or a region has no chart of its own.
 */
export function chartOf(added: NewInstrument): ExperimentGraphOption | null {
  const frame: OnTheFrame =
    'line' in added
      ? { thermometers: 0, profileLines: [added.line], sensors: [] }
      : { thermometers: 0, profileLines: [], sensors: [{ kind: added.sensor }] };
  const draws = chartsToDraw(frame, { photoSet: false, visible: false });
  if (draws.has(ExperimentGraphOption.lineProfile)) return ExperimentGraphOption.lineProfile;
  if (draws.has(ExperimentGraphOption.angleProfile)) return ExperimentGraphOption.angleProfile;
  return null;
}

/**
 * The chart a new instrument brings with it: its own, when it is the first thing on the frame that chart
 * draws — the chart was not offered until now, so it opens with what it was missing. Null when the chart
 * already had something to draw: it is then on or off as the user left it.
 */
export function chartBroughtBy(
  added: NewInstrument,
  before: Pick<OnTheFrame, 'profileLines' | 'sensors'>,
): ExperimentGraphOption | null {
  const own = chartOf(added);
  if (own == null) return null;
  return chartsToDraw({ thermometers: 0, ...before }, { photoSet: false, visible: false }).has(own) ? null : own;
}
