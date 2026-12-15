import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  arcOf,
  flowOf,
  isRuler,
  lineDefaultLabel,
  lineKind,
  lineLabel,
  lineMeanC,
  lineMeanCount,
  linePixelLength,
  linePointAt,
  makeShapedLine,
  pathOf,
  profileMeanC,
  radialMeanC,
  ringLabel,
  sampleArcProfile,
  sampleHeatFlow,
  sampleHeatFlowArrows,
  sampleLineProfile,
} from './lineProfile';
import {
  FlowShape,
  arcRing,
  fitFlowGrid,
  newArcAt,
  newFlowAt,
  reshapeFlow,
  withArc,
  withFlow,
  withPath,
  withRings,
} from '../measure/core/probeShapes';
import type { ProfileLine } from '../types';

// A frame's temperatures from a function of the pixel (row-major, as getDecodedFrame hands them over).
const frame = (width: number, height: number, at: (x: number, y: number) => number) => {
  const temps = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) temps[y * width + x] = at(x, y);
  return { temps, width, height };
};

const ruler: ProfileLine = { id: 'a', x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.5 };
// On a 300 × 400 view (the frame's 3:4): a protractor of radius 60 px and an arrow of radius 40 px, centred.
const protractor = makeShapedLine(newArcAt(150, 200, 300, 400, 60));
const arrow = makeShapedLine(newFlowAt(150, 200, 300, 400, 40));

describe('the three kinds of line', () => {
  test('a line is a thermoruler unless it carries a whole shape', () => {
    assert.equal(lineKind(ruler), 'ruler');
    assert.equal(lineKind(protractor), 'arc');
    assert.equal(lineKind(arrow), 'flow');
    // what a document can hand over: nulls, half a shape, a size of zero
    assert.equal(lineKind({ arc: null, flow: null }), 'ruler');
    assert.equal(arcOf({ arc: { cx: 0.5, cy: 0.5, rx: 0.2 } as never }), null);
    assert.equal(flowOf({ flow: { cx: 0.5, cy: 0.5, rx: 0, ry: 0.1 } }), null);
  });

  test('labels say the kind and the place among all the lines', () => {
    assert.equal(lineDefaultLabel(ruler, 0), 'R1');
    assert.equal(lineDefaultLabel(protractor, 1), 'P2');
    assert.equal(lineDefaultLabel(arrow, 2), 'H3');
    assert.equal(lineLabel({ ...protractor, name: ' Rim ' }, 1), 'Rim');
  });

  test('a new shape keeps its ends in step, for a reader that knows no shapes', () => {
    const arc = arcOf(protractor)!;
    // the upper half circle: A on the right, B on the left, both level with the centre
    assert.ok(Math.abs(protractor.x1 - (arc.cx + arc.rx)) < 1e-9);
    assert.ok(Math.abs(protractor.x2 - (arc.cx - arc.rx)) < 1e-9);
    assert.ok(Math.abs(protractor.y1 - arc.cy) < 1e-9);
    assert.equal(arrow.x1, 0.5);
    assert.equal(arrow.y1, 0.5);
  });
});

describe('sampleArcProfile', () => {
  test('reads the arc from end A round to end B', () => {
    // temperature = the pixel's column: the arc starts at its right end, crosses the top, ends at its left
    const f = frame(120, 160, (x) => x);
    const samples = sampleArcProfile(f.temps, f.width, f.height, arcOf(protractor)!, 5);
    assert.deepEqual(
      samples.map((s) => s.pos),
      [0, 0.25, 0.5, 0.75, 1],
    );
    assert.equal(samples[0].tempC, 84); // centre 60 + radius 24 px of the 120-px frame
    assert.equal(samples[2].tempC, 60); // the top of the arc, above the centre
    assert.equal(samples[4].tempC, 36);
  });
});

