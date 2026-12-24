import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ExperimentGraphOption as G, MeasuringAreaType, ProfileLine, Thermometer } from '../types';
import type { VirtualSensor } from '../measure/core/virtualSensors';
import { chartsShown } from './chartsToDraw';
import { FrameInstruments, kindsOn, readingChartKey, readingCharts, shownMembers } from './readingCharts';

// The readings that are charts of their own (readingCharts.ts): which there are for what is on the frame,
// and whose curves each draws.

const point = { id: 't1', x: 0.5, y: 0.5 } as Thermometer;
const over = {
  id: 't2',
  x: 0.5,
  y: 0.5,
  name: 'Mug',
  measuringAreaType: MeasuringAreaType.Rectangle,
  measuringAreaWidth: 0.2,
  measuringAreaHeight: 0.2,
} as Thermometer;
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
const protractor = {
  id: 'p',
  x1: 0.5,
  y1: 0.5,
  x2: 0.75,
  y2: 0.5,
  arc: { cx: 0.5, cy: 0.5, rx: 0.25, ry: 0.3, start: 0, sweep: 360, rings: 3 },
} as ProfileLine;
const arrow = {
  id: 'h',
  x1: 0.3,
  y1: 0.5,
  x2: 0.7,
  y2: 0.5,
  flow: { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.15 },
} as ProfileLine;
const sensor = (id: string, kind: VirtualSensor['kind'], more: Partial<VirtualSensor> = {}): VirtualSensor => ({
  id,
  kind,
  x1: 0.2,
  y1: 0.2,
  x2: 0.6,
  y2: 0.6,
  ...more,
});

const on = (frame: Partial<FrameInstruments>, hasScale = false) =>
  readingCharts({ thermometers: [], profileLines: [], sensors: [], ...frame }, hasScale);
const keys = (frame: Partial<FrameInstruments>, hasScale = false) => on(frame, hasScale).map((c) => c.key);
const members = (frame: Partial<FrameInstruments>, key: string, hasScale = false) =>
  (on(frame, hasScale).find((c) => c.key === key)?.members ?? []).map((m) => `${m.name} ${m.symbol}`);

describe('which charts there are', () => {
  test('none for an empty frame, nor for what reads temperatures alone', () => {
    assert.deepEqual(keys({}), []);
    // A thermometer at a point reads its temperature and how fast it changes: T(t)'s and the dT/dt chart's.
    assert.deepEqual(keys({ thermometers: [point] }), []);
    // A folded thermoruler has no one slope.
    assert.deepEqual(keys({ profileLines: [folded] }), []);
  });

  test('a thermometer over an area: σ and ΔT₉₀ — its extremes and its median are T(t)’s, its rate dT/dt’s', () => {
    assert.deepEqual(keys({ thermometers: [point, over] }), ['σ|dtemp', 'ΔT₉₀|dtemp']);
    assert.deepEqual(members({ thermometers: [point, over] }, 'σ|dtemp'), ['Mug σ']);
  });

  test('the lines: a ruler’s slope, a protractor’s difference and its two angles, an arrow’s four', () => {
    assert.deepEqual(keys({ profileLines: [ruler] }), ['dT/dx|grad']);
    // A protractor's two angles — of its hottest point and of its coldest — are one chart, kept under the
    // key it always had; what it is called says both.
    assert.deepEqual(keys({ profileLines: [protractor] }), ['ΔT|dtemp', 'θ|angle|hottest point']);
    const angles = on({ profileLines: [protractor] }).find((c) => c.key === 'θ|angle|hottest point')!;
    assert.deepEqual(
      angles.members.map((m) => [m.symbol, m.nth]),
      [
        ['θ(Tmax)', 0],
        ['θ(Tmin)', 1],
      ],
    );
    assert.equal(angles.label, 'θ');
    assert.equal(angles.sub, 'hottest, coldest');
    assert.equal(angles.name, 'Hottest and coldest directions');
    assert.deepEqual(keys({ profileLines: [arrow] }), ['ΔT|dtemp', 'θ|angle|heat flow', '|∇T||grad']);
  });

  test('an arrow’s flux is a chart only on a material, with a length scale on the picture', () => {
    const made = { ...arrow, k: 200 } as ProfileLine;
    const Q = readingChartKey('q', 'flux');
    assert.ok(!keys({ profileLines: [arrow] }, true).includes(Q));
    assert.ok(!keys({ profileLines: [made] }, false).includes(Q));
    assert.ok(keys({ profileLines: [made] }, true).includes(Q));
  });

  test('the chips stand in the order thermometers, sensors, lines', () => {
    assert.deepEqual(
      keys({ thermometers: [over], sensors: [sensor('i', 'isoArea')], profileLines: [ruler] }).map(
        (k) => k.split('|')[0],
      ),
      ['σ', 'ΔT₉₀', 'A', 'dT/dx'],
    );
  });
});

