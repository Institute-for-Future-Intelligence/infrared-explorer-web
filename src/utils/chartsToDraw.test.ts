import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExperimentGraphOption as G, ProfileLine } from '../types';
import { SENSOR_KINDS, SENSOR_SPECS } from '../measure/core/virtualSensors';
import { lineKind } from './lineProfile';
import { SENSORS_ON_PROFILE, chartBroughtBy, chartOf, chartsToDraw } from './chartsToDraw';

type Line = Pick<ProfileLine, 'arc' | 'flow' | 'path'>;
const ruler: Line = {};
const folded: Line = {
  path: {
    points: [
      { x: 0.2, y: 0.2 },
      { x: 0.5, y: 0.2 },
      { x: 0.5, y: 0.6 },
    ],
  },
} as unknown as Line;
const protractor: Line = { arc: { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2, start: 0, sweep: 180 } } as unknown as Line;
const arrow: Line = { flow: { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2 } } as unknown as Line;

const recording = { photoSet: false, visible: false };
const drawn = (
  frame: { thermometers?: number; profileLines?: Line[]; sensors?: { kind?: unknown }[] },
  kind = recording,
) =>
  [
    ...chartsToDraw(
      { thermometers: frame.thermometers ?? 0, profileLines: frame.profileLines ?? [], sensors: frame.sensors ?? [] },
      kind,
    ),
  ].sort((a, b) => a - b);

test('the lines of the test are the kinds they are meant to be', () => {
  // (lineProfile.ts reads a line's shape strictly: a shape with a field missing is a thermoruler.)
  assert.deepEqual([ruler, folded, protractor, arrow].map(lineKind), ['ruler', 'path', 'arc', 'flow']);
});

test('an empty frame: T(t) and N(T) on a recording, N(T) alone on a photo set', () => {
  assert.deepEqual(drawn({}), [G.time, G.histogram]);
  assert.deepEqual(drawn({}, { photoSet: true, visible: true }), [G.histogram]);
});

test('a thermometer brings T(x), T(y) and dT/dt — and Color and Hue only where the capture kept its pictures', () => {
  assert.deepEqual(drawn({ thermometers: 1 }), [G.time, G.spaceX, G.spaceY, G.histogram, G.rate]);
  assert.deepEqual(drawn({ thermometers: 2 }, { photoSet: false, visible: true }), [
    G.time,
    G.spaceX,
    G.spaceY,
    G.histogram,
    G.colorTemp,
    G.hueTemp,
    G.rate,
  ]);
  // Pictures without a thermometer: nothing to read a color under.
  assert.deepEqual(drawn({}, { photoSet: false, visible: true }), [G.time, G.histogram]);
});

test('T(r) is the thermorulers’ — straight or folded — and the line sensors’', () => {
  assert.ok(drawn({ profileLines: [ruler] }).includes(G.lineProfile));
  assert.ok(drawn({ profileLines: [folded] }).includes(G.lineProfile));
  for (const kind of ['gradient', 'front', 'edge', 'width'])
    assert.deepEqual(drawn({ sensors: [{ kind }] }), [G.time, G.lineProfile, G.histogram], kind);
  assert.ok(!drawn({ profileLines: [protractor, arrow] }).includes(G.lineProfile));
});

test('T(θ) is the thermoprotractors’ and the ring’s; T(ρ) the thermoprotractors’ alone', () => {
  assert.deepEqual(drawn({ profileLines: [protractor] }), [G.time, G.histogram, G.angleProfile, G.radialProfile]);
  assert.deepEqual(drawn({ sensors: [{ kind: 'ring' }] }), [G.time, G.histogram, G.angleProfile]);
});

test('a heat flow arrow, a sensor of a point or a region, and a kind nobody knows bring no chart', () => {
  assert.deepEqual(drawn({ profileLines: [arrow] }), [G.time, G.histogram]);
  assert.deepEqual(drawn({ sensors: [{ kind: 'delta' }, { kind: 'spread' }, { kind: 'someLaterKind' }, {}] }), [
    G.time,
    G.histogram,
  ]);
});

test('a photo set has no T(t); its Readings table is offered once anything is on the picture', () => {
  const photos = { photoSet: true, visible: false };
  assert.deepEqual(drawn({ thermometers: 1 }, photos), [G.spaceX, G.spaceY, G.histogram, G.sensorLog]);
  assert.deepEqual(drawn({ profileLines: [arrow] }, photos), [G.histogram, G.sensorLog]);
  assert.deepEqual(drawn({ sensors: [{ kind: 'delta' }] }, photos), [G.histogram, G.sensorLog]);
  // (No clock, so no dT/dt either.)
  assert.ok(!drawn({ thermometers: 3 }, photos).includes(G.rate));
  // Where there is a clock the readings are T(t): no Readings table.
  assert.ok(!drawn({ thermometers: 1 }).includes(G.sensorLog));
});

test('the sensors a profile chart draws are sensors of a line, and of a ring', () => {
  for (const kind of SENSORS_ON_PROFILE.ruler) assert.equal(SENSOR_SPECS[kind].geometry, 'line', kind);
  for (const kind of SENSORS_ON_PROFILE.arc) assert.equal(SENSOR_SPECS[kind].geometry, 'ring', kind);
});

test('the chart an instrument is put down for', () => {
  assert.equal(chartOf({ line: ruler }), G.lineProfile);
  assert.equal(chartOf({ line: folded }), G.lineProfile);
  assert.equal(chartOf({ line: protractor }), G.angleProfile);
  assert.equal(chartOf({ line: arrow }), null);
  const own = Object.fromEntries(SENSOR_KINDS.map((kind) => [kind, chartOf({ sensor: kind })]));
  for (const kind of SENSOR_KINDS)
    assert.equal(
      own[kind],
      SENSORS_ON_PROFILE.ruler.includes(kind)
        ? G.lineProfile
        : SENSORS_ON_PROFILE.arc.includes(kind)
          ? G.angleProfile
          : null,
      kind,
    );
});

test('the first instrument a chart draws brings the chart; a second one does not', () => {
  const nothing = { profileLines: [], sensors: [] };
  assert.equal(chartBroughtBy({ line: ruler }, nothing), G.lineProfile);
  assert.equal(chartBroughtBy({ sensor: 'front' }, nothing), G.lineProfile);
  assert.equal(chartBroughtBy({ line: protractor }, nothing), G.angleProfile);
  assert.equal(chartBroughtBy({ sensor: 'ring' }, nothing), G.angleProfile);
  // T(r) already had something to draw — a ruler, or a line sensor: it is as the user left it.
  assert.equal(chartBroughtBy({ line: ruler }, { profileLines: [ruler], sensors: [] }), null);
  assert.equal(chartBroughtBy({ line: ruler }, { profileLines: [], sensors: [{ kind: 'edge' }] }), null);
  assert.equal(chartBroughtBy({ sensor: 'gradient' }, { profileLines: [folded], sensors: [] }), null);
  assert.equal(chartBroughtBy({ sensor: 'ring' }, { profileLines: [protractor], sensors: [] }), null);
  // …and what another chart draws does not count: a first ruler beside a protractor still brings T(r).
  assert.equal(
    chartBroughtBy({ line: ruler }, { profileLines: [protractor, arrow], sensors: [{ kind: 'ring' }] }),
    G.lineProfile,
  );
  // An instrument with no chart of its own brings none.
  assert.equal(chartBroughtBy({ line: arrow }, nothing), null);
  assert.equal(chartBroughtBy({ sensor: 'delta' }, nothing), null);
});
