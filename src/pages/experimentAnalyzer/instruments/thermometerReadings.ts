// A thermometer's readings beyond its temperature.
//
// A thermometer reads how fast its temperature changes (dT/dt) and — over a measuring area — how uneven
// the area is (σ), its hottest and coldest points (Tmax, Tmin) and how its temperatures are spread (their
// median, T₅₀, and the range the middle 90% of them span, ΔT₉₀). Until 2026-12-18 the first of those were
// two sensors of their own, a rate sensor and an area sensor, and until 2026-12-20 the spread was the
// distribution sensor's (user: all of them are the thermometer). The arithmetic is the sensors'
// (measure/core/virtualSensors.ts reads a thermometer as a kind of its own, 'thermometer'), so everything
// that shows a sensor's readings — the charts, the CSV, the Reading menu, the table of a photo set, what
// the AI is told — shows a thermometer's by being handed the thermometer AS a sensor: thermometerSensor.
// Such a sensor is made on the spot and never kept: a thermometer stays in the thermometers, and what is
// picked on it (its label's reading, the temperatures T(t) draws of it) is written to the thermometer's
// own two fields, `primary` and `log` (pickThermometerReading).
//
// Where each reading is drawn against time: its temperature, and — while its label shows them — its
// hottest and coldest or its median, on T(t); how fast it changes on the dT/dt chart, for every
// thermometer together (charts/ratePlot.tsx); σ and ΔT₉₀ on charts of their own (utils/readingCharts.ts).
// The distribution itself is N(T)'s, set to the thermometer's area.

import { useMemo } from 'react';
import useCommonStore, { withChartOpened } from '../../../stores/common';
import { ExperimentGraphOption, LineplotData, Thermometer } from '../../../types';
import { THERMOMETER_TEMPERATURE, showsMoreThanTemperature, thermometerPicks } from '../../../measure/core/instruments';
import {
  SensorCalibration,
  VirtualSensor,
  formatSensorValue,
  loggedChannels,
  primaryChannel,
  sensorChannels,
  withLogged,
} from '../../../measure/core/virtualSensors';
import { useEmphasizedThermometers } from '../charts/chartEmphasis';
import {
  calibrationOf,
  frameOf,
  isFahrenheit,
  labelChannel,
  labelReading,
  liveReading,
} from '../sensors/sensorReadings';
import { useEmphasizedSensors, useSensorUi, useSensors } from '../sensors/sensorStore';
import { formatRate, useRatePer } from './rateUnit';
import { ReadThermometer, spotOfThermometer, thermometerSensor } from '../../../utils/thermometerSpot';

type Read = ReadThermometer;

// A thermometer as the sensors' arithmetic reads it, under its own label and in its own color: made in
// utils/thermometerSpot.ts, where what is not a page's (the charts there are, the AI's take) reads it too.
export { thermometerSensor };

/** A sensor that is a thermometer read as one (thermometerSensor), not one of the recording's sensors. */
export const isThermometerSensor = (sensor: Pick<VirtualSensor, 'kind'>) => sensor.kind === 'thermometer';

/** Whether a thermometer shows more than its temperature, on its label or on the chart. */
export const showsMore = (t: Read) => showsMoreThanTemperature(spotOfThermometer(t), t);

/** The reading the chart always draws of a thermometer, and its label shows unless another is picked. */
export const TEMPERATURE = THERMOMETER_TEMPERATURE;

/** How fast a thermometer's temperature changes: the reading that is a chart of its own, for all of them. */
export const RATE = 'rate';

/**
 * The entries of a thermometer's Reading (user, 2026-12-20: "并成 5 项"): its temperature, σ, its coldest and
 * hottest as one — "Tmin–Tmax" — dT/dt, and its distribution — the median and the range of the middle 90%
 * as one. Each is kept as the `primary` its first reading names: the range as `max`, the distribution as
 * `median`.
 */
export type ThermometerPick = typeof TEMPERATURE | 'sd' | 'max' | typeof RATE | 'median';