describe('a reading written in two units is one chart', () => {
  const A = readingChartKey('A', 'percent');
  const drawn = (sensors: VirtualSensor[]) => {
    const charts = on({ sensors }).filter((c) => c.label === 'A');
    assert.deepEqual(
      charts.map((c) => c.key),
      [A],
    );
    return { quantity: charts[0].quantity, curves: charts[0].members.map((m) => m.id) };
  };

  test('an isotherm’s area is drawn in the unit its label shows, under one key', () => {
    assert.deepEqual(drawn([sensor('i', 'isoArea')]), { quantity: 'percent', curves: ['i:frac'] });
    assert.deepEqual(drawn([sensor('i', 'isoArea', { primary: 'area' })]), { quantity: 'area', curves: ['i:area'] });
    // What it logs does not say which: the label does.
    assert.deepEqual(drawn([sensor('i', 'isoArea', { log: ['frac', 'area'], primary: 'frac' })]), {
      quantity: 'percent',
      curves: ['i:frac'],
    });
  });

  test('several of them share the chart: in the unit they all show, else as shares', () => {
    const area = { primary: 'area' };
    assert.deepEqual(drawn([sensor('i', 'isoArea', area), sensor('j', 'isoArea', area)]), {
      quantity: 'area',
      curves: ['i:area', 'j:area'],
    });
    assert.deepEqual(drawn([sensor('i', 'isoArea', area), sensor('j', 'isoArea')]), {
      quantity: 'percent',
      curves: ['i:frac', 'j:frac'],
    });
  });
});

describe('one chart for a reading, whoever takes it', () => {
  test('every difference between two places is the one ΔT chart, each curve under its own symbol', () => {
    const frame = {
      sensors: [sensor('d', 'delta', { more: [{ x: 0.3, y: 0.3 }] }), sensor('g', 'ring', { name: 'Ring' })],
      profileLines: [protractor, arrow],
    };
    const chart = on(frame).find((c) => c.key === 'ΔT|dtemp')!;
    assert.equal(chart.name, 'Temperature difference');
    assert.deepEqual(
      chart.members.map((m) => [m.name, m.symbol, m.kind, m.nth]),
      [
        ['S1', 'B−A', 'delta', 0],
        ['S1', 'C−A', 'delta', 1],
        ['Ring', 'ΔT', 'ring', 0],
        ['P1', 'ΔT', 'protractor', 0],
        ['H2', 'ΔT', 'heatFlow', 0],
      ],
    );
    // No two columns of one chart share an id.
    for (const c of on(frame)) assert.equal(new Set(c.members.map((m) => m.id)).size, c.members.length, c.key);
    // …but a thermometer's σ and ΔT₉₀ are of one place: each its own chart.
    assert.ok(!members({ thermometers: [over], ...frame }, 'ΔT|dtemp').some((m) => m.startsWith('Mug')));
  });

  test('an angle is two readings — which way heat flows, where the hottest point is — and two charts', () => {
    const frame = { sensors: [sensor('g', 'ring'), sensor('x', 'flux')], profileLines: [protractor, arrow] };
    assert.deepEqual(members(frame, 'θ|angle|hottest point'), ['S1 θ', 'P1 θ(Tmax)', 'P1 θ(Tmin)']);
    assert.deepEqual(members(frame, 'θ|angle|heat flow'), ['S2 θ', 'H2 θ']);
    assert.deepEqual(members(frame, '|∇T||grad'), ['S2 |∇T|', 'H2 |∇T|']);
  });

  test('an edge sensor draws on the front sensor’s charts, as a front sensor', () => {
    const frame = { sensors: [sensor('f', 'front'), sensor('e', 'edge')] };
    const x = on(frame).find((c) => c.key === 'x|len')!;
    assert.deepEqual(
      x.members.map((m) => [m.name, m.kind]),
      [
        ['S1', 'front'],
        ['S2', 'front'],
      ],
    );
    assert.deepEqual(kindsOn(x), ['front']);
  });

  test('a curve says where its numbers come from', () => {
    const [sigma] = on({ thermometers: [over] });
    const of = sigma.members[0];
    assert.deepEqual([of.store, of.owner, of.source.of, of.source.channel.key], ['thermometers', 't2', 'sensor', 'sd']);
    const [slope] = on({ profileLines: [ruler] });
    assert.deepEqual(
      [slope.members[0].store, slope.members[0].owner, slope.members[0].source.of],
      ['profileLines', 'r', 'line'],
    );
  });
});

