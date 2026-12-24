import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SensorFrame, VirtualSensor, readSensor, scaleOf } from '../measure/core/virtualSensors';
import {
  virtualSensorMarks,
  virtualSensorPlace,
  virtualSensorsOnFrames,
  virtualSensorsOverTake,
} from './virtualSensorReadings';

const W = 120;
const H = 160;
// A picture that warms to the right by 0.1 °C a pixel, and all of it by `lift`.
const frame = (lift = 0): SensorFrame => {
  const temps = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) temps[y * W + x] = 20 + 0.1 * x + lift;
  return { temps, width: W, height: H };
};
const rows = (sensors: VirtualSensor[], frames: SensorFrame[]) => {
  const cal = scaleOf(sensors, W, H);
  return frames.map((f) => sensors.map((s) => readSensor(s, f, cal)));
};
type Told = {
  label: string;
  instrument: string;
  setUp?: Record<string, unknown>;
  readings: Record<string, unknown>[];
} & Record<string, unknown>;
const reading = (told: Told, symbol: string) => told.readings.find((r) => r.symbol === symbol)!;

const delta: VirtualSensor = { id: 'd', kind: 'delta', x1: 0.25, y1: 0.5, x2: 0.75, y2: 0.5 };
const gradient: VirtualSensor = { id: 'g', kind: 'gradient', x1: 0.25, y1: 0.5, x2: 0.75, y2: 0.5, name: 'Rod' };
const region: VirtualSensor = { id: 'a', kind: 'hotSpot', x1: 0.2, y1: 0.3, x2: 0.6, y2: 0.5 };
// Two thermometers that read more than their temperature, as the take hands them over (cloudTake.ts): one
// over an area with its unevenness on its label, one at a point with its rate there.
const over: VirtualSensor = {
  id: 't1',
  kind: 'thermometer',
  name: 'T1',
  x1: 0.4,
  y1: 0.4,
  x2: 0.4,
  y2: 0.4,
  areaA: { shape: 'rect', w: 0.4, h: 0.2 },
  log: ['T'],
  primary: 'sd',
};
const rate: VirtualSensor = {
  id: 't2',
  kind: 'thermometer',
  name: 'Tip',
  x1: 0.5,
  y1: 0.5,
  x2: 0.5,
  y2: 0.5,
  log: ['T'],
  primary: 'rate',
};
const scale: VirtualSensor = { id: 's', kind: 'scale', x1: 0.25, y1: 0.9, x2: 0.75, y2: 0.9, lengthCm: 12 };

