import assert from 'node:assert/strict';
import { test } from 'node:test';
import Pako from 'pako';
import { MeasuringAreaType, type ProfileLine, type Thermometer } from '../../../types';
import { IR_ARRAY_HEIGHT as H, IR_ARRAY_WIDTH as W } from '../../../utils/constants';
import { getDecodedFrame } from '../../../utils/thermalFrame';
import { INSTRUMENT_SPECS, type InstrumentKind, type InstrumentStore } from '../../../measure/core/instruments';
import type { VirtualSensor } from '../../../measure/core/virtualSensors';
import type { Instrument } from './instruments';
import { readInstrument } from './instrumentReadings';

// A frame that warms from left to right: 20 °C at its left edge, a tenth of a degree a pixel.
const celsius = (x: number) => 20 + 0.1 * x;
const bytes = new Uint8Array(W * H * 4);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const raw = Math.round((celsius(x) + 273.15) * 100);
    bytes[(y * W + x) * 4 + 2] = raw >> 8;
    bytes[(y * W + x) * 4 + 3] = raw & 0xff;
  }
const buffer = Pako.deflate(bytes).buffer as ArrayBufferLike;
const frame = getDecodedFrame(buffer);
const NO_SCALE = { cmPerPx: null };

const instrument = (store: InstrumentStore, kind: InstrumentKind, source: { id: string }): Instrument =>
  ({
    store,
    id: source.id,
    key: `${store}:${source.id}`,
    kind,
    spec: INSTRUMENT_SPECS[kind],
    place: 0,
    label: 'X1',
    color: '#000',
    source,
  }) as unknown as Instrument;
const read = (i: Instrument) => readInstrument(i, buffer, frame, NO_SCALE).map((l) => [l.channel.label, l.value]);
const close = (a: number, b: number, by = 0.15) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('a thermometer reads its temperature', () => {
  const lines = read(instrument('thermometers', 'thermometer', { id: 't', x: 0.5, y: 0.5 } as Thermometer));
  assert.equal(lines.length, 1);
  assert.equal(lines[0][0], 'T');
  close(lines[0][1] as number, celsius(W / 2));
});

test('over a measuring area it also reads how uneven the area is, its hottest and coldest, and its spread', () => {
  const over = {
    id: 't',
    x: 0.5,
    y: 0.5,
    measuringAreaType: MeasuringAreaType.Rectangle,
    measuringAreaWidth: 0.5,
    measuringAreaHeight: 0.5,
  } as Thermometer;
  const lines = read(instrument('thermometers', 'thermometer', over));
  // (How fast it changes needs a clock: not on one frame.)
  assert.deepEqual(
    lines.map((l) => l[0]),
    ['T', 'σ', 'Tmax', 'Tmin', 'T₅₀', 'ΔT₉₀'],
  );
  const [mean, sd, max, min, median, spread] = lines.map((l) => l[1] as number);
  close(mean, celsius(W / 2));
  assert.ok(sd > 0);
  // Half the frame wide, on a slope of a tenth of a degree a pixel.
  close(max - min, 0.1 * (W / 2));
  close((max + min) / 2, mean);
  // An even slope: the median is the mean, and the middle 90% span nine tenths of the whole.
  close(median, mean);
  close(spread, 0.9 * (max - min), 0.3);
});

test('a thermoruler reads the mean along it, and its slope from A to B', () => {
  const ruler = { id: 'r', x1: 0.25, y1: 0.5, x2: 0.75, y2: 0.5 } as ProfileLine;
  const lines = read(instrument('profileLines', 'ruler', ruler));
  assert.deepEqual(
    lines.map((l) => l[0]),
    ['T̄', 'dT/dx'],
  );
  close(lines[0][1] as number, celsius(W / 2));
  // A tenth of a degree a pixel, warming from A to B (no length scale: per pixel).
  close(lines[1][1] as number, 0.1, 0.01);
  const back = read(instrument('profileLines', 'ruler', { ...ruler, x1: 0.75, x2: 0.25 } as ProfileLine));
  close(back[1][1] as number, -0.1, 0.01);
});

