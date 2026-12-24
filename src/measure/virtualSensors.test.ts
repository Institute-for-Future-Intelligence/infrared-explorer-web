import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PROBES,
  RETIRED_SENSOR_KINDS,
  SENSOR_KINDS,
  SENSOR_SPECS,
  addSensorProbe,
  dragSensorProbe,
  holeSensorProbe,
  placedAs,
  removeSensorProbe,
  resizeSensorProbe,
  resizeSensorRing,
  ringRadii,
  shapeSensorRing,
  sensorChannels,
  sensorProbes,
  shapeSensorProbe,
  formatSensorValue,
  shownValue,
  SensorFrame,
  VirtualSensor,
  cleanSensor,
  cleanSensors,
  defaultThreshold,
  dragSensorPoint,
  isSensorKind,
  loggedChannels,
  moveSensor,
  newSensorPoints,
  readSensor,
  scaleOf,
  sensorProfile,
  sensorSeries,
  unknownSensors,
} from './core/virtualSensors';
import { regionAverageCelsius } from './core/regionSample';

// A frame of the recording's size whose temperature is a function of the pixel's centre.
const W = 120;
const H = 160;
const frame = (at: (x: number, y: number) => number): SensorFrame => {
  const temps = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) temps[y * W + x] = at(x + 0.5, y + 0.5);
  return { temps, width: W, height: H };
};
const sensor = (kind: VirtualSensor['kind'], x1: number, y1: number, x2: number, y2: number, more = {}) =>
  ({ id: kind, kind, x1, y1, x2, y2, ...more }) as VirtualSensor;
// A thermometer as the arithmetic reads it: at a point, or over a measuring area about it.
const thermometer = (x: number, y: number, area?: { shape: 'rect' | 'ellipse'; w: number; h: number }) =>
  sensor('thermometer', x, y, x, y, area ? { areaA: area } : {});