/** Which entry a thermometer's `primary` is (one kept as `min` or `spread` is the entry that holds it). */
export const pickOf = (primary: string | undefined): ThermometerPick =>
  primary === 'min' || primary === 'max'
    ? 'max'
    : primary === 'median' || primary === 'spread'
      ? 'median'
      : primary === 'sd' || primary === RATE
        ? primary
        : TEMPERATURE;

// The temperatures of a thermometer that T(t) draws beside its own, by the entry its label shows.
const DRAWN_WITH: Partial<Record<ThermometerPick, string[]>> = { max: ['max', 'min'], median: ['median'] };
const DRAWN_KEYS = ['max', 'min', 'median'];
// Kept among `log` once (the rows under T(t), until 2026-12-20) and drawn nowhere by it now: how fast the
// temperature changes is the dT/dt chart's, σ and ΔT₉₀ are charts of their own, whoever's label shows them.
const NOT_LOGGED = [RATE, 'sd', 'spread'];

// A sensor without the readings its `log` no longer says anything of.
const withoutUnlogged = (sensor: VirtualSensor): VirtualSensor =>
  sensor.log?.some((k) => NOT_LOGGED.includes(k))
    ? { ...sensor, log: sensor.log.filter((k) => !NOT_LOGGED.includes(k)) }
    : sensor;

// The picks made on a thermometer as a sensor, written to the thermometer. (A list kept before 2026-12-20
// that names a reading T(t) does not draw is written back without it.)
const keep = (id: string, sensor: VirtualSensor) => {
  const picks = thermometerPicks(withoutUnlogged(sensor));
  useCommonStore.getState().updateThermometer(id, { primary: picks.primary, log: picks.log });
};

/** Set N(T) to one thermometer's area and open it, where the Charts grid has room for it. */
export function showInHistogram(expId: string, thermometerId: string): void {
  const state = useCommonStore.getState();
  state.setHistogramChartSetting(expId, { source: thermometerId });
  const exp = useCommonStore.getState().experimentMap.get(expId);
  if (!exp) return;
  const next = withChartOpened(exp, ExperimentGraphOption.histogram, state.thermometerMap);
  if (next !== exp) state.setExperiment(expId, next);
}

/**
 * The reading a thermometer's label shows (its menu's Reading), which is also what T(t) draws of it beside
 * its temperature — there is no other switch for those: its coldest and hottest while the label shows the
 * two, its median while the label shows its distribution, and neither under any other pick. Picking the
 * distribution also sets N(T) to this thermometer's area and opens it (`expId`: the recording it is on).
 * (dT/dt on the label does not open the dT/dt chart — user, 2026-12-20: "rate不需要自动打开右侧图表"; its
 * chip is in the Charts tab's row.) A key the thermometer does not read (σ at a point) changes nothing.
 */
export function pickThermometerReading(t: Read, place: number, key: string, expId?: string): void {
  const pick = pickOf(key);
  let sensor = thermometerSensor(t, place);
  if (!sensorChannels(sensor).some((c) => c.key === pick)) return;
  const drawn = DRAWN_WITH[pick] ?? [];
  for (const k of DRAWN_KEYS) sensor = withLogged(sensor, k, drawn.includes(k));
  sensor = { ...sensor, primary: pick };
  keep(t.id, sensor);
  if (pick === 'median' && expId) showInHistogram(expId, t.id);
}

const channelOf = (sensor: VirtualSensor, key: string) => sensorChannels(sensor).find((c) => c.key === key);

/** "14.8–20.8 °C" — a thermometer's coldest and hottest, as its label and its menu write them. */
export function rangeText(
  sensor: VirtualSensor,
  values: Record<string, number>,
  cal: SensorCalibration,
  fahrenheit: boolean,
): string {
  const min = channelOf(sensor, 'min');
  const max = channelOf(sensor, 'max');
  if (!min || !max) return '—';
  return `${formatSensorValue(min, values.min, cal, fahrenheit, false)}–${formatSensorValue(max, values.max, cal, fahrenheit)}`;
}

