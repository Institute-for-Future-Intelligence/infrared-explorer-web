// The baseline of what every instrument on the frame reads (docs/instruments-architecture-plan.md, P0).
//
// One made-up recording — nine frames of a warm spot that moves and heats up, on a sloping background,
// over a warm band whose edge creeps up the picture, with a little noise, and in one frame a patch with no
// reading — and one of every instrument
// laid on it: the thermometer with each of its measuring areas — its temperature, and everything else it
// reads (how fast that changes; an area's unevenness, hottest and coldest, median and the range of its middle
// 90%) — the thermoruler straight and folded, the thermoprotractor with one ring and with several, the heat
// flow arrow over each of its outlines — each with what its label can show beyond its profile (a slope;
// the hottest and coldest along an arc; a gradient and a flux) — and every virtual sensor in every form
// it takes. What each reads, frame by frame, is kept in
// instrumentBaseline.golden.json beside this file, and compared here number for number.
//
// It says what the instruments read NOW, not what is right: the cases with an answer worked out by hand
// are virtualSensors.test.ts and utils/lineProfile.test.ts. This one is the net under a change that is
// meant to move no reading at all (the plan's P1 and P6) — and it fails by itself when an instrument, a
// form of one or a reading has no number kept here ("nothing is left out", below).
//
// A reading that is MEANT to change: run `UPDATE_BASELINE=1 npm test`, and read the diff of the golden
// file before committing it — every line of that diff is a reading a user will see differently.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Pako from 'pako';
import { MeasuringAreaType, type ProfileLine, type Thermometer } from '../types';
import { IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from '../utils/constants';
import { getDecodedFrame } from '../utils/thermalFrame';
import { getThermometerValue } from '../utils/temperatureReader';
import { spotOfThermometer } from '../utils/thermometerSpot';
import {
  type LineKind,
  arcOf,
  flowOf,
  lineKind,
  lineMeanC,
  lineMeanCount,
  linePixelLength,
  linearFit,
  pathOf,
  radialMeanC,
  sampleArcProfile,
  sampleHeatFlow,
  sampleHeatFlowArrows,
  sampleLineProfile,
} from '../utils/lineProfile';
import { lineReadingChannels, lineValues } from '../utils/lineReadings';
import { arcRing, arcRings, flowKind } from './core/probeShapes';
import { thermometerAsSensor } from './core/instruments';
import {
  SENSOR_KINDS,
  SENSOR_SPECS,
  type SensorCalibration,
  type SensorKind,
  type VirtualSensor,
  readSensor,
  scaleOf,
  sensorChannels,
  sensorSeries,
} from './core/virtualSensors';

const GOLDEN = fileURLToPath(new URL('./instrumentBaseline.golden.json', import.meta.url));
const UPDATE = process.env.UPDATE_BASELINE === '1';

// ---- The recording ------------------------------------------------------------------------------------

const W = IR_ARRAY_WIDTH;
const H = IR_ARRAY_HEIGHT;
const FRAMES = 9;
/** Seconds between two frames. */
const STEP_S = 2;
/** The frame whose profiles and marks are kept whole (the others keep one number a reading). */
const MID = 4;

// Everything below is sums, products, quotients and a rounding to a whole number of centi-Kelvin — no
// sine, no exponential — so the frames are the same bits on any machine.
const noise = (x: number, y: number, n: number) => {
  const h = (Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663) ^ Math.imul(n + 1, 83492791)) >>> 0;
  return ((h % 31) - 15) / 100; // ±0.15 °C
};
const celsiusAt = (x: number, y: number, n: number) => {
  const slope = 22 + 0.04 * x + 0.015 * y;
  // The spot: 9 px wide at half height, moving right and down, heating up.
  const dx = x + 0.5 - (38 + 1.5 * n);
  const dy = y + 0.5 - (52 + n);
  const spot = (14 + 1.2 * n) / (1 + (dx * dx + dy * dy) / 81);
  // The band: 7 °C warmer below an edge four pixels deep, which climbs two rows a frame.
  const band = 7 * Math.min(1, Math.max(0, (y - (128 - 2 * n)) / 4));
  return slope + spot + band + noise(x, y, n);
};
// One frame has a patch with no reading at all, over the spot: the recording format's zero, −273.15 °C —
// what a frame cut short is past its end. Every instrument has its own way round a pixel like that.
const HOLED = 6;
const inTheHole = (x: number, y: number, n: number) => n === HOLED && x >= 42 && x <= 58 && y >= 50 && y <= 64;

