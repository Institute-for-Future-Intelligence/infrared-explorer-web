import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  arcOf,
  flowOf,
  lineDefaultLabel,
  lineKind,
  lineLabel,
  makeShapedLine,
  sampleArcProfile,
  sampleHeatFlow,
  sampleHeatFlowArrows,
} from './lineProfile';
import { FlowShape, fitFlowGrid, newArcAt, newFlowAt, reshapeFlow, withFlow } from '../measure/core/probeShapes';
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
    assert.equal(lineDefaultLabel(ruler, 0), 'L1');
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
    // an even slope: an arrow on every point (7 across on this view: 37 in the circle), all pointing left
    const even = frame(120, 160, (x) => 20 + 0.1 * x);
    const arrows = sampleHeatFlowArrows(even.temps, even.width, even.height, flow, 300, 400);
    assert.equal(arrows.length, 37);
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
    // twice as wide, twice the columns (to the cap of 11); half as tall, half the rows
    assert.equal(count({ ...box, rx: box.rx * 2, density: 3 }), 9 * 4);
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