test('a thermoprotractor reads the mean round each of its rings, and where its arc is hottest and coldest', () => {
  const arc = { cx: 0.5, cy: 0.5, rx: 0.25, ry: 0.1875, start: 0, sweep: 360, rings: 3 };
  const lines = read(
    instrument('profileLines', 'protractor', { id: 'p', x1: 0.5, y1: 0.5, x2: 0.75, y2: 0.5, arc } as ProfileLine),
  );
  assert.deepEqual(
    lines.map((l) => l[0]),
    ['T̄ 100%', lines[1][0], lines[2][0], 'ΔT', 'θ(Tmax)', 'θ(Tmin)', 'Tmax', 'Tmin'],
  );
  // (A whole ring about the middle of a frame that warms evenly across: the middle's temperature.)
  for (const l of lines.slice(0, 3)) close(l[1] as number, celsius(W / 2), 0.4);
  // The outer arc is half the frame across: hottest at its right end — where it starts — coldest at its left.
  const [range, hot, cold, max, min] = lines.slice(3).map((l) => l[1] as number);
  close(range, 0.1 * (W / 2), 0.5);
  close(max - min, range, 1e-6);
  assert.ok(hot < 5 || hot > 355, String(hot));
  assert.ok(Math.abs(cold - 180) < 15, String(cold));
});

test('a heat flow arrow reads its drop, how steep it is, its direction — toward the cold side — and its mean', () => {
  const flow = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.15 };
  const lines = read(
    instrument('profileLines', 'heatFlow', { id: 'h', x1: 0.3, y1: 0.5, x2: 0.7, y2: 0.5, flow } as ProfileLine),
  );
  assert.deepEqual(
    lines.map((l) => l[0]),
    ['ΔT', '|∇T|', 'θ', 'T̄'],
  );
  assert.ok((lines[0][1] as number) > 2, 'the temperature falls across the region');
  close(lines[1][1] as number, 0.1, 0.01);
  close(lines[2][1] as number, 180, 2);
  close(lines[3][1] as number, celsius(W / 2), 0.4);
  // Its flux needs what the surface is made of: with a conductivity it is read too (and waits for a scale).
  const made = read(
    instrument('profileLines', 'heatFlow', {
      id: 'h',
      x1: 0.3,
      y1: 0.5,
      x2: 0.7,
      y2: 0.5,
      flow,
      k: 200,
    } as ProfileLine),
  );
  assert.deepEqual(
    made.map((l) => l[0]),
    ['ΔT', '|∇T|', 'θ', 'T̄', 'q'],
  );
});

test('a virtual sensor reads everything one frame gives, and nothing that needs a clock', () => {
  const spread = { id: 'a', kind: 'spread', x1: 0.25, y1: 0.25, x2: 0.75, y2: 0.75 } as VirtualSensor;
  assert.deepEqual(
    read(instrument('sensors', 'spread', spread)).map((l) => l[0]),
    INSTRUMENT_SPECS.spread.channels.map((c) => c.label),
  );
  const tracker = { id: 'k', kind: 'hotSpot', x1: 0.25, y1: 0.25, x2: 0.75, y2: 0.75 } as VirtualSensor;
  const lines = read(instrument('sensors', 'hotSpot', tracker));
  assert.deepEqual(
    lines.map((l) => l[0]),
    INSTRUMENT_SPECS.hotSpot.channels.filter((c) => !c.time).map((c) => c.label),
  );
  assert.ok(lines.length > 0 && lines.length < INSTRUMENT_SPECS.hotSpot.channels.length);
});

test('without the frame every line is still there, with no value', () => {
  const lines = readInstrument(
    instrument('thermometers', 'thermometer', { id: 't', x: 0.5, y: 0.5 } as Thermometer),
    undefined,
    null,
    NO_SCALE,
  );
  assert.equal(lines.length, 1);
  assert.ok(Number.isNaN(lines[0].value));
});