/** A frame as a recording keeps it: deflated four-byte records, centi-Kelvin in the last two, big-endian. */
const deflatedFrame = (n: number): Uint8Array => {
  const bytes = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const raw = inTheHole(x, y, n) ? 0 : Math.round((celsiusAt(x, y, n) + 273.15) * 100);
      const at = (y * W + x) * 4;
      bytes[at + 2] = raw >> 8;
      bytes[at + 3] = raw & 0xff;
    }
  }
  return Pako.deflate(bytes);
};

const buffers = Array.from({ length: FRAMES }, (_, n) => deflatedFrame(n));
// (Read back through the page's own decoder: what the instruments are handed is what it makes of a frame.)
const frames = buffers.map((b) => getDecodedFrame(b as unknown as ArrayBufferLike));
const times = frames.map((_, n) => n * STEP_S);

// ---- The instruments ----------------------------------------------------------------------------------

type ThermometerFixture = Pick<
  Thermometer,
  'x' | 'y' | 'measuringAreaType' | 'measuringAreaWidth' | 'measuringAreaHeight' | 'measuringAreaInner'
>;

const THERMOMETERS: Record<string, ThermometerFixture> = {
  // (A thermometer saved before measuring areas has no type: a point.)
  // (Where a pixel is found by rounding down, a place past the middle of one tells that from rounding.)
  untyped: { x: 0.38, y: 0.355 } as ThermometerFixture,
  point: { x: 0.38, y: 0.355, measuringAreaType: MeasuringAreaType.Point },
  pointInTheFarCorner: { x: 1, y: 1, measuringAreaType: MeasuringAreaType.Point },
  rectangleOfTheUsualSize: { x: 0.37, y: 0.35, measuringAreaType: MeasuringAreaType.Rectangle },
  rectangle: {
    x: 0.4,
    y: 0.38,
    measuringAreaType: MeasuringAreaType.Rectangle,
    measuringAreaWidth: 0.3,
    measuringAreaHeight: 0.12,
  },
  rectangleOverTheEdge: {
    x: 0.03,
    y: 0.97,
    measuringAreaType: MeasuringAreaType.Rectangle,
    measuringAreaWidth: 0.2,
    measuringAreaHeight: 0.2,
  },
  ellipseOfTheUsualSize: { x: 0.37, y: 0.35, measuringAreaType: MeasuringAreaType.Ellipse },
  ellipse: {
    x: 0.4,
    y: 0.38,
    measuringAreaType: MeasuringAreaType.Ellipse,
    measuringAreaWidth: 0.3,
    measuringAreaHeight: 0.12,
  },
  // A ring: the ellipse without the hole in its middle — the hole a ring comes with, and one that was set.
  // (A ring is kept as an ellipse with its hole: utils/thermometerSpot.ts isRing.)
  ringOfTheUsualSize: { x: 0.37, y: 0.35, measuringAreaType: MeasuringAreaType.Ellipse, measuringAreaInner: 0.5 },
  ring: {
    x: 0.4,
    y: 0.38,
    measuringAreaType: MeasuringAreaType.Ellipse,
    measuringAreaWidth: 0.3,
    measuringAreaHeight: 0.24,
    measuringAreaInner: 0.7,
  },
};

