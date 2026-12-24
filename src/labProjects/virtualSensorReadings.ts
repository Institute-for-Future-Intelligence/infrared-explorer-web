/*
 * The virtual sensors of a take, as the AI is told of them (overview.ts,
 * `virtualSensors`): what each instrument is, where it stands on the upright
 * picture, what it is set up with and what it reads — on a photo, on each
 * photo of a set, over a recording.
 *
 * They are the instruments the user put on the frame in the analyzer beside
 * the thermometers and temperature lines (the experiment's `sensors`), and
 * each is read by the app's own arithmetic (measure/core/virtualSensors.ts)
 * off the frame AS STORED, where the document keeps it — so a number here is
 * the number on the sensor's label and on its chart. Lengths are in pixels of
 * the thermal image until the picture carries a length scale, and each
 * reading says its unit. A reading that waits for something the take does not
 * have (a length scale; a clock, on a photo) is null, never a guess.
 *
 * The website's own file: the app has no screen for these yet, and its
 * overview (lib/labProjects/phoneTools.ts) has no such field.
 */

import {
  SENSOR_SPECS,
  loggedChannels,
  primaryChannel,
  readSensor,
  scaleOf,
  sensorChannels,
  sensorParam,
  sensorProbes,
  sensorSeries,
  shownValue,
  probeLetter,
  ringRadii,
  type ProbeArea,
  type SensorCalibration,
  type SensorChannel,
  type SensorFrame,
  type SensorReading,
  type VirtualSensor,
} from '../measure/core/virtualSensors';
import { ringInner } from '../measure/core/regionSample';
import { IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from '../utils/constants';
import { getDecodedFrame } from '../utils/thermalFrame';
import type { Mark } from './render';
import { uprightPoint, uprightSensor, type PictureRotation } from './takeShape';

type Json = Record<string, unknown>;

const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** A reading to four figures (a gradient of 0.0021 °C/px is not 0), or null where there is none. */
const fig = (x: number): number | null => (Number.isFinite(x) ? Number(x.toPrecision(4)) : null);

/**
 * What `virtualSensors` is, said in the overview itself (`virtualSensorsNote`): the model's instructions
 * are the app's, word for word, and the app has no such instruments to tell it of — so the list explains
 * itself, as a set of photos' `note` does.
 */
export const VIRTUAL_SENSORS_NOTE =
  "virtualSensors are the other instruments the user put on the picture in the website's analyzer, beside the thermometers and temperature lines in `sensors`: each with its label, what the instrument measures, where it stands (fractions of the picture), what it was set up with and its readings. A thermometer of `sensors` that the user has reading more than its temperature — how fast it changes, or how uneven its area is, its hottest and coldest points and how its temperatures are spread (their median, and the range of the middle 90%) — is listed here again under the same label, with those readings. A reading has its symbol, what it reads and its unit; its numbers are the ones the user sees on the instrument's label and on its chart, so cite a reading by the instrument's label. An `area` with a `hole` is a ring: that ellipse without its middle, `hole` being the part of its width and of its height the hole takes, and only the band between the two is read. A length is in pixels of the thermal image unless a length scale is among them. A reading that is null could not be taken there; its note says what it waits for.";

/** The most points of a reading's curve the overview carries. */
const CURVE_POINTS = 30;

/** The picture's length scale, as the analyzer reads it: centimetres per pixel of the thermal image. */
export const calibrationOfTake = (sensors: readonly VirtualSensor[]): SensorCalibration =>
  scaleOf(sensors, IR_ARRAY_WIDTH, IR_ARRAY_HEIGHT);

/** A stored frame as the sensors read it (null when it is not a whole thermal frame). */
export function storedFrameOf(deflated: ArrayBuffer | null): SensorFrame | null {
  if (!deflated) return null;
  try {
    const frame = getDecodedFrame(deflated);
    return frame.complete ? frame : null;
  } catch {
    return null;
  }
}

const point = (x: number, y: number, rotation: PictureRotation) => {
  const p = uprightPoint(x, y, rotation);
  return [r3(p.x), r3(p.y)];
};

// A measuring area that is a ring is told as the ellipse it is the rim of (the core's outlineKind) with its
// `hole`: how much of that ellipse each way is the middle that is not read (the note above says so).
const outlineKind = (shape: 'rect' | 'ellipse' | 'ring'): 'rect' | 'ellipse' => (shape === 'rect' ? 'rect' : 'ellipse');
const holeOf = (area: ProbeArea | undefined) => (area?.shape === 'ring' ? { hole: r3(ringInner(area.inner)) } : {});

// A region about a centre, on the upright picture (a turned take swaps its width and height).
const spot = (
  x: number,
  y: number,
  area: { kind: 'rect' | 'ellipse'; w: number; h: number },
  rotation: PictureRotation,
) => uprightSensor({ kind: 'spot' as const, x, y, area }, rotation);

/** Where a sensor stands on the upright picture, in fractions of it (origin top-left), by what it is put down as. */
export function virtualSensorPlace(s: VirtualSensor, rotation: PictureRotation): Json {
  const spec = SENSOR_SPECS[s.kind];
  switch (spec.geometry) {
    case 'point': {
      // (A thermometer read as a sensor may measure over an area about its point.)
      const placed = s.areaA
        ? spot(s.x1, s.y1, { kind: outlineKind(s.areaA.shape), w: s.areaA.w, h: s.areaA.h }, rotation)
        : null;
      return {
        at: point(s.x1, s.y1, rotation),
        ...(placed?.area
          ? { area: { kind: placed.area.kind, w: r3(placed.area.w), h: r3(placed.area.h), ...holeOf(s.areaA) } }
          : {}),
      };
    }
    case 'pair':
      // Each probe, A first: A is the one the others are read against.
      return {
        probes: sensorProbes(s).map((p, i) => {
          const placed = p.area
            ? spot(p.x, p.y, { kind: outlineKind(p.area.shape), w: p.area.w, h: p.area.h }, rotation)
            : null;
          return {
            name: probeLetter(i),
            at: point(p.x, p.y, rotation),
            ...(placed?.area
              ? { area: { kind: placed.area.kind, w: r3(placed.area.w), h: r3(placed.area.h), ...holeOf(p.area) } }
              : {}),
          };
        }),
      };
    case 'line':
      return { line: [...point(s.x1, s.y1, rotation), ...point(s.x2, s.y2, rotation)], from: 'A', to: 'B' };
    case 'ring': {
      // A circle, an ellipse or (a heat flux sensor) a rectangle about its centre.
      const { rx, ry } = ringRadii(s, 1, 1);
      const circle = !((s.ellipse && spec.oval) || (s.rect && spec.rectangle));
      // (A circle's radius is one length on screen: told along the picture's width and its height.)
      const r = ringRadii(s, IR_ARRAY_WIDTH, IR_ARRAY_HEIGHT);
      const w = circle ? (2 * r.rx) / IR_ARRAY_WIDTH : 2 * rx;
      const h = circle ? (2 * r.ry) / IR_ARRAY_HEIGHT : 2 * ry;
      const placed = spot(s.x1, s.y1, { kind: s.rect && spec.rectangle ? 'rect' : 'ellipse', w, h }, rotation);
      return {
        at: point(s.x1, s.y1, rotation),
        area: { kind: placed.area!.kind, w: r3(placed.area!.w), h: r3(placed.area!.h) },
      };
    }
    default: {
      // A region: its two opposite corners.
      const cx = (s.x1 + s.x2) / 2;
      const cy = (s.y1 + s.y2) / 2;
      const placed = spot(
        cx,
        cy,
        { kind: s.ellipse ? 'ellipse' : 'rect', w: Math.abs(s.x2 - s.x1), h: Math.abs(s.y2 - s.y1) },
        rotation,
      );
      return {
        at: point(cx, cy, rotation),
        area: { kind: placed.area!.kind, w: r3(placed.area!.w), h: r3(placed.area!.h) },
      };
    }
  }
}

/**
 * A thermometer that shows more than its temperature, as the sensor the arithmetic reads it as
 * (measure/core/instruments.ts thermometerAsSensor), under the thermometer's own label. Such ones are told
 * AFTER the take's sensors (a sensor without a name is "S" and its place), are not drawn again on the
 * pictures — the thermometer is there already — and leave their temperature to `sensors`, which has it.
 */
export const isThermometerView = (s: Pick<VirtualSensor, 'kind'>) => s.kind === 'thermometer';

/** The readings told of a sensor: all it takes — but not a thermometer's temperature (see isThermometerView). */
const toldChannels = (s: VirtualSensor): SensorChannel[] =>
  isThermometerView(s) ? sensorChannels(s).filter((c) => c.key !== 'T') : sensorChannels(s);

/**
 * A sensor's label: its own name, else its place ("S2"), as the analyzer writes it. The picture's length
 * scale has no label there (sensors/sensorStore.ts sensorLabel): it is called what it is.
 */
const labelOf = (s: VirtualSensor, place: number) =>
  s.kind === 'scale' ? SENSOR_SPECS.scale.name : s.name?.trim() || `S${place + 1}`;

/** What a sensor is set up with, by what each number is called: `{ "Emissivity ε": 0.95, … }`. */
function setUpOf(s: VirtualSensor): Json | null {
  const spec = SENSOR_SPECS[s.kind];
  const out: Json = {};
  for (const p of spec.params) {
    const v = sensorParam(s, p.key);
    if (v == null) continue;
    const unit = p.unit === 'temp' ? '°C' : p.unit;
    out[unit ? `${p.label} (${unit})` : p.label] = fig(v);
  }
  if (spec.belowLabel && s.below) out.counts = spec.belowLabel;
  return Object.keys(out).length ? out : null;
}

/** What is the same of a sensor on every frame: which instrument, where, set up with what. */
function describe(s: VirtualSensor, place: number, rotation: PictureRotation): Json {
  const spec = SENSOR_SPECS[s.kind];
  const setUp = setUpOf(s);
  return {
    label: labelOf(s, place),
    instrument: spec.name,
    measures: spec.what,
    ...virtualSensorPlace(s, rotation),
    ...(setUp ? { setUp } : {}),
  };
}

const shown = (channel: SensorChannel, value: number, cal: SensorCalibration) =>
  shownValue(channel.quantity, value, cal);

/** A reading's heading: its symbol, what it is, and the unit its numbers are in. */
const heading = (channel: SensorChannel, cal: SensorCalibration): Json => ({
  symbol: channel.label,
  reads: channel.name,
  unit: shown(channel, 0, cal).unit,
});

/** Why a reading has no number here, where that can be said. */
const waiting = (channel: SensorChannel, cal: SensorCalibration, clock: boolean): string | null =>
  channel.scale && !cal.cmPerPx
    ? 'needs a length scale on the picture'
    : channel.time && !clock
      ? 'needs a recording: it is read against time'
      : null;

const NO_READING: SensorReading = { values: {}, marks: {} };

/**
 * What every sensor reads on one stored frame (`deflated`: the stored file's body), in the sensors' order
 * — a row of the tables below. A frame that cannot be read gives each sensor no reading.
 */
export function readVirtualSensors(sensors: readonly VirtualSensor[], deflated: ArrayBuffer | null): SensorReading[] {
  const frame = storedFrameOf(deflated);
  if (!frame) return sensors.map(() => NO_READING);
  const cal = calibrationOfTake(sensors);
  return sensors.map((s) => readSensor(s, frame, cal));
}

/**
 * The take's virtual sensors on ONE frame each — a photo, or every photo of a set (`rows`, in order, each
 * from readVirtualSensors): each reading's value, or one value per photo.
 */
export function virtualSensorsOnFrames(
  sensors: readonly VirtualSensor[],
  rows: readonly SensorReading[][],
  rotation: PictureRotation,
): Json[] {
  const cal = calibrationOfTake(sensors);
  const single = rows.length === 1;
  return sensors.map((s, place) => {
    const readings = rows.map((row) => row[place]?.values ?? {});
    return {
      ...describe(s, place, rotation),
      readings: toldChannels(s).map((c) => {
        const values = readings.map((v) => fig(shown(c, v[c.key] ?? NaN, cal).value));
        const why = values.every((v) => v == null) ? waiting(c, cal, false) : null;
        return {
          ...heading(c, cal),
          ...(single ? { value: values[0] } : { valuePerPhoto: values }),
          ...(why ? { note: why } : {}),
        };
      }),
    };
  });
}

/**
 * The take's virtual sensors over a recording: `times` are the seconds of the frames read (every one, or
 * every k-th of a long take), `rows` what readVirtualSensors gave at each. Each reading with where it
 * starts, ends, is least and is most (`[seconds, value]`); the readings the user has on the chart also
 * with their curve.
 */
export function virtualSensorsOverTake(
  sensors: readonly VirtualSensor[],
  times: number[],
  rows: readonly SensorReading[][],
  rotation: PictureRotation,
): Json[] {
  const cal = calibrationOfTake(sensors);
  return sensors.map((s, place) => {
    const series = sensorSeries(
      s,
      times,
      rows.map((row) => row[place] ?? NO_READING),
    );
    const charted = new Set(loggedChannels(s).map((c) => c.key));
    // (What a thermometer's label shows is on a chart too, though not one its `log` names: σ and ΔT₉₀ on
    // charts of their own, dT/dt on the chart of every thermometer's: instruments/thermometerReadings.ts.)
    if (isThermometerView(s)) {
      const picked = primaryChannel(s)?.key;
      if (picked) charted.add(picked);
      if (picked === 'median') charted.add('spread');
    }
    return {
      ...describe(s, place, rotation),
      readings: toldChannels(s).map((c) => {
        const pts = (series[c.key] ?? [])
          .map((v, i) => [times[i], shown(c, v, cal).value] as [number, number])
          .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v));
        if (pts.length === 0) {
          const why = waiting(c, cal, times.length >= 3);
          return { ...heading(c, cal), start: null, end: null, ...(why ? { note: why } : {}) };
        }
        let lo = pts[0];
        let hi = pts[0];
        for (const p of pts) {
          if (p[1] < lo[1]) lo = p;
          if (p[1] > hi[1]) hi = p;
        }
        const pair = ([t, v]: [number, number]) => [Math.round(t * 100) / 100, fig(v)];
        return {
          ...heading(c, cal),
          start: pair(pts[0]),
          end: pair(pts[pts.length - 1]),
          min: pair(lo),
          max: pair(hi),
          ...(charted.has(c.key) ? { curve: thinned(pts).map(pair) } : {}),
        };
      }),
    };
  });
}

