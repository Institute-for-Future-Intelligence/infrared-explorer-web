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

test('over a measuring area it also reads how uneven the area is, and its hottest and coldest', () => {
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
    ['T', 'σ', 'Tmax', 'Tmin'],
  );
  const [mean, sd, max, min] = lines.map((l) => l[1] as number);
  close(mean, celsius(W / 2));
  assert.ok(sd > 0);
  // Half the frame wide, on a slope of a tenth of a degree a pixel.
  close(max - min, 0.1 * (W / 2));
  close((max + min) / 2, mean);
});

test('a thermoruler reads the mean along it', () => {
  const ruler = { id: 'r', x1: 0.25, y1: 0.5, x2: 0.75, y2: 0.5 } as ProfileLine;
  const lines = read(instrument('profileLines', 'ruler', ruler));
  assert.deepEqual(
    lines.map((l) => l[0]),
    ['T̄'],
  );
  close(lines[0][1] as number, celsius(W / 2));
});

test('a thermoprotractor reads the mean round each of its rings, each named by its radius', () => {
  const arc = { cx: 0.5, cy: 0.5, rx: 0.25, ry: 0.1875, start: 0, sweep: 360, rings: 3 };
  const lines = read(
    instrument('profileLines', 'protractor', { id: 'p', x1: 0.5, y1: 0.5, x2: 0.75, y2: 0.5, arc } as ProfileLine),
  );
  assert.equal(lines.length, 3);
  assert.equal(lines[0][0], 'T̄ 100%');
  // (A whole ring about the middle of a frame that warms evenly across: the middle's temperature.)
  for (const l of lines) close(l[1] as number, celsius(W / 2), 0.4);
});

test('a heat flow arrow reads its drop, its direction — toward the cold side — and its mean', () => {
  const flow = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.15 };
  const lines = read(
    instrument('profileLines', 'heatFlow', { id: 'h', x1: 0.3, y1: 0.5, x2: 0.7, y2: 0.5, flow } as ProfileLine),
  );
  assert.deepEqual(
    lines.map((l) => l[0]),
    ['ΔT', 'θ', 'T̄'],
  );
  assert.ok((lines[0][1] as number) > 2, 'the temperature falls across the region');
  close(lines[1][1] as number, 180, 2);
  close(lines[2][1] as number, celsius(W / 2), 0.4);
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