describe('sampleHeatFlow', () => {
  const flow = flowOf(arrow)!;

  test('points from hot to cold and reads the drop across the region', () => {
    // 0.1 °C hotter per pixel to the right: heat runs left; the circle is 32 px across on this frame
    const f = frame(120, 160, (x) => 20 + 0.1 * x);
    const hf = sampleHeatFlow(f.temps, f.width, f.height, flow, 300, 400)!;
    assert.ok(Math.abs(hf.dirX + 1) < 0.05, `dirX ${hf.dirX}`);
    assert.ok(Math.abs(hf.dirY) < 0.05, `dirY ${hf.dirY}`);
    assert.ok(Math.abs(hf.drop - 3.2) < 0.3, `drop ${hf.drop}`);
  });

  test('draws a small arrow on every measure point, each the flow where it stands', () => {
    // an even slope: an arrow on every point (7 across on this view: 49 in the square a new region is), all pointing left
    const even = frame(120, 160, (x) => 20 + 0.1 * x);
    const arrows = sampleHeatFlowArrows(even.temps, even.width, even.height, flow, 300, 400);
    assert.equal(arrows.length, 49);
    for (const a of arrows) {
      assert.ok(a.dx < 0 && Math.abs(a.dy) < Math.abs(a.dx) * 0.2, `arrow ${a.dx},${a.dy}`);
    }
    // a hot spot at the region's centre: the arrows run out of it on every side
    const spot = frame(120, 160, (x, y) => 40 - 0.4 * Math.hypot(x - 60, y - 80));
    const out = sampleHeatFlowArrows(spot.temps, spot.width, spot.height, flow, 300, 400);
    assert.ok(out.length >= 16, `only ${out.length} arrows`);
    for (const a of out) {
      const r = Math.hypot(a.x, a.y);
      if (r < 1) continue; // the centre point itself
      const outward = (a.dx * a.x + a.dy * a.y) / (Math.hypot(a.dx, a.dy) * r);
      assert.ok(outward > 0.7, `arrow at ${a.x},${a.y} points ${a.dx},${a.dy}`);
    }
    // nothing to draw on a flat frame
    const flat = frame(120, 160, () => 25);
    assert.deepEqual(sampleHeatFlowArrows(flat.temps, flat.width, flat.height, flow, 300, 400), []);
  });

  test('has as many arrows as its size holds at its density, drawn as large as it asks', () => {
    const even = frame(120, 160, (x) => 20 + 0.1 * x);
    // On the 300 × 400 view points are 40 / 1080 of 300 px apart at the usual density, about 11 px.
    const fitted = (region: FlowShape) => fitFlowGrid(region, 300, 400);
    const count = (region: FlowShape) =>
      sampleHeatFlowArrows(even.temps, even.width, even.height, fitted(region), 300, 400).length;
    const box: FlowShape = { ...flow, kind: 'rect' };
    // the 80-px square: 4, 7 and 10 points on a side at the three densities
    assert.deepEqual(
      [3, 5, 7].map((density) => count({ ...box, density })),
      [16, 49, 100],
    );
    // twice as wide, twice the columns (to Low's cap of 8 a side); half as tall, half the rows
    assert.equal(count({ ...box, rx: box.rx * 2, density: 3 }), 8 * 4);
    assert.equal(count({ ...box, ry: box.ry / 2 }), 7 * 4);
    const length = (arrowSize: number) => {
      const a = sampleHeatFlowArrows(even.temps, even.width, even.height, { ...flow, arrowSize }, 300, 400)[10];
      return Math.hypot(a.dx, a.dy);
    };
    assert.ok(Math.abs(length(1.5) / length(1) - 1.5) < 1e-6);
    // the one number under the region does not depend on how many points read it
    const drop = (density: number) =>
      sampleHeatFlow(even.temps, even.width, even.height, fitted({ ...flow, density }), 300, 400)!.drop;
    assert.ok(Math.abs(drop(3) - drop(7)) < 0.4, `${drop(3)} vs ${drop(7)}`);
  });

  test('reads a rectangle too, and nothing off a flat or missing patch', () => {
    const box = withFlow(reshapeFlow(flow, 'rect')).flow;
    // hotter towards the bottom of the frame: heat runs up the screen
    const down = frame(120, 160, (_x, y) => 20 + 0.1 * y);
    const hf = sampleHeatFlow(down.temps, down.width, down.height, box, 300, 400)!;
    assert.ok(hf.dirY < -0.95, `dirY ${hf.dirY}`);
    const flat = frame(120, 160, () => 25);
    assert.equal(sampleHeatFlow(flat.temps, flat.width, flat.height, flow, 300, 400)!.drop, 0);
    // a truncated frame's sentinel is no reading
    const none = frame(120, 160, () => -273.15);
    assert.equal(sampleHeatFlow(none.temps, none.width, none.height, flow, 300, 400), null);
  });
});