// The shapes are written out, not made by the helpers that make them on the page: a helper that changes
// must not move the baseline's instruments with it.
const LINES: Record<string, ProfileLine> = {
  ruler: { id: 'ruler', x1: 0.1, y1: 0.3, x2: 0.9, y2: 0.4 },
  rulerDownTheFrame: { id: 'rulerDownTheFrame', x1: 0.32, y1: 0.05, x2: 0.3, y2: 0.95 },
  rulerFolded: {
    id: 'rulerFolded',
    x1: 0.1,
    y1: 0.3,
    x2: 0.7,
    y2: 0.9,
    path: {
      points: [
        { x: 0.1, y: 0.3 },
        { x: 0.55, y: 0.36 },
        { x: 0.45, y: 0.7 },
        { x: 0.7, y: 0.9 },
      ],
    },
  },
  // A circle on the picture, 30 px of the frame in radius: the upper half, from the right round to the left.
  protractor: {
    id: 'protractor',
    x1: 0.65,
    y1: 0.4,
    x2: 0.15,
    y2: 0.4,
    arc: { cx: 0.4, cy: 0.4, rx: 0.25, ry: 0.1875, start: 0, sweep: 180 },
  },
  protractorOfThreeRings: {
    id: 'protractorOfThreeRings',
    x1: 0.65,
    y1: 0.4,
    x2: 0.15,
    y2: 0.4,
    arc: { cx: 0.4, cy: 0.4, rx: 0.25, ry: 0.1875, start: 0, sweep: 180, rings: 3 },
  },
  // A whole turn from 30°, its four inner rings where they were dragged to.
  protractorOfFiveRingsAllRound: {
    id: 'protractorOfFiveRingsAllRound',
    x1: 0.6,
    y1: 0.3,
    x2: 0.6,
    y2: 0.3,
    arc: { cx: 0.4, cy: 0.4, rx: 0.22, ry: 0.165, start: 30, sweep: 360, rings: 5, radii: [0.9, 0.6, 0.35, 0.1] },
  },
  heatFlow: {
    id: 'heatFlow',
    x1: 0.6,
    y1: 0.45,
    x2: 0.75,
    y2: 0.45,
    flow: { cx: 0.6, cy: 0.45, rx: 0.15, ry: 0.1125 },
  },
  heatFlowRectangle: {
    id: 'heatFlowRectangle',
    x1: 0.55,
    y1: 0.4,
    x2: 0.8,
    y2: 0.4,
    flow: { cx: 0.55, cy: 0.4, rx: 0.25, ry: 0.12, kind: 'rect', density: 7, cols: 11, rows: 7 },
  },
  heatFlowSparse: {
    id: 'heatFlowSparse',
    x1: 0.5,
    y1: 0.75,
    x2: 0.7,
    y2: 0.75,
    flow: { cx: 0.5, cy: 0.75, rx: 0.2, ry: 0.15, density: 3, cols: 4, rows: 4, arrowSize: 1.5, arrowStyle: 'wedge' },
  },
};
/** The view a heat flow arrow's direction is worked out on: the frame's 3 : 4, as the player shows it. */
const VIEW = { w: 300, h: 400 };

// (Its sides fall inside pixels, not between them: which pixels are in is a matter of the rounding.)
const BOX = { x1: 0.255, y1: 0.272, x2: 0.497, y2: 0.447 };
const s = (
  kind: SensorKind,
  at: { x1: number; y1: number; x2: number; y2: number },
  more: Partial<VirtualSensor> = {},
) => ({ id: kind, kind, ...at, ...more }) as VirtualSensor;

