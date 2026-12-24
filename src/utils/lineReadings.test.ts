import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ProfileLine, TemperatureUnit } from '../types';
import {
  K_MAX,
  K_MIN,
  conductedFlux,
  conductivityOf,
  fluxWaitsFor,
  isStraightRuler,
  lineReading,
  lineReadingChannels,
  lineReadingText,
  lineValueText,
  lineValues,
  readArc,
  showsOwnReading,
  withConductivity,
  withLineReading,
} from './lineReadings';

// What a profile line reads beyond its profile (lineReadings.ts), on a frame that warms from left to
// right: 20 °C at its left edge, a tenth of a degree a pixel.
const W = 160;
const H = 120;
const temps = new Float32Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) temps[y * W + x] = 20 + 0.1 * x;
const frame = { temps, width: W, height: H };
const NO_SCALE = { cmPerPx: null };
const SCALE = { cmPerPx: 0.1 };
const C = TemperatureUnit.celsius;
const F = TemperatureUnit.fahrenheit;

const ruler = { id: 'r', x1: 0.25, y1: 0.5, x2: 0.75, y2: 0.5 } as ProfileLine;
const folded = {
  ...ruler,
  id: 'f',
  path: {
    points: [
      { x: 0.25, y: 0.5 },
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.8 },
    ],
  },
} as unknown as ProfileLine;
// (A circle on the picture: 40 px of radius either way.)
const circle = { cx: 0.5, cy: 0.5, rx: 0.25, ry: (0.25 * W) / H, start: 0, sweep: 360, rings: 3 };
const protractor = { id: 'p', x1: 0.5, y1: 0.5, x2: 0.75, y2: 0.5, arc: circle } as ProfileLine;
const arrow = {
  id: 'h',
  x1: 0.3,
  y1: 0.5,
  x2: 0.7,
  y2: 0.5,
  flow: { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.15 },
} as ProfileLine;
const close = (a: number, b: number, by: number) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const keys = (line: ProfileLine) => lineReadingChannels(line).map((c) => c.key);

describe('the readings a line’s label can show', () => {
  test('a straight thermoruler’s two, a thermoprotractor’s six, a heat flow arrow’s five; a folded ruler’s none', () => {
    assert.deepEqual(keys(ruler), ['mean', 'grad']);
    assert.deepEqual(keys(protractor), ['mean', 'range', 'hot', 'cold', 'max', 'min']);
    assert.deepEqual(keys(arrow), ['drop', 'grad', 'dir', 'mean', 'q']);
    assert.deepEqual(keys(folded), []);
    assert.ok(isStraightRuler(ruler) && !isStraightRuler(folded) && !isStraightRuler(protractor));
  });

  test('with no pick it shows what it always showed, and that is kept as no pick at all', () => {
    assert.equal(lineReading(ruler), 'mean');
    assert.equal(lineReading(protractor), 'mean');
    assert.equal(lineReading(arrow), 'drop');
    assert.equal(lineReading(folded), null);
    for (const line of [ruler, protractor, arrow, folded]) assert.ok(showsOwnReading(line));

    const picked = withLineReading(ruler, 'grad');
    assert.equal(picked.primary, 'grad');
    assert.equal(lineReading(picked), 'grad');
    assert.ok(!showsOwnReading(picked));
    const back = withLineReading(picked, 'mean');
    assert.equal('primary' in back, false);
    assert.deepEqual(back, ruler);
  });

  test('a reading the line does not take is no pick', () => {
    assert.equal(withLineReading(ruler, 'hot'), ruler);
    assert.equal(withLineReading(folded, 'grad'), folded);
    // One kept from when it was another shape — a ruler's pick on what is an arrow now — reads as none.
    assert.equal(lineReading({ ...arrow, primary: 'range' }), 'drop');
    assert.ok(showsOwnReading({ ...arrow, primary: 'range' }));
  });
});

