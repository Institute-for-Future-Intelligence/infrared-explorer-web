import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type SensorFrame,
  type SensorProfile,
  type VirtualSensor,
  sensorProfile,
} from '../../../measure/core/virtualSensors';
import { profileAt, profileMarks, profiledSensors } from './sensorProfiles';

const W = 120;
const H = 160;
const frame = (at: (x: number, y: number) => number): SensorFrame => {
  const temps = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) temps[y * W + x] = at(x + 0.5, y + 0.5);
  return { temps, width: W, height: H };
};
const sensor = (kind: VirtualSensor['kind'], x1: number, y1: number, x2: number, y2: number, more = {}) =>
  ({ id: kind, kind, x1, y1, x2, y2, ...more }) as VirtualSensor;
const close = (a: number, b: number, by: number, what = '') =>
  assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);
const slope = frame((x) => 20 + 0.5 * x);

test('T(r) takes the four line sensors and T(θ) the ring, each under its name on the frame', () => {
  const sensors = [
    sensor('spread', 0.2, 0.2, 0.4, 0.4),
    sensor('front', 0.1, 0.5, 0.9, 0.5),
    sensor('ring', 0.5, 0.5, 0.7, 0.5),
    { ...sensor('gradient', 0.1, 0.6, 0.9, 0.6), name: 'Rod' },
    sensor('edge', 0.1, 0.7, 0.9, 0.7),
    sensor('width', 0.1, 0.8, 0.9, 0.8),
    sensor('scale', 0.1, 0.9, 0.9, 0.9),
  ];
  assert.deepEqual(
    profiledSensors(sensors, 'ruler').map((p) => [p.sensor.kind, p.name]),
    [
      ['front', 'S2'],
      ['gradient', 'Rod'],
      ['edge', 'S5'],
      ['width', 'S6'],
    ],
  );
  assert.deepEqual(
    profiledSensors(sensors, 'arc').map((p) => [p.sensor.kind, p.name]),
    [['ring', 'S3']],
  );
});

test('a curve is read between its samples, and has nothing past its ends', () => {
  const profile: SensorProfile = {
    axis: 'px',
    x: [0, 2, 4],
    raw: [10, 20, 40],
    t: [10, 20, 40],
    span: 4,
    found: { kind: 'gradient', slope: NaN, intercept: NaN },
  };
  assert.deepEqual(profileAt(profile, [0, 1, 2, 3, 4]), [10, 15, 20, 30, 40]);
  assert.ok(profileAt(profile, [-1, 4.5, NaN]).every(Number.isNaN));
});

test('round a ring the last sample is joined to the first', () => {
  const profile: SensorProfile = {
    axis: 'deg',
    x: [0, 90, 180, 270],
    raw: [10, 20, 30, 20],
    t: [10, 20, 30, 20],
    span: 360,
    found: { kind: 'ring', hotAt: 180, hot: 30, coldAt: 0, cold: 10, mean: 20 },
  };
  assert.deepEqual(profileAt(profile, [0, 45, 270, 315, 360]), [10, 15, 20, 15, 10]);
});

test('a gradient ruler is marked with the line it fits, from A to B', () => {
  const profile = sensorProfile(sensor('gradient', 0.25, 0.5, 0.75, 0.5), slope)!;
  const { segments, dots } = profileMarks(profile);
  assert.equal(dots.length, 0);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].level, false);
  close(segments[0].x2 - segments[0].x1, 60, 1e-9, 'length');
  close(segments[0].y2 - segments[0].y1, 30, 0.1, 'rise');
});

test('a front is marked with its temperature and the point where the curve crosses it', () => {
  const marks = profileMarks(sensorProfile(sensor('front', 0.1, 0.5, 0.9, 0.5, { threshold: 55 }), slope)!);
  assert.deepEqual(
    marks.segments.map((s) => [s.y1, s.y2, s.level]),
    [[55, 55, true]],
  );
  assert.equal(marks.dots.length, 1);
  close(marks.dots[0].x, 70 - 12, 0.6, 'where');
  assert.equal(marks.dots[0].y, 55);
  // Never reached: the level alone. No temperature set: nothing.
  const cold = profileMarks(sensorProfile(sensor('front', 0.1, 0.5, 0.9, 0.5, { threshold: 5 }), slope)!);
  assert.deepEqual([cold.segments.length, cold.dots.length], [1, 0]);
  const unset = profileMarks(sensorProfile(sensor('front', 0.1, 0.5, 0.9, 0.5), slope)!);
  assert.deepEqual([unset.segments.length, unset.dots.length], [0, 0]);
});

test('an edge is marked with the level each side of it and the point between', () => {
  const step = frame((x) => (x < 72 ? 20 : 26));
  const marks = profileMarks(sensorProfile(sensor('edge', 0.1, 0.5, 0.9, 0.5), step)!);
  assert.equal(marks.segments.length, 2);
  close(marks.segments[0].y1, 20, 0.2, 'before');
  close(marks.segments[1].y1, 26, 0.2, 'after');
  assert.equal(marks.segments[0].x2, marks.segments[1].x1);
  assert.equal(marks.dots.length, 1);
  assert.ok(marks.dots[0].y > 20.5 && marks.dots[0].y < 25.5, 'on the slope');
  const flat = profileMarks(
    sensorProfile(
      sensor('edge', 0.1, 0.5, 0.9, 0.5),
      frame(() => 20),
    )!,
  );
  assert.deepEqual([flat.segments.length, flat.dots.length], [0, 0]);
});

test('a width is marked with its base, the bar at half height and its peak', () => {
  const spot = frame((x) => 20 + 10 * Math.exp(-((x - 60) ** 2) / (2 * 8 * 8)));
  const marks = profileMarks(sensorProfile(sensor('width', 0.05, 0.5, 0.95, 0.5), spot)!);
  const [base, bar] = marks.segments;
  assert.equal(base.level, true);
  close(base.y1, 20, 0.1, 'base');
  assert.equal(bar.level, false);
  close(bar.x2 - bar.x1, 2.355 * 8, 0.8, 'the bar is the width');
  close(bar.y1, 25, 0.2, 'at half height');
  assert.equal(marks.dots.length, 3);
  assert.equal(marks.dots[2].hollow, true);
  close(marks.dots[2].y, 30, 0.3, 'peak');
});

test('a ring is marked with its mean, its hottest point and — hollow — its coldest', () => {
  const top = frame((_, y) => 40 - 0.2 * y);
  const marks = profileMarks(sensorProfile(sensor('ring', 0.5, 0.5, 0.7, 0.5), top)!);
  assert.equal(marks.segments.length, 1);
  assert.deepEqual([marks.segments[0].x1, marks.segments[0].x2], [0, 360]);
  close(marks.dots[0].x, 90, 3, 'hottest');
  close(marks.dots[1].x, 270, 3, 'coldest');
  assert.equal(marks.dots[1].hollow, true);
  // All at one temperature: no coldest apart from the hottest.
  const flat = profileMarks(
    sensorProfile(
      sensor('ring', 0.5, 0.5, 0.7, 0.5),
      frame(() => 30),
    )!,
  );
  assert.equal(flat.dots.length, 1);
});