const SENSORS: Record<string, VirtualSensor> = {
  // -- points
  delta: s('delta', { x1: 0.8, y1: 0.15, x2: 0.363, y2: 0.355 }),
  // (Probes over rings: the hole a ring comes with, and one that was set.)
  deltaOverRings: s(
    'delta',
    { x1: 0.8, y1: 0.15, x2: 0.4, y2: 0.38 },
    {
      areaA: { shape: 'ring', w: 0.16, h: 0.12 },
      areaB: { shape: 'ring', w: 0.3, h: 0.24, inner: 0.7 },
    },
  ),
  deltaOfFourProbesWithAreas: s(
    'delta',
    { x1: 0.8, y1: 0.15, x2: 0.36, y2: 0.35 },
    {
      areaA: { shape: 'rect', w: 0.1, h: 0.08 },
      areaB: { shape: 'ellipse', w: 0.12, h: 0.1 },
      more: [
        { x: 0.2, y: 0.8 },
        { x: 0.6, y: 0.85, area: { shape: 'rect', w: 0.1, h: 0.06 } },
      ],
    },
  ),
  emissivity: s(
    'emissivity',
    { x1: 0.38, y1: 0.36, x2: 0.6, y2: 0.9 },
    { refEmissivity: 0.95, cameraEmissivity: 0.9, ambient: 20 },
  ),
  emissivityAsItComes: s('emissivity', { x1: 0.2, y1: 0.9, x2: 0.38, y2: 0.36 }),
  // -- lines
  // (From its warm end to its cold one: the slope is negative, and the heat flux is not.)
  gradient: s('gradient', { x1: 0.95, y1: 0.66, x2: 0.55, y2: 0.62 }, { k: 205 }),
  front: s('front', { x1: 0.7, y1: 0.55, x2: 0.7, y2: 0.95 }, { threshold: 30 }),
  edge: s('edge', { x1: 0.25, y1: 0.6, x2: 0.25, y2: 0.95 }),
  width: s('width', { x1: 0.08, y1: 0.35, x2: 0.8, y2: 0.36 }),
  ring: s('ring', { x1: 0.4, y1: 0.36, x2: 0.52, y2: 0.36 }),
  ringAsAnEllipse: s('ring', { x1: 0.4, y1: 0.36, x2: 0.55, y2: 0.42 }, { ellipse: true }),
  scale: s('scale', { x1: 0.2, y1: 0.9, x2: 0.7, y2: 0.9 }, { lengthCm: 12 }),
  scaleAsItComes: s('scale', { x1: 0.3, y1: 0.1, x2: 0.5, y2: 0.4 }),
  // -- regions
  flux: s('flux', { x1: 0.62, y1: 0.36, x2: 0.74, y2: 0.36 }, { k: 0.6 }),
  fluxAsARectangle: s('flux', { x1: 0.62, y1: 0.36, x2: 0.76, y2: 0.44 }, { rect: true, k: 0.6, field: false }),
  spread: s('spread', BOX),
  spreadAsAnEllipse: s('spread', BOX, { ellipse: true }),
  isoArea: s('isoArea', BOX, { threshold: 28 }),
  isoAreaOfTheColderAsAnEllipse: s('isoArea', BOX, { threshold: 28, below: true, ellipse: true }),
  hotSpot: s('hotSpot', { x1: 0.153, y1: 0.204, x2: 0.596, y2: 0.553 }),
  hotSpotOfTheColdestAsAnEllipse: s(
    'hotSpot',
    { x1: 0.153, y1: 0.204, x2: 0.596, y2: 0.553 },
    { below: true, ellipse: true },
  ),
  calorimeter: s('calorimeter', BOX, { massG: 250, specificHeat: 0.9 }),
  calorimeterAsItComesAsAnEllipse: s('calorimeter', BOX, { ellipse: true }),
  loss: s('loss', BOX, { emissivity: 0.9, ambient: 21, h: 8 }),
  lossAsItComesAsAnEllipse: s('loss', BOX, { ellipse: true }),
};

/** The picture's length scale, for the readings that wait for one: 60 px of the frame are 12 cm. */
const SCALED: SensorCalibration = scaleOf([SENSORS.scale], W, H);
const UNSCALED: SensorCalibration = { cmPerPx: null };

// ---- What they read -----------------------------------------------------------------------------------

/** A number as JSON keeps it: no reading (NaN, ±∞) is null. */
type Kept = number | null | boolean | string | Kept[] | { [key: string]: Kept };

const keep = (v: unknown): Kept => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  if (typeof v === 'boolean' || typeof v === 'string') return v;
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return Array.from(v as ArrayLike<unknown>, keep);
  const out: { [key: string]: Kept } = {};
  for (const key of Object.keys(v as object).sort()) out[key] = keep((v as Record<string, unknown>)[key]);
  return out;
};