/**
 * "T₅₀ 17.4 · ΔT₉₀ 4.9 °C" — a thermometer's distribution as its label writes it: the median of its area's
 * temperatures and the range the middle 90% of them span. (`symbols` false: the two numbers alone, as its
 * menu writes them beside their names.)
 */
export function distributionText(
  sensor: VirtualSensor,
  values: Record<string, number>,
  cal: SensorCalibration,
  fahrenheit: boolean,
  symbols = true,
): string {
  const median = channelOf(sensor, 'median');
  const spread = channelOf(sensor, 'spread');
  if (!median || !spread) return '—';
  const m = formatSensorValue(median, values.median, cal, fahrenheit, false);
  const s = formatSensorValue(spread, values.spread, cal, fahrenheit);
  return symbols ? `${median.label} ${m} · ${spread.label} ${s}` : `${m} · ${s}`;
}

// ---- On the frame --------------------------------------------------------------------------------------

/** The frame on screen, and — where the frames have a clock — its place in the sampled run of them. */
export interface FrameOnScreen {
  expId: string;
  buffer?: ArrayBufferLike | null;
  /** The sampled run of frames a reading against time (dT/dt) is read from. Null until the player has
   *  loaded it, which it does only once something asks for it: a chart, or a label that shows such a reading. */
  thermalData?: LineplotData | null;
  /** A set of photos: there is no clock, and so no reading against time. */
  still?: boolean;
  currFrameIndex?: number;
}

type Point = { x: number; y: number };

export interface ThermometerShown {
  /** What its label reads in place of its temperature ("σ 0.42 °C") — null: its temperature. */
  readout: string | null;
  /** Its area's hottest and coldest points, in fractions of the frame, where it shows Tmax / Tmin. */
  hot: Point | null;
  cold: Point | null;
}

const ONLY_TEMPERATURE: ThermometerShown = { readout: null, hot: null, cold: null };

/**
 * What a thermometer shows on the frame beyond its temperature: the reading picked for its label, and the
 * two points Tmax and Tmin are the temperatures of, while it shows those (on its label or on the chart).
 * A thermometer that shows its temperature alone is not read here at all.
 */
export function useThermometerShown(t: Thermometer, place: number, on: FrameOnScreen | undefined): ThermometerShown {
  const sensors = useSensors(on?.expId ?? '');
  const unit = useCommonStore((s) => s.temperatureUnit);
  // The time unit dT/dt is written per: the recording's (rateUnit.ts).
  const per = useRatePer(on?.expId ?? '');
  if (!on || !showsMore(t)) return ONLY_TEMPERATURE;
  const sensor = thermometerSensor(t, place);
  // (The picture's own scale, though no reading of a thermometer is a length: the readings over time are
  // kept by it, and the chart's rows ask with it.)
  const cal = calibrationOf(sensors);
  const live = liveReading(sensor, frameOf(on.buffer), cal, on.thermalData, on.currFrameIndex);
  const picked = labelChannel(sensor, live.values);
  const shown = new Set([primaryChannel(sensor)?.key, ...loggedChannels(sensor).map((c) => c.key)]);
  // The hottest and the coldest are one reading, "14.8–20.8 °C", with both of its points on the area; the
  // median and the range of the middle 90% are one too.
  const pick = pickOf(picked?.key);
  const range = pick === 'max';
  const fahrenheit = isFahrenheit(unit);
  return {
    readout: !picked
      ? null
      : range
        ? rangeText(sensor, live.values, cal, fahrenheit)
        : pick === 'median'
          ? distributionText(sensor, live.values, cal, fahrenheit)
          : pick === RATE
            ? `${picked.label} ${formatRate(picked, live.values[RATE], cal, fahrenheit, per)}`
            : pick !== TEMPERATURE
              ? labelReading(sensor, live.values, cal, unit)
              : null,
    hot: ((range || shown.has('max')) && live.marks.point) || null,
    cold: ((range || shown.has('min')) && live.marks.cold) || null,
  };
}