describe('a folded thermoruler', () => {
  // An L on a 300 × 400 view: 120 px to the right along row 100, then 90 px down column 180 — through the
  // middles of the pixels, so a sample's pixel does not hang on rounding.
  const ell = makeShapedLine(
    withPath({
      points: [
        { x: 60.5 / 300, y: 100.5 / 400 },
        { x: 180.5 / 300, y: 100.5 / 400 },
        { x: 180.5 / 300, y: 190.5 / 400 },
      ],
    }),
  );

  test('is still a thermoruler, R, and one of the lines T(r) plots', () => {
    assert.equal(lineKind(ell), 'path');
    assert.equal(lineDefaultLabel(ell, 2), 'R3');
    assert.equal(isRuler(ell), true);
    assert.equal(isRuler(ruler), true);
    assert.equal(isRuler(protractor), false);
    // what a document can hand over: one point, a coordinate that is not a number
    assert.equal(pathOf({ path: { points: [{ x: 0.1, y: 0.1 }] } }), null);
    assert.equal(pathOf({ path: { points: [{ x: 0.1, y: 0.1 }, { x: 'a' } as never] } }), null);
  });

  test('its length is all its segments, not the gap between its ends', () => {
    assert.ok(Math.abs(linePixelLength(ell, 300, 400) - 210) < 1e-6);
    assert.ok(Math.abs(linePixelLength(ruler, 300, 400) - 180) < 1e-6);
  });

  test('is sampled along every segment: the first reads the row, the second the column', () => {
    // every pixel says where it is: 1000·row + column
    const f = frame(300, 400, (x, y) => 1000 * y + x);
    const samples = sampleLineProfile(f.temps, f.width, f.height, ell, 8);
    assert.equal(samples.length, 8);
    // 8 samples over 210 px: one every 30 px — 60…180 along row 100, then down column 180
    assert.deepEqual(
      samples.map((s) => Math.round(s.tempC)),
      [100060, 100090, 100120, 100150, 100180, 130180, 160180, 190180],
    );
    assert.equal(samples[0].pos, 0);
    assert.equal(samples[7].pos, 1);
  });

  test('a position along it is a point on it, round the corner', () => {
    const corner = linePointAt(ell, 120 / 210);
    assert.ok(Math.abs(corner.fx * 300 - 180.5) < 1e-6 && Math.abs(corner.fy * 400 - 100.5) < 1e-6);
    const end = linePointAt(ell, 1);
    assert.ok(Math.abs(end.fy * 400 - 190.5) < 1e-6);
    // and half way along a straight one is its middle
    assert.deepEqual(linePointAt(ruler, 0.5), { fx: 0.5, fy: 0.5 });
  });
});

