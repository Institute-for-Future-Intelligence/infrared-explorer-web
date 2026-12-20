// A thermometer's readings beyond its temperature.
//
// A thermometer reads how fast its temperature changes (dT/dt) and — over a measuring area — how uneven
// the area is (σ) and its hottest and coldest points. Until 2026-12-18 those were two sensors of their
// own, a rate sensor and an area sensor, put where a thermometer could stand (user, 2026-12-18: both are
// the thermometer). The arithmetic is the sensors' (measure/core/virtualSensors.ts reads a thermometer as
// a kind of its own, 'thermometer'), so everything that shows a sensor's readings — the rows under a time
// chart, the strips, the curve fit, the CSV, the Reading menu, the table of a photo set, what the AI is
// told — shows a thermometer's by being handed the thermometer AS a sensor: thermometerSensor. Such a
// sensor is made on the spot and never kept: a thermometer stays in the thermometers, and what is picked
// on it as a sensor (its label's reading, the chart's readings) is written to the thermometer's own two
// fields, `primary` and `log` (updateChartSensor, pickThermometerReading).
//
// One of those readings is not drawn in the thermometer's own row: how fast its temperature changes. Every
// thermometer's dT/dt is one chart, beside T(t) (charts/ratePlot.tsx, ExperimentGraphOption.rate; user,
// 2026-12-20: three thermometers were three strips of the same quantity). It is still a reading a
// thermometer's label can show (its menu's Reading), and picking it there opens that chart.

import { useMemo } from 'react';
import useCommonStore, { withChartOpened } from '../../../stores/common';
import { ExperimentGraphOption, LineplotData, Thermometer } from '../../../types';
import {
  THERMOMETER_TEMPERATURE,
  showsMoreThanTemperature,
  thermometerAsSensor,
  thermometerPicks,
} from '../../../measure/core/instruments';
import {
  SensorChannel,
  VirtualSensor,
  loggedChannels,
  primaryChannel,
  withLogged,
  withPrimary,
} from '../../../measure/core/virtualSensors';
import { useEmphasizedThermometers } from '../charts/chartEmphasis';
import { calibrationOf, frameOf, labelChannel, labelReading, liveReading } from '../sensors/sensorReadings';
import { updateSensor, useEmphasizedSensors, useSensorUi, useSensors } from '../sensors/sensorStore';
import { thermometerLabel } from './instruments';
import { spotOfThermometer } from '../../../utils/thermometerSpot';

type Read = Pick<
  Thermometer,
  | 'id'
  | 'name'
  | 'colorIndex'
  | 'x'
  | 'y'
  | 'measuringAreaType'
  | 'measuringAreaWidth'
  | 'measuringAreaHeight'
  | 'primary'
  | 'log'
>;

/**
 * A thermometer as the sensors' arithmetic reads it, under its own label and in its own color. `place` is
 * its place among the recording's thermometers (what one saved without a name or a color shows by).
 */
export const thermometerSensor = (t: Read, place: number): VirtualSensor => ({
  ...thermometerAsSensor(spotOfThermometer(t), t, t.id),
  name: thermometerLabel(t, place),
  colorIndex: t.colorIndex ?? place,
});

/** A sensor that is a thermometer read as one (thermometerSensor), not one of the recording's sensors. */
export const isThermometerSensor = (sensor: Pick<VirtualSensor, 'kind'>) => sensor.kind === 'thermometer';

/** Whether a thermometer shows more than its temperature, on its label or on the chart. */
export const showsMore = (t: Read) => showsMoreThanTemperature(spotOfThermometer(t), t);

/** The reading the chart always draws of a thermometer, and its label shows unless another is picked. */
export const TEMPERATURE = THERMOMETER_TEMPERATURE;

/** How fast a thermometer's temperature changes: the reading that is a chart of its own, for all of them. */
export const RATE = 'rate';

/**
 * Whether a reading of a chart's sensor is drawn on a chart of its own and not in the sensor's row under
 * T(t): a thermometer's dT/dt, which the dT/dt chart draws for every thermometer.
 */
export const onOwnChart = (sensor: Pick<VirtualSensor, 'kind'>, channel: Pick<SensorChannel, 'key'>) =>
  isThermometerSensor(sensor) && channel.key === RATE;

// A sensor without the reading that is drawn elsewhere among those its row draws.
const withoutRate = (sensor: VirtualSensor): VirtualSensor =>
  sensor.log?.includes(RATE) ? { ...sensor, log: sensor.log.filter((k) => k !== RATE) } : sensor;