describe('the kinds a chart’s Show menu lists', () => {
  const frame = {
    sensors: [sensor('d', 'delta'), sensor('g', 'ring')],
    profileLines: [protractor, arrow],
  };
  const chart = on(frame).find((c) => c.key === 'ΔT|dtemp')!;

  test('each kind on it once, in the order they first stand', () => {
    assert.deepEqual(kindsOn(chart), ['delta', 'ring', 'protractor', 'heatFlow']);
  });

  test('an unticked kind is left out of this chart alone', () => {
    assert.equal(shownMembers(chart, undefined), chart.members);
    assert.equal(shownMembers(chart, []), chart.members);
    const hidden = [
      { chart: chart.key, kind: 'ring' },
      { chart: 'θ|angle|hottest point', kind: 'protractor' },
    ];
    assert.deepEqual(
      shownMembers(chart, hidden).map((m) => m.kind),
      ['delta', 'protractor', 'heatFlow'],
    );
  });
});

describe('what an experiment shows of its charts', () => {
  const recording = { photoSet: false, visible: false };
  const frame: FrameInstruments = { thermometers: [over], profileLines: [ruler], sensors: [] };

  test('a graph option that is on is shown only while it has something to draw', () => {
    const exp = { graphsOptions: [G.isotherm, G.time, G.angleProfile, G.lineProfile, G.spaceX] };
    const shown = chartsShown(frame, exp, recording, false);
    // (The overlays are not charts of the grid; T(θ) has no protractor.)
    assert.deepEqual(shown.options, [G.time, G.lineProfile, G.spaceX]);
    assert.ok(shown.toDraw.has(G.rate) && !shown.toDraw.has(G.angleProfile));
    const bare = chartsShown({ thermometers: [], profileLines: [], sensors: [] }, exp, recording, false);
    assert.deepEqual(bare.options, [G.time]);
  });

  test('a reading chart that is on is shown while an instrument takes its reading, in the order turned on', () => {
    const exp = { chartSettings: { readings: ['dT/dx|grad', 'q|flux', 'σ|dtemp'] } };
    const shown = chartsShown(frame, exp, recording, false);
    assert.deepEqual(
      shown.readingCharts.map((c) => c.key),
      ['σ|dtemp', 'ΔT₉₀|dtemp', 'dT/dx|grad'],
    );
    assert.deepEqual(
      shown.readings.map((c) => c.key),
      ['dT/dx|grad', 'σ|dtemp'],
    );
    // With the ruler gone its chart is neither offered nor shown; the key stays on for the next ruler.
    const without = chartsShown({ ...frame, profileLines: [] }, exp, recording, false);
    assert.deepEqual(
      without.readings.map((c) => c.key),
      ['σ|dtemp'],
    );
  });

  test('a photo set has no clock: no reading against time', () => {
    const exp = { chartSettings: { readings: ['σ|dtemp'] } };
    const shown = chartsShown(frame, exp, { photoSet: true, visible: false }, false);
    assert.deepEqual([shown.readingCharts, shown.readings], [[], []]);
  });
});