describe('what a heat flow arrow is made of', () => {
  test('a conductivity is held between the two ends of what a surface can be, and null takes it away', () => {
    assert.equal(withConductivity(arrow, 205).k, 205);
    assert.equal(withConductivity(arrow, 1e6).k, K_MAX);
    assert.equal(withConductivity(arrow, 0).k, K_MIN);
    const none = withConductivity({ ...arrow, k: 205 }, null);
    assert.equal('k' in none, false);
    assert.equal('k' in withConductivity({ ...arrow, k: 205 }, NaN), false);
    assert.equal(conductivityOf({ k: 205 }), 205);
    for (const k of [undefined, null, 0, -1, NaN]) assert.equal(conductivityOf({ k } as { k?: number }), null);
  });

  test('its flux needs both the material and a length scale, and says which is missing', () => {
    // 0.1 K a pixel at 0.1 cm a pixel is 100 K/m.
    close(conductedFlux(0.1, 200, SCALE), 20000, 1e-6);
    close(conductedFlux(-0.1, 200, SCALE), 20000, 1e-6);
    assert.ok(Number.isNaN(conductedFlux(0.1, null, SCALE)));
    assert.ok(Number.isNaN(conductedFlux(0.1, 200, NO_SCALE)));
    assert.match(fluxWaitsFor(null, SCALE)!, /made of/);
    assert.match(fluxWaitsFor(200, NO_SCALE)!, /length scale/);
    assert.equal(fluxWaitsFor(200, SCALE), null);
  });
});

describe('what each reads on one frame', () => {
  test('a thermoruler: the slope from A to B, with its sign', () => {
    close(lineValues(ruler, frame, NO_SCALE).grad, 0.1, 1e-3);
    close(lineValues({ ...ruler, x1: 0.75, x2: 0.25 }, frame, NO_SCALE).grad, -0.1, 1e-3);
    // Across the slope there is none; a folded ruler has no one slope; no frame, no reading.
    close(lineValues({ ...ruler, x1: 0.5, x2: 0.5, y1: 0.2, y2: 0.8 }, frame, NO_SCALE).grad, 0, 1e-3);
    assert.ok(Number.isNaN(lineValues(folded, frame, NO_SCALE).grad));
    assert.ok(Number.isNaN(lineValues(ruler, null, NO_SCALE).grad));
  });

  test('a thermoprotractor: hottest and coldest along its arc, and where each is from A', () => {
    const whole = readArc(frame, circle)!;
    // 40 px either side of the middle (28 °C): 24 °C at its left, 32 °C at its right — where the arc starts.
    close(whole.max, 32, 0.15);
    close(whole.min, 24, 0.15);
    close(whole.range, whole.max - whole.min, 1e-9);
    close(whole.hot, 0, 2);
    // …and the coldest half a turn on (the foot of a round arc on an even slope is as flat as its top).
    close(whole.cold, 180, 15);
    close(whole.hotAt.x, 0.75, 0.01);
    close(whole.coldAt.x, 0.25, 0.01);
    assert.deepEqual(Object.keys(lineValues(protractor, frame, NO_SCALE)), ['range', 'hot', 'cold', 'max', 'min']);
    // An arc that starts at the cold side: the hottest is half a turn along it (the top of a round arc on
    // an even slope is flat — a few pixels read alike — so to within some degrees).
    const from = readArc(frame, { ...circle, start: 180, sweep: 270 })!;
    close(from.hot, 180, 15);
    close(from.cold, 0, 2);
    close(from.max, 32, 0.15);
    assert.equal(readArc(null, circle), null);
    // Where the frame has no reading there is none to find.
    const blank = { temps: new Float32Array(W * H).fill(-273.15), width: W, height: H };
    assert.equal(readArc(blank, circle), null);
    assert.ok(Number.isNaN(lineValues(protractor, blank, NO_SCALE).range));
  });

  test('a heat flow arrow: its drop, how steep, which way — and the flux on a material with a scale', () => {
    const bare = lineValues(arrow, frame, SCALE);
    assert.ok(bare.drop > 5 && bare.drop < 7);
    close(bare.grad, 0.1, 0.005);
    close(bare.dir, 180, 1);
    close(bare.mean, 28, 0.2);
    assert.ok(Number.isNaN(bare.q));
    const made = { ...arrow, k: 200 } as ProfileLine;
    assert.ok(Number.isNaN(lineValues(made, frame, NO_SCALE).q));
    const q = lineValues(made, frame, SCALE).q;
    close(q, 200 * bare.grad * 1000, 1e-6);
    for (const v of Object.values(lineValues(made, null, SCALE))) assert.ok(Number.isNaN(v));
  });
});