describe('what the AI is told of the virtual sensors', () => {
  test('a photo: each reading with its symbol, its unit and its value', () => {
    const sensors = [delta, gradient, region];
    const told = virtualSensorsOnFrames(sensors, rows(sensors, [frame()]), 0) as Told[];
    assert.deepEqual(
      told.map((t) => [t.label, t.instrument]),
      [
        ['S1', 'Differential thermometer'],
        ['Rod', 'Gradient ruler'],
        ['S3', 'Hot-spot tracker'],
      ],
    );
    // B is 60 px to the right of A: 6 °C warmer.
    const dT = reading(told[0], 'ΔT');
    assert.equal(dT.unit, '°C');
    assert.ok(Math.abs((dT.value as number) - 6) < 0.05);
    // Without a length scale a gradient is in °C/px, and the flux that needs one waits.
    const slope = reading(told[1], 'dT/dx');
    assert.equal(slope.unit, '°C/px');
    assert.ok(Math.abs((slope.value as number) - 0.1) < 0.005);
    const q = reading(told[1], 'q');
    assert.equal(q.value, null);
    assert.equal(q.note, 'needs a length scale on the picture');
  });

  test('with a length scale the same gradient is in °C/cm, and the flux has a number', () => {
    // (A flux also needs the material's conductivity.)
    const sensors = [{ ...gradient, k: 205 }, scale];
    const told = virtualSensorsOnFrames(sensors, rows(sensors, [frame()]), 0) as Told[];
    // 60 px are 12 cm: 0.2 cm a pixel, so 0.1 °C/px is 0.5 °C/cm.
    const slope = reading(told[0], 'dT/dx');
    assert.equal(slope.unit, '°C/cm');
    assert.ok(Math.abs((slope.value as number) - 0.5) < 0.02);
    assert.ok(Number.isFinite(reading(told[0], 'q').value as number));
    // (The scale has no S-number: it goes by what it is.)
    assert.equal(told[1].label, 'Length scale');
    assert.equal(told[1].instrument, 'Length scale');
    assert.deepEqual(told[1].readings, []);
    assert.ok(Object.keys(told[1].setUp ?? {}).some((k) => /cm/.test(k)));
  });

  test('a set of photos: one value a photo, and what needs a clock says so', () => {
    const sensors = [region, over, rate];
    const told = virtualSensorsOnFrames(sensors, rows(sensors, [frame(), frame(2)]), 0) as Told[];
    // (A thermometer is told under its own label, after the sensors.)
    assert.deepEqual(
      told.map((t) => [t.label, t.instrument]),
      [
        ['S1', 'Hot-spot tracker'],
        ['T1', 'Thermometer'],
        ['Tip', 'Thermometer'],
      ],
    );
    const hottest = reading(told[1], 'Tmax').valuePerPhoto as number[];
    assert.equal(hottest.length, 2);
    assert.ok(Math.abs(hottest[1] - hottest[0] - 2) < 0.01);
    const dTdt = reading(told[2], 'dT/dt');
    assert.deepEqual(dTdt.valuePerPhoto, [null, null]);
    assert.equal(dTdt.note, 'needs a recording: it is read against time');
  });

  test('a thermometer that reads more: those readings, and not its temperature again', () => {
    const sensors = [over, rate];
    const told = virtualSensorsOnFrames(sensors, rows(sensors, [frame()]), 0) as Told[];
    assert.deepEqual(
      told[0].readings.map((r) => r.symbol),
      ['σ', 'Tmax', 'Tmin', 'dT/dt', 'T₅₀', 'ΔT₉₀'],
    );
    assert.deepEqual(
      told[1].readings.map((r) => r.symbol),
      ['dT/dt'],
    );
    // Its area, about its point.
    assert.deepEqual(told[0].at, [0.4, 0.4]);
    assert.deepEqual(told[0].area, { kind: 'rect', w: 0.4, h: 0.2 });
    assert.deepEqual(told[1].at, [0.5, 0.5]);
    assert.equal('area' in told[1], false);
  });

  test('a recording: where each reading starts and ends, and the curve of those on the chart', () => {
    const sensors = [rate, over];
    const times = [0, 1, 2, 3, 4, 5, 6, 7];
    const frames = times.map((t) => frame(0.5 * t));
    const told = virtualSensorsOverTake(sensors, times, rows(sensors, frames), 0) as Told[];
    // The whole picture warms by half a degree a second.
    const dTdt = reading(told[0], 'dT/dt');
    assert.equal(dTdt.unit, '°C/s');
    assert.ok(Math.abs((dTdt.end as number[])[1] - 0.5) < 0.01);
    assert.ok(Array.isArray(dTdt.curve));
    // What the area's label shows — how uneven it is — is on a chart; its hottest temperature is told
    // without a curve.
    const uneven = reading(told[1], 'σ');
    assert.equal((uneven.start as number[])[0], 0);
    assert.equal((uneven.curve as unknown[]).length, times.length);
    const hottest = reading(told[1], 'Tmax');
    assert.ok(Math.abs((hottest.end as number[])[1] - (hottest.start as number[])[1] - 3.5) < 0.01);
    assert.equal(hottest.curve, undefined);
    assert.equal(reading(told[1], 'ΔT₉₀').curve, undefined);
  });

  test('a thermometer’s curves: what T(t) draws of it, and what its label shows', () => {
    const times = [0, 1, 2, 3, 4, 5, 6, 7];
    const frames = times.map((t) => frame(0.5 * t));
    const curved = (s: VirtualSensor) =>
      (virtualSensorsOverTake([s], times, rows([s], frames), 0) as Told[])[0].readings
        .filter((r) => Array.isArray(r.curve))
        .map((r) => r.symbol);
    // Its coldest and hottest, drawn on T(t) while its label shows the two.
    assert.deepEqual(curved({ ...over, primary: 'max', log: ['T', 'max', 'min'] }), ['Tmax', 'Tmin']);
    // Its distribution: the median on T(t), the range of the middle 90% on a chart of its own.
    assert.deepEqual(curved({ ...over, primary: 'median', log: ['T', 'median'] }), ['T₅₀', 'ΔT₉₀']);
    // (A list kept before 2026-12-20 names σ and the rate: still told with their curves.)
    assert.deepEqual(curved({ ...over, primary: undefined, log: ['T', 'sd', 'rate'] }), ['σ', 'dT/dt']);
  });

  test('a sensor is placed on the upright picture', () => {
    assert.deepEqual(virtualSensorPlace(gradient, 0), { line: [0.25, 0.5, 0.75, 0.5], from: 'A', to: 'B' });
    assert.deepEqual(virtualSensorPlace(region, 0), { at: [0.4, 0.4], area: { kind: 'rect', w: 0.4, h: 0.2 } });
    // Turned a quarter: a region's width and height change places — a thermometer's measuring area too.
    for (const s of [region, over]) {
      const turned = virtualSensorPlace(s, 90) as { area: { w: number; h: number } };
      assert.deepEqual([turned.area.w, turned.area.h], [0.2, 0.4]);
    }
    const probes = (virtualSensorPlace(delta, 0) as { probes: { name: string; at: number[] }[] }).probes;
    assert.deepEqual(
      probes.map((p) => p.name),
      ['A', 'B'],
    );
    // A measuring area that is a ring: the ellipse of its outline, and the hole in it.
    const ringed = { ...delta, areaB: { shape: 'ring' as const, w: 0.3, h: 0.2 } };
    const told = (virtualSensorPlace(ringed, 0) as { probes: { area?: unknown }[] }).probes;
    assert.equal('area' in told[0], false);
    assert.deepEqual(told[1].area, { kind: 'ellipse', w: 0.3, h: 0.2, hole: 0.5 });
    assert.deepEqual(
      (virtualSensorPlace({ ...over, areaA: { shape: 'ring', w: 0.4, h: 0.2, inner: 0.7 } }, 0) as { area: unknown })
        .area,
      { kind: 'ellipse', w: 0.4, h: 0.2, hole: 0.7 },
    );
  });

  test('its marks on the pictures carry its label', () => {
    // (A thermometer is drawn as the thermometer it is, with the take's other sensors: not again here.)
    const marks = virtualSensorMarks([delta, gradient, region, over, rate], 0);
    assert.deepEqual(
      marks.map((m) => m.label),
      ['S1 A', 'S1 B', 'Rod', 'S3'],
    );
    assert.equal(marks[2].x1, 0.25);
    assert.equal(marks[3].shape, 'rect');
  });
});
