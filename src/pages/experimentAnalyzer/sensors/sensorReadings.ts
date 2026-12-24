// What the sensors read: from the frame on screen (the marker's label), and from the run of sampled
// frames every chart shares (the log). The arithmetic is the app's (measure/core/virtualSensors.ts); this
// is where the website's frames go into it.

import { LineplotData, TemperatureUnit } from '../../../types';
import { IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from '../../../utils/constants';
import { displayTemp, temperatureSymbol } from '../../../utils/helpers';
import { DecodedFrame, getDecodedFrame } from '../../../utils/thermalFrame';
import {
  REFERENCE_PROBE,
  SENSOR_SPECS,
  SensorCalibration,
  SensorChannel,
  SensorFrame,
  SensorReading,
  VirtualSensor,
  formatSensorValue,
  primaryChannel,
  probeLetter,
  readSensor,
  scaleOf,
  sensorLengthPx,
  sensorChannels,
  sensorParam,
  sensorProbes,
  sensorSeries,
  shownValue,
} from '../../../measure/core/virtualSensors';
import { formatReading } from '../instruments/rateUnit';
import type { RatePer } from '../instruments/rateUnit';

/** A frame's temperatures, or null while it is not there (still loading, cut short, not a frame). */
export function frameOf(buffer: ArrayBufferLike | undefined | null): DecodedFrame | null {
  if (!buffer) return null;
  try {
    const frame = getDecodedFrame(buffer);
    return frame.complete ? frame : null;
  } catch {
    return null;
  }
}

/** Centimetres per pixel of the thermal frame, from the picture's length scale (null without one). */
export const calibrationOf = (sensors: readonly VirtualSensor[]): SensorCalibration =>
  scaleOf(sensors, IR_ARRAY_WIDTH, IR_ARRAY_HEIGHT);

/** A line sensor's length written out, from A to B: in centimeters by the picture's length scale, else pixels. */
export const lengthText = (sensor: VirtualSensor, cal: SensorCalibration): string =>
  formatSensorValue({ quantity: 'len' }, sensorLengthPx(sensor, IR_ARRAY_WIDTH, IR_ARRAY_HEIGHT), cal);

export const isFahrenheit = (unit: TemperatureUnit) => unit === TemperatureUnit.fahrenheit;

// ---- Over the sampled frames --------------------------------------------------------------------------

export interface SensorLog {
  /** Seconds into the recording of each sampled frame — or, where there is no clock, its number from 1. */
  times: number[];
  /** By channel key, as long as `times`; NaN where there is no reading. */
  series: Record<string, number[]>;
}

/** When each sampled frame was taken, in the recording's seconds (LinePlot's own arithmetic). */
export function sampleTimes(data: LineplotData): number[] {
  return data.arrayBuffer.map((_, i) =>
    data.timeOf ? data.timeOf(i * data.step) : i * data.step * data.secondPerFrame,
  );
}

// Everything that decides what a sensor reads — its place, its kind, what it is set up with and the scale
// it reads by — and nothing that does not (its name, its colour, which channels it logs).
export const readingKey = (s: VirtualSensor, cal: SensorCalibration) =>
  JSON.stringify([
    s.kind,
    s.x1,
    s.y1,
    s.x2,
    s.y2,
    !!s.ellipse,
    !!s.rect,
    !!s.below,
    s.areaA ?? null,
    s.areaB ?? null,
    s.more ?? null,
    ...SENSOR_SPECS[s.kind].params.map((p) => sensorParam(s, p.key)),
    cal.cmPerPx,
  ]);

// One sensor's readings over one set of sampled frames are worked out once: the chart is redrawn at every
// frame of playback, and its numbers only change when the sensor does. A drag makes a new key at every
// move, so each set keeps only the last few.
const LOG_KEEP = 48;
const logs = new WeakMap<LineplotData, Map<string, SensorLog>>();

/** A sensor's every channel over the sampled frames. */
export function sensorLog(sensor: VirtualSensor, data: LineplotData, cal: SensorCalibration): SensorLog {
  let kept = logs.get(data);
  if (!kept) {
    kept = new Map();
    logs.set(data, kept);
  }
  const key = readingKey(sensor, cal);
  const hit = kept.get(key);
  if (hit) return hit;
  const times = sampleTimes(data);
  const none: SensorReading = { values: {}, marks: {} };
  const readings = data.arrayBuffer.map((buffer) => {
    const frame = frameOf(buffer);
    return frame ? readSensor(sensor, frame, cal) : none;
  });
  const log: SensorLog = { times, series: sensorSeries(sensor, times, readings) };
  kept.set(key, log);
  if (kept.size > LOG_KEEP) {
    const oldest = kept.keys().next().value;
    if (oldest !== undefined) kept.delete(oldest);
  }
  return log;
}

/**
 * One reading over the sampled frames as it is shown — in centimeters where the picture has a length
 * scale, in the temperature unit in use — with null where the sensor has no reading: what a strip draws,
 * and what a fit of that strip is a fit of.
 */
export function shownSeries(
  sensor: VirtualSensor,
  channel: SensorChannel,
  data: LineplotData,
  cal: SensorCalibration,
  fahrenheit: boolean,
): (number | null)[] {
  const series = sensorLog(sensor, data, cal).series[channel.key] ?? [];
  return series.map((v) => (Number.isFinite(v) ? shownValue(channel.quantity, v, cal, fahrenheit).value : null));
}

/** A series at a place between two samples (a player index ÷ the sampling step), read straight across. */
export function valueAt(series: number[] | undefined, at: number): number {
  if (!series?.length || !Number.isFinite(at)) return NaN;
  const i = Math.min(series.length - 1, Math.max(0, at));
  const lo = Math.floor(i);
  const hi = Math.min(series.length - 1, lo + 1);
  const a = series[lo];
  const b = series[hi];
  if (!Number.isFinite(a)) return Number.isFinite(b) && i - lo > 0.5 ? b : NaN;
  if (!Number.isFinite(b)) return a;
  return a + (b - a) * (i - lo);
}

// A sensor's readings share its colour; those on one axis are told apart by their dash.
const DASHES = [undefined, '6 3', '2 3', '8 3 2 3', '12 4', '2 2 6 2'];
/** The dash of a sensor's n-th reading on one axis (the first is drawn solid). */
export const readingDash = (n: number) => DASHES[Math.max(0, n) % DASHES.length];

// ---- The frame on screen ------------------------------------------------------------------------------

export interface LiveReading {
  /** Every channel at the frame on screen: one frame's own, and — where there is a clock — the ones that
   *  need the frames around it, read off the log. NaN where there is no reading. */
  values: Record<string, number>;
  marks: SensorReading['marks'];
}

/**
 * Whether there is no clock to read against — a rate, a speed, an energy has no reading then, and a menu
 * does not offer it: a set of photos (`still`), or a recording too short to take a rate from. A recording
 * whose sampled frames are simply not loaded yet has one: the player loads them only once something reads
 * them (a chart, a label showing such a reading), so a menu that took their absence for no clock could
 * never be the first to ask (2026-12-21: dT/dt was greyed out on a thermometer while no chart was on).
 */
export const noClock = (still: boolean | undefined, data: LineplotData | null | undefined) =>
  !!still || (!!data && data.arrayBuffer.length < 3);

/**
 * What a sensor reads at the frame on screen. `frame` is that frame; `data` and `playerIndex` place it in
 * the sampled run, for the channels one frame cannot give (a rate, a speed, an energy) — absent on a set
 * of photos, which has no clock, and those channels then have no reading.
 */
export function liveReading(
  sensor: VirtualSensor,
  frame: SensorFrame | null,
  cal: SensorCalibration,
  data?: LineplotData | null,
  playerIndex?: number,
): LiveReading {
  const reading = frame ? readSensor(sensor, frame, cal) : { values: {}, marks: {} };
  const values: Record<string, number> = { ...reading.values };
  const timed = SENSOR_SPECS[sensor.kind].channels.filter((c) => c.time);
  if (timed.length) {
    const log = data && data.arrayBuffer.length >= 3 && playerIndex != null ? sensorLog(sensor, data, cal) : null;
    for (const c of timed) values[c.key] = log ? valueAt(log.series[c.key], playerIndex! / (data!.step || 1)) : NaN;
  }
  return { values, marks: reading.marks };
}

/**
 * The channel a sensor's label shows: the one picked for it (its menu's Reading; the core's
 * primaryChannel) — or, where that one has no reading on this frame (a rate on a still photo), the first
 * of its channels that has.
 */
export function labelChannel(sensor: VirtualSensor, values: Record<string, number>): SensorChannel | null {
  const picked = primaryChannel(sensor);
  if (!picked) return null;
  if (Number.isFinite(values[picked.key])) return picked;
  return sensorChannels(sensor).find((c) => Number.isFinite(values[c.key])) ?? picked;
}

/**
 * What a reading waits for before it has a value at all, in words — null when it waits for nothing: a
 * length scale on the picture, and for a heat flux a conductivity too.
 */
export function waitsFor(sensor: VirtualSensor, channel: SensorChannel, cal: SensorCalibration): string | null {
  if (!channel.scale) return null;
  const needs: string[] = [];
  if (!cal.cmPerPx) needs.push('a length scale on the picture');
  if (channel.quantity === 'flux' && sensorParam(sensor, 'k') == null)
    needs.push('a thermal conductivity in the sensor’s settings');
  return needs.length ? `${channel.name}: needs ${needs.join(' and ')}` : null;
}

/**
 * What each probe of a sensor of probes reads, written out, in the probes' order: the reference its own
 * temperature ("24.1 °C"), every other its difference from the reference ("+3.2 °C"). Null for a sensor
 * that has no probes.
 */
export function probeReadouts(
  sensor: VirtualSensor,
  values: Record<string, number>,
  cal: SensorCalibration,
  unit: TemperatureUnit,
): string[] | null {
  const probes = sensorProbes(sensor);
  if (!probes.length) return null;
  // The differences run in the probes' order, the reference left out; its temperature comes after them.
  const channels = sensorChannels(sensor);
  const differences = channels.filter((c) => c.quantity === 'dtemp');
  const own = channels.find((c) => c.quantity === 'temp');
  let next = 0;
  return probes.map((_, i) => {
    const channel = i === REFERENCE_PROBE ? own : differences[next++];
    return channel ? formatSensorValue(channel, values[channel.key], cal, isFahrenheit(unit)) : '';
  });
}

/**
 * What a ring's two finds read, written out: the temperature of its hottest point, then of its coldest
 * ("" where there is no reading). Null for any other sensor.
 */
export function ringReadouts(
  sensor: VirtualSensor,
  values: Record<string, number>,
  cal: SensorCalibration,
  unit: TemperatureUnit,
): string[] | null {
  if (sensor.kind !== 'ring') return null;
  const channels = sensorChannels(sensor);
  return ['max', 'min'].map((key) => {
    const channel = channels.find((c) => c.key === key);
    return channel && Number.isFinite(values[key])
      ? formatSensorValue(channel, values[key], cal, isFahrenheit(unit))
      : '';
  });
}

/**
 * "ΔT +3.2 °C": what the marker's label says after the sensor's name. A length scale says its length.
 * `per`: the recording's time unit, which a speed is written by (instruments/rateUnit.ts).
 */
export function labelReading(
  sensor: VirtualSensor,
  values: Record<string, number>,
  cal: SensorCalibration,
  unit: TemperatureUnit,
  per: RatePer = 's',
): string {
  if (sensor.kind === 'scale') {
    const cm = sensorParam(sensor, 'lengthCm');
    return cm != null ? `${Number(cm.toFixed(2))} cm` : '';
  }
  // A sensor of probes (two or more): each carries its own reading on the picture, and the label says what
  // they all are.
  if (sensorProbes(sensor).length >= 2) return `ΔT vs ${probeLetter(REFERENCE_PROBE)}`;
  const channel = labelChannel(sensor, values);
  if (!channel) return '';
  const reading = `${channel.label} ${formatReading(channel, values[channel.key], cal, isFahrenheit(unit), per)}`;
  // A reading that is of a set temperature says which — an isotherm's area is of what is past it, a front
  // is where the picture crosses it; alone, neither is a reading anyone can use (user, 2026-12-21: "是否应该
  // 显示设置的温度？", "前沿传感器也加上设定温度"). On the label only: a chart says it in its heading
  // (charts/readingHeading.ts), and the Readings table and the AI's overview write the reading itself.
  const set = setTemperature(sensor);
  return set ? `${reading} (T ${set.side} ${shownTemperature(set.celsius, unit)})` : reading;
}

/**
 * The temperature a sensor's readings are of, where it is set up with one: an isotherm area sensor counts
 * what is colder (`<`) or hotter (`>`) than it, a front sensor finds where the picture is at it (`=`).
 * Null of every other kind, and of one that has none yet. (An edge sensor goes by no temperature.)
 */
export function setTemperature(sensor: VirtualSensor): { celsius: number; side: '<' | '>' | '=' } | null {
  if (sensor.kind !== 'isoArea' && sensor.kind !== 'front') return null;
  const celsius = sensorParam(sensor, 'threshold');
  if (celsius == null) return null;
  return { celsius, side: sensor.kind === 'front' ? '=' : sensor.below ? '<' : '>' };
}

/** "5 °C", "41.5 °F": a set temperature in the page's unit, as a sensor's settings write it. */
export const shownTemperature = (celsius: number, unit: TemperatureUnit) =>
  `${Number(displayTemp(celsius, unit).toFixed(1))} ${temperatureSymbol(unit)}`;