describe('a reading as it is written', () => {
  const arcValues = { range: 3.21, hot: 134.6, cold: 311.2, max: 31.94, min: 24.04 };
  const flowValues = { drop: 1.23, grad: 0.0984, dir: 179.6, mean: 23.44, q: 19684.3 };

  test('a thermoprotractor’s, under their symbols', () => {
    assert.equal(lineReadingText(protractor, 'range', arcValues, NO_SCALE, C), 'ΔT 3.2 °C');
    // The two angles are named after the temperature each is the place of.
    assert.equal(lineReadingText(protractor, 'hot', arcValues, NO_SCALE, C), 'θ(Tmax) 135°');
    assert.equal(lineReadingText(protractor, 'cold', arcValues, NO_SCALE, C), 'θ(Tmin) 311°');
    assert.equal(lineReadingText(protractor, 'max', arcValues, NO_SCALE, C), 'Tmax 31.9 °C');
    assert.equal(lineReadingText(protractor, 'min', arcValues, NO_SCALE, C), 'Tmin 24.0 °C');
    // In Fahrenheit a temperature moves and a difference only scales.
    assert.equal(lineValueText(protractor, 'max', arcValues, NO_SCALE, F), '89.5 °F');
    assert.equal(lineValueText(protractor, 'range', arcValues, NO_SCALE, F), '5.8 °F');
  });

  test('a heat flow arrow’s: its drop as it always was, the rest under their symbols', () => {
    assert.equal(lineReadingText(arrow, 'drop', flowValues, NO_SCALE, C), 'Δ1.2°C');
    assert.equal(lineReadingText(arrow, 'dir', flowValues, NO_SCALE, C), 'θ 180°');
    assert.equal(lineReadingText(arrow, 'mean', flowValues, NO_SCALE, C), 'T̄ 23.4°C');
    assert.equal(lineReadingText(arrow, 'grad', flowValues, NO_SCALE, C), '|∇T| 0.098 °C/px');
    assert.equal(lineReadingText(arrow, 'grad', flowValues, SCALE, C), '|∇T| 0.984 °C/cm');
    assert.equal(lineReadingText(arrow, 'q', flowValues, SCALE, C), 'q 19684 W/m²');
    assert.equal(lineValueText(arrow, 'drop', flowValues, NO_SCALE, F), '2.2°F');
  });

  test('a thermoruler’s slope with its sign, by the pixel until the picture has a scale', () => {
    assert.equal(lineReadingText(ruler, 'grad', { grad: 0.1 }, NO_SCALE, C), 'dT/dx +0.100 °C/px');
    assert.equal(lineReadingText(ruler, 'grad', { grad: -0.1 }, SCALE, C), 'dT/dx -1.00 °C/cm');
    assert.equal(lineValueText(ruler, 'grad', { grad: 0.1 }, SCALE, F), '+1.80 °F/cm');
  });

  test('a dash where there is no reading, and nothing for a reading the line does not take', () => {
    assert.equal(lineReadingText(arrow, 'q', { q: NaN }, SCALE, C), 'q —');
    assert.equal(lineValueText(protractor, 'range', {}, NO_SCALE, C), '—');
    assert.equal(lineReadingText(ruler, 'hot', arcValues, NO_SCALE, C), '');
    assert.equal(lineValueText(folded, 'grad', { grad: 0.1 }, NO_SCALE, C), '—');
  });
});