// A curve in at most CURVE_POINTS points: evenly through it, its first and last kept.
function thinned(pts: [number, number][]): [number, number][] {
  if (pts.length <= CURVE_POINTS) return pts;
  const out: [number, number][] = [];
  for (let k = 0; k < CURVE_POINTS; k++) out.push(pts[Math.round((k * (pts.length - 1)) / (CURVE_POINTS - 1))]);
  return out;
}

/** The virtual sensors as marks for the pictures (render.ts): where they stand on the upright picture. */
export function virtualSensorMarks(sensors: readonly VirtualSensor[], rotation: PictureRotation): Mark[] {
  const marks: Mark[] = [];
  sensors.forEach((s, place) => {
    if (isThermometerView(s)) return;
    const label = labelOf(s, place);
    const at = virtualSensorPlace(s, rotation) as {
      at?: number[];
      area?: { kind: 'rect' | 'ellipse'; w: number; h: number };
      line?: number[];
      probes?: { name: string; at: number[]; area?: { kind: 'rect' | 'ellipse'; w: number; h: number } }[];
    };
    if (at.line) marks.push({ label, x1: at.line[0], y1: at.line[1], x2: at.line[2], y2: at.line[3] });
    else if (at.probes)
      at.probes.forEach((p) =>
        marks.push({
          label: `${label} ${p.name}`,
          x: p.at[0],
          y: p.at[1],
          shape: p.area?.kind ?? 'point',
          w: p.area?.w,
          h: p.area?.h,
        }),
      );
    else if (at.at)
      marks.push({ label, x: at.at[0], y: at.at[1], shape: at.area?.kind ?? 'point', w: at.area?.w, h: at.area?.h });
  });
  return marks;
}