const readThermometer = (t: ThermometerFixture) =>
  buffers.map((b) => getThermometerValue(b as unknown as ArrayBufferLike, t));

/** A thermometer as the sensors' arithmetic reads it: what it reads beyond the number on its label. */
const sensorOf = (t: ThermometerFixture, id: string) => thermometerAsSensor(spotOfThermometer(t), null, id);

const readThermometerAsSensor = (t: ThermometerFixture) => {
  const sensor = sensorOf(t, 't');
  return {
    // Every reading at every frame: its temperature, how fast that changes, and over a measuring area how
    // uneven the area is and its hottest and coldest points.
    series: sensorSeries(
      sensor,
      times,
      frames.map((f) => readSensor(sensor, f, UNSCALED)),
    ),
    // Where its area's hottest and coldest points are, on one frame.
    marks: readSensor(sensor, frames[MID], UNSCALED).marks,
  };
};

/** A conductivity for the arrows' flux, W/(m·K). */
const ALUMINUM = 205;

const readLine = (line: ProfileLine) => {
  const mid = frames[MID];
  const arc = arcOf(line);
  const flow = flowOf(line);
  const out: Record<string, unknown> = { kind: lineKind(line) };
  // What T(t) plots of it: one mean a frame — for each ring of a protractor — and none for a heat flow arrow.
  out.means = Array.from({ length: lineMeanCount(line) }, (_, ring) =>
    frames.map((f) => lineMeanC(f.temps, f.width, f.height, line, ring)),
  );
  if (flow) {
    // The arrow itself, frame by frame, and the small arrows inside it on one frame.
    out.flow = frames.map((f) => sampleHeatFlow(f.temps, f.width, f.height, flow, VIEW.w, VIEW.h));
    out.arrows = sampleHeatFlowArrows(mid.temps, mid.width, mid.height, flow, VIEW.w, VIEW.h);
  } else if (arc) {
    // T(θ): each ring's temperatures round the arc. T(ρ): the mean round it at every radius.
    out.rings = Array.from({ length: arcRings(arc) }, (_, ring) =>
      sampleArcProfile(mid.temps, mid.width, mid.height, arcRing(arc, ring), 91).map((p) => p.tempC),
    );
    out.radial = [0, 0.125, 0.25, 0.5, 0.75, 1].map((r) => radialMeanC(mid.temps, mid.width, mid.height, arc, r));
  } else {
    // T(r): the temperatures along it, as many as its length calls for and as many as a chart asks; and
    // the gradient tool's straight line through them.
    const own = sampleLineProfile(mid.temps, mid.width, mid.height, line);
    out.lengthPx = linePixelLength(line, mid.width, mid.height);
    out.profile = own.map((p) => p.tempC);
    out.profileOf120 = sampleLineProfile(mid.temps, mid.width, mid.height, line, 120).map((p) => p.tempC);
    out.fit = linearFit(own.map((p) => ({ x: p.pos, y: p.tempC })));
  }
  // What its label can show beyond that (utils/lineReadings.ts), frame by frame: a straight ruler's slope,
  // the hottest and coldest along a protractor's arc, an arrow's gradient — and, on a material (aluminum)
  // with the picture's scale, the heat it conducts.
  out.readings = frames.map((f) => lineValues(flow ? { ...line, k: ALUMINUM } : line, f, SCALED));
  return out;
};

const readOneSensor = (sensor: VirtualSensor) => {
  const over = (cal: SensorCalibration) =>
    sensorSeries(
      sensor,
      times,
      frames.map((f) => readSensor(sensor, f, cal)),
    );
  return {
    kind: sensor.kind,
    // Every reading at every frame — the ones a single frame gives, and the ones that take the frames
    // around it — by pixels, and again by the picture's length scale.
    series: over(UNSCALED),
    seriesWithAScale: over(SCALED),
    // Where on the picture it found what it reads, on one frame: what its marker draws.
    marks: readSensor(sensor, frames[MID], UNSCALED).marks,
  };
};

const map = <T, R>(table: Record<string, T>, f: (item: T) => R): Record<string, R> =>
  Object.fromEntries(Object.entries(table).map(([key, item]) => [key, f(item)]));

