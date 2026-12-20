import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripAxisTitle, stripTick, stripTickScale, stripValueAxis } from './stripValueAxis';

const even = (ticks: number[]) => {
  const step = ticks[1] - ticks[0];
  for (let i = 2; i < ticks.length; i++) assert.ok(Math.abs(ticks[i] - ticks[i - 1] - step) < step * 1e-6, `${ticks}`);
  return step;
};
const written = (min: number, max: number, height: number) => {
  const axis = stripValueAxis(min, max, height)!;
  return axis.ticks.map(stripTick(axis));
};

test('a short strip takes as many ticks as have room, evenly spaced, and writes every one', () => {
  // The strip the user saw as "6, 2, 0": a difference between about −0.4 and 4.6 °C, some 50 px tall.
  const axis = stripValueAxis(-0.4, 4.6, 50)!;
  assert.deepEqual(axis.ticks, [0, 2, 4]);
  assert.equal(even(axis.ticks), 2);
  assert.ok(axis.domain[0] < -0.4 && axis.domain[1] > 4.6);
  assert.deepEqual(axis.ticks.map(stripTick(axis)), ['0', '2', '4']);
});

test('the same readings on a tall strip get a finer step — up to seven ticks', () => {
  assert.deepEqual(stripValueAxis(-0.4, 4.6, 120)!.ticks, [0, 2, 4]);
  assert.deepEqual(stripValueAxis(-0.4, 4.6, 140)!.ticks, [-1, 0, 1, 2, 3, 4, 5]);
  assert.deepEqual(stripValueAxis(-0.4, 4.6, 600)!.ticks, [-1, 0, 1, 2, 3, 4, 5]);
  assert.deepEqual(stripValueAxis(0, 100, 600)!.ticks, [0, 20, 40, 60, 80, 100]);
});

test('no step is too fine or too coarse: a rate in hundredths, an energy in thousands', () => {
  assert.deepEqual(written(-0.031, 0.012, 60), ['-0.02', '0.00']);
  assert.deepEqual(written(-0.031, 0.012, 200), ['-0.03', '-0.02', '-0.01', '0.00', '0.01']);
  assert.deepEqual(written(1200, 18800, 90), ['0', '5000', '10000', '15000', '20000']);
  assert.deepEqual(written(0.91, 0.97, 90), ['0.92', '0.94', '0.96']);
});

test('a step whose labels would not fit across the axis gives way to a coarser one', () => {
  // Seven ticks from −0.035 to −0.005 have room up a tall strip, but "-0.035" is cut off at its left.
  assert.deepEqual(written(-0.035, -0.006, 160), ['-0.03', '-0.02', '-0.01']);
  // Where no coarser step leaves two ticks, or writes them shorter, the fine one stays.
  const fine = written(-0.0352, -0.0348, 160);
  assert.ok(fine.length >= 2 && fine.every((t) => /^-0[.]03[0-9][0-9]$/.test(t)), `${fine}`);
  assert.deepEqual(written(120000, 180000, 160).length >= 2, true);
});

test('every axis has two ticks at least, evenly spaced, inside its domain, for any readings and height', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 4000; i++) {
    const size = Math.pow(10, Math.floor(random() * 9) - 4);
    const a = (random() - 0.5) * 2 * size;
    const b = a + random() * size * (random() < 0.2 ? 1e-3 : 1);
    const height = 30 + random() * 700;
    const axis = stripValueAxis(a, b, height)!;
    const { ticks, domain } = axis;
    const what = `${a} … ${b} @ ${height}: ${ticks}`;
    assert.ok(ticks.length >= 2 && ticks.length <= 7, what);
    const step = even(ticks);
    assert.ok(step > 0, what);
    assert.ok(ticks[0] >= domain[0] - step * 1e-6 && ticks[ticks.length - 1] <= domain[1] + step * 1e-6, what);
    assert.ok(domain[0] <= a && domain[1] >= b, what);
    // …with room for each: no more than the height holds (three is the least an axis is given).
    assert.ok(ticks.length <= Math.max(3, Math.floor(height / 22) + 1), what);
    // …and no two written alike.
    const texts = ticks.map(stripTick(axis));
    assert.equal(new Set(texts).size, texts.length, `${what} → ${texts}`);
  }
});

test('one value throughout stands in the middle of an axis of its own', () => {
  const flat = stripValueAxis(25, 25, 80)!;
  assert.ok(flat.domain[0] < 25 && flat.domain[1] > 25);
  assert.ok(flat.ticks.length >= 2);
  const zero = stripValueAxis(0, 0, 80)!;
  assert.deepEqual(zero.domain, [-1, 1]);
  assert.deepEqual(zero.ticks.map(stripTick(zero)), ['-1', '0', '1']);
});

test('no reading, no axis', () => {
  assert.equal(stripValueAxis(Infinity, -Infinity, 80), null);
  assert.equal(stripValueAxis(NaN, 1, 80), null);
  // (recharts then finds its own, and its ticks are written to four figures.)
  assert.equal(stripTick(null)(0.123456), '0.1235');
});

test('the axis says what it is of', () => {
  assert.equal(stripAxisTitle([{ label: 'ΔT', unit: '°C' }]), 'ΔT (°C)');
  assert.equal(stripAxisTitle([{ label: 'dT/dt', unit: '°C/s' }]), 'dT/dt (°C/s)');
  // Several readings of one unit in a strip: the unit; each curve is named in the row's heading.
  assert.equal(
    stripAxisTitle([
      { label: 'ΔT B', unit: '°F' },
      { label: 'ΔT C', unit: '°F' },
    ]),
    '°F',
  );
  assert.equal(stripAxisTitle([{ label: 'ε', unit: '' }]), 'ε');
  assert.equal(stripAxisTitle([]), '');
});

test('labels too long for the axis are written smaller, and never by much', () => {
  // A short strip of thousandths: three ticks, and no coarser step to write them shorter.
  const short = stripValueAxis(-0.0062, 0.0055, 60)!;
  assert.ok(short.ticks.map(stripTick(short)).some((t) => t.length > 5));
  const scale = stripTickScale(short, 40);
  assert.ok(scale < 1 && scale >= 0.66, String(scale));
  // Labels with room are left as they are.
  assert.equal(stripTickScale(stripValueAxis(18, 24, 300), 40), 1);
  assert.equal(stripTickScale(null, 40), 1);
});
