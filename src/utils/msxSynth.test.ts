/*
 * The synthesized Blended view's recipe is the capture app's, copied (msxCore/msxSynthParams.ts): the
 * app's own tests hold it to the recipe written the plain way and hold the app's shaders to it. Here:
 * that the website runs that copy and no arithmetic of its own, and — on this repository's toolchain —
 * that the copy does what the recipe is for.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MSX_PARAMS, blendPixels } from './msxSynth';
import * as core from './msxCore/msxSynthParams';

/** A w×h RGBA picture of one grey level per pixel, `level(x, y)`. */
function picture(w: number, h: number, level: (x: number, y: number) => number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = Math.min(255, Math.max(0, Math.round(level(x, y))));
      out.set([v, v, v, 255], (y * w + x) * 4);
    }
  }
  return out;
}

/** Deterministic noise (a Lehmer generator), 0..1, so a failure reproduces. */
function noise(seed: number): () => number {
  let s = seed * 7919 + 1;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

const W = 96;
const H = 72;
const red = (buf: ArrayLike<number>, x: number, y: number): number => buf[(y * W + x) * 4];

describe('the Blended recipe on the website', () => {
  it("is the app's: the copied file's function and numbers, not ones kept here", () => {
    assert.equal(blendPixels, core.blendPixels);
    assert.equal(DEFAULT_MSX_PARAMS, core.DEFAULT_MSX_PARAMS);
  });

  it('gives a 1080×1440 frame the sizes the app gives it', () => {
    assert.deepEqual(core.msxGeometry(1080, 1440), {
      spacing: 2,
      inner: 1,
      cell: 6,
      guideWidth: 180,
      guideHeight: 240,
    });
  });

  it('leaves the infrared alone where the visible frame is flat, and keeps its alpha', () => {
    const rand = noise(3);
    const ir = new Uint8Array(W * H * 4).map(() => Math.floor(rand() * 256));
    const got = blendPixels(
      ir,
      picture(W, H, () => 140),
      W,
      H,
    );
    assert.deepEqual(Array.from(got), Array.from(ir));
  });

  it('draws a faint edge about as strongly as a hard one, each dark on its dark side and bright on its light', () => {
    const ir = picture(W, H, () => 128);
    const y = H / 2;
    const lineOf = (left: number, right: number) => {
      const got = blendPixels(
        ir,
        picture(W, H, (x) => (x < 48 ? left : right)),
        W,
        H,
      );
      assert.ok(red(got, 47, y) < 128, 'the dark side is lowered');
      assert.equal(red(got, 20, y), 128, 'away from the edge nothing changes');
      assert.equal(red(got, 80, y), 128, 'away from the edge nothing changes');
      return red(got, 48, y) - 128;
    };
    const faint = lineOf(120, 132);
    const hard = lineOf(40, 220);
    assert.ok(hard > 100, `a hard edge draws a full line (${hard})`);
    // The step is fifteen times larger: a fixed gain — the recipe this replaced — drew them 15 to 1.
    assert.ok(faint > hard * 0.6, `a faint edge draws nearly as much (${faint} against ${hard})`);
    for (const level of [faint, hard]) {
      assert.ok(level <= Math.ceil(core.MSX_LIMIT * 255), 'a line never adds more than the limit');
    }
  });

  it("does not draw a frame's grain, and still draws an edge through it", () => {
    const rand = noise(5);
    const ir = picture(W, H, () => 128);
    const grain = picture(W, H, () => 128 + (rand() - 0.5) * 3);
    let touched = 0;
    const flat = blendPixels(ir, grain, W, H);
    for (let i = 0; i < flat.length; i += 4) if (flat[i] !== 128) touched += 1;
    assert.ok(touched < W * H * 0.002, `grain alone draws next to nothing (${touched} pixels)`);

    const edged = blendPixels(
      ir,
      picture(W, H, (x) => (x < 48 ? 110 : 150) + (rand() - 0.5) * 3),
      W,
      H,
    );
    let lit = 0;
    for (let y = 0; y < H; y++) if (red(edged, 48, y) > 128 + 30) lit += 1;
    assert.ok(lit > H * 0.9, `the edge is a line from top to bottom (${lit} of ${H} rows)`);
  });

  it('refuses buffers of the wrong size', () => {
    assert.throws(() => blendPixels(new Uint8Array(4), new Uint8Array(8), 1, 1));
  });
});
