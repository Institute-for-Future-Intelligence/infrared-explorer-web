import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from './constants';
import { DAT_MAX_CELSIUS, encodeDatFrame, fitToGrid, resampleToGrid } from './photoGrid';
import { decodeThermalFrame } from './thermalFrame';

const W = IR_ARRAY_WIDTH;
const H = IR_ARRAY_HEIGHT;

describe('fitToGrid', () => {
  it('fills the grid with a portrait 3 : 4 picture of any size', () => {
    for (const [w, h] of [
      [120, 160],
      [240, 320],
      [480, 640],
      [60, 80],
    ]) {
      assert.deepEqual(fitToGrid(w, h), { x: 0, y: 0, width: W, height: H });
    }
  });

  it('lays a landscape picture across the middle, not on its side', () => {
    assert.deepEqual(fitToGrid(640, 480), { x: 0, y: 35, width: 120, height: 90 });
    assert.deepEqual(fitToGrid(80, 60), { x: 0, y: 35, width: 120, height: 90 });
    assert.deepEqual(fitToGrid(640, 512), { x: 0, y: 32, width: 120, height: 96 });
  });

  it('stands a narrow portrait picture in the middle', () => {
    assert.deepEqual(fitToGrid(90, 160), { x: 15, y: 0, width: 90, height: 160 });
  });
});

describe('resampleToGrid', () => {
  it('takes the nearest cell of a picture that fills the grid, as the capture app does', () => {
    const w = 240;
    const h = 320;
    const src = Float32Array.from({ length: w * h }, (_, i) => (i % w) * 0.1 + Math.floor(i / w) * 0.01);
    const grid = resampleToGrid(src, w, h);
    assert.equal(grid.padded, false);
    for (const [gx, gy] of [
      [0, 0],
      [57, 91],
      [119, 159],
    ]) {
      assert.equal(grid.celsius[gy * W + gx], src[gy * 2 * w + gx * 2]);
    }
  });

  it('keeps a landscape picture upright, and holds its mean in the bands', () => {
    const w = 640;
    const h = 480;
    // left half 20 °C, right half 30 °C
    const src = Float32Array.from({ length: w * h }, (_, i) => (i % w < w / 2 ? 20 : 30));
    const grid = resampleToGrid(src, w, h);
    assert.deepEqual(grid.rect, { x: 0, y: 35, width: 120, height: 90 });
    assert.equal(grid.padded, true);
    assert.equal(grid.min, 20);
    assert.equal(grid.max, 30);
    assert.equal(grid.fill, 25);
    // the picture's left is the grid's left: nothing was turned
    assert.equal(grid.celsius[80 * W + 10], 20);
    assert.equal(grid.celsius[80 * W + 110], 30);
    // above, below: the mean
    assert.equal(grid.celsius[34 * W + 10], 25);
    assert.equal(grid.celsius[125 * W + 110], 25);
    // so the whole frame's mean is the picture's
    assert.ok(Math.abs(grid.celsius.reduce((a, b) => a + b, 0) / grid.celsius.length - 25) < 1e-9);
  });

  it('gives a cell with no temperature the mean, and holds what is too warm to the most a frame holds', () => {
    const src = new Float32Array(W * H).fill(40);
    src[5] = NaN;
    src[6] = 900;
    const grid = resampleToGrid(src, W, H);
    assert.equal(grid.clipped, true);
    assert.equal(grid.celsius[6], DAT_MAX_CELSIUS);
    assert.equal(grid.max, DAT_MAX_CELSIUS);
    assert.ok(Math.abs(grid.celsius[5] - grid.fill) < 1e-9);
    assert.equal(resampleToGrid(new Float32Array(W * H).fill(40), W, H).clipped, false);
  });

  it('refuses a picture with no temperatures at all', () => {
    assert.throws(() => resampleToGrid(new Float32Array(12).fill(NaN), 4, 3));
    assert.throws(() => resampleToGrid(new Float32Array(3), 4, 3));
  });
});

describe('encodeDatFrame', () => {
  it('writes what the frame reader reads', () => {
    const celsius = Float64Array.from({ length: W * H }, (_, i) => -20 + (i % 977) * 0.137);
    const frame = decodeThermalFrame(encodeDatFrame(celsius).buffer);
    assert.equal(frame.complete, true);
    for (let i = 0; i < celsius.length; i += 37) {
      // centi-kelvin: within half a hundredth (and the float32 the reader keeps it in)
      assert.ok(Math.abs(frame.temps[i] - celsius[i]) < 0.0051, `cell ${i}`);
    }
  });

  it('wants the whole grid', () => {
    assert.throws(() => encodeDatFrame(new Float64Array(10)));
  });
});