// The picks made on a thermometer as a sensor, written to the thermometer. (Its rate is never one of the
// readings its row draws: a list kept before 2026-12-20 that names it is written back without it.)
const keep = (id: string, sensor: VirtualSensor) => {
  const picks = thermometerPicks(withoutRate(sensor));
  useCommonStore.getState().updateThermometer(id, { primary: picks.primary, log: picks.log });
};

// Turn the dT/dt chart on in the recording a thermometer is of, where the Charts grid has room for it.
const openRateChart = (thermometerId: string) => {
  const state = useCommonStore.getState();
  for (const [expId, exp] of state.experimentMap) {
    if (!exp.thermometersId?.includes(thermometerId)) continue;
    const next = withChartOpened(exp, ExperimentGraphOption.rate);
    if (next !== exp) state.setExperiment(expId, next);
    return;
  }
};

/**
 * The reading a thermometer's label shows (its menu's Reading). One that is not its temperature is drawn
 * on the chart too — a thermometer has no row under T(t) until it shows more than its temperature, so
 * there would be nowhere else to switch it on: in the thermometer's own row there, or, for dT/dt, by
 * opening the chart that draws every thermometer's. Going back to the temperature leaves the charts as
 * they are.
 */
export function pickThermometerReading(t: Read, place: number, key: string): void {
  let sensor = withPrimary(thermometerSensor(t, place), key);
  if (key !== TEMPERATURE && key !== RATE) sensor = { ...withLogged(sensor, key, true), primary: key };
  keep(t.id, sensor);
  if (key === RATE) openRateChart(t.id);
}

// ---- On the frame --------------------------------------------------------------------------------------

/** The frame on screen, and — where the frames have a clock — its place in the sampled run of them. */
export interface FrameOnScreen {
  expId: string;
  buffer?: ArrayBufferLike | null;
  /** Absent on a set of photos: what reads against time (dT/dt) has no reading there. */
  thermalData?: LineplotData | null;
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
  if (!on || !showsMore(t)) return ONLY_TEMPERATURE;
  const sensor = thermometerSensor(t, place);
  // (The picture's own scale, though no reading of a thermometer is a length: the readings over time are
  // kept by it, and the chart's rows ask with it.)
  const cal = calibrationOf(sensors);
  const live = liveReading(sensor, frameOf(on.buffer), cal, on.thermalData, on.currFrameIndex);
  const picked = labelChannel(sensor, live.values);
  const shown = new Set([primaryChannel(sensor)?.key, ...loggedChannels(sensor).map((c) => c.key)]);
  return {
    readout: picked && picked.key !== TEMPERATURE ? labelReading(sensor, live.values, cal, unit) : null,
    hot: (shown.has('max') && live.marks.point) || null,
    cold: (shown.has('min') && live.marks.cold) || null,
  };
}

/** Change a sensor as a chart's rows hold them: a thermometer's picks go to the thermometer. */
export function updateChartSensor(expId: string, next: VirtualSensor): void {
  if (isThermometerSensor(next)) keep(next.id, next);
  else updateSensor(expId, next);
}

const NO_IDS: string[] = [];

/** The open recording's thermometers, in its order — with their place in it. */
const useThermometers = (expId: string): Thermometer[] => {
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

// A thermometer as T(t)'s rows hold it — null for one with nothing to show there: its temperature is a
// curve among the others, as it always was, and its dT/dt is the dT/dt chart's.
export const rowUnderTimeChart = (t: Read, place: number): VirtualSensor | null => {
  const sensor = withoutRate(thermometerSensor(t, place));
  const here = (key: string | undefined) => key != null && key !== TEMPERATURE && key !== RATE;
  return here(primaryChannel(sensor)?.key) || loggedChannels(sensor).some((c) => here(c.key)) ? sensor : null;
};

/**
 * What has a row under a time chart: the thermometers that show more than their temperature there (σ, Tmax,
 * Tmin — not dT/dt, which is a chart of its own), as sensors, then the recording's sensors.
 */
export function useChartSensors(expId: string): VirtualSensor[] {
  const thermometers = useThermometers(expId);
  const sensors = useSensors(expId);
  return useMemo(() => {
    const more = thermometers.map(rowUnderTimeChart).filter((s): s is VirtualSensor => !!s);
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

/** Select a chart's sensor on the picture: it alone, or (Shift / Ctrl / ⌘) in or out of the selection. */
export function selectChartSensor(sensor: Pick<VirtualSensor, 'id' | 'kind'>, toggle: boolean): void {
  useCommonStore
    .getState()
    .selectFrameItem(isThermometerSensor(sensor) ? 'thermometers' : 'sensors', sensor.id, toggle ? 'toggle' : 'only');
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