const measured = () =>
  keep({
    // A change to the recording itself is a change to every reading: it is told apart by this.
    recording: {
      frames: FRAMES,
      secondsApart: STEP_S,
      rawSums: frames.map((f) => f.raw.reduce((sum, v) => sum + v, 0)),
    },
    scale: { set: SCALED.cmPerPx, asItComes: scaleOf([SENSORS.scaleAsItComes], W, H).cmPerPx },
    thermometers: map(THERMOMETERS, readThermometer),
    thermometerReadings: map(THERMOMETERS, readThermometerAsSensor),
    lines: map(LINES, readLine),
    sensors: map(SENSORS, readOneSensor),
  }) as { [key: string]: Kept };

// ---- The comparison -----------------------------------------------------------------------------------

/** Every place two kept values differ, as "where: now ≠ kept" — numbers to nine figures. */
const differences = (now: Kept, kept: Kept, where: string, out: string[]) => {
  if (out.length > 40) return;
  if (typeof now === 'number' && typeof kept === 'number') {
    if (Math.abs(now - kept) > 1e-9 * Math.max(1, Math.abs(now), Math.abs(kept)))
      out.push(`${where}: ${now} ≠ ${kept}`);
    return;
  }
  if (Array.isArray(now) && Array.isArray(kept)) {
    if (now.length !== kept.length) out.push(`${where}: ${now.length} values ≠ ${kept.length}`);
    else now.forEach((v, i) => differences(v, kept[i], `${where}[${i}]`, out));
    return;
  }
  if (
    now &&
    kept &&
    typeof now === 'object' &&
    typeof kept === 'object' &&
    !Array.isArray(now) &&
    !Array.isArray(kept)
  ) {
    for (const key of new Set([...Object.keys(now), ...Object.keys(kept)])) {
      if (!(key in now)) out.push(`${where}.${key}: no longer read`);
      else if (!(key in kept)) out.push(`${where}.${key}: not in the baseline`);
      else differences(now[key], kept[key], `${where}.${key}`, out);
    }
    return;
  }
  if (now !== kept) out.push(`${where}: ${JSON.stringify(now)} ≠ ${JSON.stringify(kept)}`);
};

const now = measured();

describe('the baseline of what the instruments read', () => {
  if (UPDATE) {
    test('is written anew (UPDATE_BASELINE=1) — read its diff before committing it', () => {
      writeFileSync(GOLDEN, JSON.stringify(now, null, 1) + '\n');
    });
    return;
  }

  test('is kept beside this file', () => {
    assert.ok(existsSync(GOLDEN), 'no instrumentBaseline.golden.json: run `UPDATE_BASELINE=1 npm test` once');
  });
  const kept = existsSync(GOLDEN) ? (JSON.parse(readFileSync(GOLDEN, 'utf8')) as { [key: string]: Kept }) : {};

  // One test a part, so a failure names what moved.
  const part = (name: string) => {
    const a = (now[name] ?? {}) as { [key: string]: Kept };
    const b = (kept[name] ?? {}) as { [key: string]: Kept };
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      test(`${name}: ${key}`, () => {
        assert.ok(key in a, `${name}.${key} is in the baseline and no longer among the instruments here`);
        assert.ok(key in b, `${name}.${key} is not in the baseline: run \`UPDATE_BASELINE=1 npm test\``);
        const out: string[] = [];
        differences(a[key], b[key], `${name}.${key}`, out);
        assert.equal(
          out.length,
          0,
          `\n${out.join('\n')}\n(now ≠ the baseline. A reading that is meant to change: the top of this file says how.)`,
        );
      });
    }
  };
  part('recording');
  part('scale');
  part('thermometers');
  part('thermometerReadings');
  part('lines');
  part('sensors');
});

// ---- Nothing is left out ------------------------------------------------------------------------------
// The baseline is only a net where it has a number: these fail when an instrument, a form of one or a
// reading has none — a new kind of sensor, a new channel, a new outline — until one is laid on above.