const close = (actual: number, expected: number, tolerance: number, what = '') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} is not within ${tolerance} of ${expected}`);

describe('the catalog', () => {
  test('the common values of a parameter are ones it takes, and no two the same: a value names its material', () => {
    let lists = 0;
    for (const kind of SENSOR_KINDS) {
      for (const param of SENSOR_SPECS[kind].params) {
        if (!param.presets) continue;
        lists++;
        const values = param.presets.options.map((o) => o.value);
        assert.equal(new Set(values).size, values.length, `${kind}.${param.key}`);
        for (const v of values) assert.ok(v >= param.min && v <= param.max, `${kind}.${param.key} ${v}`);
      }
    }
    // The two that read a heat flux take a conductivity, by its material.
    assert.equal(lists, 2);
  });

  test('lists every kind once, each with a first channel to show — but the scale bar, which reads nothing', () => {
    // (The thermometer is read here as a kind of its own, and is not a sensor a list keeps: below.)
    assert.deepEqual(
      [...SENSOR_KINDS].sort(),
      Object.keys(SENSOR_SPECS)
        .filter((kind) => kind !== 'thermometer')
        .sort(),
    );
    for (const kind of SENSOR_KINDS) {
      const spec = SENSOR_SPECS[kind];
      assert.equal(spec.kind, kind);
      assert.equal(spec.channels.length > 0, kind !== 'scale', kind);
      // What one frame cannot give must say so: nothing else may be missing from a frame's reading.
      const read = readSensor(
        sensor(kind, 0.3, 0.3, 0.6, 0.6, { threshold: 25 }),
        frame((x) => 20 + x / 10),
      );
      for (const c of spec.channels) assert.equal(c.key in read.values, !c.time, `${kind}.${c.key}`);
    }
  });

  test('logs its first channel unless others are picked', () => {
    const s = sensor('hotSpot', 0.2, 0.2, 0.4, 0.4);
    assert.deepEqual(
      loggedChannels(s).map((c) => c.key),
      ['T'],
    );
    assert.deepEqual(
      loggedChannels({ ...s, log: ['x', 'y', 'nonsense'] }).map((c) => c.key),
      ['x', 'y'],
    );
  });

  test('a thermometer is read as a kind, and is not a sensor a list keeps; nor are the two it took in', () => {
    assert.equal(SENSOR_KINDS.includes('thermometer'), false);
    assert.equal(isSensorKind('thermometer'), false);
    assert.deepEqual(RETIRED_SENSOR_KINDS, ['rate', 'area']);
    const stored = [
      { id: 'a', kind: 'thermometer', x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.5 },
      { id: 'b', kind: 'rate', x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.5 },
      { id: 'c', kind: 'area', x1: 0.2, y1: 0.2, x2: 0.4, y2: 0.4 },
      { id: 'd', kind: 'hotSpot', x1: 0.2, y1: 0.2, x2: 0.4, y2: 0.4 },
      { id: 'e', kind: 'of a later version', x1: 0, y1: 0, x2: 1, y2: 1 },
    ];
    assert.deepEqual(
      cleanSensors(stored).map((s) => s.id),
      ['d'],
    );
    // What a later version wrote is kept as it came; a rate or an area sensor is not — it is a thermometer
    // now, and whoever reads the list makes it one (instruments.ts retiredSensors).
    assert.deepEqual(
      unknownSensors(stored).map((s) => (s as { id: string }).id),
      ['a', 'e'],
    );
  });

  test('a thermometer reads its temperature and its rate at a point, and five more over an area', () => {
    const keys = (s: VirtualSensor) => sensorChannels(s).map((c) => c.key);
    assert.deepEqual(keys(thermometer(0.5, 0.5)), ['T', 'rate']);
    assert.deepEqual(keys(thermometer(0.5, 0.5, { shape: 'rect', w: 0.2, h: 0.2 })), [
      'T',
      'sd',
      'max',
      'min',
      'rate',
      'median',
      'spread',
    ]);
    // One frame gives all of them but the rate.
    const read = readSensor(
      thermometer(0.5, 0.5, { shape: 'ellipse', w: 0.2, h: 0.2 }),
      frame((x) => 20 + x / 10),
    );
    assert.deepEqual(Object.keys(read.values).sort(), ['T', 'max', 'median', 'min', 'sd', 'spread']);
    assert.deepEqual(
      Object.keys(
        readSensor(
          thermometer(0.5, 0.5),
          frame(() => 20),
        ).values,
      ),
      ['T'],
    );
  });
});

describe('a sensor as a document', () => {
  test('keeps what it was given and nothing else', () => {
    const raw = {
      id: 'a',
      kind: 'loss',
      x1: 0.1,
      y1: 0.2,
      x2: 0.3,
      y2: 0.4,
      name: ' S2 ',
      colorIndex: 3,
      ellipse: true,
      emissivity: 0.8,
      h: undefined,
      stray: 'x',
      log: ['P', 'bogus'],
    };
    assert.deepEqual(cleanSensor(raw), {
      id: 'a',
      kind: 'loss',
      x1: 0.1,
      y1: 0.2,
      x2: 0.3,
      y2: 0.4,
      name: 'S2',
      colorIndex: 3,
      ellipse: true,
      emissivity: 0.8,
      log: ['P'],
    });
  });

  test('is not one without an id, a known kind and four numbers', () => {
    assert.equal(cleanSensor(null), null);
    assert.equal(cleanSensor({ id: 'a', kind: 'nope', x1: 0, y1: 0, x2: 1, y2: 1 }), null);
    assert.equal(cleanSensor({ id: 'a', kind: 'delta', x1: 0, y1: 0, x2: 1 }), null);
    assert.equal(cleanSensors('x').length, 0);
    assert.equal(cleanSensors([sensor('delta', 0, 0, 1, 1), sensor('delta', 0, 0, 1, 1), {}]).length, 1);
  });
});

describe('placing and dragging', () => {
  test('a new ring is a circle and a new box a square on the picture, inside it', () => {
    const ring = newSensorPoints('flux', 10, 10, 300, 400);
    close((ring.x2 - ring.x1) * 300, 30, 1e-9, 'radius');
    assert.ok(ring.x1 * 300 >= 30 && ring.y1 * 400 >= 30);
    const box = newSensorPoints('spread', 150, 200, 300, 400);
    close((box.x2 - box.x1) * 300, (box.y2 - box.y1) * 400, 1e-9, 'side');
  });

  test('a move stops at the edge of the picture', () => {
    const moved = moveSensor(sensor('delta', 0.2, 0.5, 0.8, 0.5), 0.5, -0.9);
    close(moved.x2, 1, 1e-9);
    close(moved.x1, 0.4, 1e-9);
    close(moved.y1, 0, 1e-9);
  });

  test('a line cannot be dragged shorter than its minimum, nor a ring past the edge', () => {
    const line = dragSensorPoint(sensor('gradient', 0.5, 0.5, 0.8, 0.5), 2, 0.51, 0.5, 300, 400, 30);
    close((line.x2 - line.x1) * 300, 30, 1e-6, 'length');
    const ring = dragSensorPoint(sensor('ring', 0.2, 0.5, 0.3, 0.5), 2, 0.9, 0.5, 300, 400, 12);
    close((ring.x2 - ring.x1) * 300, 60, 1e-6, 'radius'); // the left edge is 60 px from the centre
    const carried = dragSensorPoint(sensor('ring', 0.2, 0.5, 0.3, 0.5), 1, 0.5, 0.6, 300, 400, 12);
    close(carried.x2 - carried.x1, 0.1, 1e-9, 'radius kept');
  });

  test('a ring is sized by a corner of the box about it, each way on its own, about its centre', () => {
    // Centre (150, 200) of a 300 × 400 view, a circle of radius 30, its rim point straight up.
    const ring = sensor('ring', 0.5, 0.5, 0.5, 0.5 - 30 / 400);
    const radii = (s: VirtualSensor) => ringRadii(s, 300, 400);
    close(radii(ring).rx, 30, 1e-9, 'a circle one way');
    close(radii(ring).ry, 30, 1e-9, 'and the other');
    // The lower right corner taken 80 px right of the centre and 40 below it: an ellipse of those radii.
    const out = resizeSensorRing(ring, 1, 1, 230 / 300, 240 / 400, 300, 400, 16);
    assert.equal(out.ellipse, true);
    close(radii(out).rx, 80, 1e-9, 'rx');
    close(radii(out).ry, 40, 1e-9, 'ry');
    assert.deepEqual([out.x1, out.y1], [0.5, 0.5], 'the centre stays');
    // Whichever corner: the upper left one gives the same ring.
    const mirrored = radii(resizeSensorRing(ring, -1, -1, 70 / 300, 160 / 400, 300, 400, 16));
    close(mirrored.rx, 80, 1e-9, 'rx by the other corner');
    close(mirrored.ry, 40, 1e-9, 'ry by the other corner');
    // Nearly a circle is one, where a snap is asked for — and not where none is.
    const snapped = radii(resizeSensorRing(ring, 1, 1, 200 / 300, 246 / 400, 300, 400, 16, 5));
    close(snapped.rx, 48, 1e-9, 'snapped rx');
    close(snapped.ry, 48, 1e-9, 'snapped ry');
    close(radii(resizeSensorRing(ring, 1, 1, 200 / 300, 246 / 400, 300, 400, 16)).ry, 46, 1e-9, 'not snapped');
    // Past the centre it stops at its least, and it never passes the picture's edge either way.
    const least = radii(resizeSensorRing(ring, 1, 1, 0.2, 0.2, 300, 400, 16));
    close(least.rx, 16, 1e-9, 'least rx');
    close(least.ry, 16, 1e-9, 'least ry');
    const most = radii(resizeSensorRing(ring, 1, 1, 1, 1, 300, 400, 16));
    close(most.rx, 150, 1e-9, 'to the side edge');
    close(most.ry, 200, 1e-9, 'to the lower edge');
    // A drag hands the shape on with the place; a region's shape is not the drag's to change.
    assert.equal(placedAs(ring, out).ellipse, true);
    assert.equal(placedAs(out, ring).ellipse, undefined);
    const region = sensor('spread', 0.2, 0.2, 0.6, 0.6, { ellipse: true });
    assert.equal(placedAs(region, sensor('spread', 0.3, 0.3, 0.7, 0.7)).ellipse, true);
  });

  test('a heat flux disc stays a circle under the same handles, sized from the far corner of its box', () => {
    // Centre (150, 200) of a 300 × 400 view, radius 30: its box runs from (120, 170) to (180, 230).
    const disc = sensor('flux', 0.5, 0.5, 0.5, 0.5 - 30 / 400);
    const radius = (s: VirtualSensor) => Math.hypot((s.x2 - s.x1) * 300, (s.y2 - s.y1) * 400);
    // The upper left corner taken to (90, 180) — off the corner's own diagonal: the pointer's part along it.
    // The lower right corner stays, so the square is 70 across and the centre has moved up and left.
    const out = resizeSensorRing(disc, -1, -1, 90 / 300, 180 / 400, 300, 400, 16, 5);
    close(radius(out), 35, 1e-9, 'radius');
    close(out.x1 * 300 + radius(out), 180, 1e-9, 'the far corner stays, across');
    close(out.y1 * 400 + radius(out), 230, 1e-9, 'and down');
    assert.equal(out.ellipse, undefined);
    close(out.x2, out.x1, 1e-12, 'the rim point keeps its direction');
    assert.ok(out.y2 < out.y1);
    assert.deepEqual(ringRadii(out, 300, 400), { rx: radius(out), ry: radius(out) });
    // Past the far corner it stops at its least; and it stops where its box meets the picture's edge.
    const least = resizeSensorRing(disc, 1, 1, 0.2, 0.2, 300, 400, 16);
    close(radius(least), 16, 1e-9, 'least');
    close(least.x1 * 300 - 16, 120, 1e-9, 'still from the far corner');
    const most = resizeSensorRing(disc, 1, 1, 1, 1, 300, 400, 16);
    close(radius(most), 90, 1e-9, 'edge'); // from x = 120 to the right edge, 180 across
    close(most.x1 * 300 + 90, 300, 1e-9, 'against the right edge');
  });

  test('a heat flux sensor may be a rectangle, sized each way on its own', () => {
    // Centre (150, 200) of a 300 × 400 view, a disc of radius 30, its rim point straight up.
    const disc = sensor('flux', 0.5, 0.5, 0.5, 0.5 - 30 / 400);
    const radii = (s: VirtualSensor) => ringRadii(s, 300, 400);
    // Made a rectangle: the square about the disc, its centre where it was.
    const square = shapeSensorRing(disc, 'rect', 300, 400);
    assert.equal(square.rect, true);
    assert.deepEqual([square.x1, square.y1], [0.5, 0.5]);
    close(radii(square).rx, 30, 1e-9, 'half its width');
    close(radii(square).ry, 30, 1e-9, 'half its height');
    assert.equal(shapeSensorRing(square, 'rect', 300, 400), square, 'already one');
    // A corner sizes it both ways, from the corner opposite, which stays — here the upper left one, at
    // (120, 170) — and it never snaps to a square, nor becomes an ellipse. Its height stops at its least.
    const wide = resizeSensorRing(square, 1, 1, 250 / 300, 180 / 400, 300, 400, 12, 5);
    assert.equal(wide.rect, true);
    assert.equal(wide.ellipse, undefined);
    close(radii(wide).rx, 65, 1e-9, 'rx');
    close(radii(wide).ry, 12, 1e-9, 'ry');
    close(wide.x1 * 300 - 65, 120, 1e-9, 'the far corner stays, across');
    close(wide.y1 * 400 - 12, 170, 1e-9, 'and down');
    // A side sizes it one way, from the side opposite: the upper side taken up to y = 150, the lower stays.
    const taller = resizeSensorRing(wide, 0, -1, 0.9, 150 / 400, 300, 400, 12);
    close(radii(taller).rx, 65, 1e-9, 'a side leaves the other way alone');
    close(taller.x1, wide.x1, 1e-12, 'and the centre that way');
    close(radii(taller).ry, 22, 1e-9, 'ry by its upper side');
    close(taller.y1 * 400 + 22, 194, 1e-9, 'the lower side stays');
    // Dragged out of the picture, it stops at the edges — from the corner that stays, (250, 170).
    const most = resizeSensorRing(wide, -1, 1, -1, 2, 300, 400, 12);
    close(radii(most).rx, 125, 1e-9, 'to the left edge');
    close(radii(most).ry, 115, 1e-9, 'to the lower edge');
    close(most.x1 * 300 + 125, 250, 1e-9, 'the far corner stays');
    // A drag hands the shape on with the place, and a document keeps it — on a kind that may be one.
    assert.equal(placedAs(disc, wide).rect, true);
    assert.equal(placedAs(wide, disc).rect, undefined);
    assert.equal(cleanSensor(wide)?.rect, true);
    assert.equal(cleanSensor({ ...sensor('ring', 0.5, 0.5, 0.6, 0.6), rect: true })?.rect, undefined);
    // Its small arrows are drawn unless it says not: only that is kept, and only on the kind that has them.
    assert.equal(cleanSensor({ ...disc, field: false })?.field, false);
    assert.equal('field' in cleanSensor({ ...disc, field: true })!, false);
    assert.equal('field' in cleanSensor({ ...sensor('ring', 0.5, 0.5, 0.6, 0.6), field: false })!, false);
    // And so is its large one — which reads the same whether it is drawn or not.
    assert.equal(cleanSensor({ ...disc, needle: false })?.needle, false);
    assert.equal('needle' in cleanSensor({ ...disc, needle: true })!, false);
    assert.equal('needle' in cleanSensor({ ...sensor('ring', 0.5, 0.5, 0.6, 0.6), needle: false })!, false);
    const slanted = frame((x, y) => 20 + 0.5 * x + 0.25 * y);
    assert.deepEqual(readSensor({ ...disc, needle: false, field: false }, slanted), readSensor(disc, slanted));
    // Never both off: a document that says so keeps its needle.
    const neither = cleanSensor({ ...disc, needle: false, field: false })!;
    assert.equal('needle' in neither, false);
    assert.equal(neither.field, false);
    assert.equal(shapeSensorRing(sensor('ring', 0.5, 0.5, 0.6, 0.5), 'rect', 300, 400).rect, undefined);
    // A circle again: the largest the rectangle holds.
    const round = shapeSensorRing(wide, 'circle', 300, 400);
    assert.equal(round.rect, undefined);
    close(radii(round).rx, 12, 1e-9, 'its radius');
    assert.equal(radii(round).rx, radii(round).ry);
    // Against the picture's right edge the corner goes to the side that has the room.
    const edge = shapeSensorRing(sensor('flux', 0.95, 0.5, 0.85, 0.5), 'rect', 300, 400);
    assert.ok(edge.x2 >= 0 && edge.x2 <= 1 && edge.y2 >= 0 && edge.y2 <= 1);
    close(radii(edge).rx, 30, 1e-9, 'its width kept');
  });
});

describe('reading one frame', () => {
  // 0.5 K per pixel to the right, 0.25 K per pixel down.
  const slope = frame((x, y) => 20 + 0.5 * x + 0.25 * y);

  test('a differential thermometer reads B − A', () => {
    close(readSensor(sensor('delta', 0.25, 0.5, 0.75, 0.5), slope).values.dT, 0.5 * 60, 0.01);
  });

  test('a gradient ruler reads the slope along itself', () => {
    const read = readSensor(sensor('gradient', 0.25, 0.5, 0.75, 0.5), slope);
    close(read.values.grad, 0.5, 0.01, 'slope');
    // It once read the drop from A to B too — the slope times its length, the same curve again. A ruler
    // saved logging that logs its slope.
    assert.deepEqual(
      loggedChannels(sensor('gradient', 0.25, 0.5, 0.75, 0.5, { log: ['drop'] })).map((c) => c.key),
      ['grad'],
    );
    assert.ok(Number.isNaN(read.values.q), 'no flux without a scale and a conductivity');
    // 1 px = 1 mm and k = 200: 0.5 K/mm = 500 K/m → 100 kW/m².
    close(
      readSensor(sensor('gradient', 0.25, 0.5, 0.75, 0.5, { k: 200 }), slope, { cmPerPx: 0.1 }).values.q,
      1e5,
      2e3,
      'q',
    );
  });

  test('a heat flux sensor points from hot to cold', () => {
    const read = readSensor(sensor('flux', 0.5, 0.5, 0.6, 0.5), slope);
    close(read.values.mag, Math.hypot(0.5, 0.25), 0.005, 'size');
    // Hot is to the right and below, so heat runs to the left and up: between 90° and 180°.
    close(read.values.dir, 180 - (Math.atan2(0.25, 0.5) * 180) / Math.PI, 0.5, 'direction');
    assert.equal(read.marks.angle, read.values.dir);
    assert.ok(
      Number.isNaN(
        readSensor(
          sensor('flux', 0.5, 0.5, 0.6, 0.5),
          frame(() => 20),
        ).values.dir,
      ),
    );
  });

  test('a heat flux sensor reads the same slope over a rectangle, and only what is in it', () => {
    // A long thin one, 80 px by 6: the plane it finds is the picture's own.
    const strip = sensor('flux', 0.5, 0.5, 0.5 + 40 / W, 0.5 + 3 / H, { rect: true });
    const read = readSensor(strip, slope);
    close(read.values.mag, Math.hypot(0.5, 0.25), 1e-4, 'size');
    close(read.values.dir, 180 - (Math.atan2(0.25, 0.5) * 180) / Math.PI, 0.01, 'direction');
    // A strip of metal across a cold picture, warmer to the right, 6 px high: a rectangle on it reads the
    // strip alone — heat running to the left — where the disc of the same width takes the cold beside it in.
    const bar = frame((x, y) => (Math.abs(y - H / 2) <= 3 ? 30 + 0.5 * x : 15 + 0.2 * (y - H / 2)));
    const onBar = readSensor(strip, bar);
    close(onBar.values.mag, 0.5, 1e-4, "the strip's own slope");
    close(onBar.values.dir, 180, 0.01, 'along the strip');
    const disc = readSensor(sensor('flux', 0.5, 0.5, 0.5 + 40 / W, 0.5), bar);
    assert.ok(Math.abs(disc.values.dir - 180) > 5, `a disc is turned by what is beside the strip: ${disc.values.dir}`);
    // 1 px = 1 mm and k = 200: 0.5 K/mm = 500 K/m → 100 kW/m².
    close(readSensor({ ...strip, k: 200 }, bar, { cmPerPx: 0.1 }).values.q, 1e5, 50, 'q');
  });

  test('a front sensor finds where the line crosses its temperature', () => {
    // Along y = 80: T = 40 + 0.5 x, so 55 °C is at x = 30, which is 18 px from an A at x = 12.
    const read = readSensor(sensor('front', 0.1, 0.5, 0.9, 0.5, { threshold: 55 }), slope);
    close(read.values.pos, 18, 0.6);
    close(read.marks.point!.x * W, 30, 0.6);
    assert.ok(Number.isNaN(readSensor(sensor('front', 0.1, 0.5, 0.9, 0.5, { threshold: 5 }), slope).values.pos));
    assert.ok(Number.isNaN(readSensor(sensor('front', 0.1, 0.5, 0.9, 0.5), slope).values.pos), 'no temperature set');
  });

  test('a width sensor measures a spot at half its height', () => {
    // A Gaussian spot of σ = 8 px: its full width at half height is 2.355 σ.
    const spot = frame((x) => 20 + 10 * Math.exp(-((x - 60) ** 2) / (2 * 8 * 8)));
    const read = readSensor(sensor('width', 0.05, 0.5, 0.95, 0.5), spot);
    close(read.values.width, 2.355 * 8, 0.8, 'width');
    close(read.values.height, 10, 0.3, 'height');
    close((read.marks.span![0].x + read.marks.span![1].x) / 2, 0.5, 0.01, 'centered');
    // A cold spot is one too; a flat line has none.
    close(
      readSensor(
        sensor('width', 0.05, 0.5, 0.95, 0.5),
        frame((x) => 20 - 10 * Math.exp(-((x - 60) ** 2) / 128)),
      ).values.width,
      2.355 * 8,
      0.8,
    );
    assert.ok(
      Number.isNaN(
        readSensor(
          sensor('width', 0.05, 0.5, 0.95, 0.5),
          frame(() => 20),
        ).values.width,
      ),
    );
  });

  test('an edge sensor finds a step and its size', () => {
    const step = frame((x) => (x < 72 ? 20 : 26));
    const read = readSensor(sensor('edge', 0.1, 0.5, 0.9, 0.5), step);
    close(read.values.pos, 72 - 12, 1.5, 'position');
    close(read.values.step, 6, 0.2, 'step');
    assert.ok(
      Number.isNaN(
        readSensor(
          sensor('edge', 0.1, 0.5, 0.9, 0.5),
          frame(() => 20),
        ).values.pos,
      ),
    );
  });

  test('a ring sensor finds the hottest direction', () => {
    // Hotter towards the top of the picture: 90° on a protractor.
    const top = frame((_, y) => 40 - 0.2 * y);
    const read = readSensor(sensor('ring', 0.5, 0.5, 0.7, 0.5), top);
    close(read.values.hot, 90, 3, 'direction');
    close(read.values.range, 0.2 * 48, 0.4, 'range');
    close(read.values.mean, 40 - 0.2 * 80, 0.1, 'mean');
    // Its two finds, for the marker: the hottest point at the top of the rim, the coldest at its foot,
    // and the temperature of each.
    close(read.marks.point!.x, 0.5, 0.02, 'hottest x');
    close(read.marks.point!.y * H, 80 - 24, 0.5, 'hottest y');
    close(read.marks.cold!.x, 0.5, 0.02, 'coldest x');
    close(read.marks.cold!.y * H, 80 + 24, 0.5, 'coldest y');
    close(read.values.max, 40 - 0.2 * (80 - 24), 0.2, 'hottest');
    close(read.values.min, 40 - 0.2 * (80 + 24), 0.2, 'coldest');
    close(read.values.max - read.values.min, read.values.range, 1e-9, 'the range is between the two');
    // A ring all at one temperature has no coldest point apart from its hottest.
    const flat = readSensor(
      sensor('ring', 0.5, 0.5, 0.7, 0.5),
      frame(() => 30),
    );
    assert.equal(flat.marks.cold, undefined);
    close(flat.values.max, 30, 1e-6);
    close(flat.values.min, 30, 1e-6);
  });

  test('an elliptical ring is read as the circle it is the side view of', () => {
    // 40 px wide each way and 20 tall, about the middle of the frame.
    const oval = sensor('ring', 0.5, 0.5, 0.5 + 40 / W, 0.5 + 20 / H, { ellipse: true });
    close(ringRadii(oval, W, H).rx, 40, 1e-9, 'rx');
    close(ringRadii(oval, W, H).ry, 20, 1e-9, 'ry');
    // Hotter towards the top: the top of the ellipse, 20 px up — not the 40 a circle would go.
    const top = readSensor(
      oval,
      frame((_, y) => 40 - 0.2 * y),
    );
    close(top.values.hot, 90, 3, 'direction');
    close(top.marks.point!.y * H, 80 - 20, 0.5, 'hottest y');
    close(top.values.range, 0.2 * 40, 0.4, 'range');
    // Hotter towards the right: the end of the long axis.
    const right = readSensor(
      oval,
      frame((x) => 20 + 0.2 * x),
    );
    close(right.marks.point!.x * W, 60 + 40, 0.5, 'hottest x');
    close(right.values.range, 0.2 * 80, 0.4, 'range along the long axis');
    // Hotter up and to the right: the angle is the ring's own (tan θ = ry / rx), which on the thing seen
    // from the side is where it is — on screen that point stands lower (about 14°).
    const diagonal = readSensor(
      oval,
      frame((x, y) => 30 + 0.1 * (x - y)),
    );
    close(diagonal.values.hot, (Math.atan(0.5) * 180) / Math.PI, 3, "the ring's own angle");
    // Evenly round the thing: the mean is the centre's on any even slope.
    close(diagonal.values.mean, 30 + 0.1 * (60 - 80), 0.05, 'mean');
  });

  test('a thermometer reads the pixel under its point', () => {
    const read = readSensor(thermometer(0.5, 0.5), slope);
    // (The pixel the app's thermometer reads there: regionSample.ts.)
    const cell = (px: number, py: number) => slope.temps[py * W + px];
    assert.equal(read.values.T, regionAverageCelsius(0.5, 0.5, { kind: 'point', w: 0, h: 0 }, cell, W, H));
    assert.equal(read.marks.point, undefined);
  });

  test('a thermometer over an area reads it as the app does, as a rectangle or as the ellipse in it', () => {
    const area = { shape: 'rect' as const, w: 0.5, h: 0.5 };
    const read = readSensor(thermometer(0.5, 0.5, area), slope);
    // (A measuring area takes the cells its two edges fall in, both: 61 by 81 here, about pixel 60, 80 —
    // the thermometer's own rounding, one cell more each way than a region sensor's box.)
    close(read.values.T, 20 + 0.5 * 60.5 + 0.25 * 80.5, 0.01, 'mean');
    close(read.values.max - read.values.min, 0.5 * 60 + 0.25 * 80, 0.01, 'range');
    assert.ok(read.values.sd > 0, 'uneven');
    // Its mean is the app's thermometer's own, to the bit: the same cells in the same order.
    const cell = (px: number, py: number) => slope.temps[py * W + px];
    assert.equal(read.values.T, regionAverageCelsius(0.5, 0.5, { kind: 'rect', w: 0.5, h: 0.5 }, cell, W, H));
    const round = readSensor(thermometer(0.5, 0.5, { ...area, shape: 'ellipse' }), slope);
    assert.ok(round.values.max < read.values.max, 'the corners are left out');
    assert.equal(round.values.T, regionAverageCelsius(0.5, 0.5, { kind: 'ellipse', w: 0.5, h: 0.5 }, cell, W, H));
  });

  test('a thermometer over an area says where its hottest and its coldest points are', () => {
    const area = { shape: 'rect' as const, w: 0.5, h: 0.5 };
    // Up the slope: the hottest pixel is the last of the area, the coldest its first. Each place is the
    // middle of the pixels within half a degree of that one: the corner and the three next to it (the
    // slope is 0.5 °C a pixel across and 0.25 °C a pixel down).
    const read = readSensor(thermometer(0.5, 0.5, area), slope);
    close(read.marks.point!.x * W, 90.5 - 0.25, 1e-6, 'hottest x');
    close(read.marks.point!.y * H, 120.5 - 0.75, 1e-6, 'hottest y');
    close(read.marks.cold!.x * W, 30.5 + 0.25, 1e-6, 'coldest x');
    close(read.marks.cold!.y * H, 40.5 + 0.75, 1e-6, 'coldest y');
    // One pixel that is off is not the hottest point: each is read as the mean about it, so a warm patch
    // is found past a brighter single pixel, and Tmax is the patch's.
    const noisy = frame((x, y) => {
      if (Math.floor(x) === 40 && Math.floor(y) === 50) return 20 + 9;
      return Math.abs(x - 70.5) <= 1 && Math.abs(y - 100.5) <= 1 ? 20 + 4 : 20;
    });
    const found = readSensor(thermometer(0.5, 0.5, area), noisy);
    close(found.marks.point!.x * W, 70.5, 1e-6, 'the patch, x');
    close(found.marks.point!.y * H, 100.5, 1e-6, 'the patch, y');
    close(found.values.max, 24, 1e-6, 'Tmax');
    // A hot-spot tracker over the same region says the same of it.
    const spot = readSensor(sensor('hotSpot', 0.25, 0.25, 0.75, 0.75), noisy);
    close(spot.values.T, found.values.max, 1e-9, 'as the tracker reads it');
    assert.deepEqual(spot.marks.point, found.marks.point);
    // An area all at one temperature has neither point, and still its two readings.
    const flat = readSensor(
      thermometer(0.5, 0.5, area),
      frame(() => 30),
    );
    assert.equal(flat.marks.point, undefined);
    assert.equal(flat.marks.cold, undefined);
    close(flat.values.max, 30, 1e-6);
    close(flat.values.min, 30, 1e-6);
    close(flat.values.sd, 0, 1e-6);
  });

  test('says how many centimeters a pixel is', () => {
    close(scaleOf([sensor('scale', 0.25, 0.5, 0.75, 0.5, { lengthCm: 12 })], W, H).cmPerPx!, 0.2, 1e-9);
    assert.equal(scaleOf([sensor('delta', 0, 0, 1, 1)], W, H).cmPerPx, null);
  });
});

describe('over time', () => {
  const times = [0, 2, 4, 6, 8, 10];

  test("a thermometer reads the slope of its temperature — of its area's mean, over an area", () => {
    const over = thermometer(0.5, 0.5, { shape: 'rect', w: 0.2, h: 0.2 });
    const wide = sensorSeries(
      over,
      times,
      times.map((t) =>
        readSensor(
          over,
          frame((x) => 20 + x / 100 + 0.3 * t),
        ),
      ),
    );
    wide.rate.forEach((v) => close(v, 0.3, 1e-4));
    assert.deepEqual(Object.keys(wide).sort(), ['T', 'max', 'median', 'min', 'rate', 'sd', 'spread']);
    const s = thermometer(0.5, 0.5);
    const readings = times.map((t) =>
      readSensor(
        s,
        frame(() => 20 + 0.3 * t),
      ),
    );
    const series = sensorSeries(s, times, readings);
    series.rate.forEach((v) => close(v, 0.3, 1e-4));
    close(series.T[5], 23, 1e-4);
  });

  test('a calorimeter sensor reads the heat since the first frame and the power', () => {
    const s = sensor('calorimeter', 0.25, 0.25, 0.75, 0.75, { massG: 50, specificHeat: 4.18 });
    const readings = times.map((t) =>
      readSensor(
        s,
        frame(() => 20 + 0.1 * t),
      ),
    );
    const series = sensorSeries(s, times, readings);
    close(series.Q[0], 0, 1e-6);
    close(series.Q[5], 50 * 4.18 * 1, 0.01, 'heat');
    close(series.P[2], 50 * 4.18 * 0.1, 0.01, 'power');
  });

  test('a front sensor reads how fast its front travels', () => {
    // The 30 °C point of a ramp that slides to the right at 1.5 px/s.
    const s = sensor('front', 0.1, 0.5, 0.9, 0.5, { threshold: 30 });
    const readings = times.map((t) =>
      readSensor(
        s,
        frame((x) => 30 - (x - 40 - 1.5 * t)),
      ),
    );
    const series = sensorSeries(s, times, readings);
    close(series.speed[2], 1.5, 0.15);
  });

  test('a gap in the readings is a gap in the rate, not a number', () => {
    const s = thermometer(0.5, 0.5);
    const readings = times.map((t) =>
      readSensor(
        s,
        frame(() => (t < 8 ? -273.15 : 20)),
      ),
    );
    const series = sensorSeries(s, times, readings);
    assert.ok(Number.isNaN(series.rate[0]));
    assert.ok(Number.isNaN(series.rate[5]), 'two readings are not enough for a slope');
  });
});

describe('as shown', () => {
  test('lengths are pixels until the picture has a scale, then centimeters', () => {
    assert.deepEqual(shownValue('len', 20, { cmPerPx: null }), { value: 20, unit: 'px' });
    assert.deepEqual(shownValue('len', 20, { cmPerPx: 0.5 }), { value: 10, unit: 'cm' });
    assert.deepEqual(shownValue('area', 100, { cmPerPx: 0.5 }), { value: 25, unit: 'cm²' });
    assert.deepEqual(shownValue('grad', 1, { cmPerPx: 0.5 }), { value: 2, unit: '°C/cm' });
  });

  test('Fahrenheit moves a temperature and only scales a difference', () => {
    assert.deepEqual(shownValue('temp', 100, { cmPerPx: null }, true), { value: 212, unit: '°F' });
    assert.deepEqual(shownValue('dtemp', 10, { cmPerPx: null }, true), { value: 18, unit: '°F' });
  });

  test('a reading is written with its sign and unit, and a dash where there is none', () => {
    const cal = { cmPerPx: null };
    assert.equal(formatSensorValue({ quantity: 'dtemp', signed: true }, 3.24, cal), '+3.2 °C');
    assert.equal(formatSensorValue({ quantity: 'dtemp', signed: true }, -3.24, cal), '-3.2 °C');
    assert.equal(formatSensorValue({ quantity: 'dtemp', signed: true }, 0.01, cal), '0.0 °C');
    assert.equal(formatSensorValue({ quantity: 'angle' }, 271.6, cal), '272°');
    assert.equal(formatSensorValue({ quantity: 'percent' }, 37.25, cal), '37.3 %');
    assert.equal(formatSensorValue({ quantity: 'grad' }, 0.0421, cal), '0.042 °C/px');
    assert.equal(formatSensorValue({ quantity: 'temp' }, NaN, cal), '—');
    assert.equal(formatSensorValue({ quantity: 'temp' }, 25, cal, false, false), '25.0');
  });

  test('an isotherm area says which pixels it counted', () => {
    // Hot on the right half: every row of the box is one run, from the middle to the box's right edge.
    const f = frame((x) => (x >= 60 ? 40 : 20));
    const r = readSensor(sensor('isoArea', 0.25, 0.25, 0.75, 0.75, { threshold: 30 }), f);
    const runs = r.marks.runs ?? [];
    assert.equal(runs.length % 3, 0);
    assert.equal(runs.length / 3, 80);
    assert.deepEqual(runs.slice(0, 3), [40, 60, 30]);
    let counted = 0;
    for (let i = 2; i < runs.length; i += 3) counted += runs[i];
    assert.equal(counted, r.values.area);
  });
});

describe('a differential thermometer of several probes', () => {
  // 0.5 K per pixel to the right, 0.25 K per pixel down.
  const slope = frame((x, y) => 20 + 0.5 * x + 0.25 * y);
  const two = sensor('delta', 0.25, 0.5, 0.75, 0.5);
  const three = sensor('delta', 0.25, 0.5, 0.75, 0.5, { more: [{ x: 0.25, y: 0.75 }] });

  test('with two probes it is what it was: one difference, ΔT', () => {
    assert.deepEqual(
      sensorChannels(two).map((c) => c.key),
      ['dT', 'T'],
    );
    assert.equal(sensorChannels(two)[0].label, 'ΔT');
    assert.equal(sensorProbes(two).length, 2);
    assert.equal(sensorProbes(sensor('gradient', 0, 0, 1, 1)).length, 0);
  });

  test('every probe is read against A, each on a channel named by its letters', () => {
    const channels = sensorChannels(three);
    assert.deepEqual(
      channels.map((c) => [c.key, c.label]),
      [
        ['dT', 'B−A'],
        ['dT3', 'C−A'],
        ['T', 'T(A)'],
      ],
    );
    const read = readSensor(three, slope).values;
    close(read.dT, 0.5 * 60, 0.01, 'B − A');
    close(read.dT3, 0.25 * 40, 0.01, 'C − A');
    // …and all of them are logged unless some are picked.
    assert.equal(loggedChannels(three).length, 2);
    assert.deepEqual(
      loggedChannels({ ...three, log: ['dT3'] }).map((c) => c.key),
      ['dT3'],
    );
    const series = sensorSeries(three, [0, 1], [readSensor(three, slope), readSensor(three, slope)]);
    assert.equal(series.dT3.length, 2);
  });

  test('a probe with a measuring area reads the mean of what is in it', () => {
    // Left half 20 °C, right half 30 °C: an area astride the step reads between, a point does not.
    const step = frame((x) => (x < 60 ? 20 : 30));
    const point = sensor('delta', 0.1, 0.5, 0.5 + 0.02, 0.5);
    close(readSensor(point, step).values.dT, 10, 1e-6, 'point');
    const wide = shapeSensorProbe(sensor('delta', 0.1, 0.5, 0.5, 0.5), 1, 'rect');
    assert.deepEqual(wide.areaB, { shape: 'rect', w: 0.15, h: 0.15 });
    close(readSensor(wide, step).values.dT, 5, 1e-6, 'rectangle astride the step');
    // An ellipse the same size takes its corners off, evenly on both sides.
    close(readSensor(shapeSensorProbe(wide, 1, 'ellipse'), step).values.dT, 5, 1e-6, 'ellipse');
    // Back to a point: the area is gone.
    assert.equal(shapeSensorProbe(wide, 1, 'point').areaB, undefined);
    // An area on the reference changes every reading.
    const ref = shapeSensorProbe(sensor('delta', 0.5, 0.5, 0.9, 0.5), 0, 'rect');
    close(readSensor(ref, step).values.dT, 5, 1e-6, 'reference astride the step');
  });

  test('a probe over a ring reads its band and not its hole', () => {
    // 20 °C everywhere but a hot disc of 40 °C in the middle, which the ring's hole is laid over.
    const cx = W / 2;
    const cy = H / 2;
    const disc = frame((x, y) => (Math.hypot(x - cx, y - cy) < 8 ? 40 : 20));
    const over = (shape: 'ellipse' | 'ring', inner?: number) =>
      sensor('delta', 0.1, 0.1, 0.5, 0.5, { areaB: { shape, w: 0.5, h: 0.375, ...(inner ? { inner } : {}) } });
    // (An area 60 × 60 px: the usual hole, half of it each way, is 15 px in radius and covers the disc.)
    close(readSensor(over('ring'), disc).values.dT, 0, 1e-6, 'the band alone');
    assert.ok(readSensor(over('ellipse'), disc).values.dT > 1, 'the ellipse reads the disc too');
    // A hole too small to cover the disc lets some of it in.
    assert.ok(readSensor(over('ring', 0.1), disc).values.dT > 1, 'a small hole');
    // The reference over a ring is read the same way.
    const ref = sensor('delta', 0.5, 0.5, 0.1, 0.1, { areaA: { shape: 'ring', w: 0.5, h: 0.375 } });
    close(readSensor(ref, disc).values.T, 20, 1e-6, 'the reference');
  });

  test("a ring's hole is dragged by its edge, and never closes or meets the outline", () => {
    const s = shapeSensorProbe(sensor('delta', 0.5, 0.5, 0.1, 0.1), 0, 'ring');
    assert.deepEqual(s.areaA, { shape: 'ring', w: 0.15, h: 0.15 });
    // The outline's radius is 0.075 each way: a handle 0.06 to the right is 0.8 of it …
    close(holeSensorProbe(s, 0, 0.56, 0.5).areaA!.inner!, 0.8, 1e-9, 'to the right');
    // … and the same pulled any other way.
    close(holeSensorProbe(s, 0, 0.5, 0.44).areaA!.inner!, 0.8, 1e-9, 'upward');
    close(holeSensorProbe(s, 0, 0.5, 0.5).areaA!.inner!, 0.1, 1e-9, 'never closed');
    close(holeSensorProbe(s, 0, 0.9, 0.5).areaA!.inner!, 0.9, 1e-9, 'never the outline');
    // The hole stays with the ring while it is sized, and goes with it.
    const holed = holeSensorProbe(s, 0, 0.56, 0.5);
    assert.equal(resizeSensorProbe(holed, 0, 1, 0, 0.7, 0.5, 300, 400, 24).areaA!.inner, 0.8);
    assert.equal(shapeSensorProbe(holed, 0, 'ring').areaA!.inner, 0.8);
    assert.equal('inner' in shapeSensorProbe(holed, 0, 'ellipse').areaA!, false);
    // A probe that reads no ring has no hole to drag.
    const round = shapeSensorProbe(s, 0, 'ellipse');
    assert.equal(holeSensorProbe(round, 0, 0.56, 0.5), round);
    assert.equal(holeSensorProbe(s, 1, 0.56, 0.5), s);
  });

  test('a document keeps a ring and the hole it was given, within what a hole may be', () => {
    const stored = (areaA: unknown) =>
      cleanSensor({ id: 'a', kind: 'delta', x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.5, areaA });
    assert.deepEqual(stored({ shape: 'ring', w: 0.2, h: 0.2 })!.areaA, { shape: 'ring', w: 0.2, h: 0.2 });
    assert.deepEqual(stored({ shape: 'ring', w: 0.2, h: 0.2, inner: 0.7 })!.areaA, {
      shape: 'ring',
      w: 0.2,
      h: 0.2,
      inner: 0.7,
    });
    assert.equal(stored({ shape: 'ring', w: 0.2, h: 0.2, inner: 5 })!.areaA!.inner, 0.9);
    // (Only a ring has a hole.)
    assert.equal('inner' in stored({ shape: 'ellipse', w: 0.2, h: 0.2, inner: 0.7 })!.areaA!, false);
  });

  test('a probe is added clear of the others, up to the most a sensor carries', () => {
    let s = sensor('delta', 0.3, 0.5, 0.7, 0.5);
    for (let i = 2; i < MAX_PROBES; i++) {
      s = addSensorProbe(s, 300, 400);
      const probes = sensorProbes(s);
      assert.equal(probes.length, i + 1);
      const added = probes[i];
      assert.ok(added.x >= 0 && added.x <= 1 && added.y >= 0 && added.y <= 1);
      for (const other of probes.slice(0, i))
        assert.ok(Math.hypot((other.x - added.x) * 300, (other.y - added.y) * 400) >= 29, 'clear of the others');
    }
    assert.equal(addSensorProbe(s, 300, 400), s);
    // A kind without probes takes none.
    const ruler = sensor('gradient', 0.3, 0.5, 0.7, 0.5);
    assert.equal(addSensorProbe(ruler, 300, 400), ruler);
    // A sensor that logs a chosen few logs the new probe too.
    assert.deepEqual(addSensorProbe({ ...three, log: ['dT'] }, 300, 400).log, ['dT', 'dT4']);
  });

  test('a probe taken off moves the later ones up, and what was logged goes with them', () => {
    const four = {
      ...sensor('delta', 0.1, 0.1, 0.5, 0.5),
      areaB: { shape: 'rect' as const, w: 0.2, h: 0.2 },
      more: [
        { x: 0.2, y: 0.8 },
        { x: 0.9, y: 0.9, area: { shape: 'ellipse' as const, w: 0.1, h: 0.1 } },
      ],
      log: ['dT', 'dT4'],
    };
    // C goes: D is the new C, and its tick with it.
    const noC = removeSensorProbe(four, 2);
    assert.deepEqual(sensorProbes(noC), [
      { x: 0.1, y: 0.1 },
      { x: 0.5, y: 0.5, area: { shape: 'rect', w: 0.2, h: 0.2 } },
      { x: 0.9, y: 0.9, area: { shape: 'ellipse', w: 0.1, h: 0.1 } },
    ]);
    assert.deepEqual(noC.log, ['dT', 'dT3']);
    // B goes: C is the new B and D the new C; the reference stays where it is.
    const noB = removeSensorProbe(four, 1);
    assert.deepEqual(sensorProbes(noB), [
      { x: 0.1, y: 0.1 },
      { x: 0.2, y: 0.8 },
      { x: 0.9, y: 0.9, area: { shape: 'ellipse', w: 0.1, h: 0.1 } },
    ]);
    assert.deepEqual(noB.log, ['dT3']);
    // The reference cannot be taken off, nor one of the last two.
    assert.equal(removeSensorProbe(four, 0), four);
    assert.equal(removeSensorProbe(two, 1), two);
  });

  test('the reference is A, and reads its own temperature beside the differences', () => {
    // A stands on the pixel whose center is (30.5, 80.5) of the slope: 20 + 15.25 + 20.125.
    close(readSensor(two, slope).values.T, 55.375, 0.01, 'T(A), two probes');
    const read = readSensor(three, slope).values;
    close(read.T, 55.375, 0.01, 'T(A), three probes');
    // With it every probe's own temperature is in the table: B's is T(A) + (B − A).
    close(read.T + read.dT, 85.375, 0.01, 'T(B)');
    const own = sensorChannels(three).find((c) => c.key === 'T')!;
    assert.equal(own.quantity, 'temp');
    assert.equal(formatSensorValue(own, read.T, { cmPerPx: null }), '55.4 °C');
    // The reference's area changes its temperature and, with it, every difference.
    const step = frame((x) => (x < 60 ? 20 : 30));
    const astride = shapeSensorProbe(sensor('delta', 0.5, 0.5, 0.9, 0.5), 0, 'rect');
    close(readSensor(astride, step).values.T, 25, 1e-6, 'T(A) over its area');
    // It is logged when it is picked, and a probe taken off leaves the pick alone.
    const picked = { ...three, log: ['T', 'dT3'] };
    assert.deepEqual(
      loggedChannels(picked).map((c) => c.key),
      ['dT3', 'T'],
    );
    assert.deepEqual(removeSensorProbe(picked, 1).log, ['T', 'dT']);
    assert.equal(sensorSeries(three, [0, 1], [readSensor(three, slope), readSensor(three, slope)]).T.length, 2);
  });

  test('a move carries every probe, a drag one, and neither leaves the picture', () => {
    const moved = moveSensor(three, 0.5, 0.5);
    close(moved.x2, 1, 1e-9);
    close(moved.more![0].y, 1, 1e-9);
    close(moved.more![0].x, 0.5, 1e-9);
    close(moved.y1, 0.75, 1e-9);
    const dragged = dragSensorProbe(three, 2, 1.4, -0.2, 300, 400, 16);
    assert.deepEqual(dragged.more, [{ x: 1, y: 0 }]);
    assert.equal(dragged.x1, three.x1);
    // A and B keep the gap any sensor's two points keep.
    const near = dragSensorProbe(three, 0, 0.74, 0.5, 300, 400, 30);
    close((near.x2 - near.x1) * 300, 30, 1e-6, 'gap');
    // What a drag gives back is laid on the sensor as it is by then.
    const laid = placedAs({ ...three, name: 'now', more: undefined }, dragged);
    assert.equal(laid.name, 'now');
    assert.deepEqual(laid.more, [{ x: 1, y: 0 }]);
  });

  test('an area grows both ways about its probe, and inward along the edge of the picture', () => {
    const s = shapeSensorProbe(sensor('delta', 0.5, 0.5, 0.1, 0.1), 0, 'rect');
    // The right-hand handle dragged to 0.7: as far again to the left.
    const wider = resizeSensorProbe(s, 0, 1, 0, 0.7, 0.9, 300, 400, 24);
    close(wider.areaA!.w, 0.4, 1e-9, 'width');
    close(wider.areaA!.h, 0.15, 1e-9, 'height untouched');
    close(wider.x1, 0.5, 1e-9, 'probe stays');
    // Never smaller than the least.
    close(resizeSensorProbe(s, 0, 1, 1, 0.5, 0.5, 300, 400, 24).areaA!.w * 300, 24, 1e-6, 'least');
    // A probe near the left edge: the mirrored side stops there, the probe moves in.
    const edge = shapeSensorProbe(sensor('delta', 0.1, 0.5, 0.9, 0.9), 0, 'ellipse');
    const grown = resizeSensorProbe(edge, 0, 1, 0, 0.5, 0.5, 300, 400, 24);
    close(grown.areaA!.w, 0.5, 1e-9, 'from the edge to the handle');
    close(grown.x1, 0.25, 1e-9, 'probe at its centre');
    // A point has nothing to resize.
    assert.equal(resizeSensorProbe(two, 0, 1, 1, 0.9, 0.9, 300, 400, 24), two);
  });

  test('a document keeps the areas and the further probes, and drops what is broken', () => {
    const kept = cleanSensor({
      id: 'a',
      kind: 'delta',
      x1: 0.1,
      y1: 0.1,
      x2: 0.5,
      y2: 0.5,
      areaA: { shape: 'ellipse', w: 0.2, h: 3 },
      areaB: { shape: 'blob', w: 0.2, h: 0.2 },
      more: [{ x: 0.3, y: 2 }, { x: 'no' }, null, { x: 0.4, y: 0.4, area: { shape: 'rect', w: 0.1, h: 0 } }],
      log: ['dT3', 'dT4', 'dT5'],
    })!;
    assert.deepEqual(kept.areaA, { shape: 'ellipse', w: 0.2, h: 1 });
    assert.equal('areaB' in kept, false);
    assert.deepEqual(kept.more, [
      { x: 0.3, y: 1 },
      { x: 0.4, y: 0.4 },
    ]);
    assert.deepEqual(kept.log, ['dT3', 'dT4']);
    const many = cleanSensor({ ...two, more: Array.from({ length: 9 }, (_, i) => ({ x: i / 10, y: 0.5 })) })!;
    assert.equal(sensorProbes(many).length, MAX_PROBES);
    // Another kind carries none of it.
    const ruler = cleanSensor({
      ...sensor('gradient', 0, 0, 1, 1),
      more: [{ x: 0.5, y: 0.5 }],
      areaA: { shape: 'rect', w: 0.1, h: 0.1 },
    })!;
    assert.equal('more' in ruler, false);
    assert.equal('areaA' in ruler, false);
  });
});

describe('the curve under a line sensor', () => {
  const slope = frame((x, y) => 20 + 0.5 * x + 0.25 * y);
  const found = <K extends string>(s: VirtualSensor, f: SensorFrame, kind: K) => {
    const profile = sensorProfile(s, f)!;
    assert.equal(profile.found.kind, kind);
    return { profile, found: profile.found as Extract<typeof profile.found, { kind: K }> };
  };

  test('only the line sensors and the ring have one', () => {
    const has = SENSOR_KINDS.filter((kind) => sensorProfile(sensor(kind, 0.3, 0.3, 0.6, 0.6), slope) !== null);
    assert.deepEqual([...has].sort(), ['edge', 'front', 'gradient', 'ring', 'width']);
  });

  test('a gradient ruler: the samples from A to B in pixels, and the line it fits through them', () => {
    const s = sensor('gradient', 0.25, 0.5, 0.75, 0.5);
    const { profile, found: fit } = found(s, slope, 'gradient');
    assert.equal(profile.axis, 'px');
    close(profile.span, 60, 1e-9, 'length');
    assert.equal(profile.x.length, profile.t.length);
    close(profile.x[profile.x.length - 1], 60, 1e-9, 'the last sample is at B');
    assert.equal(fit.slope, readSensor(s, slope).values.grad, 'the slope is the reading');
    // T = 60 + 0.5 x along y = 80, and A is at x = 30.
    close(fit.intercept, 20 + 0.5 * 30 + 0.25 * 80, 0.05, 'the fit at A');
    profile.t.forEach((t, i) => close(t, fit.intercept + fit.slope * profile.x[i], 0.05, 'on the line'));
  });

  test('a front: the level it follows and where the curve crosses it — the reading', () => {
    const s = sensor('front', 0.1, 0.5, 0.9, 0.5, { threshold: 55 });
    const { profile, found: front } = found(s, slope, 'front');
    assert.equal(front.level, 55);
    assert.equal(front.at, readSensor(s, slope).values.pos);
    // The curve is at the level there.
    const i = Math.floor(front.at / (profile.span / (profile.x.length - 1)));
    assert.ok(profile.t[i] <= 55 && profile.t[i + 1] >= 55);
    // No temperature set, or one the line never reaches: nothing found, and the curve is still there.
    const unset = found(sensor('front', 0.1, 0.5, 0.9, 0.5), slope, 'front');
    assert.equal(unset.found.level, null);
    assert.ok(Number.isNaN(unset.found.at));
    assert.ok(unset.profile.t.every(Number.isFinite));
    assert.ok(Number.isNaN(found(sensor('front', 0.1, 0.5, 0.9, 0.5, { threshold: 5 }), slope, 'front').found.at));
  });

  test('an edge: where the curve is steepest and the two levels — the reading and its step', () => {
    const step = frame((x) => (x < 72 ? 20 : 26));
    const s = sensor('edge', 0.1, 0.5, 0.9, 0.5);
    const { found: edge } = found(s, step, 'edge');
    const read = readSensor(s, step).values;
    assert.equal(edge.at, read.pos);
    assert.equal(edge.after - edge.before, read.step);
    close(edge.before, 20, 0.2, 'before');
    close(edge.after, 26, 0.2, 'after');
    assert.ok(
      Number.isNaN(
        found(
          s,
          frame(() => 20),
          'edge',
        ).found.at,
      ),
    );
  });

  test('a width: the base, the peak, half way and the two sides — the reading between them', () => {
    const spot = frame((x) => 20 + 10 * Math.exp(-((x - 60) ** 2) / (2 * 8 * 8)));
    const s = sensor('width', 0.05, 0.5, 0.95, 0.5);
    const { found: w } = found(s, spot, 'width');
    const read = readSensor(s, spot).values;
    assert.equal(w.right - w.left, read.width);
    assert.equal(w.peak, read.peak);
    assert.equal(w.peak - w.base, read.height);
    close(w.half, (w.base + w.peak) / 2, 1e-9, 'half way');
    close(w.peakAt, 60 - 0.05 * W, 1, 'the peak along the line');
    assert.ok(w.left < w.peakAt && w.peakAt < w.right);
    const flat = found(
      s,
      frame(() => 20),
      'width',
    ).found;
    assert.ok(Number.isNaN(flat.left) && Number.isNaN(flat.right));
  });

  test('a ring: round it in degrees, with its hottest and coldest — the readings', () => {
    const top = frame((_, y) => 40 - 0.2 * y);
    const s = sensor('ring', 0.5, 0.5, 0.7, 0.5);
    const { profile, found: ring } = found(s, top, 'ring');
    const read = readSensor(s, top).values;
    assert.equal(profile.axis, 'deg');
    assert.equal(profile.span, 360);
    assert.equal(profile.x[0], 0);
    assert.ok(profile.x[profile.x.length - 1] < 360);
    assert.equal(ring.hotAt, read.hot);
    assert.equal(ring.hot, read.max);
    assert.equal(ring.cold, read.min);
    assert.equal(ring.mean, read.mean);
    close(ring.coldAt, 270, 3, 'the coldest direction');
  });
});

describe('in layers: a shape is sampled, a reading made of it, a law laid over it, and time last', () => {
  const warm = (k: number) =>
    frame((x, y) => 20 + 0.5 * x + 0.25 * y + 0.4 * k + 12 * Math.exp(-((x - 60) ** 2 + (y - 80) ** 2) / 300));
  const placed = (kind: VirtualSensor['kind'], more = {}) =>
    sensor(kind, 0.3, 0.35, 0.7, 0.65, { threshold: 40, k: 200, ...more });

  test('one frame gives every reading of a kind that needs no clock, and only those', () => {
    for (const kind of SENSOR_KINDS) {
      const s = placed(kind);
      const read = readSensor(s, warm(0), { cmPerPx: 0.1 });
      assert.deepEqual(
        Object.keys(read.values).sort(),
        sensorChannels(s)
          .filter((c) => !c.time)
          .map((c) => c.key)
          .sort(),
        kind,
      );
    }
  });

  test('a reading that needs a clock says what it is made of — and nothing else is made over time', () => {
    for (const kind of SENSOR_KINDS) {
      const spec = SENSOR_SPECS[kind];
      const still = new Set(spec.channels.filter((c) => !c.time).map((c) => c.key));
      for (const c of spec.channels) {
        assert.equal(!!c.derive, !!c.time, `${kind}.${c.key}`);
        if (!c.derive) continue;
        const of = Array.isArray(c.derive.of) ? c.derive.of : [c.derive.of];
        assert.ok(of.length > 0, `${kind}.${c.key}`);
        for (const key of of) assert.ok(still.has(key), `${kind}.${c.key} is made of ${key}, which one frame gives`);
        // Only a change of ONE reading is "since the start"; and a law's factor needs the kind to have a law.
        if (c.derive.op === 'sinceStart') assert.equal(of.length, 1, `${kind}.${c.key}`);
        if (c.derive.converted) assert.ok(spec.conversion, `${kind}.${c.key}`);
      }
    }
  });

  test('over a run of frames every channel has a column, as long as the run', () => {
    const times = [0, 1, 2, 3, 4, 5];
    for (const kind of SENSOR_KINDS) {
      const s = placed(kind);
      const series = sensorSeries(
        s,
        times,
        times.map((k) => readSensor(s, warm(k))),
      );
      assert.deepEqual(
        Object.keys(series).sort(),
        sensorChannels(s)
          .map((c) => c.key)
          .sort(),
        kind,
      );
      for (const column of Object.values(series)) assert.equal(column.length, times.length, kind);
    }
  });

  test('the same law over two readings: conduction takes a ruler’s slope and a flux sensor’s gradient', () => {
    const slope = frame((x, y) => 20 + 0.5 * x + 0.25 * y);
    const cal = { cmPerPx: 0.1 };
    const ruler = readSensor(sensor('gradient', 0.25, 0.5, 0.75, 0.5, { k: 200 }), slope, cal).values;
    const disc = readSensor(sensor('flux', 0.5, 0.5, 0.6, 0.5, { k: 200 }), slope, cal).values;
    // K per pixel → K per meter (× 1000 at 1 mm a pixel), times k.
    close(ruler.q, 200 * Math.abs(ruler.grad) * 1000, 1e-6, 'ruler');
    close(disc.q, 200 * disc.mag * 1000, 1e-6, 'flux');
    // The law is not the reading: with no conductivity each still reads its gradient.
    const bare = readSensor(sensor('flux', 0.5, 0.5, 0.6, 0.5), slope, cal).values;
    assert.equal(bare.mag, disc.mag);
    assert.ok(Number.isNaN(bare.q));
  });

  test('the same reading under two laws: a calorimeter and a heat loss sensor read one mean temperature', () => {
    const f = warm(0);
    const mean = readSensor(placed('calorimeter'), f).values.T;
    assert.ok(Number.isFinite(mean));
    assert.equal(readSensor(placed('loss'), f).values.T, mean);
    // A shape is not asked of a reading: the ellipse in the same box is read by both.
    const round = readSensor(placed('calorimeter', { ellipse: true }), f).values.T;
    assert.notEqual(round, mean);
    assert.equal(readSensor(placed('loss', { ellipse: true }), f).values.T, round);
  });

  test('a speed made of two readings has no sign; a rate made of one keeps its own', () => {
    const times = [0, 1, 2, 3, 4, 5];
    // A spot that travels left and up.
    const spot = (k: number) =>
      frame((x, y) => 20 + 15 * Math.exp(-((x - 80 + 3 * k) ** 2 + (y - 90 + 4 * k) ** 2) / 40));
    const tracker = sensor('hotSpot', 0.1, 0.1, 0.9, 0.9);
    const moved = sensorSeries(
      tracker,
      times,
      times.map((k) => readSensor(tracker, spot(k))),
    );
    close(moved.speed[2], 5, 0.5, 'speed');
    const cooling = thermometer(0.5, 0.5);
    const fell = sensorSeries(
      cooling,
      times,
      times.map((k) =>
        readSensor(
          cooling,
          frame(() => 40 - 0.3 * k),
        ),
      ),
    );
    close(fell.rate[2], -0.3, 1e-4, 'rate');
  });
});

describe('where a hot-spot tracker says its spot is', () => {
  // Noise of a twentieth of a degree, another in every frame.
  const noise = (x: number, y: number, k: number) => {
    const r = Math.sin(x * 12.9898 + y * 78.233 + k * 37.719) * 43758.5453;
    return 0.1 * (r - Math.floor(r) - 0.5);
  };

  test('a spot at one temperature all over: its middle, in every frame, whatever pixel is the coldest', () => {
    // Melting ice: a block 30 pixels by 40 at 1 °C, in water at 18 °C.
    const ice = (k: number) =>
      frame((x, y) => (Math.abs(x - 50) <= 15 && Math.abs(y - 90) <= 20 ? 1 : 18) + noise(x, y, k));
    const tracker = sensor('hotSpot', 0.1, 0.1, 0.9, 0.9, { below: true });
    for (let k = 0; k < 8; k++) {
      const read = readSensor(tracker, ice(k));
      close(read.marks.point!.x * W, 50, 0.5, `frame ${k}, x`);
      close(read.marks.point!.y * H, 90, 0.5, `frame ${k}, y`);
      // From the middle of the region, to the right and up.
      close(read.values.x, 50 - 60, 0.5, `frame ${k}, to the right`);
      close(read.values.y, 80 - 90, 0.5, `frame ${k}, up`);
      // Its temperature is the coldest point's own, not the patch's mean.
      assert.ok(read.values.T < 1 && read.values.T > 0.9, `frame ${k}: ${read.values.T}`);
    }
  });

  test('a sharp spot: where its peak is', () => {
    const peak = frame((x, y) => 20 + 15 * Math.exp(-((x - 71.5) ** 2 + (y - 40.5) ** 2) / 40));
    const read = readSensor(sensor('hotSpot', 0.1, 0.1, 0.9, 0.9), peak);
    close(read.marks.point!.x * W, 71.5, 1e-6, 'x');
    close(read.marks.point!.y * H, 40.5, 1e-6, 'y');
  });

  test('two spots as hot as each other: on one of them, not between the two', () => {
    const square = (x: number, y: number, cx: number, cy: number) => Math.abs(x - cx) <= 4 && Math.abs(y - cy) <= 4;
    const two = frame((x, y) => (square(x, y, 30.5, 60.5) ? 40.1 : square(x, y, 90.5, 100.5) ? 40 : 20));
    const read = readSensor(sensor('hotSpot', 0.1, 0.1, 0.9, 0.9), two);
    close(read.marks.point!.x * W, 30.5, 1e-6, 'x');
    close(read.marks.point!.y * H, 60.5, 1e-6, 'y');
  });

  test('a thermometer’s two dots are found the same way: steady over an even patch, and the tracker’s place', () => {
    const ice = (k: number) =>
      frame((x, y) => (Math.abs(x - 50) <= 15 && Math.abs(y - 90) <= 20 ? 1 : 18) + noise(x, y, k));
    const area = { shape: 'rect' as const, w: 0.8, h: 0.8 };
    for (let k = 0; k < 8; k++) {
      const read = readSensor(thermometer(0.5, 0.5, area), ice(k));
      close(read.marks.cold!.x * W, 50, 0.5, `frame ${k}, the blue dot, x`);
      close(read.marks.cold!.y * H, 90, 0.5, `frame ${k}, the blue dot, y`);
      const tracked = readSensor(sensor('hotSpot', 0.1, 0.1, 0.9, 0.9, { below: true }), ice(k));
      assert.deepEqual(read.marks.cold, tracked.marks.point, `frame ${k}`);
      close(read.values.min, tracked.values.T, 1e-9, `frame ${k}, Tmin`);
    }
  });

  test('over a surface that is nearly even the hottest and the coldest places stay apart', () => {
    // A tenth of a degree from one side of the picture to the other: all of it is within half a degree.
    const gentle = frame((x) => 25 + (0.1 * x) / W);
    const read = readSensor(thermometer(0.5, 0.5, { shape: 'rect', w: 0.5, h: 0.5 }), gentle);
    // The band is half of what lies between the two, so each place is the middle of its half of the area
    // (which runs from 30 to 90).
    close(read.marks.point!.x * W, 75.5, 0.5, 'the hottest, in the warm half');
    close(read.marks.cold!.x * W, 45.5, 0.5, 'the coldest, in the cool half');
  });

  test('only what is inside the region is part of the spot', () => {
    // A warm band across the whole picture; the region takes its left part.
    const band = frame((_x, y) => (Math.abs(y - 80) <= 5 ? 35 : 20));
    const read = readSensor(sensor('hotSpot', 0.1, 0.3, 0.5, 0.7), band);
    close(read.marks.point!.x * W, 0.3 * W, 1, 'the middle of the region, not of the picture');
    close(read.marks.point!.y * H, 80, 1, 'y');
  });
});