describe('a thermoprotractor with rings', () => {
  test('each ring is sampled on its own smaller arc', () => {
    const arc = arcOf(protractor)!;
    const three = withArc(withRings(arc, 3));
    assert.equal(arcOf(makeShapedLine(three))!.rings, 3);
    // every pixel reads its distance from the centre (150, 200), in px
    const f = frame(300, 400, (x, y) => Math.hypot(x + 0.5 - 150, y + 0.5 - 200));
    for (const [ring, radius] of [
      [0, 60],
      [1, 40],
      [2, 20],
    ]) {
      const samples = sampleArcProfile(f.temps, f.width, f.height, arcRing(three.arc, ring), 30);
      for (const s of samples) assert.ok(Math.abs(s.tempC - radius) < 1.5, `ring ${ring}: ${s.tempC}`);
    }
  });
});

describe('a line as one number a frame: its mean (T(ρ), and T(t) with its line sensors on)', () => {
  test('a thermoruler has one mean, a thermoprotractor one a ring, a heat flow arrow none', () => {
    assert.equal(lineMeanCount(ruler), 1);
    assert.equal(lineMeanCount(protractor), 1);
    assert.equal(lineMeanCount(makeShapedLine(withArc(withRings(arcOf(protractor)!, 3)))), 3);
    assert.equal(lineMeanCount(arrow), 0);
  });

  test('the mean along a thermoruler is of the readings along it', () => {
    // every pixel reads its column: along y = 0.5 from x = 0.2 to 0.8 of 100 px, the mean is the middle
    const f = frame(100, 100, (x) => x);
    assert.ok(Math.abs(lineMeanC(f.temps, f.width, f.height, ruler) - 50) < 1);
  });

  test('each ring of a thermoprotractor has its own mean', () => {
    const three = makeShapedLine(withArc(withRings(arcOf(protractor)!, 3)));
    const f = frame(300, 400, (x, y) => Math.hypot(x + 0.5 - 150, y + 0.5 - 200));
    for (const [ring, radius] of [
      [0, 60],
      [1, 40],
      [2, 20],
    ]) {
      assert.ok(Math.abs(lineMeanC(f.temps, f.width, f.height, three, ring) - radius) < 1, `ring ${ring}`);
    }
  });

  test('T(ρ): the mean round a thermoprotractor at any radius, rings or none', () => {
    // every pixel reads its distance from the centre (150, 200), in px: the mean at a radius is the radius
    const f = frame(300, 400, (x, y) => Math.hypot(x + 0.5 - 150, y + 0.5 - 200));
    const arc = arcOf(protractor)!;
    assert.equal(arc.rings, undefined);
    for (const part of [0.1, 0.25, 0.5, 0.8, 1]) {
      const mean = radialMeanC(f.temps, f.width, f.height, arc, part);
      assert.ok(Math.abs(mean - 60 * part) < 1, `radius ${part}: ${mean}`);
    }
    // at the centre it is the pixel there, as a point thermometer reads
    assert.equal(radialMeanC(f.temps, f.width, f.height, arc, 0), f.temps[200 * 300 + 150]);
    // and at a ring's radius it is that ring's mean, the number T(t) plots for the ring
    const three = makeShapedLine(withArc(withRings(arc, 3)));
    assert.equal(
      radialMeanC(f.temps, f.width, f.height, arcOf(three)!, 2 / 3),
      lineMeanC(f.temps, f.width, f.height, three, 1),
    );
  });

  test('a pixel without a reading is left out of a mean, and a line with none has no mean', () => {
    const reading = (pos: number, tempC: number) => ({ pos, tempC });
    assert.equal(profileMeanC([reading(0, 20), reading(0.5, -273.15), reading(1, 30)]), 25);
    assert.ok(Number.isNaN(profileMeanC([reading(0, -273.15), reading(1, NaN)])));
    const blank = frame(100, 100, () => -273.15);
    assert.ok(Number.isNaN(lineMeanC(blank.temps, blank.width, blank.height, ruler)));
  });

  test('a ring is named by its radius as a part of the protractor’s own', () => {
    const arc = withRings(arcOf(protractor)!, 3);
    assert.deepEqual(
      [0, 1, 2].map((ring) => ringLabel('P1', arc, ring)),
      ['P1 100%', 'P1 67%', 'P1 33%'],
    );
  });
});