const NO_IDS: string[] = [];

/** The open recording's thermometers, in its order (the same array until one changes in what a reading depends on). */
export const useThermometers = (expId: string): Thermometer[] => {
  const ids = useCommonStore((s) => s.experimentMap.get(expId)?.thermometersId) ?? NO_IDS;
  const map = useCommonStore((s) => s.thermometerMap);
  // (The map is replaced at every frame of playback — each thermometer's `value` is rewritten — so what
  // the sensors are made of is told by a signature of what a reading depends on, not by the map.)
  const sig = ids
    .map((id) => {
      const t = map.get(id);
      return t
        ? [
            t.id,
            t.name ?? '',
            t.colorIndex ?? '',
            t.x,
            t.y,
            t.measuringAreaType ?? '',
            t.measuringAreaWidth ?? '',
            t.measuringAreaHeight ?? '',
            t.measuringAreaInner ?? '',
            t.primary ?? '',
            (t.log ?? []).join(','),
          ].join('|')
        : '';
    })
    .join(';');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => ids.map((id) => map.get(id)).filter((t): t is Thermometer => !!t), [sig]);
};

/**
 * Every thermometer of the open recording as a sensor, in the thermometers' order (the same array until
 * one of them changes in something a reading depends on).
 */
export function useThermometerSensors(expId: string): VirtualSensor[] {
  const thermometers = useThermometers(expId);
  return useMemo(() => thermometers.map(thermometerSensor), [thermometers]);
}

/**
 * A thermometer as T(t) draws more of it than its temperature — its hottest and coldest, its median — or
 * null for one it draws the temperature of alone: that is a curve among the others, as it always was.
 */
export const moreOnTimeChart = (t: Read, place: number): VirtualSensor | null => {
  const sensor = withoutUnlogged(thermometerSensor(t, place));
  return loggedChannels(sensor).some((c) => c.key !== TEMPERATURE) ? sensor : null;
};

/**
 * What T(t) draws beside the thermometers' own temperatures: the thermometers it draws more of, as sensors,
 * then the recording's sensors.
 */
export function useChartSensors(expId: string): VirtualSensor[] {
  const thermometers = useThermometers(expId);
  const sensors = useSensors(expId);
  return useMemo(() => {
    const more = thermometers.map(moreOnTimeChart).filter((s): s is VirtualSensor => !!s);
    return more.length ? [...more, ...sensors] : sensors;
  }, [thermometers, sensors]);
}

// ---- A chart's sensors, whichever store each is kept in --------------------------------------------------
// (A thermometer's id and a sensor's are never the same: one set of ids tells both apart.)

/**
 * A sensor's place in its own store's list, from its index in a chart's (useChartSensors: the thermometers
 * lead) — what a sensor saved without a name or a color shows by. A thermometer read as a sensor carries
 * both, so its place says nothing.
 */
export const placeInStore = (list: readonly VirtualSensor[], index: number) =>
  isThermometerSensor(list[index]) ? index : index - list.filter(isThermometerSensor).length;

/** Point at a chart's sensor — on the picture too, and in every chart — or stop pointing at it. */
export function hoverChartSensor(sensor: Pick<VirtualSensor, 'id' | 'kind'>, on: boolean): void {
  if (isThermometerSensor(sensor)) useCommonStore.getState().hoverThermometer(on ? sensor.id : null);
  else useSensorUi.getState().hover(on ? sensor.id : null);
}

/**
 * The chart sensors drawn strongly, the rest faintly — the sensors pointed at or selected, and the
 * thermometers. Null while there are none: all are drawn alike.
 */
export function useChartEmphasis(): ReadonlySet<string> | null {
  const sensors = useEmphasizedSensors();
  const thermometers = useEmphasizedThermometers();
  return useMemo(
    () => (sensors || thermometers ? new Set([...(sensors ?? []), ...(thermometers ?? [])]) : null),
    [sensors, thermometers],
  );
}