const finiteSomewhere = (v: Kept): boolean =>
  typeof v === 'number' ? true : Array.isArray(v) ? v.some(finiteSomewhere) : false;

describe('nothing is left out of the baseline', () => {
  const sensors = now.sensors as Record<
    string,
    { kind: string; series: Record<string, Kept>; seriesWithAScale: Record<string, Kept> }
  >;

  test('every reading of every thermometer has a number in it, and its temperature is its label’s', () => {
    const read = now.thermometerReadings as Record<string, { series: Record<string, Kept> }>;
    const labels = now.thermometers as Record<string, number[]>;
    for (const [name, t] of Object.entries(THERMOMETERS)) {
      const channels = sensorChannels(sensorOf(t, name));
      // (At a point: its temperature and its rate. Over an area: five more.)
      assert.equal(
        channels.length,
        t.measuringAreaType && t.measuringAreaType !== MeasuringAreaType.Point ? 7 : 2,
        name,
      );
      for (const channel of channels)
        assert.ok(
          finiteSomewhere(read[name].series[channel.key] ?? null),
          `${name}.${channel.key} (${channel.name}) reads nothing on the baseline's recording`,
        );
      // The number on its label is the same temperature, to the label's two decimals. (Where the arithmetic
      // has no reading — a point inside the patch with none — the label's reader says the recording's zero.)
      (read[name].series.T as (number | null)[]).forEach((v, n) => {
        if (v == null) return;
        assert.ok(Math.abs(v - labels[name][n]) <= 0.005 + 1e-9, `${name} frame ${n}: ${v} against ${labels[name][n]}`);
      });
    }
  });

  test('every kind of virtual sensor is in it', () => {
    const kinds = new Set(Object.values(SENSORS).map((x) => x.kind));
    for (const kind of SENSOR_KINDS) assert.ok(kinds.has(kind), `no ${kind} sensor in the baseline`);
  });

  test('every reading of every sensor has a number in it', () => {
    for (const [name, sensor] of Object.entries(SENSORS)) {
      const read = sensors[name];
      for (const channel of sensorChannels(sensor)) {
        // (A reading that waits for a length scale may have none without one — a heat flux, a power; an
        // isotherm's area has one all the same, in pixels. Every other reading needs no scale.)
        assert.ok(
          finiteSomewhere(read.seriesWithAScale[channel.key] ?? null),
          `${name}.${channel.key} (${channel.name}) reads nothing on the baseline's recording`,
        );
        if (!channel.scale)
          assert.ok(
            finiteSomewhere(read.series[channel.key] ?? null),
            `${name}.${channel.key} (${channel.name}) reads nothing without a length scale`,
          );
      }
      // And nothing is kept that is not one of its readings.
      const keys = sensorChannels(sensor).map((c) => c.key);
      for (const key of Object.keys(read.series)) assert.ok(keys.includes(key), `${name}.${key} is no reading of it`);
    }
  });

  test('every form a sensor takes is in it', () => {
    const some = (kind: SensorKind, is: (x: VirtualSensor) => boolean) =>
      Object.values(SENSORS).some((x) => x.kind === kind && is(x));
    for (const kind of SENSOR_KINDS) {
      const spec = SENSOR_SPECS[kind];
      if (spec.geometry === 'box') {
        assert.ok(
          some(kind, (x) => !x.ellipse),
          `${kind}: no rectangle`,
        );
        assert.ok(
          some(kind, (x) => !!x.ellipse),
          `${kind}: no ellipse`,
        );
      }
      if (spec.oval) {
        assert.ok(
          some(kind, (x) => !x.ellipse),
          `${kind}: no circle`,
        );
        assert.ok(
          some(kind, (x) => !!x.ellipse),
          `${kind}: no ellipse`,
        );
      }
      if (spec.rectangle) {
        assert.ok(
          some(kind, (x) => !x.rect),
          `${kind}: no disc`,
        );
        assert.ok(
          some(kind, (x) => !!x.rect),
          `${kind}: no rectangle`,
        );
      }
      if (spec.belowLabel) {
        assert.ok(
          some(kind, (x) => !x.below),
          `${kind}: none with the switch off`,
        );
        assert.ok(
          some(kind, (x) => !!x.below),
          `${kind}: none with "${spec.belowLabel}"`,
        );
      }
      if (spec.probes) {
        assert.ok(
          some(kind, (x) => !x.more && !x.areaA && !x.areaB),
          `${kind}: none of two plain probes`,
        );
        assert.ok(
          some(kind, (x) => !!x.more?.length && !!x.areaA && !!x.areaB),
          `${kind}: none of more probes with areas`,
        );
        assert.ok(
          some(kind, (x) => !!x.more?.some((p) => p.area) && !!x.more?.some((p) => !p.area)),
          `${kind}: its further probes are all alike`,
        );
      }
      // Each number it is set up with: once as given, once as it comes.
      for (const param of spec.params) {
        assert.ok(
          some(kind, (x) => x[param.key] != null),
          `${kind}: none with its ${param.key} set`,
        );
        if (param.def != null)
          assert.ok(
            some(kind, (x) => x[param.key] == null),
            `${kind}: none with its ${param.key} as it comes`,
          );
      }
    }
  });

  test('every measuring area of a thermometer is in it', () => {
    const areas = new Set(Object.values(THERMOMETERS).map((t) => t.measuringAreaType));
    for (const area of Object.values(MeasuringAreaType)) assert.ok(areas.has(area), `no thermometer with a ${area}`);
    assert.ok(areas.has(undefined as never), 'no thermometer from before measuring areas');
  });

  test('every kind of line is in it: straight and folded, one ring and several, each outline of a heat flow arrow', () => {
    const lines = Object.values(LINES);
    const kinds: LineKind[] = ['ruler', 'path', 'arc', 'flow'];
    for (const kind of kinds)
      assert.ok(
        lines.some((l) => lineKind(l) === kind),
        `no ${kind}`,
      );
    const arcs = lines.map(arcOf).filter((a) => a != null);
    assert.ok(
      arcs.some((a) => arcRings(a) === 1) && arcs.some((a) => arcRings(a) > 1 && !a.radii) && arcs.some((a) => a.radii),
    );
    assert.ok(arcs.some((a) => a.sweep === 360) && arcs.some((a) => a.sweep < 360));
    const flows = lines.map(flowOf).filter((f) => f != null);
    assert.ok(flows.some((f) => flowKind(f) === 'ellipse') && flows.some((f) => flowKind(f) === 'rect'));
    assert.ok(lines.some((l) => (pathOf(l)?.points.length ?? 0) > 2));
  });

  test('every reading a line’s label can show has a number in it', () => {
    const read = now.lines as Record<string, { readings: Record<string, Kept>[] }>;
    let taken = 0;
    for (const [name, line] of Object.entries(LINES)) {
      // (Its first is what it always showed — a mean, or an arrow's drop: `means` and `flow`, above.)
      for (const channel of lineReadingChannels(line)) {
        if (channel.key === 'mean') continue;
        taken++;
        assert.ok(
          read[name].readings.some((frame) => typeof frame[channel.key] === 'number'),
          `${name}.${channel.key} (${channel.name}) reads nothing on the baseline's recording`,
        );
      }
    }
    // A straight ruler's one, a protractor's five and an arrow's five are all among them.
    assert.ok(taken >= 1 + 5 + 5);
  });

  test('a line reads something in every frame, and a heat flow arrow has arrows', () => {
    const read = now.lines as Record<string, { means: Kept[][]; flow?: Kept[]; arrows?: Kept[] }>;
    for (const [name, line] of Object.entries(LINES)) {
      for (const ring of read[name].means)
        assert.ok(
          ring.every((v) => typeof v === 'number'),
          `${name}: a mean is missing`,
        );
      if (flowOf(line)) {
        assert.ok(
          read[name].flow!.every((v) => v != null),
          `${name}: no flow in some frame`,
        );
        assert.ok(read[name].arrows!.length > 0, `${name}: no small arrows`);
      }
    }
  });
});
